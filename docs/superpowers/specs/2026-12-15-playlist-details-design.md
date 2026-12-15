# Playlists: a description, a folder and a cover

## Why

Round 4 of four (see `2026-12-14-lyrics-voices-share-design.md`). After Spotify and Apple Music, the owner asked for playlists to have descriptions, folders and covers. As agreed at the start: a description, one level of folder (a name, not a tree), and a cover made from the playlist's first albums. No pictures are uploaded.

The owner asked for the work to run unattended on the designer's recommendations, so every call here is the designer's.

## Goals

- A playlist can say what it is for, in a few lines under its name, to its owner and to those it is shared with.
- Playlists can be gathered under a folder name, and are listed folder by folder.
- A playlist has a face: a mosaic of its first four albums' covers, wherever the playlist is shown large enough.
- Both new fields follow the playlist to the listener's other devices through the NAS.

## Non-goals

- No folders inside folders, no dragging, no collapsing of a folder in the list.
- No uploaded or chosen cover; no cover for a playlist whose songs' albums have none.
- Other people's shared playlists aren't filed in the listener's folders.
- The Apple Music sync (Ringobushi) doesn't carry descriptions to or from Apple.

## Anti-goals

- A writer that doesn't know the new fields must never erase them. Ringobushi and older players send whole playlists through `PUT playlists`; a description that vanished at the next sync would be worse than having none.
- A player talking to a NAS that doesn't keep the new fields must not offer them and then lose what was typed.
- Nothing about a linked (Apple Music) playlist's guard changes: `changedAt` still marks only name and song changes.

## Approaches

**Keeping the fields safe from writers that don't know them**
- **Absent means "I don't know", present means "set it" (chosen).** The NAS keeps a stored description or folder when a sent playlist has no such key, and replaces it when the key is there (an empty string clears it). New players always send the key once the listener has touched it. Old players and Ringobushi drop unknown keys, so they send none, so nothing is lost.
- **A separate route for the details (rejected).** Safe, but a second thing to sync and reconcile for two short strings.
- **Do nothing (rejected).** The first Ringobushi sync after a description is written would erase it.

**Knowing whether the NAS keeps them**
- **The NAS says so in `PlaylistsResponse` (`details: true`) (chosen).** The player offers the two fields only then (or when the NAS has no playlist routes at all and playlists live in the browser).
- **Compare version numbers (rejected).** A server build isn't always from a tagged version.

**The cover**
- **Worked out in the player from the songs (chosen).** A song's album is its folder; the library already has each album's cover address. Nothing is stored, so it is always current.
- **Made and stored by the NAS (rejected).** Image work in a server with no dependencies, and a file to keep in step.

## Design

### The stored shape (`src/shared/playlists.ts`)

- `Playlist.description?: string` (at most `MAX_PLAYLIST_DESCRIPTION = 300` characters, line breaks allowed) and `Playlist.folder?: string` (at most `MAX_PLAYLIST_NAME` = 80).
- `toPlaylists` keeps either when it is a string, including the empty string (which means "cleared", and matters only on its way to the NAS). `acceptPlaylists` refuses a set with one too long.
- `withStaleCopy(nas, device)`: the device's description and folder win when the device's copy has the key; else the NAS's.
- `reconcile` needs no change: a playlist changed here replaces the NAS's whole, one unchanged here is the NAS's.

### The NAS (`server/src/playlists.ts`, `server/src/app.ts`)

- `PlaylistStore.replace`: before the existing guard and stamp, a sent playlist without a `description` (or `folder`) key takes the stored one's. After them, empty strings are dropped, so what is stored and returned never holds an empty one.
- `changedAt` is untouched by these fields.
- `GET` and `PUT playlists` answer with `details: true`.
- `GET playlists/shared` and the collaborative `PUT` leave the owner's `folder` out: it is the owner's filing, not the reader's.

### The player

- **Store.** `Snapshot.playlistDetails: boolean`: true once a sync has shown the NAS keeps the fields, or that it has no playlist routes. `store.setPlaylistDetails(id, { name, description, folder })` cleans each (trimmed; the name as `renamePlaylist` cleans it) and writes all three, always with the keys present.
- **A playlist's cover (`src/library/playlist-cover.ts`, pure and tested).** `playlistCovers(tracks, albums): string[]`: the cover addresses of the first four different albums among the songs, in order, skipping albums without a cover; four when there are four, else the first one alone, else none.
- **`PlaylistCover` (`src/ui/rows.tsx`).** Four pictures in a square, or one, or the blank tile the library uses (the first character of the name).
- **The open playlist (`SongsPanel.tsx`).** Its cover beside the name; the description under the name (line breaks kept); "Edit details" in place of "Rename" when `playlistDetails`, opening a form with Name, Description (a text area, 300) and Folder (a text field offering the folders already in use). With an older NAS the button stays "Rename" and the form is the name alone. Someone else's shared playlist shows its cover and description.
- **The lists.** In the Songs panel and on the library's Playlists shelf, the listener's playlists with no folder come first, then each folder under its name as a heading, folders in alphabetical order. The shelf shows playlists as tiles with their covers (as albums are), the panel as rows as now. The search filter in the panel also matches a folder's name.

### Tests

- `src/shared/playlists.test.ts`: the two fields through `toPlaylists` and `acceptPlaylists` (kept, empty kept, too long refused, wrong type dropped), `withStaleCopy`, `reconcile` carrying them.
- `server/src/playlists.test.ts`: absent keeps, present replaces, empty clears and isn't stored, `changedAt` unmoved, a linked playlist written by a sync that doesn't know the fields keeps them; `app.test.ts`: `details: true`, the folder left out of shared playlists.
- `src/library/playlist-cover.test.ts`.
- Browser (`state.spec.ts`): details typed on one device show on a second; a folder groups the lists; the cover shows the album's picture; a NAS that doesn't say `details` (the response altered in the test) offers "Rename" only.

### Words

- Changelog, Unreleased / Added: one line; For self-hosters: the server must be updated for descriptions and folders to be offered, and Ringobushi needs no change.
- `CLAUDE.md`: the playlists paragraph gains the two fields and the absent-means-keep rule.
