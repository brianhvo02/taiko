# Duets, backing vocals and sharing a lyric: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lyrics show who sings each line (left or right) and backing vocals as a smaller row, and a listener can turn a few chosen lines into a picture and a link.

**Architecture:** `ttml.ts` works out each line's side and splits off its backing vocals; `LyricsView` only lays them out, with the new words joining the per-frame fill loop it already has. Sharing is a choosing mode held in `PlayerStore` (which lines are chosen), a pure card layout drawn on a canvas, and one component for the choosing bar and the dialog.

**Tech stack:** TypeScript (strict), React, vitest with jsdom, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-lyrics-voices-share-design.md`. Read it with this plan; `CLAUDE.md` describes the codebase.

## Global constraints

- A song with one singer and no backing vocals must render exactly as it does today (same DOM apart from `data-side="start"` on each line).
- No server, API, `merge.ts` or `lrc.ts` change. No new dependency.
- Time is read from `store.position()`, never `audio.currentTime`. No FLAC seeking by the browser.
- Lines are built by hand in `LyricsView` and updated in its `requestAnimationFrame` loop, outside React.
- Tests and fixtures use made-up titles, artists and lyrics only.
- Copy is plain and in sentence case; a button says what it does. Text buttons are rectangles (`plain-button`). Colours come from the existing custom properties in `src/ui/styles.css` (hide for sung words, brass for "now"); no new colours.
- `import type` for types; relative imports without extensions under `src/`, with `.ts` under `tests/e2e/`.
- Commit messages follow the repo's style: `Lyrics: <what changed, as a sentence>`, ending with the `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>` line.
- Every task ends with `npm run typecheck` clean.

## Review focus

Inputs the spec implies but doesn't spell out. Each has a test in the task named.

1. **A file that lists two people but only one ever sings** (or whose only singing agent isn't the first listed): every line stays on the left and `hasSides` is false. (Task 1)
2. **Backing vocals with no times of their own** (a line-timed file): the words take the line's times, and the line's times aren't widened to `NaN`. (Task 1)
3. **The song or its lyrics change while lines are being chosen:** choosing ends and no chosen index survives into the next song. (Task 3)
4. **Text the card can't break at spaces** (Japanese, or one very long Latin word): it wraps by character and never runs past the card's edge. (Task 4)
5. **A cover the page may draw but not read back** (the canvas is tainted and export throws): the card is drawn again without the cover and still exported. (Task 5)

---

### Task 1: The model reads sides and backing vocals

**Files:**
- Modify: `src/lyrics/ttml.ts`
- Test: `src/lyrics/lyrics.test.ts` (new `describe('singers and backing vocals')`)

**Interfaces:**
- Produces, on `LyricLine`: `side: 'start' | 'end'`; `background: { original: Piece[]; roman: Piece[] | null } | null`.
- Produces, on `Song`: `hasSides: boolean`.

- [ ] **Step 1: Write the failing tests.** Build TTML strings in the test (namespaces as in the existing tests; `xmlns:ttm="http://www.w3.org/ns/ttml#metadata"`), open them with `openLyrics` + `songFromDoc`, and assert:

  - `one singer`: head `<ttm:agent type="person" xml:id="v1"/>`, all lines `ttm:agent="v1"` → every `side === 'start'`, `hasSides === false`, every `background === null`.
  - `two singers`: agents `v1`, `v2` (person), `v1000` (group); lines L1 `v1`, L2 `v2`, L3 `v1000`, L4 `ttm:agent="v9"` (undeclared), L5 no agent → sides `['start','end','start','start','start']`, `hasSides === true`.
  - `three singers`: `v1`,`v2`,`v3` persons, one line each → `['start','end','end']`.
  - `only the second listed person sings`: agents `v1`,`v2`; all lines `v2` → all `'start'`, `hasSides === false`.
  - `backing vocals`: `<p begin="2.000" end="6.000" itunes:key="L1" ttm:agent="v1"><span begin="2.000" end="4.000">紙の</span><span begin="4.000" end="6.000">灯籠</span><span ttm:role="x-bg"><span begin="5.000" end="7.500">(ああ)</span></span></p>` → `original` has the two words only; `background.original` is one word `{ text: '(ああ)', begin: 5, end: 7.5 }`; `line.begin === 2`, `line.end === 7.5`; `background.roman === null`.
  - `backing vocals in the romanization`: the same line plus `<text for="L1"><span begin="2.000" end="4.000">kami no</span> <span begin="4.000" end="6.000">tourou</span> <span ttm:role="x-bg"><span begin="5.000" end="7.500">(aa)</span></span></text>` → `roman` holds `kami no`, space, `tourou` (no trailing space piece), `background.roman` is the one word `(aa)`.
  - `a line of only backing vocals`: `<p begin="8.000" end="10.000" itunes:key="L2"><span ttm:role="x-bg"><span begin="8.000" end="10.000">(ねえ)</span></span></p>` → `original` is `[]`, `background.original.length === 1`, and the line is kept.
  - `backing vocals that start before the line`: bg word `begin="1.500"` on a line beginning `2.000` → `line.begin === 1.5`.
  - `backing vocals without times`: `<p begin="2.000" end="6.000" …>main<span ttm:role="x-bg">(ooh)</span></p>` in a line-timed file → the bg word is `{ begin: 2, end: 6 }`, `line.begin === 2`, `line.end === 6`, `song.wordTimed === false`.
  - `LRC`: an LRC file still opens; every line `side === 'start'`, `background === null`.

- [ ] **Step 2: Run them and see them fail.** `npx vitest run src/lyrics/lyrics.test.ts` → the new tests fail (`side` undefined).

- [ ] **Step 3: Implement in `ttml.ts`.**
  - `pieces(node, begin, end, out, background?)`: gains a way to skip child elements whose `ttm:role` is `x-bg` (read with `getAttribute('ttm:role')`, as the file reads `itunes:key`), and a sibling `backgroundPieces(node, begin, end): Piece[]` that collects only those elements' words. Leading and trailing `space` pieces are trimmed from both results.
  - In `songFromDoc`: read the head's agents (`all(doc, 'agent')`, `type` and `xml:id`); the first singer is the first `person` agent whose id some `<p>`'s `ttm:agent` names. `side` is `'end'` only for a line whose agent is a `person` and isn't the first singer.
  - `background` is `null` when the `<p>` has no backing words; its `roman` is `null` when the romanization entry has none.
  - Widen `begin`/`end` over the backing words' finite times only.
  - `hasSides`: any line `'end'`. `wordTimed`: also true when a backing word's times differ from its line's unwidened times.

- [ ] **Step 4: Run the whole lyrics suite.** `npx vitest run src/lyrics` → all pass, including the existing tests unchanged.

- [ ] **Step 5: Typecheck and commit.** `npm run typecheck`; commit `Lyrics: the model says which side a line is sung from, and keeps backing vocals apart`.

---

### Task 2: The view shows sides and the backing row

**Files:**
- Modify: `src/ui/LyricsView.tsx`, `src/ui/styles.css`, `tests/e2e/fixtures.ts`, `CHANGELOG.md`
- Test: `tests/e2e/local.spec.ts`

**Interfaces:**
- Consumes: `LyricLine.side`, `LyricLine.background`, `Song.hasSides` (Task 1).
- Produces: each `.line` has `data-side="start|end"`; a line with backing vocals holds a `span.bg` containing a `.original` row and, when there is one, a `.roman` row; the `.lyrics` root has class `duet` when `song.hasSides`. From `fixtures.ts`: `export const duetLyrics: string` (TTML).

- [ ] **Step 1: Add the fixture.** In `tests/e2e/fixtures.ts`, export `duetLyrics`: the same namespaces as `HEAD_OPEN`, agents `v1` and `v2` (person), language `ja`, word-timed, with a romanization; lines: D1 `v1` 2–6 s `紙の` `灯籠` with backing `(ああ)` 5–7.5 s (romanized `(aa)`); D2 `v2` 8–12 s `夜を` `渡る`; D3 `v1` 30–38 s `また` `明日`.

- [ ] **Step 2: Write the failing browser test** in `local.spec.ts`, following how the neighbouring tests pick a tone and its lyrics by matching file name: `a duet puts the second singer on the right, and backing vocals fill under their line`.
  - `.line` nth 0 has `data-side="start"`, nth 1 `data-side="end"`; nth 1's computed `text-align` is `right` (or `end`), nth 0's is `left` (or `start`).
  - `.lyrics` has class `duet`.
  - `.line` nth 0 contains `.bg .original` with text `(ああ)` and `.bg .roman` with `(aa)`; `.bg`'s computed font size is less than `.line > .original`'s.
  - After `seekTo(page, 6.5)`: line 0 is still `data-state="active"`, and the `--p` of `.bg .original .w` is strictly between 0 and 1.
  - In the existing one-singer test `plays a song with lyrics combined from three versions…`, add: no `.bg` exists, `.lyrics` lacks `duet`.

- [ ] **Step 3: Run it and see it fail.** `npx playwright test tests/e2e/local.spec.ts --project=chromium -g "duet"`.

- [ ] **Step 4: Implement.**
  - `LyricsView.tsx`: set `el.dataset.side = line.side`. Skip the main `original` row when `line.original` has no word. After the translation, when `line.background`, append `span.bg` built with the existing `row()` for `background.original` (class `original`, with `furiganaForLine(background.original, background.roman, { trustN })`) and `background.roman` (class `roman`), pushing into the same `words` array. Toggle `duet` on the root from `song.hasSides`, and remove it in the effect's cleanup.
  - `styles.css`: `.line[data-side="end"] { text-align: right; }`; `.bg { display: block; font-size: .66em; margin-top: .3em; }` with `.bg > span { display: block; }`; under `.lyrics.duet`, a line takes at most about 85% of the measure, pushed to its own side (`margin-left: auto` for `end`). The `.bg .roman` size must not fall below what stays readable: keep the existing `max(.4em, .9375rem)` rule's floor. Check the floating window (`body.floating`) and the phone breakpoint by eye in the dev server; adjust there only if a row overflows.

- [ ] **Step 5: Run the browser tests for this file in both browsers.** `npx playwright test tests/e2e/local.spec.ts` → all pass.

- [ ] **Step 6: Changelog, typecheck, commit.** Under `## Unreleased` add `### Added` with: `- **Duets and backing vocals:** when a lyrics file says who sings each line, the second singer's lines sit on the right, and backing vocals show smaller under their line, filling as they are sung.` Commit `Lyrics: a second singer's lines sit on the right, and backing vocals fill under their line`.

---

### Task 3: Choosing lines

**Files:**
- Modify: `src/player/store.ts`, `src/ui/LyricsView.tsx`, `src/ui/TransportBar.tsx`, `src/ui/App.tsx`, `src/ui/styles.css`
- Create: `src/ui/ShareLyrics.tsx`
- Test: `src/player/store.test.ts` if the store has a unit test file that can construct it (check; otherwise the browser test only), `tests/e2e/local.spec.ts`

**Interfaces:**
- Produces, in `store.ts`: `export const MAX_CHOSEN_LINES = 5`; on `Snapshot`: `choosingLines: boolean`, `chosenLines: number[]` (indexes into `song.parts.flatMap((p) => p.lines)`, kept ascending; a new array on every change); methods `startChoosingLines(): void`, `toggleChosenLine(index: number): void` (adds, or removes; does nothing when adding a sixth), `stopChoosingLines(): void`. Neither field is persisted.
- Produces, in `ShareLyrics.tsx`: `export function ShareLyrics({ snap }: { snap: Snapshot })`, rendering the choosing bar (and, from Task 5, the dialog). It renders nothing unless `snap.choosingLines`.

- [ ] **Step 1: Write the failing browser test:** `lines can be chosen to share, five at most`. Pick the fixture song with lyrics; open Options; press `Share lines`.
  - Options closes; a region labelled `Share lines` shows `Choose up to 5 lines`; `Make picture` is disabled.
  - Pressing line 0: it has `aria-pressed="true"`; the position (`shown(page)`) does not jump to the line; the bar says `1 line chosen`; `Make picture` is enabled. Pressing it again un-chooses it.
  - With "Press a line to go to it" turned off beforehand, lines are still pressable while choosing.
  - `Cancel` and `Escape` each leave choosing: no `aria-pressed` attribute remains, and pressing a line seeks again.
  - (Review focus 3) While choosing with one line chosen, select another song (`taikoStore.select`, as other tests do): the bar is gone, and `taikoStore.getSnapshot().chosenLines` is `[]`.
  - With a made-up six-line lyric (add `sixLines` to the fixtures, or reuse `duetLyrics` extended), five presses choose five, a sixth changes nothing, and the bar says `5 lines chosen, the most a picture holds`.

- [ ] **Step 2: Run it and see it fail.**

- [ ] **Step 3: Implement the store.** The three methods as above. `stopChoosingLines` is also called wherever `song` is replaced or cleared (`select`, the lyrics load that sets `song`, and the two resets that set `song: null`), so chosen indexes never outlive their song.

- [ ] **Step 4: Implement the view.** In `LyricsView`'s click handler: when `store.getSnapshot().choosingLines`, call `store.toggleChosenLine(index)` and return. In `tick`: when `choosingLines` or the `chosenLines` array identity changes, update each line's `aria-pressed` (removed entirely when not choosing), toggle a `choosing` class on the root, and make lines pressable regardless of `seekOnLine`; while choosing, don't scroll to the current line. For untimed lyrics (which return before the loop starts), run a small loop that only does this choosing upkeep. The floating window never chooses: ignore the flag when `root.ownerDocument !== document`.
  - `styles.css`: `.lyrics.choosing .line[aria-pressed="true"]` gets a brass rule on its start edge (end edge for `data-side="end"`) and full opacity; `.lyrics.choosing .line` has `cursor: pointer`.

- [ ] **Step 5: Implement the bar and the entry.** `ShareLyrics.tsx`: a `role="region"` labelled `Share lines`, fixed just above the transport bar (above the bottom edge in full-screen lyrics, where it stays visible while choosing), with the count text (`Choose up to 5 lines` / `1 line chosen` / `n lines chosen` / at five `5 lines chosen, the most a picture holds`), `Make picture` (`plain-button`, disabled at none; does nothing yet) and `Cancel`. Escape cancels (a `keydown` listener while choosing; in `App.tsx`, Escape must not also leave full-screen lyrics while choosing). `App.tsx` renders `<ShareLyrics snap={snap} />`. `TransportBar.tsx` Options: a `plain-button` `Share lines`, shown when `snap.song`, placed before `Add lyrics or music`; it closes Options and calls `store.startChoosingLines()`.

- [ ] **Step 6: Run the file's browser tests in both browsers, typecheck, commit** `Lyrics: lines can be chosen to share`.

---

### Task 4: The card's layout and drawing

**Files:**
- Create: `src/ui/share-card.ts`
- Test: `src/ui/share-card.test.ts` (`// @vitest-environment jsdom` only if needed; the layout is pure)

**Interfaces:**
- Consumes: `Song`, `LyricLine` (Task 1).
- Produces:

```ts
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;
export interface CardLine { text: string; translation: string }
export interface CardRow { text: string; kind: 'lyric' | 'translation'; y: number; size: number }
/** The chosen lines' words, in song order. `translation` is '' unless asked for. */
export function cardLines(song: Song, chosen: number[], withTranslation: boolean): CardLine[];
/** Wraps and sizes the lines for the card's text area. `measure` gives a text's width in px at a font size. */
export function layoutCard(lines: CardLine[], measure: (text: string, size: number, kind: CardRow['kind']) => number): CardRow[];
export interface CardParts { rows: CardRow[]; tint: string | null; cover: CanvasImageSource | null; title: string; artist: string }
export function drawCard(canvas: HTMLCanvasElement, parts: CardParts): void;
```

- Fixed values: text area x 96…984 (width 888), y 120…1010. Lyric size starts at 72 px and steps down by 4 to a floor of 32; a translation row is 0.5 of the lyric size; row leading 1.45; 0.6 of a lyric row's height between chosen lines. Footer: cover 160 × 160 at (96, 1094); title (34 px, weight 700) and artist (28 px) to its right, each cut with `…` to fit; `太鼓 Taiko` at 24 px, right-aligned at x 984, baseline 1254. Without a cover the title and artist start at x 96.

- [ ] **Step 1: Write the failing tests** with `measure = (text, size) => Array.from(text).length * size * (/[^\x00-\x7f]/.test(text) ? 1 : 0.5)`:
  - `cardLines`: joins a line's words and spaces into one string; a line with no words of its own gives its backing words; `translation` is `''` when `withTranslation` is false and the sentence when true; order follows the song whatever order `chosen` is in.
  - `one short line`: one row, `size === 72`, `kind === 'lyric'`.
  - `a long Latin line wraps at spaces`: no row's measured width exceeds 888; joining the rows with spaces gives the text back.
  - (Review focus 4) `Japanese wraps by character`: a 40-character line of kana gives several rows, none wider than 888, and joined they equal the text. `one very long word` (60 Latin letters, no space) likewise breaks inside the word.
  - `five long lines shrink to fit`: five 60-character Latin lines → the last row's `y` is at most 1010 and `size` is less than 72 and at least 32.
  - `text that can't fit at the floor is cut`: five 400-character lines → last row's `y ≤ 1010` and the last row ends with `…`.
  - `translations sit under their line at half size`.

- [ ] **Step 2: Run and see them fail.** `npx vitest run src/ui/share-card.test.ts`.

- [ ] **Step 3: Implement `cardLines` and `layoutCard`.** Break opportunities: after a space; and between any two characters when either is non-ASCII; a single unbroken run wider than the area is split by character (`Array.from`, so surrogate pairs stay whole).

- [ ] **Step 4: Implement `drawCard`.** Sets the canvas to 1080 × 1350; fills with `tint ?? ` the computed `--night` colour; draws the rows in `"Shippori Mincho"` (weight 600) in the `--hide` colour and translations in `"Zen Kaku Gothic New"` in `--unsung`; then the footer as fixed above. Colours are read once from `getComputedStyle(document.documentElement)`. Also export `canvasMeasure(context): Parameters<typeof layoutCard>[1]`, a measure backed by `context.measureText` with the same faces.

- [ ] **Step 5: Run the tests, typecheck, commit** `Lyrics: the picture of chosen lines is laid out and drawn`.

---

### Task 5: The share dialog

**Files:**
- Modify: `src/ui/ShareLyrics.tsx`, `src/ui/styles.css`, `CHANGELOG.md`, `CLAUDE.md`
- Test: `tests/e2e/local.spec.ts`, `tests/e2e/nas.spec.ts`

**Interfaces:**
- Consumes: `cardLines`, `layoutCard`, `drawCard`, `canvasMeasure`, `CARD_WIDTH`, `CARD_HEIGHT` (Task 4); `Snapshot.choosingLines`/`chosenLines`, `store.stopChoosingLines()` (Task 3); `coverTint` (`ui/tint.ts`); `nowPlaying` (`ui/format.ts`); `routeUrl` (`player/route.ts`); `pathOfTrackId` (`shared/api.ts`).

- [ ] **Step 1: Write the failing browser tests.**
  - `local.spec.ts`, `chosen lines become a picture to save`: choose two lines, press `Make picture`. A dialog labelled `Share lines` shows a `canvas` 1080 × 1350 whose centre-top text area isn't a single flat colour (read a few pixels with `getImageData`). `Save picture` triggers a download named `<title> lyrics.png` (use Playwright's `download` event) whose bytes start with the PNG signature. No `Copy link` button (a device song). With the fixture that has a translation, a `With translation` checkbox is there and off; the one-version fixture without a translation has none. `Done` closes the dialog and the choosing bar.
  - `nas.spec.ts`, `a NAS song's chosen lines come with a link to the first of them`: before the page loads, `page.addInitScript` replaces `navigator.clipboard.writeText` with a stand-in that stores its argument on `window`. Play a NAS fixture song with timed lyrics, choose the second line, `Make picture`, `Copy link`: the stored text is `<origin>/nas/play/<the song's path>?t=<floor of that line's begin>`; the dialog says `The link opens for people paired with your NAS.` Opening that address in the page plays the song from that time (as the existing link test asserts).
  - (Review focus 5) `local.spec.ts`, `the picture is still made when the cover can't be read back`: `addInitScript` wraps `HTMLCanvasElement.prototype.toBlob` to throw a `SecurityError` `DOMException` on its first call only; `Save picture` still downloads a PNG.

- [ ] **Step 2: Run and see them fail.**

- [ ] **Step 3: Implement the dialog in `ShareLyrics.tsx`.** `Make picture` opens it (local state). On open and whenever `With translation` changes: await `document.fonts.load` for both faces with the text to draw (failures ignored), load the cover (`nowPlaying(snap)`'s cover, falling back to the track's; `crossOrigin = 'anonymous'`; null on error) and `coverTint`, then `drawCard`. The preview is the canvas itself, scaled down by CSS.
  - `Share`: shown only when `navigator.canShare?.({ files: [file] })` is true; calls `navigator.share({ files: [file], title, text: '<title>, <artist>' })`; an `AbortError` is ignored.
  - `Save picture`: `canvas.toBlob` → an `<a download="<title> lyrics.png">` click. When export throws, redraw with `cover: null` and export again.
  - `Copy link`: only for a track with `nas`; `location.origin + routeUrl({ kind: 'play', path: pathOfTrackId(nas.id), at })`, where `at` is `Math.floor(firstChosenLine.begin + snap.offset)` clamped at 0, and 0 for untimed lyrics (check `routeUrl` leaves `?t=` out at 0; if it doesn't, pass what makes it). On success the button reads `Link copied` for two seconds; on failure the store's existing notice mechanism says `The link couldn't be copied.` The NAS note sits under it.
  - `Done`, Escape and a click on the backdrop close the dialog and call `store.stopChoosingLines()`.
  - Follow `LyricsFromDialog.tsx`/`TransitionDialog.tsx` for the dialog's markup, classes and focus handling.

- [ ] **Step 4: Run both spec files in both browsers.** `npx playwright test tests/e2e/local.spec.ts tests/e2e/nas.spec.ts` → pass.

- [ ] **Step 5: Words.** `CHANGELOG.md`, under Unreleased / Added: `- **Share lines of a song:** choose up to five lines and get a picture of them to save or share; for a song on your NAS, also a link that opens it at the first of them.` `CLAUDE.md`: in the `src/lyrics/` bullet, a sentence on sides (`ttm:agent`) and backing vocals (`x-bg`); in the `src/player/store.ts` bullet, a sentence on choosing lines (`ShareLyrics.tsx`, `share-card.ts`).

- [ ] **Step 6: The whole suite, then commit.** `npm test`, `npm run typecheck`, `npm run test:e2e` → all pass. Commit `Lyrics: chosen lines become a picture and a link`.
