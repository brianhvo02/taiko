# Borrowed lyrics, popup controls, furigana

Three separate pieces, built and tested in this order. Each one ships on its own.

## 1. Lyrics from another song

### Why

Instrumental and off-vocal versions have no lyrics, but they keep the vocal version's arrangement and timing. The owner wants such a track to show the vocal version's lyrics, so it can be sung along to (karaoke). On a device this already works: picking a lyrics file while the instrumental is open attaches it. For the NAS it needs a link that the server keeps.

### Goals

- From a NAS song's menu, a listener chooses another NAS song whose lyrics it should use, and can take that back later.
- The link belongs to the song, not the listener. Every user and device of that NAS sees it, and any paired user can set or remove it.
- Borrowed lyrics behave exactly like the song's own everywhere: the lyrics view, songs kept offline, casting, the saved session.
- Borrowed lyrics don't rename the song after the vocal version's Apple Music entry.

### Non-goals and anti-goals

- No writing to the library and no files beside the audio. The server writes only `DATA_DIR` (CLAUDE.md), and Ringobushi owns the library folders.
- No new tag agreed with Ringobushi.
- Links don't chain. If B borrows from C, and A borrows from B, A gets B's own files, not C's.
- Device files get no new feature: picking a lyrics file onto them already works.
- Failure: an instrumental shows the vocal song's Apple title, art or catalog name in place of its own.

### Approaches considered

- **A. The server combines the lyrics (chosen).** The NAS stores the links. Wherever it lists the instrumental, it lists the vocal song's lyrics files, and the lyrics route follows the link. Offline keeping, casting and lyrics loading need no changes. Cost: the server reads one extra folder for each linked song it lists.
- **B. The server only stores links, and the player follows them.** This keeps the server simpler. But offline keeping, casting and the saved session would each need to know about links. Rejected: too many places to get wrong.
- **C. A sidecar file in the album folder.** Ruled out: the server never writes to the library.

### Design

**Storage.** `server/src/lyric-links.ts` keeps `DATA_DIR/lyric-links.json`: `{ links: { [trackId]: { from: trackId, setAt: ISO date, by: userId } } }`. It is written with `writeJsonAtomic` and read with `readJsonFile`, like `playlists.ts` and `listening.ts`.

**Contract (`src/shared/api.ts`, changed first):**
- `PUT tracks/:id/lyrics-from` takes `{ from: string }` and answers with the updated `NasTrack` of `:id`. It returns 404 when either track doesn't resolve, and 400 when `from` is `:id` itself.
- `DELETE tracks/:id/lyrics-from` answers with the updated `NasTrack` of `:id`.
- `NasTrack.lyricsFrom?: { id: string; title: string; artist: string }` is present when the song borrows. The player uses it for the menu label ("Lyrics from <title>") and for "Stop using borrowed lyrics".
- `NasLyricsFile.borrowed?: true` is set on files that come from the linked song.

**Listing.** `browse` (app.ts), `library/search` and the `PUT`/`DELETE` answers all pass their tracks through one function. For each linked track, that function replaces `lyrics` with the source's own lyrics files, each with `borrowed: true`, and adds `lyricsFrom`. While the link exists, it replaces the song's own lyrics: the listener chose it. The source is read with `paths.resolveTrack` and `paths.lyricsOf`, and its title and artist come from the tag cache. When the source no longer resolves, the track is listed with its own lyrics and no `lyricsFrom`, and the link stays stored.

**Serving.** `GET tracks/:id/lyrics/:index` serves the source's files when `:id` is linked and its source resolves. The index points into the same list the listing gave.

**Moved albums.** When an id (the instrumental's or the source's) doesn't resolve, the server asks `moved.ts` where the song went and uses the new id. It re-keys the stored link on the next write.

**Player.**
- `src/nas/client.ts`: `setLyricsFrom(pairing, id, from)` and `clearLyricsFrom(pairing, id)`.
- `PlayerStore.setLyricsFrom(track, from | null)` calls one of those and swaps the answered `NasTrack` into every list holding that track. If the track is open, it reloads its lyrics. A 404 from an older server shows "This NAS needs an update to borrow lyrics."
- In `loadLyrics`, when every lyrics file came in `borrowed`, the lyrics' `catalogId` is ignored. The track's own `appleSongId` tag still applies.
- The song menu (`rows.tsx`) gets "Use lyrics from…" for a NAS song. Once the song borrows, it also gets "Stop using borrowed lyrics".
- The new `ui/LyricsFromDialog.tsx` lists the other songs in the same folder first (the folder is already known from `browse`), then a search box over `library/search`. Picking a song sets the link and closes the dialog.
- Offline: an album kept on the device stores whatever lyrics its tracks listed, so borrowed lyrics are kept too. Each kept lyrics file (`OfflineTrack.lyrics` in `offline.ts`) also stores `borrowed`, because `loadLyrics` reads kept copies before the NAS list and must still ignore their catalog id. Copies kept before this change have no marker and stay as they are. A link changed later reaches the kept copy only when the album is kept again. That's accepted. *(Builder-check call.)*
- Older servers: on the new routes, an unknown track answers `404 unknown-track`. A bare `404 not-found` means the server doesn't have the routes, and only that shows the update message. *(Builder-check call.)*

**Tests.** Server: set, list, serve, clear, refuse a self-link, refuse an unknown id, fall back when the source is gone, and follow a moved source. Player: the catalog id is ignored for borrowed lyrics. One browser test: choose the lyrics in the dialog, and they show.

## 2. Controls in the floating lyrics window

### Why

The floating window (`ui/FloatingLyrics.tsx`, Document Picture-in-Picture) stays on top of other apps. Without controls, the listener has to return to Taiko's tab to pause or skip.

### Design

- Under the title and artist: Previous, Play/Pause, Next, a thin seek bar, and the volume (a mute button and a slider, shown only when `snap.canSetVolume`, as in the transport bar).
- They use the same store calls as `TransportBar.tsx`: `toggle`, the next and previous calls, `seek`, `setVolume` and `toggleMute`. Pull the seek bar and volume out of `TransportBar.tsx` into components both places use, rather than copying them. The seek bar's frame loop runs on the floating window's `requestAnimationFrame`, as `LyricsView` does, because the page's own frames stop while its tab is hidden.
- Play is the drumhead, as everywhere else (CLAUDE.md, look). The controls stay compact, so the lyrics keep most of the 420×520 window.
- Keyboard: space toggles play inside the window. That's the builder's call if it clashes with scrolling the lyrics.

**Tests.** A browser test that opens the window can't run where Document Picture-in-Picture is missing (Firefox). Test the extracted controls through the transport bar, and add one Chromium test that opens the window if Playwright's Chromium allows it. Otherwise skip it there and say so.

## 3. Furigana

### Why

The owner wants readings above kanji in Japanese lyrics, from the romanization the lyrics already carry. Taiko never fetches lyrics or readings, and no dictionary is added.

### Goals and anti-goals

- Furigana show only over kanji, only where the romanization lets the reading be worked out with certainty.
- Failure: a wrong reading. When in doubt, a word gets no furigana.

### Design

**Setting.** A new "Furigana" switch sits beside "Romanization" in the options (`TransportBar.tsx`). It is its own setting (`showFurigana` in `persist.ts`, default off) and independent of the romanization line. The page and the floating window add a `no-furigana` class the same way they do `no-roman`. Ruby is always built and the class hides it, so switching needs no rebuild.

**Pairing words.** Each original word is paired with the romanized word that has the same begin and end time. That is how Apple writes them (see `lyrics.test.ts`). When the times don't pair one to one, as in line-timed romanization, the whole line's romanization is tried against the whole line. Anything still unpaired gets no furigana.

**Reading (`src/lyrics/furigana.ts`, pure, unit-tested).**
1. Turn the romaji into hiragana. Use Hepburn as Apple writes it: long vowels as `ou`/`oo`/`ō`/`ô`, doubled consonants into っ, `n'` and `n` before a consonant into ん.
2. Split the surface word into runs of kanji (including 々) and runs of anything else.
3. Match the non-kanji runs in the reading, in order, with each kanji run taking one or more kana between them. Katakana in the surface is compared as hiragana. Particles written は/へ/を may appear as `wa`/`e`/`o`. Long-vowel spellings are compared loosely.
4. Return ruby only when exactly one alignment fits. Otherwise return null for the whole word.

No dictionary for now (decided with the owner). The aligner should enumerate every alignment that fits and then choose, rather than stop at the first one. That way a later tie-breaker (per-kanji readings from KANJIDIC2, with rendaku and っ variants) can rank the candidates without a rewrite. It's worth adding only if real libraries show many words without furigana.

**Showing.** In `LyricsView.tsx`'s `row`, a word with ruby is built as `<ruby>` around each kanji run with `<rt>`. The word's fill (`--p`) still sweeps the whole word, and the furigana fill with their kanji. The furigana are set small in Shippori Mincho in the hide colour, with no new colours. Line height grows only when the song has furigana and the switch is on.

**Tests.** `furigana.test.ts` covers: plain okurigana (渡る/wataru), a whole kanji word (灯籠/tourou and tōrō), particles, katakana, っ and ん, 々, an ambiguous case that returns null, and a mismatch that returns null. Use made-up lyrics (CLAUDE.md).

## Left to the builder

- Exact styling and spacing of the window's controls, and of the furigana.
- Whether the lyrics-from dialog reuses `SearchBar.tsx`.
- Romaji edge cases beyond the listed ones, as long as unsure always means no furigana.
