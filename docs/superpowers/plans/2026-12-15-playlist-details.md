# Playlists: a description, a folder and a cover — implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A playlist carries a description and a folder name that sync through the NAS without being erased by writers that don't know them, and shows a cover made from its first four albums.

**Architecture:** Two optional strings on the shared `Playlist` shape; the NAS's store treats an absent key as "keep what is stored" and says it keeps the fields; the player offers them only then. The cover is computed in the player from the songs' album folders and the library's album list.

**Tech stack:** TypeScript; Node server with no dependencies; React; vitest; Playwright.

**Spec:** `docs/superpowers/specs/2026-12-15-playlist-details-design.md`

## Global constraints

- `src/shared/` touches neither the DOM nor Node. The server gains no dependency and writes only `DATA_DIR`.
- `MAX_PLAYLIST_DESCRIPTION = 300`; a folder name is at most `MAX_PLAYLIST_NAME` (80).
- `changedAt` moves only on a name or song change, as now. The guard on linked playlists is not weakened.
- Tests use made-up names. Copy is plain, sentence case.
- Commit messages: `Playlists: <sentence>`, with the attribution lines.

## Review focus

1. Ringobushi or an old player sends a playlist without the keys after a new player set them: both survive, including on a linked playlist that goes through `withStaleCopy`.
2. The listener clears a description: it is gone on the NAS and on the other device, and doesn't come back at the next sync.
3. Two devices: one edits the description while the other reorders songs, before either syncs. (The last whole playlist wins, as for every other field; nothing is corrupted.)
4. A description with line breaks, markup-looking text (`<b>`), emoji or right-to-left text shows as typed and is never treated as HTML.
5. A playlist whose songs are in folders the library doesn't scan, or whose albums have no cover: no broken pictures.

---

### Task 1: The fields in the shared shape

**Files:** modify `src/shared/playlists.ts`, `src/shared/playlists.test.ts`.

**Interfaces (produces):** `Playlist.description?: string`, `Playlist.folder?: string`, `export const MAX_PLAYLIST_DESCRIPTION = 300`.

- [ ] Failing tests (spec's list for this file; focus 1's `withStaleCopy` half). Run red; implement; green; commit `Playlists: a playlist can carry a description and a folder name`.

### Task 2: The NAS keeps them

**Files:** modify `server/src/playlists.ts`, `server/src/playlists.test.ts`, `server/src/app.ts`, `server/src/app.test.ts`, `src/shared/api.ts`.

**Interfaces:** consumes Task 1. Produces `PlaylistsResponse.details?: true`.

- [ ] Failing tests (spec's list; focus 1 and 2). Run red; implement (`replace`: fill absent keys from stored, guard, stamp, drop empties); green; `npm test`; commit `Playlists: the NAS keeps descriptions and folders, and writers that don't know them can't erase them`.

### Task 3: The cover

**Files:** create `src/library/playlist-cover.ts`, `src/library/playlist-cover.test.ts`; modify `src/ui/rows.tsx`, `src/ui/styles.css`.

**Interfaces:** `playlistCovers(tracks: Pick<SavedTrack, 'id'>[], albums: Pick<NasAlbum, 'path' | 'cover'>[]): string[]`; `<PlaylistCover covers={string[]} name={string} />`.

- [ ] Failing unit test (none, one, three → the first alone, four, more than four, repeats of one album, albums without covers, ids that aren't paths; focus 5). Run red; implement; green; commit with Task 4 (the component has no user until then).

### Task 4: Details and covers in the player

**Files:** modify `src/player/store.ts`, `src/nas/client.ts` (if it narrows the response), `src/ui/SongsPanel.tsx`, `src/ui/Library.tsx`, `src/ui/styles.css`, `tests/e2e/state.spec.ts`, `tests/e2e/library.spec.ts` (where the Playlists shelf's rows are asserted), `CHANGELOG.md`, `CLAUDE.md`.

**Interfaces:** consumes Tasks 1–3. Produces `Snapshot.playlistDetails`, `store.setPlaylistDetails(id: string, details: { name: string; description: string; folder: string }): void`.

- [ ] Failing browser tests (spec's list; focus 2, 4). Run red.
- [ ] Implement store, form, lists by folder, tiles on the shelf.
- [ ] `npm run typecheck`, `npm test`, `npm run test:e2e`; fix the existing tests that press "Rename" or read the shelf's rows.
- [ ] Changelog and `CLAUDE.md`; commit `Playlists: a description, a folder and a cover for each`.
