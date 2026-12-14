# Apple Music playlist sync

This design covers two repositories: Taiko (this one) and Ringobushi (`brianhvo02/ringobushi`). The Taiko work comes first. A copy of this document goes into Ringobushi's `docs/superpowers/specs/` when that work starts.

## Why

The owner keeps playlists in Apple Music and listens to the same songs from the NAS in Taiko. They want an Apple Music playlist to be a Taiko playlist too, and to stay the same playlist: a song added or removed on either side, or an order changed on either side, shows up on the other.

## Goals

- The owner links an Apple Music playlist on Ringobushi's page. A Taiko playlist of the same name appears, made of the NAS's copies of its songs.
- Later changes on either side are merged, about every 15 minutes and when the owner presses "Sync now":
  - a song added on either side is added on the other;
  - a song removed on either side is removed on the other;
  - the order follows whichever side was edited last;
  - a rename follows the same way.
- A song of the Apple playlist that isn't on the NAS stays in the Apple playlist, and Taiko says it is missing. It joins the Taiko playlist by itself once the NAS has it.
- Taiko's own extras on a linked playlist (transitions, who it is shared with, keeping it on a device) are untouched by a sync.

## Non-goals

- Other users' playlists. Ringobushi holds one Apple account's tokens, the owner's.
- Linking every Apple playlist. The owner chooses each one.
- Linking a playlist that began in Taiko, or joining an existing Taiko playlist to an existing Apple one. A link always starts from an Apple playlist and makes a new Taiko playlist. (Later work, if wanted.)
- Sending NAS songs that aren't in Apple's catalog to Apple. They stay in the Taiko playlist only.
- Sending transitions or sharing to Apple. Apple has nowhere to keep them.
- Favourites, history and play counts.
- Fetching music. The sync never queues a download; Ringobushi's rule that the album is the unit stands. The owner adds a missing song's album as they add any album.

## Anti-goals

- **A failed or partial read is never read as "everything was removed".** Any request that fails stops that playlist's sync for this round, with nothing written.
- **The sync never deletes a whole playlist** on either side. Deleting a linked playlist on one side ends the link and leaves the other side's playlist as it is.
- **No large silent loss.** A merge that would remove more than 20 songs and more than half of a playlist from either side is held, and Ringobushi's page asks the owner to confirm it.
- Taiko's server never contacts Apple and never holds Apple tokens.

## Constraints

- Taiko: the server has no runtime dependencies and writes only `DATA_DIR`. `src/shared/` touches neither the DOM nor Node. Tag names are agreed with Ringobushi; this design adds a tag Taiko reads (`ISRC`, which Ringobushi already writes) and changes none.
- Ringobushi: every Apple request goes through the one paced lane, one at a time. Tokens, real names and titles never go into either repository; fixtures use made-up ones.
- Ringobushi's `CLAUDE.md` rules need two additions, which the owner agreed to by choosing this design: it may change the owner's playlists in Taiko through Taiko's API, and it may change the Apple playlists the owner linked. It changes nothing else in the Apple account, apart from the library side effect of adding a song to a playlist (see Matching).
- Removing a song from an Apple playlist, reordering one and renaming one are not in Apple's documented API. The web player at music.apple.com does all three through the same host Ringobushi already calls (`amp-api.music.apple.com`). These requests have to be captured before they are built (see Phases), and Apple can change them without notice.

## Approaches

- **A. Ringobushi pairs with Taiko as one of the owner's devices (chosen).** It reads and writes the owner's playlists through `GET`/`PUT playlists`, does the merge, and talks to Apple. Taiko only stores a link on the playlist. Changes reach the owner's other devices the way any device's change does.
- **B. The two servers swap files on the NAS (rejected).** No network between them, like `.ringobushi/replaced.jsonl`. But Taiko's server would do half the merge and write its playlists outside the versioned path its devices use.
- **C. Taiko's server calls Apple with Ringobushi's tokens (rejected).** It breaks the rule that Taiko uses Apple for names, art and ids only, and puts the tokens in a second place.

The owner picked A.

## Decided with the owner

- Two-way, as far as Apple allows; the Apple-ward part rides on undocumented requests and may break.
- When both sides changed between syncs the changes are merged, never refused: adds from both, removals from both, order from the side edited last. The owner accepts an occasional surprise over a failed sync.
- Only the owner's playlists; the owner chooses which; every 15 minutes or so and on a button; a song not on the NAS stays in Apple and shows as missing in Taiko.

## Design: Taiko

### ISRC

- `tags.ts`: read `ISRC` (FLAC) and `TSRC` (ID3) into `isrc`, upper-cased with hyphens removed; kept only when it looks like one (`^[A-Z]{2}[A-Z0-9]{3}\d{7}$`).
- `NasTrack.isrc?: string`, carried by `otherNames` in `server/src/library.ts` and by `toSavedTrack` in `shared/playlists.ts`.

### Looking songs up

`POST library/lookup`, paired:

```ts
interface LookupRequest { appleSongIds?: string[]; isrcs?: string[] }   // at most 5,000 of each
interface LookupResponse { tracks: NasTrack[] }
```

It answers every song in the scanned roots whose `appleSongId` or `isrc` was asked for, in library order, each as `browse` would list it. The caller groups them. With the library off the answer is empty, like `library/search`. `Library` builds the two indexes when a scan finishes.

### What a playlist gains

```ts
interface AppleLink {
  /** The Apple Music library playlist this one follows (`p.…`). */
  id: string;
  /** A number Ringobushi raises each time it writes this playlist's songs, name or the fields below. */
  rev: number;
  /** Songs of the Apple playlist that aren't on the NAS, in the playlist's order. At most 500 are listed. */
  missing: { title: string; artist: string }[];
  /** How many are missing in all. */
  missingCount: number;
  /** Set when the last sync couldn't finish or is held; a sentence the player shows as it is. */
  problem?: string;
  /** Only ever sent: the companion's word that the link is over. */
  ended?: true;
}

interface Playlist {
  // …
  apple?: AppleLink;
  /** ISO time the server last saw this playlist's name or its list of song ids change. */
  changedAt?: string;
}
```

- `toPlaylists` and `acceptPlaylists` keep `apple` (validated, strings capped like the rest) instead of dropping it.
- `changedAt` is the server's alone. In `PUT playlists` and `PUT playlists/shared/:owner/:id` the server compares each playlist with the stored one: a new playlist, a different name or a different sequence of song ids gets the present time; otherwise the stored value is kept. What a device sends for it is ignored. This is what "edited last" is measured by on Taiko's side.
- The player carries `apple` and `changedAt` through its own edits. Only Ringobushi writes `apple`, and only when something in the playlist changed: an idle sync writes nothing, so it doesn't raise the playlists' version every 15 minutes. When Ringobushi last looked is shown on its own page, not in Taiko.
- **A device's stale copy doesn't undo a sync.** `reconcile` today replaces the NAS's copy of a playlist whole with a device's changed one. For a linked playlist that would let a phone that was offline for a week wipe out what the sync added, and the sync would then read those songs as removed in Taiko and remove them from Apple. So `reconcile` gains one rule: when a device's changed copy and the NAS's copy are both linked and their `apple.rev` differ (a sync wrote the playlist since the device last agreed), the result is the NAS's copy with the device's songs that it lacks added at the end, and the device's access and transitions (`withStaleCopy`). The device's adds survive; its removals, its order and its name from that offline time are lost, and nothing is removed from Apple or renamed there by mistake. (The controller's call. Every other case is as today.)
- **The NAS applies the same guard itself**, because a phone or an open tab can run an older player build for a while (the service worker keeps the old site), and that build has no such rule and drops `apple` when it sends a playlist. In `PUT playlists`, for a playlist whose stored copy is linked:
  - a copy carrying the link at the stored `rev` replaces it whole, except that the stored `apple` is kept (devices never change the link);
  - a copy without the link, or at a lower `rev`, is brought together with the stored one by `withStaleCopy`;
  - a copy at a higher `rev` is the companion's own write and is taken whole. The companion ends a link by sending `apple.ended: true` at a higher `rev`; the playlist is then kept without a link.
  So Ringobushi must raise `rev` on every write, and until an out-of-date player updates, its removals and reorders of a linked playlist don't stick.
- **The link is the NAS's to say.** A copy with some other link (`apple.id` differs) is stale whatever its `rev`. In the player, a changed copy takes the link of the NAS's copy, or none, so a device can't bring back a link that was ended or start one. For this to hold, Ringobushi never lets `rev` go down for a Taiko playlist, including when it links the playlist again.
- Known and accepted for now: a stale copy's songs are added back even when the sync had removed one of them since (the NAS can't tell an add from a song the device simply still has). The sync then sees it as added in Taiko and returns it to the Apple playlist. Ringobushi can prevent this in phase 2 by remembering what it removed.
- The player keeps the playlists as the NAS answered them after a push (`PlayerStore.syncPlaylists`), since the NAS may keep something other than what was sent.
- Not covered: a collaborator's change to a linked playlist that is also collaborative (`PUT playlists/shared/:owner/:id` replaces the songs whole and carries no `rev`). To settle before phase 3.
- An open tab of an older player build drops fields it doesn't know when it sends a playlist. Ringobushi keeps its own record of the links and writes `apple` again at the next sync, so a dropped label comes back.

### In the player

- A linked playlist says "Linked to Apple Music" in the playlist's heading.
- When songs are missing: "3 songs aren't on the NAS", opening to their titles and artists.
- `problem` shows as a notice (vermilion, like other notices).
- Deleting a linked playlist asks nothing extra; it ends the link (see anti-goals). No other control changes: the owner adds, removes and reorders as in any playlist.
- Copy and placement are the builder's, under the repo's copy and look rules.

### Not changed

Sharing, transitions, offline copies, `moved`, the playlist version check, and `reconcile` for playlists that aren't linked.

## Design: Ringobushi

### Reaching Taiko

- `TAIKO_URL` (the API base, ending `/api/`) is optional; without it there is no sync and the page doesn't mention it.
- Pairing: the owner makes an invite on the NAS (`invite --user owner`) and types the code into Ringobushi's page. Ringobushi sends `POST pair` with the device name "Ringobushi" and keeps the token in its `DATA_DIR`. A 401 later means it was unpaired; the page asks for a new code.
- Ringobushi holds its own copy of the few contract types it uses (`Playlist`, `SavedTrack`, `NasTrack`, the lookup). The two repositories share no code.

### Reading Apple

New methods on `Apple`, all through the lane:

- `libraryPlaylists()`: `/v1/me/library/playlists`, paged; id, name, whether it can be edited (`canEdit`), and its last-modified time if Apple gives one.
- `playlistTracks(id)`: `/v1/me/library/playlists/{id}/tracks?include=catalog`, paged; for each song its library id, catalog id, ISRC (from the catalog song), title, artist, album and length.
- The lane gains the write methods the Apple-ward part needs (see Phases).

A scheduled sync runs at background priority under the daily cap; "Sync now" runs like an owner's action. An idle round costs one Apple request (the playlist list) and one Taiko request (`GET playlists`): a playlist's songs are read only when its Apple modified time or its Taiko `changedAt` moved, or when something is still waiting to be written. If Apple's list carries no modified time, the songs are read every round and the builder widens the interval to keep within the cap.

### Matching a song to the NAS

For each Apple song, in this order, through `POST library/lookup` (one call per sync for all songs):

1. a NAS song whose `appleSongId` is the catalog id;
2. a NAS song with the same ISRC; when several fit, the one whose album name is Apple's, else the first;
3. only for a song with neither id (an upload): `library/search` on title and artist, taken only when exactly one result has the same title and artist (NFKC, case-folded) and a length within 2 seconds.

A choice once made is kept in the sync's state, so a playlist doesn't shuffle between two copies of a song. No match: the song is missing.

A Taiko song added by the owner maps the other way: its `appleSongId`; else its ISRC, through a new catalog lookup of songs by ISRC (`apple.ts` has one that answers albums; this one answers songs). When an ISRC names several catalog songs, the one whose album name is the NAS song's album tag (Japanese or English) is used, else the first. With neither, it is a Taiko-only song.

Adding a song to an Apple playlist can also add it to the Apple library, depending on the account's own "Add playlist songs" setting, exactly as adding it in the Music app would. That is accepted, and is the one way the sync touches the account outside the linked playlists.

**One NAS song, once.** A Taiko playlist can't hold a song twice (`addToPlaylist` skips it, and transitions are named by pairs of song ids), so the sync never writes one twice. When several Apple entries match the same NAS song (a single and its album version, or a song Apple lists twice), Taiko holds it once, at the place of the first. The others are not "removed by Taiko". Removing the song in Taiko removes every Apple entry that matched it.

### State

`DATA_DIR/playlist-sync.json`: for each link, the Apple playlist id, the Taiko playlist id, and three lists of entries:

- `merged`: the playlist as the two sides agree it is;
- `appleSeen`: the Apple playlist as last read or written;
- `taikoSeen`: the Taiko playlist as last read or written.

An entry is one place in the Apple playlist, or one Taiko-only song: its catalog id, library id, ISRC, the Taiko song id it matched (or none), and its title and artist. Apple entries for the same song (a song listed twice there) are told apart by which occurrence they are.

### A sync of one playlist

1. Read both sides. If either read fails, stop (anti-goal).
2. For Taiko song ids in `taikoSeen` that are gone from the Taiko playlist, ask `POST moved`. A song that moved is the same entry under its new id, not a removal.
3. Apple's changes are the difference between Apple now and `appleSeen`; Taiko's are the difference between Taiko now and `taikoSeen`. Each is a set of adds, removals and, if the order of the songs both lists share changed, a reorder.
   - A missing song is not in the Taiko playlist and that is never a removal by Taiko.
   - A Taiko-only song is not in the Apple playlist and that is never a removal by Apple.
4. Apply both to `merged`. Adds go where their side put them (after the song they follow there). A removal on either side removes. If one side reordered, its order is used; if both did, the side edited later (Apple's modified time against Taiko's `changedAt`; if Apple gives no modified time, the time Ringobushi first saw Apple's change, which can be up to one interval late); songs the winning side doesn't hold keep their place after the song they followed. A rename follows the same later-wins rule.
5. Match again: a missing song the NAS now has joins the Taiko list at its place.
6. Hold instead of writing when the large-loss rule trips.
7. Write Taiko: `GET playlists`, replace only this playlist's `name`, `tracks` and `apple`, leave everything else of it and every other playlist as read, `PUT` with the version; on 409 read again and redo, three times at most.
8. Write Apple what `merged` has that `appleSeen` lacks, as far as the phase allows.
9. Save the state: each side's seen list is what was read, changed by what was really written to it. A change that couldn't be written stays a difference between `merged` and that side's seen list, and is tried again next round.

### Linking and unlinking

- Ringobushi's page lists the Apple playlists with a "Link" button each. Linking makes a new Taiko playlist with the Apple name; the first sync fills it in Apple's order.
- A playlist Apple says can't be edited (one made by Apple or by someone else) can be linked; it is followed one way. Changes the owner makes to its Taiko copy stay in Taiko, and the page says so.
- For each link the page shows when it last synced, how many songs are missing and which, anything held or waiting to be written, and "Sync now" and "Unlink". Unlinking ends the link on the Taiko playlist (`apple.ended` at a higher `rev`) and leaves both playlists.
- A linked playlist that is gone from Taiko, or gone from Apple, ends its link the same way.

## Phases

1. **Taiko**: ISRC, `library/lookup`, `apple` and `changedAt` on a playlist, the label. Useful alone to nothing, harmless alone.
2. **Ringobushi, reading**: pairing, the Apple readers, matching, state, the merge, writing to Taiko, the page. Apple-ward writes are limited to the documented one, adding songs (`POST /v1/me/library/playlists/{id}/tracks`); removals, reorders and renames made in Taiko apply in Taiko and wait for phase 3. The page lists what is waiting.
3. **Ringobushi, writing back**: with the owner, capture what music.apple.com sends when a song is removed from a test playlist, when one is reordered and when it is renamed (method, path, body, with made-up fixtures written from them). Build those through the lane, then let the waiting changes go.

## Testing

- Taiko: unit tests for the ISRC tag, `reconcile` with a stale linked copy, the lookup route (both keys, limits, library off), `changedAt` stamping (changed, unchanged, a device's own value ignored, a collaborator's change) and `apple` surviving `acceptPlaylists`; a browser test that a linked playlist shows its label and its missing songs.
- Ringobushi: the merge is a pure function over three lists and gets the bulk of the tests: each kind of change on each side, both at once, the missing-song and Taiko-only rules, two Apple entries on one NAS song, a moved song, the large-loss hold, a 409 from Taiko, a failed read writing nothing. The Apple readers are tested against made-up fixtures like `library-albums`.

## Left to the builder

- Names of files, functions and routes inside Ringobushi, and how its page is laid out.
- The exact shape of the state file and of the merge's inputs and outputs.
- Where the label sits in Taiko's playlist heading and its wording.
- How the scheduler is driven, and the interval if the cap needs it wider.
