# Apple Music playlist sync, phase 1 (Taiko) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give Taiko what a companion (Ringobushi) needs to keep a Taiko playlist in step with an Apple Music playlist: an ISRC on each song, a lookup of songs by Apple id or ISRC, a link and a change time stored on a playlist, a rule that stops a stale device undoing a sync, and a label in the player.

**Architecture:** Taiko never contacts Apple or Ringobushi. Ringobushi will pair as one of the owner's devices and use `GET`/`PUT playlists` plus the new `POST library/lookup`. Everything here is inert on a NAS with no Ringobushi: no playlist carries a link, so no rule or label applies.

**Tech Stack:** TypeScript (strict), React, a dependency-free Node server, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-14-apple-music-playlist-sync-design.md` (sections "Design: Taiko" and "Phases", phase 1). Read it with this plan.

## Global Constraints

- Work on a branch named `apple-playlist-sync`; a push to `main` deploys the player.
- The server has no runtime dependencies and writes only `DATA_DIR`.
- `src/shared/` touches neither the DOM nor Node.
- TypeScript is strict with `noUnusedLocals`, `noUnusedParameters` and `verbatimModuleSyntax` (`import type`). Relative imports have no file extension.
- Real artists, titles and lyrics never go into the repo: tests use made-up names.
- UI copy is plain and in sentence case. Vermilion is for notices only.
- Existing tag reading doesn't change; `ISRC` is added beside it.
- Commit messages follow the repo's style (`Apple Music sync: <what>`), ending with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- Each task ends with `npm run typecheck` clean as well as its own tests.

## Review Focus

1. A device sends a playlist with a malformed `apple` or its own `changedAt`: the playlist is still accepted; the bad `apple` is dropped and the device's `changedAt` ignored. (Tasks 3, 4)
2. An `ISRC` tag with hyphens, lower case, or nonsense: normalised, or absent, never passed through raw. (Task 1)
3. A lookup with repeated keys, with a song that fits both an Apple id and an ISRC asked for, or with neither list: each song at most once; an empty answer, not an error. (Task 2)
4. A `playlists.json` written before this change, and a linked playlist sent back by an older player build without its `apple`: both read and store without error; `changedAt` stays the server's. (Tasks 3, 4)
5. A linked playlist with `missingCount` larger than the listed `missing`, with a `problem` and nothing missing, or with nothing missing at all: the label shows what there is and no empty list. (Task 6)

---

### Task 1: Read the ISRC tag

**Files:**
- Modify: `src/shared/tags.ts` (the `Tags` interface, `Field`, `VORBIS_FIELDS`, `ID3_FIELDS`, wherever `set` stores a field)
- Modify: `src/shared/api.ts` (`NasTrack`)
- Modify: `src/shared/playlists.ts` (`toSavedTrack`'s key list)
- Modify: `server/src/library.ts` (`otherNames`'s key list)
- Test: `src/shared/tags.test.ts`, `src/shared/playlists.test.ts`, `server/src/library.test.ts`

**Interfaces:**
- Produces: `Tags.isrc?: string`, `NasTrack.isrc?: string`, `SavedTrack.isrc?: string`: twelve characters, upper case, no hyphens, matching `/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/`; absent otherwise.

- [ ] **Step 1: Failing tests.** In `tags.test.ts`, following the existing FLAC and ID3 cases:
  - a FLAC with `ISRC=jp-ab1-26-00001` reads `isrc: 'JPAB12600001'`;
  - an ID3 tag with a `TSRC` frame `JPAB12600001` reads the same;
  - `ISRC=unknown` and `ISRC=` read no `isrc` key at all.
  In `playlists.test.ts`: `toSavedTrack` keeps `isrc`. In `library.test.ts`: a scanned song with the tag lists `isrc`.
- [ ] **Step 2:** Run `npx vitest run src/shared/tags.test.ts src/shared/playlists.test.ts server/src/library.test.ts`; the new cases fail.
- [ ] **Step 3: Implement.** Add `ISRC: 'isrc'` to `VORBIS_FIELDS` and `TSRC: 'isrc'` to `ID3_FIELDS`; normalise and validate where a field is stored, so both formats share it. Add `isrc` to the two key lists and to `NasTrack` (document it beside `appleSongId`).
- [ ] **Step 4:** Run the same tests and `npm run typecheck`; all pass.
- [ ] **Step 5:** Commit: `Apple Music sync: read a song's ISRC`.

### Task 2: `POST library/lookup`

**Files:**
- Modify: `src/shared/api.ts` (the route list in the header comment; new types)
- Modify: `server/src/library.ts` (`Library`: two indexes, built where `searchable` is built; `lookup`)
- Modify: `server/src/app.ts` (the route, beside `library/search`)
- Test: `server/src/library.test.ts`, `server/src/library-routes.test.ts`

**Interfaces:**
- Consumes: `NasTrack.isrc` (Task 1).
- Produces, in `api.ts`:

```ts
/** At most this many Apple song ids, and this many ISRCs, in one lookup. */
export const MAX_LOOKUP_KEYS = 5000;
export interface LookupRequest { appleSongIds?: string[]; isrcs?: string[] }
/** Every scanned song with one of the ids or ISRCs asked for, in the library's order, each once. */
export interface LookupResponse { tracks: NasTrack[] }
```

- `Library.lookup(appleSongIds: readonly string[], isrcs: readonly string[]): NasTrack[]`.

- [ ] **Step 1: Failing tests.**
  - `library.test.ts`: with three scanned songs (A: Apple id `101`; B: ISRC `JPAB12600002`; C: both `103` and `JPAB12600003`), `lookup(['101', '103', '103'], ['JPAB12600003', 'jp-ab1-26-00002'])` answers A, B, C in library order, C once; `lookup([], [])` answers `[]`; two songs sharing an ISRC are both answered.
  - `library-routes.test.ts`: `POST library/lookup` with `{ appleSongIds: ['101'] }` answers 200 with that song as `browse` lists it (its `lyrics` list present); `{}` answers `{ tracks: [] }`; the server with the library off answers `{ tracks: [] }`; 5,001 ids, a non-array, or a non-string element answer 400 `bad-request`; no token answers 401; `GET` answers 405. Add the route to the file's existing lists of routes that need a device and of malformed paths.
- [ ] **Step 2:** Run both files; the new cases fail.
- [ ] **Step 3: Implement.** ISRCs asked for are normalised like Task 1's (upper case, hyphens removed) before the index is read. The route reads its body as the `moved` route does, refuses a key longer than 64 characters, and passes the result through `withLinks` like `library/search`.
- [ ] **Step 4:** Run both files and `npm run typecheck`; all pass.
- [ ] **Step 5:** Commit: `Apple Music sync: look songs up by Apple id or ISRC`.

### Task 3: The link and the change time on a playlist

**Files:**
- Modify: `src/shared/playlists.ts`
- Test: `src/shared/playlists.test.ts`

**Interfaces:**
- Produces:

```ts
export const MAX_MISSING_LISTED = 500;
export interface AppleLink {
  id: string;            // the Apple Music library playlist; 1–200 characters
  rev: number;           // a safe integer >= 0, raised by the companion at each write
  missing: { title: string; artist: string }[];   // at most MAX_MISSING_LISTED; each string cut to 300 characters
  missingCount: number;  // a safe integer >= missing.length
  problem?: string;      // cut to 300 characters; left out when empty
}
export interface Playlist { /* as now, plus */ apple?: AppleLink; changedAt?: string }
export function toAppleLink(value: unknown): AppleLink | null;
```

- `toPlaylists` keeps `apple` when `toAppleLink` gives one and `changedAt` when it is a string `Date.parse` can read; `acceptPlaylists` therefore keeps both.
- The doc comments on `AppleLink` and its fields carry the spec's wording (what each is, and that only the companion writes it).

- [ ] **Step 1: Failing tests.**
  - `toAppleLink`: a full link round-trips; no `id`, an empty `id`, or a `rev` of `-1`, `1.5` or `'2'` gives `null`; 600 missing entries are cut to 500; an entry without a string `title` is left out; a `missingCount` smaller than the list, or not a number, becomes the list's length; an empty `problem` is left out.
  - `toPlaylists`: keeps a valid `apple` and `changedAt: '2026-12-14T03:00:00.000Z'`; drops `apple: { id: 5 }` and `changedAt: 'soon'` while keeping the playlist.
  - `acceptPlaylists`: a playlist with a malformed `apple` is accepted without it (Review Focus 1); a playlist stored before this change (no new fields) is unchanged (Review Focus 4).
- [ ] **Step 2:** Run `npx vitest run src/shared/playlists.test.ts`; the new cases fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the file and `npm run typecheck`; all pass. (`store.ts` edits playlists by spreading them, so both fields already ride through the player's own changes; nothing to do there.)
- [ ] **Step 5:** Commit: `Apple Music sync: a playlist can carry its Apple Music link`.

### Task 4: The server stamps `changedAt`

**Files:**
- Modify: `server/src/playlists.ts` (`PlaylistStore`)
- Create: `server/src/playlists.test.ts`
- Test also: `server/src/app.test.ts` (one case through the route)

**Interfaces:**
- Consumes: `Playlist.changedAt` (Task 3).
- Produces: `new PlaylistStore(dataDir: string, now: () => Date = () => new Date())`. `replace` and `replaceTracks` set each playlist's `changedAt`:
  - a playlist not stored before, or whose `name` or sequence of track ids differs from the stored one: `now().toISOString()`;
  - otherwise the stored value (or none, when the stored one has none);
  - the value a device sent is never used.

- [ ] **Step 1: Failing tests** in `server/src/playlists.test.ts`, with a temp dir and a clock the test moves:
  - a new playlist is stamped with the clock's time;
  - sent again unchanged at a later time, it keeps the first stamp;
  - a rename, an added song, a removed song and a reorder each restamp;
  - a change to `access`, `transitions` or `apple` alone does not;
  - a device's own `changedAt: '2001-01-01T00:00:00.000Z'` is ignored, for a new playlist and for an unchanged one (Review Focus 1);
  - a playlist stored without `changedAt` and sent unchanged stays without one (Review Focus 4);
  - `replaceTracks` stamps the playlist when a collaborator changes its songs.
  In `app.test.ts`: `PUT playlists` answers the playlist with a `changedAt` the test didn't send.
- [ ] **Step 2:** Run `npx vitest run server/src/playlists.test.ts server/src/app.test.ts`; the new cases fail.
- [ ] **Step 3: Implement.** Update the file's header comment with one sentence on the stamp.
- [ ] **Step 4:** Run both files and `npm run typecheck`; all pass, including the existing playlist cases in `app.test.ts` (adjust their expectations only where they compare a whole stored playlist, which now gains `changedAt`).
- [ ] **Step 5:** Commit: `Apple Music sync: the NAS notes when a playlist's songs or name last changed`.

### Task 5: A stale device doesn't undo a sync

**Files:**
- Modify: `src/shared/playlists.ts` (`reconcile` and its doc comment)
- Test: `src/shared/playlists.test.ts`

**Interfaces:**
- Consumes: `Playlist.apple.rev` (Task 3).
- Produces: `reconcile`, same signature. One new case, inside the loop over the NAS's playlists: when this device's changed copy and the NAS's copy both have `apple` and their `apple.rev` differ, the result for that playlist is
  - `tracks`: the NAS's, then the device's songs whose id the NAS's copy lacks, in the device's order;
  - `name`, `access` and `transitions`: the device's (through `withoutLostTransitions`);
  - `apple` and `changedAt`: the NAS's;
  - and `push` is true.
  Every other case is exactly as now, including a linked playlist the device deleted (it stays deleted) and one whose `rev` are equal (the device's copy replaces the NAS's whole).

> **Changed during the build** (see the spec's "The NAS applies the same guard itself"): the merge is one shared function, `withStaleCopy(nas, device)`, used by `reconcile` and by `PlaylistStore.replace` (`server/src/playlists.ts`, tested in `server/src/playlists.test.ts`); the merged playlist takes the NAS's name, not the device's; `AppleLink` gains `ended?: true`.

- [ ] **Step 1: Failing tests.** With the NAS holding a linked playlist at `rev: 4` with songs `a, b, c`:
  - the device's dirty copy at `rev: 3` with songs `c, a, x` gives `a, b, c, x`, the NAS's `apple`, the device's name, and `push: true`;
  - the device's transition `c>a` is kept and its transition `a>gone` is dropped;
  - the same dirty copy at `rev: 4` replaces the NAS's whole (today's behaviour);
  - a dirty copy with no `apple` against a linked NAS copy, and a linked dirty copy against an unlinked NAS copy, each replace whole (today's behaviour);
  - the playlist listed in `sync.deleted` is left out.
- [ ] **Step 2:** Run `npx vitest run src/shared/playlists.test.ts`; the first two fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the file and `npm run typecheck`; all pass.
- [ ] **Step 5:** Commit: `Apple Music sync: a device's stale copy of a linked playlist adds to it instead of replacing it`.

### Task 6: The label in the player, and the notes

**Files:**
- Modify: `src/ui/SongsPanel.tsx` (`PlaylistView`, under the playlist's name)
- Modify: `src/ui/styles.css` (only if an existing class doesn't fit)
- Modify: `tests/e2e/helpers.ts` (a helper beside `clearSharedPlaylists`)
- Modify: `CLAUDE.md` (architecture notes)
- Test: `tests/e2e/state.spec.ts`

**Interfaces:**
- Consumes: `Playlist.apple` (Task 3).
- Produces: `seedPlaylists(playlists: Playlist[]): void` in `helpers.ts`, which writes `playlists.json` in the test NAS's data folder in the store's format (`{ format: 2, users: { <the user the test device pairs as>: { version: 1, playlists } } }`).

Exact copy:
- `Linked to Apple Music.`
- `1 song isn't on the NAS` / `{n} songs aren't on the NAS`, a control that opens the list; each line `{title}, {artist}` (the title alone when there is no artist); when `missingCount` is more than the list, a last line `and {n} more`.
- `problem` is shown as it is, as a notice.

- [ ] **Step 1: Failing browser test** in `state.spec.ts`, "a playlist linked to Apple Music says so and lists the songs the NAS lacks": seed one playlist with a fixture song and `apple: { id: 'p.test', rev: 1, missing: [{ title: 'Paper Lanterns', artist: 'The Made-Up Band' }, { title: 'Low Tide', artist: '' }], missingCount: 3 }`; pair, open Playlists, open it. Expect the text `Linked to Apple Music.`; expect `3 songs aren't on the NAS`; after opening it, `Paper Lanterns, The Made-Up Band`, `Low Tide` and `and 1 more`. A second seeded playlist without `apple` shows none of this. A third with `apple: { id: 'p.other', rev: 1, missing: [], missingCount: 0, problem: 'Apple Music could not be reached.' }` shows the label and the problem and no missing-songs control (Review Focus 5).
- [ ] **Step 2:** Run `npx playwright test tests/e2e/state.spec.ts --project=chromium`; the new test fails.
- [ ] **Step 3: Implement** the heading lines, following the classes the panel already uses for a playlist's secondary text (`.whose`) and for notices; the opening control is a native `<details>` or the panel's existing disclosure, whichever matches what is there. Deleting, renaming and every other control are unchanged.
- [ ] **Step 4:** In `CLAUDE.md`: add `isrc` to the `tags.ts` sentence; to the `src/shared/playlists.ts` paragraph add the link (`apple`, written only by a paired companion such as Ringobushi), `changedAt` (the server's stamp) and the stale-copy rule; add `POST library/lookup` to the `library.ts` entry. Add the route's line to the list at the top of `api.ts` if Task 2 hasn't.
- [ ] **Step 5:** Run `npm test`, `npm run typecheck` and `npm run test:e2e`; all pass.
- [ ] **Step 6:** Commit: `Apple Music sync: a linked playlist says so and lists the songs the NAS lacks`.
