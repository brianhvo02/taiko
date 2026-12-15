# Duets, backing vocals and sharing a lyric

## Why

The owner wants the lyrics view to do what Apple Music's and Spotify's do. Apple Music's lyrics files already say who sings each line and which words are backing vocals; Taiko reads neither, so a duet looks like one singer and backing vocals are run into the main line. And there is no way to pass a few lines of a song on to someone.

This is round 1 of four. Later rounds (keyboard shortcuts and a private session; lyric search and fuller artist pages; playlist folders, descriptions and covers) each get their own design.

## Goals

- In a song with two or more singers, the first singer's lines sit on the left as now and the other singers' on the right.
- Backing vocals show as a smaller row under the line they belong to, filling on their own timing.
- The listener can choose a few lines and get a picture of them to save or share, and a link that opens the song at the first of them.
- All three work wherever lyrics show (the page, the full screen, the floating window), except that choosing lines to share is only on the page and the full screen.

## Non-goals

- No singers' names and no colour per singer. Apple's files give singers ids, not names.
- No setting to turn sides or backing vocals off.
- No change to the NAS server, the API, or how lyrics files are named or merged.
- No sharing of audio, and no posting to any service: the picture goes to the device's own share sheet or is saved.
- LRC files gain nothing: they don't say who sings.

## Anti-goals

- A song with one singer must look exactly as it does today.
- The lyric filling as it is sung stays the one loud thing: backing vocals are quieter than the line, not a second attraction.
- Nothing is uploaded to make the picture or the link.

## Constraints

- Lines are built by hand outside React and updated every frame (`LyricsView.tsx`); the new rows follow the same pattern.
- The time is read from `store.position()`, never `audio.currentTime`.
- Tests and fixtures use made-up lyrics.
- The look comes from the drum (`styles.css`): hide for sung words, brass for now, rectangles for text buttons, sentence case.

## Approaches

**Who sings a line**
- **A side on each line of the model (chosen).** `ttml.ts` works out which side a line is on; the view only aligns it. Deciding who is "first" is a matter of reading the file, so it belongs with the parser and can be unit-tested there.
- **Stamp the agent id on the element and style it (rejected).** The view would have to know the head's agent list.

**Backing vocals**
- **A second row inside the line (chosen).** The line stays one button, one scroll target and one "now"; its backing vocals fill beneath it.
- **A line of their own (rejected).** Simplest to parse, but the view would jump to it as "the current line" and a press would seek to it.
- **Inline, dimmed (rejected).** Close to what happens today; backing vocals that overlap the main words in time make the fill run backwards along the line.

**The picture**
- **Drawn on a canvas by hand (chosen).** A few lines of text, a cover and two captions: little to draw, and it works in Safari.
- **The DOM rendered to an image (rejected).** Needs a dependency or an SVG `foreignObject`, which Safari won't export with web fonts.
- **A link only (rejected).** A link only opens for people paired with the same NAS; the picture is the part anyone can receive.

## Design

### The model (`src/lyrics/ttml.ts`)

- `LyricLine` gains `side: 'start' | 'end'` and `background: { original: Piece[]; roman: Piece[] | null } | null`.
- **Side.** The head lists the singers: `<ttm:agent type="person|group|other" xml:id="…">`. A line names one with `ttm:agent` on its `<p>`. The first `person` agent in the head that some line names is the first singer (so a file that lists two people but only ever has one of them sing stays on the left). A line is `end` when its agent is a `person` other than the first; every other line (the first singer, a group, `other`, an unknown id, no agent) is `start`. So a file with one person agent, or none, has every line on `start`.
- **Background.** A child span of the `<p>` with `ttm:role="x-bg"` holds the backing vocals. Its words go to `background.original` and are left out of `original`. The same is done for the line's romanization (`<text for>` entries carry `x-bg` spans too): `background.roman`, or null when the romanization has none. The words keep whatever brackets the file wrote. The translation stays one sentence for the whole line.
- A line's `begin` and `end` widen to take in its backing vocals (the earlier start, the later end), so the line stays lit while they are sung.
- A `<p>` holding only backing vocals keeps an empty `original` and a `background`.
- `Song` gains `hasSides: boolean` (any line on `end`). `wordTimed` looks at background words too.
- `merge.ts` and `lrc.ts` don't change: `lineSignature` already compares the whole text of each line. `lrc.ts` lines get `side: 'start'`, `background: null` through `songFromDoc`.

### The view (`src/ui/LyricsView.tsx`, `styles.css`)

- Each line element gets `data-side`. `.line[data-side="end"]` aligns its text to the end edge; the root gets a `duet` class when `song.hasSides`, for any spacing that helps the two sides read apart (the builder's call, e.g. a narrower measure so right-hand lines don't hug the edge on a wide screen).
- After the line's own rows (original, roman, translation), a `span.bg` holds the backing vocals: an `original` row and, when there is one, a `roman` row, built with the same `row()` so the words join `line.words` and fill in the same loop. It is set at about two thirds of the line's size, in the same faces and colours. Furigana for it comes from `furiganaForLine(background.original, background.roman)`.
- A line with no words of its own shows only its `bg` row.
- The romanization and furigana switches hide the backing row's the same way, through the existing classes.

### Sharing (`src/ui/ShareLyrics.tsx`, `src/ui/share-card.ts`, `LyricsView.tsx`, `TransportBar.tsx`)

- **Starting.** Options gains a button, "Share lines", shown when a song with lyrics is open. It closes Options and puts the lyrics in a choosing mode (a store flag, `choosingLines`, not persisted).
- **Choosing.** While choosing, pressing a line chooses or un-chooses it (`aria-pressed`, a brass rule down its start edge) instead of seeking; the lyrics stop following the song. Up to 5 lines, in any places; a sixth press does nothing and the bar says "5 lines at most". A bar above the transport shows "Choose up to 5 lines" / "2 lines chosen", with **Make picture** (disabled at none) and **Cancel**. Escape cancels. A change of song cancels. The floating window has no choosing mode.
- **The picture.** `share-card.ts` exports a pure `layoutCard(lines, measure)` (wrapping and sizes, unit-tested with a fake measure) and `drawCard(canvas, …)`. The card is 1080 × 1350: the ground is the cover's tint (`coverTint`) or the night indigo when there is none; the chosen lines in song order in Shippori Mincho, hide-coloured, sized down until they fit; at the bottom the cover (when the page may read it), the title and the artist in Zen Kaku Gothic New; "太鼓 Taiko" small in a corner. Only the original words are drawn, with backing vocals left out. When the song has a translation, the dialog has a "With translation" checkbox (off at first) that adds each line's sentence under it. Before drawing, the fonts for the text are awaited with `document.fonts.load`.
- **The dialog.** Shows the picture, and: **Share** (where `navigator.canShare({ files })` says yes; the PNG, with the title and artist as text), **Save picture** (downloads `<title> lyrics.png`), and for a NAS song **Copy link**: the address `routeUrl({ kind: 'play', path, at })` on this origin, `at` being the first chosen line's begin plus the song's timing offset, floored (left out for untimed lyrics). Under it, one line: "The link opens for people paired with your NAS." **Done** closes and leaves choosing mode.
- A cover the page isn't allowed to read (tint returns null, or the draw taints the canvas) is left off the card; the card is still made.

### Tests

- `ttml.test.ts`: sides (one singer, two, three, a group line, a line with an unknown agent), backing vocals (in the original, in the romanization, a line of only backing vocals, the widened times), `hasSides`.
- `share-card.test.ts`: `layoutCard` wraps and shrinks, five long lines fit.
- Browser test: `tests/e2e/fixtures.ts` gains a made-up duet with a backing vocal; a test checks the second singer's line is on the right, the backing row fills at its own time, and that choosing two lines and pressing Make picture shows a picture and copies a link with the right `t`.

### Words

- `CHANGELOG.md`, under Unreleased / Added: one line for duets and backing vocals, one for sharing lines.
- `CLAUDE.md`: the `src/lyrics/` entry mentions sides and backing vocals; the store/UI entry mentions the share card.

## Calls made after review

These are the designer's calls, not the owner's.

- A chosen line that has only backing vocals is drawn on the card with those words, so it isn't a blank row.
- A romanization that carries backing words without marking them `x-bg` is left as written: they stay in the main romanized row, and that line may get no furigana. No real file was at hand to check whether Apple does this.
- Choosing mode makes every line pressable, whatever "Press a line to go to it" says, and for lyrics with no timing too.
- The card's title and artist are what `nowPlaying()` gives, as in the transport bar.
- A device song's cover from Apple is asked for at 600 × 600, as elsewhere.
- The browser test replaces `navigator.clipboard.writeText` with a stand-in, since Firefox under Playwright can't read the clipboard.

## Left to the builder

- Exact sizes, spacing and the brass mark for a chosen line.
- Where the choosing bar sits on a phone and in full-screen lyrics.
- How the card's text is wrapped for Japanese (no spaces) against Latin text.
