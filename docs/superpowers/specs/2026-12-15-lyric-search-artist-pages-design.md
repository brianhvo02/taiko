# Search by lyrics, and fuller artist pages

## Why

Round 3 of four (see `2026-12-14-lyrics-voices-share-design.md`). The owner asked for a search that finds a song by a line of it, and for artist pages that are more than a list of albums, after Spotify's and Apple Music's. The NAS already holds every song's lyrics file beside the audio, so it can answer "that song that goes…" without Taiko fetching anything.

The owner asked for the work to run unattended on the designer's recommendations, so every call here is the designer's.

## Goals

- Typing a few words of a song in the library's search finds the song, shows the line, and pressing it plays the song from that line with its lyrics showing.
- It works in any form the lyrics file carries: the original words, the romanization, the translation.
- An artist's page shows the songs of theirs the listener plays most, their albums, the other albums they appear on, and the listener's playlists that hold them; and can play or shuffle everything by them.

## Non-goals

- No fuzzy matching, stemming or ranking: a line matches when it holds every word typed, as names do today.
- No lyrics search for songs picked on the device (the player has their lyrics only once they are opened).
- No index on disk: the lines are read during the library scan and kept in memory, like the rest of the library.
- No artist pictures or biographies: Taiko has no source for them.
- No splitting of "A feat. B" into two artists: an artist is what the tags say, exactly.

## Anti-goals

- The server still has no dependencies, never fetches lyrics and never writes to the library. It only reads the lyrics files that sit beside the audio.
- A scan must not become slow or heavy on a large library: a lyrics file is read again only when it has changed, and what is kept per song is bounded.
- A player talking to an older NAS (no lyric matches, no artist route) must look exactly as it does today.

## Approaches

**Where lyrics are searched**
- **On the NAS, from an index built during the scan (chosen).** The files are there; the answer is one request.
- **In the player (rejected).** It would have to download every lyrics file first.

**Reading lyrics files without an XML parser**
- **A small text reader in `src/shared/` (chosen).** Only each line's text and start time are needed: `<p>` elements and the head's `<text for>` entries are found with patterns and their tags stripped. It handles Apple's JSON wrapper, TTML and LRC. It is shared, pure and tested.
- **A real XML parser (rejected).** A dependency on a server that has none.

**What an artist's page asks the NAS**
- **One new route, `GET library/artist?name=`, giving every song by the artist (chosen).** The player already has the albums and can already ask for play counts of a list of songs; with the songs it can make every section.
- **Several routes, one per section (rejected).** More contract for the same information.
- **Player only, from the albums it has (rejected).** The player doesn't know the songs of an album until it is opened, so it can't find an artist's songs on other people's albums.

## Design

### Reading lines (`src/shared/lyric-lines.ts`)

- `lyricLines(text: string): LyricText[]`, `LyricText = { at: number | null; text: string; roman: string; translation: string }`.
- Apple JSON: the first string anywhere in it that holds `<tt` is the TTML. A text starting with `[mm:ss` is LRC. Otherwise it is TTML.
- TTML: each `<p>` after `<body`: `begin` (seconds, as `parseTime` reads it; null when absent), its text with tags removed and entities decoded, whitespace collapsed. `roman` and `translation` come from the first `<transliteration>` and the first `<translation>` in the head, by `itunes:key`.
- LRC: each timed line, word tags removed; no roman or translation. `[offset:]` is honoured as `lrc.ts` does.
- Lines with no text are left out. Anything unreadable gives `[]`; it never throws.

### The index (`server/src/library.ts`)

- During `scanAlbum`, each song's lyrics files are read through a small cache keyed by path, size and modified time (files over 2 MB are skipped). The versions of one song are combined: lines are matched by start time and original text, and a version's romanization or translation fills what the others lack.
- Kept per song: at most 400 lines, each form cut at 300 characters, with a folded copy (`folded`, as names are) for matching.
- `Library.searchLyrics(query, without)`: the songs with a line holding every word of the query in any one of its forms; the first such line of each song; songs whose id is in `without` (already found by name) left out; library order; at most 20. A query under 2 characters finds nothing.
- A song that borrows another's lyrics isn't found by them; the song they belong to is.

### The contract (`src/shared/api.ts`)

- `SearchResponse` gains `lyrics?: LyricMatch[]`, `LyricMatch = { track: NasTrack; at: number | null; line: string; matched: string }`. `line` is the original words; `matched` is the romanization or translation when the words typed were found there and not in the original, else `''`.
- `GET library/artist?name=` (paired) → `ArtistResponse { tracks: NasTrack[] }`: every scanned song whose artist or album artist is `name` (compared folded), in library order, at most 2000. 400 without a name.

### The player

- **Search (`store.ts`, `Library.tsx`).** `Snapshot.searchLyrics: LyricMatch[]` beside `searchTracks`. Results gains a section "In the lyrics": each row is the song's title, its artist, and the line (with the matched form beneath when there is one). Pressing it calls `store.playLyricMatch(match)`: the matches become the queue (source `search`), the song starts at the line's time (less half a second; from the start when the line has no time), and the view goes to the lyrics. The "nothing matches" note says search looks at names and lyrics.
- **Artist page (`store.ts`, `Library.tsx`).** `Snapshot.artist: { name: string; state: 'loading' | 'ready' | 'missing'; tracks: Track[]; counts: Record<string, number> } | null`, loaded by `showArtist` and when a link to an artist is followed. Sections, each shown only when it has something:
  - **Play** and **Shuffle** buttons in the head: everything by the artist, albums oldest first, each in its order (source `{ kind: 'artist', name }`, a new `QueueSource`).
  - **Most played**: the five songs with the highest counts above zero (NAS with users), with the count.
  - **Albums**: as now.
  - **Appears on**: albums in the library that aren't the artist's but hold a song by them.
  - **In your playlists**: the listener's own playlists holding a song by them, by name; pressing one opens it.
- With an older NAS (the route answers 404) the page shows the albums and the playlists and nothing else.

### Tests

- `src/shared/lyric-lines.test.ts`: Apple JSON, TTML with all three forms, backing vocals and nested spans, entities, LRC with word tags and offset, untimed lyrics, rubbish.
- `server/src/library.test.ts`: lyric search (each form, every word in one line, not across lines, names-matched songs left out, the limit, a changed file re-read, an unchanged one not); `byArtist`.
- `server/src/app.test.ts`: `library/search` carries `lyrics`; `library/artist` answers, and 400 without a name.
- Browser (`library.spec.ts`): the fixture NAS gets lyrics beside a song; typing a line finds it, pressing plays from the line with the lyrics shown; the artist page's sections, Play and Shuffle.

### Words

- Changelog, Unreleased / Added: one line each; under For self-hosters: both need the server updated (`npm run server:deploy`), and the scan now reads lyrics files.
- `CLAUDE.md`: `lyric-lines.ts` under `src/shared/`, the index and the route under `server/src/`.
