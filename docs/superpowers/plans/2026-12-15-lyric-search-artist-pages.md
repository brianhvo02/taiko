# Search by lyrics, and fuller artist pages: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The library's search finds songs by a line of their lyrics and plays from that line; an artist's page shows their most played songs, albums, appearances and playlists, and plays everything by them.

**Architecture:** A pure reader in `src/shared/lyric-lines.ts` turns a lyrics file's text into lines. The server's library scan indexes them in memory and answers lyric matches inside `library/search`, plus one new route for an artist's songs. The player adds a results section and builds the artist page from that route, the albums it has and the existing play counts.

**Tech stack:** TypeScript; Node server with no dependencies; React; vitest; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-lyric-search-artist-pages-design.md`

## Global constraints

- The server gains no dependency, never fetches lyrics, never writes outside `DATA_DIR`; lyrics files are read only where the scan already found them (`AudioEntry.lyrics`).
- `src/shared/` touches neither the DOM nor Node.
- `api.ts` changes first. New response fields are optional so an older NAS or player keeps working.
- Tests and fixtures use made-up names and lyrics.
- Commit messages: `Library: <sentence>`, with the attribution lines.

## Review focus

1. A large or hostile lyrics file (megabytes, deeply nested JSON, unclosed tags, a `<p>` that never ends): the reader returns promptly and never throws; the scan carries on.
2. Regular-expression cost: no pattern in the reader can backtrack badly on a long line of `<` characters.
3. A query of one long word or many short ones against a big library answers quickly and never matches across two lines.
4. A song whose lyrics file is deleted or replaced between scans: its old lines are gone after the next scan.
5. An artist name with slashes, `%`, `?` or non-Latin letters: the route, the address bar and the play queue all carry it intact.

---

### Task 1: The reader

**Files:** create `src/shared/lyric-lines.ts`, `src/shared/lyric-lines.test.ts`.

**Interfaces (produces):** `export interface LyricText { at: number | null; text: string; roman: string; translation: string }`; `export function lyricLines(text: string): LyricText[]`.

- [ ] Failing tests as the spec lists, plus review focus 1 and 2 (a 1 MB line of `<`, 10 000 nested JSON arrays, an unclosed `<p>`: each returns within 500 ms).
- [ ] Run, see them fail; implement; run, pass; typecheck; commit `Library: a reader that takes the lines out of a lyrics file`.

### Task 2: The index and the search route

**Files:** modify `src/shared/api.ts`, `server/src/library.ts`, `server/src/library.test.ts`, `server/src/app.ts`, `server/src/app.test.ts`.

**Interfaces:** consumes `lyricLines`. Produces `LyricMatch` and `SearchResponse.lyrics?` in `api.ts`; `Library.searchLyrics(query: string, without?: ReadonlySet<string>): LyricMatch[]`; `LYRIC_SEARCH_LIMIT = 20`.

- [ ] Failing tests in `library.test.ts` (spec's list; focus 3 and 4) and `app.test.ts`.
- [ ] Implement: a `LyricsCache` (path → `{ size, mtimeMs, lines }`), read in `scanAlbum`; the combined, bounded, folded lines per track id; `searchLyrics`; the route passes the ids of `tracks` as `without`, and runs matched tracks through `withLinks` like the others.
- [ ] Run `npm test`, typecheck, commit `Library: the NAS finds songs by a line of their lyrics`.

### Task 3: Lyric matches in the player

**Files:** modify `src/nas/client.ts` (if it narrows the response), `src/player/store.ts`, `src/ui/Library.tsx`, `src/ui/styles.css`, `tests/e2e/start-nas.ts` (lyrics beside a fixture song, if not there already), `tests/e2e/library.spec.ts`, `CHANGELOG.md`.

**Interfaces:** `Snapshot.searchLyrics: LyricMatch[]`; `store.playLyricMatch(match: LyricMatch): Promise<void>`.

- [ ] Failing browser test: searching a line shows "In the lyrics" with the song and the line; a romanized or translated query shows that form too; pressing plays from the line (position within a second of it) with the lyrics view showing; a query matching only names shows no such section.
- [ ] Implement; run `library.spec.ts` in both browsers; changelog line; commit `Library: search finds a song by its lyrics and plays from the line`.

### Task 4: An artist's songs from the NAS

**Files:** modify `src/shared/api.ts`, `server/src/library.ts`, `server/src/library.test.ts`, `server/src/app.ts`, `server/src/app.test.ts`, `src/nas/client.ts`.

**Interfaces:** `ArtistResponse { tracks: NasTrack[] }`; `Library.byArtist(name: string): NasTrack[]`; `ARTIST_LIMIT = 2000`; client `fetchArtist(pairing, name): Promise<ArtistResponse | null>` (null on 404).

- [ ] Failing tests (artist and album artist, folded comparison, a featured credit is not a match, focus 5, the limit, 400 without a name); implement; `npm test`; commit `Library: the NAS lists every song by an artist`.

### Task 5: The artist page

**Files:** modify `src/player/persist.ts` (+ test: the `artist` queue source is kept and read back), `src/player/store.ts`, `src/ui/Library.tsx`, `src/ui/styles.css`, wherever a queue source is named for the listener, `tests/e2e/library.spec.ts`, `CHANGELOG.md`, `CLAUDE.md`.

**Interfaces:** `QueueSource` gains `{ kind: 'artist'; name: string }`; `Snapshot.artist`; `store.playArtist(shuffle: boolean): Promise<void>`.

- [ ] Failing browser test: the fixture artist's page shows Albums; after a song of theirs is heard, Most played lists it with "1 play"; an album by another artist holding a song of theirs shows under Appears on; a playlist holding their song shows under In your playlists and opens; Play starts the first song of their oldest album and Shuffle turns shuffle on; a link to `/artist/<name>` opens the same page.
- [ ] Implement; full `npm test`, `npm run test:e2e`; changelog (Added, and For self-hosters) and `CLAUDE.md`; commit `Library: an artist's page has their most played, appearances and playlists, and plays them all`.
