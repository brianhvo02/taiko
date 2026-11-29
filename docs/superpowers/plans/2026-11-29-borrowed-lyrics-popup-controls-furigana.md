# Borrowed lyrics, popup controls, furigana: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A NAS song can show another NAS song's lyrics, the floating lyrics window gets playback controls, and Japanese lyrics can show furigana worked out from their romanization.

**Architecture:** The NAS keeps lyric links in `DATA_DIR/lyric-links.json`. Wherever it lists a linked song, it lists the source's lyrics files, and its lyrics route follows the link, so the player needs little change. The window's controls are the transport bar's seek bar and volume, pulled out into shared components. Furigana come from a pure aligner in `src/lyrics/furigana.ts` and are drawn as `<ruby>` by `LyricsView`.

**Tech Stack:** Vite + React + TypeScript (strict), a dependency-free Node server, vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-29-borrowed-lyrics-popup-controls-furigana-design.md`. Read it before any task.

## Global Constraints

- The server has no runtime dependencies, never writes to the library, and writes only `DATA_DIR`. Every id from a request goes through `LibraryPaths` in `paths.ts`.
- Change `src/shared/api.ts` first when a feature crosses the boundary, and document the new routes in its header comment.
- No dictionary and no new npm dependency.
- Tests and fixtures use made-up names and lyrics only.
- TypeScript strict, `noUnusedLocals`/`noUnusedParameters`, `verbatimModuleSyntax` (`import type`), no extension on relative imports.
- UI copy is plain and in sentence case, and a button says what it does. Exact copy: "Use lyrics from…", "Stop using borrowed lyrics", "Lyrics from <title>", "This NAS needs an update to borrow lyrics.", "Furigana".
- Look: Play is the drumhead, and no new colours. Furigana are in Shippori Mincho in the hide colour.
- Anything updated each frame reads `store.position()` in a `requestAnimationFrame` loop of the window it's in, never `audio.currentTime`.
- Run `npm run typecheck` and `npm test` before every commit. Run the named Playwright spec where a task has one.

## Review Focus

1. **A source song deleted or renamed after linking.** The instrumental lists and plays with its own lyrics (or none), and `browse` doesn't fail. *(Task 2 test: "falls back when the source is gone")*
2. **A song kept offline that borrows lyrics.** It still doesn't take the vocal song's Apple name when played from the kept copy. *(Task 3 test on `catalogIdFor`, Task 3 offline step)*
3. **A word whose romaji fits two ways (好き嫌い/sukikirai).** No furigana, not a guess. *(Task 6 test)*
4. **Line-timed romanization (a single roman word for the whole line).** Furigana still appear where the whole line aligns, and nothing breaks where it doesn't. *(Task 6 `furiganaForLine` test)*
5. **Floating window opened while nothing is playing, or a song without a known length.** The controls show disabled, nothing throws, and the seek bar doesn't jump. *(Task 5 e2e step)*

---

### Task 1: Contract and the lyric-link store

**Files:**
- Modify: `src/shared/api.ts` (header route list, `NasTrack`, `NasLyricsFile`, new request type)
- Create: `server/src/lyric-links.ts`
- Test: `server/src/lyric-links.test.ts`

**Interfaces:**
- Produces, in `api.ts`:
  - `NasTrack.lyricsFrom?: { id: string; title: string; artist: string }`
  - `NasLyricsFile.borrowed?: true`
  - `interface LyricsFromRequest { from: string }`
  - Header lines: `PUT tracks/:id/lyrics-from paired LyricsFromRequest -> NasTrack (404 unknown-track when either id doesn't resolve; 400 when from is :id)` and `DELETE tracks/:id/lyrics-from paired -> NasTrack`.
- Produces, in `lyric-links.ts`:
  - `interface LyricLink { from: string; setAt: string; by: string }`
  - `class LyricLinkStore { constructor(dataDir: string, now?: () => number); get(id: string): LyricLink | undefined; set(id: string, from: string, by: string): void; clear(id: string): void; rekey(oldId: string, newId: string): void; all(): ReadonlyMap<string, LyricLink> }`
  - File: `DATA_DIR/lyric-links.json`, shape `{ links: Record<string, LyricLink> }`. It is read in the constructor with `readJsonFile` (entries with a non-string `from` skipped) and written with `writeJsonAtomic` on every change.

- [ ] **Step 1: Write the failing tests** in `server/src/lyric-links.test.ts`, using `tempDir`/`removeDir`:
  - `it('keeps a link across a restart')`: `set('a','b','owner')`. A new store on the same dir returns `get('a')` equal to `{ from: 'b', by: 'owner', setAt: <ISO of the injected now> }`.
  - `it('clears a link')`: after `clear('a')`, `get('a')` is `undefined`, also after a restart.
  - `it('moves a link to a new id')`: `rekey('a','c')` makes `get('c')?.from === 'b'` and `get('a') === undefined`.
  - `it('starts empty with no file, and skips damaged entries')`: a file `{ links: { a: { from: 3 } } }` gives `get('a') === undefined`.
- [ ] **Step 2: Run** `npx vitest run server/src/lyric-links.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `LyricLinkStore` and the `api.ts` changes as listed above.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then `npm run typecheck`.
- [ ] **Step 5: Commit** with the message "Server: keep links from a song to another song's lyrics".

### Task 2: Server routes, listing and serving

**Files:**
- Modify: `server/src/app.ts` (`AppDeps`, `browse`, `library/search` route, `tracks/:id/lyrics/:index` route, new `tracks/:id/lyrics-from` route)
- Modify: `server/src/main.ts` (construct `LyricLinkStore` with `DATA_DIR` and pass it in)
- Test: `server/src/app.test.ts` (new `describe('lyrics from another song')`)

**Interfaces:**
- Consumes: `LyricLinkStore` and the `api.ts` types from Task 1.
- Produces:
  - `AppDeps.lyricLinks?: LyricLinkStore`. When it's left out, the new route answers 404 `not-found`, as an old server would.
  - Inside `createApp`: `async function withLinks(tracks: NasTrack[]): Promise<NasTrack[]>` and `async function linkedSource(id: string): Promise<ResolvedTrack | null>`. `linkedSource` follows one hop and returns null when `id` has no link. When the stored `from` doesn't resolve, it calls `moved.lookup(decodeTrackId(from))`. If that gives a new path whose id resolves, it stores the repair with `lyricLinks.set(id, newFrom, link.by)` and returns the new source. Otherwise it returns null. The instrumental's own move is repaired in `POST moved`: for each old→new id pair it answers with, call `lyricLinks.rekey(old, new)`.

`withLinks` replaces a linked track's `lyrics` with `lyricsList(await paths.lyricsOf(source))`, each mapped to `{ ...file, borrowed: true }`. It sets `lyricsFrom` from `tags.readAll([source.audioPath])` (title falls back to `stemOf`). Run it on `browse`'s tracks, on the search results, and on the PUT/DELETE answer. The lyrics route uses `(await linkedSource(id)) ?? track` for `paths.lyricsOf`.

The PUT body is read with `readJsonBody`. A non-string `from`, or `from === :id`, gets 400 `bad-request`. Either id failing `paths.resolveTrack` gets 404 `unknown-track`. On success it answers with the `NasTrack` of `:id`: build it the way `browse` does for that one file (`nasTrack(folder, entry, tags)` from the track's folder listing), then `withLinks`. Log `"<user> set the lyrics of <path> from <path>"`.

- [ ] **Step 1: Write the failing tests.** Use the existing `start()` and a library with two songs in one album: `1 - song.flac` with `1 - song.lrc`, and `2 - song (instrumental).flac` with no lyrics.
  - `it('lists, serves and clears borrowed lyrics')`: PUT `tracks/<inst>/lyrics-from {from: <song>}` returns 200, `lyricsFrom.title` is the song's title, and `lyrics` is `[{ index: 0, name: '1 - song.lrc', format: 'lrc', borrowed: true }]`. `browse` of the album shows the same on the instrumental. `GET tracks/<inst>/lyrics/0` returns the LRC text. DELETE returns `lyrics: []` and no `lyricsFrom`.
  - `it('shows borrowed lyrics in search')`: `library/search?q=instrumental` returns the track with `lyricsFrom`.
  - `it('refuses a link to itself or to a song that is not there')`: 400 for self, 404 with `error: 'unknown-track'` for a made-up id, 401 with no token.
  - `it('falls back when the source is gone')`: link, delete `1 - song.flac` from disk, then `browse` returns 200 with the instrumental's `lyrics: []` and no `lyricsFrom`.
  - `it('follows a source that moved')`: link, then move the album and write `.ringobushi/replaced.jsonl` naming the move (see `moved.ts` header). The instrumental at its new id is linked via `POST moved` re-key, and its lyrics serve from the new source.
  - `it('answers not-found on a server without lyric links')`: with `lyricLinks` left out of `AppDeps`, PUT gives 404 `not-found`.
- [ ] **Step 2: Run** `npx vitest run server/src/app.test.ts -t "lyrics from another song"`. Expected: FAIL.
- [ ] **Step 3: Implement** as described above.
- [ ] **Step 4: Run** the same command, then `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Server: a song can use another song's lyrics".

### Task 3: Player: client, store and offline copies

**Files:**
- Modify: `src/nas/client.ts`, `src/player/store.ts` (`loadLyrics`, the keep loop near line 1529, new method), `src/library/offline.ts`, `src/library/tracks.ts`
- Test: `src/library/tracks.test.ts` (create if missing)

**Interfaces:**
- Consumes: the `api.ts` types from Task 1.
- Produces:
  - `client.ts`: `setLyricsFrom(pairing: Pairing, id: string, from: string): Promise<NasTrack>` and `clearLyricsFrom(pairing: Pairing, id: string): Promise<NasTrack>`. Both throw `NasError`.
  - `tracks.ts`: `catalogIdFor(texts: { borrowed?: boolean }[], lyricsId: string, tagId: string): string`. When `texts` is non-empty and every entry is borrowed, it returns `tagId`. Otherwise it returns `lyricsId || tagId`.
  - `offline.ts`: `OfflineTrack.lyrics` becomes `{ name: string; text: string; borrowed?: true }[]`, and `Track.keptLyrics` takes the same element type.
  - `PlayerStore.setLyricsFrom(track: Track, from: Track | null): Promise<void>`. It calls the client and replaces `track.nas` in place with the answer (keeping the `Track` object, so every list holding it sees the change). If the track is current, it clears `this.identified` for it and reloads lyrics with `++this.loadRun`. On `NasError` with `code === 'not-found'`, it sets the notice "This NAS needs an update to borrow lyrics.". On other errors, it sets "Couldn't change the lyrics of <title>.".

- [ ] **Step 1: Write the failing test** `it('uses the song\'s own Apple id when all its lyrics are borrowed')`:
  - `catalogIdFor([{ borrowed: true }], 'L', 'T')` returns `'T'`
  - `catalogIdFor([{ borrowed: true }, {}], 'L', 'T')` returns `'L'`
  - `catalogIdFor([], 'L', 'T')` returns `'L'`
  - `catalogIdFor([{ borrowed: true }], 'L', '')` returns `''`
- [ ] **Step 2: Run** `npx vitest run src/library/tracks.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `catalogIdFor`. In `loadLyrics`, carry `borrowed` on each `texts` entry: from `file.borrowed` for NAS files, from the kept entry for `keptLyrics`, and none for device files. Replace `source?.catalogId || track.appleSongId || ''` with `catalogIdFor(texts, source?.catalogId ?? '', track.appleSongId ?? '')`. In the keep loop, push `{ name, text, ...(file.borrowed ? { borrowed: true } : {}) }`. Add the two client functions and `setLyricsFrom`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Player: borrowed lyrics, without the other song's Apple name".

### Task 4: Choosing the song: menu and dialog

**Files:**
- Modify: `src/ui/rows.tsx` (`AddToPlaylist` menu: new items for a single NAS song)
- Create: `src/ui/LyricsFromDialog.tsx`
- Modify: `src/ui/App.tsx` (render the dialog), `src/player/store.ts` (snapshot field `lyricsFromFor: Track | null` with `chooseLyricsFrom(track: Track | null): void`), `src/ui/styles.css`
- Modify: `tests/e2e/start-nas.ts` (nothing new needed: `10 - harbour.flac` has no lyrics and `2 - lanterns` has them)
- Test: `tests/e2e/nas.spec.ts`

**Interfaces:**
- Consumes: `PlayerStore.setLyricsFrom` from Task 3, `searchLibrary`, `fetchFolder`.
- Produces: `LyricsFromDialog({ snap }: { snap: Snapshot })`, shown while `snap.lyricsFromFor` is set.

The menu shows "Use lyrics from…" when `one?.nas` is set, and "Stop using borrowed lyrics" when `one.nas.lyricsFrom` is set. The dialog's heading is "Use lyrics from another song" with the song's title under it. Its first list is "In this folder": the other tracks of the song's folder, from `fetchFolder` on the folder part of `pathOfTrackId(id)`. Below that is a search field over `searchLibrary`, at least 2 characters and debounced like `SearchBar.tsx` (reuse it if it fits). When the song already borrows, "Lyrics from <title>" shows at the top. Picking a song calls `store.setLyricsFrom(track, picked)` and closes the dialog. Escape and a "Cancel" button close it. It is a `<dialog>`, as `TransitionDialog.tsx` is.

- [ ] **Step 1: Write the failing e2e test** `test('a song without lyrics can use another song\'s lyrics, and stop')`: pair and open Night Market, as the existing tests do. Open the "more" menu on 港の灯 and choose "Use lyrics from…". In the dialog, pick "Paper Lanterns" under "In this folder". Play 港の灯 and expect `.lyrics .line` to have the lanterns lyrics' line count. Reload, open the album again, and expect the menu to offer "Stop using borrowed lyrics". Press it, play 港の灯 again, and expect "This song has no lyrics yet."-style empty lyrics (whatever the page shows today for no lyrics).
- [ ] **Step 2: Run** `npm run server:build && npx playwright test tests/e2e/nas.spec.ts --project=chromium -g "another song"`. Expected: FAIL.
- [ ] **Step 3: Implement** the menu items, the store field and the dialog.
- [ ] **Step 4: Run** the same command for both projects (drop `--project`), plus `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Use lyrics from another song: choose it from a song's menu".

### Task 5: Controls in the floating window

**Files:**
- Create: `src/ui/PlaybackControls.tsx`
- Modify: `src/ui/TransportBar.tsx` (use the extracted pieces), `src/ui/FloatingLyrics.tsx`, `src/ui/styles.css`
- Test: `tests/e2e/local.spec.ts` (extend `'the lyrics float in a window of their own…'`)

**Interfaces:**
- Produces, from `PlaybackControls.tsx`:
  - `SeekBar({ snap, win }: { snap: Snapshot; win: Window })`: the range input and the elapsed and total clock, with its own frame loop on `win.requestAnimationFrame` and its own pointer-up listener on `win`. Its behaviour is the same as today's (the `dragging` ref, the `--fill` property, `store.seek` on change).
  - `VolumeControl({ snap }: { snap: Snapshot })`: the `.volume` block from `TransportBar.tsx:161`, rendered only when `snap.canSetVolume`.
  - `PlayButton({ snap }: { snap: Snapshot })`, when the drumhead Play button in `TransportBar.tsx` is self-contained enough to move. If it isn't, render the same markup and class from a shared helper rather than copying the SVG.
- `TransportBar` passes `win={window}`. `FloatingLyrics` passes its `win`.

The window shows a `.floating-controls` row under `.floating-head`: Previous (`store.step(-1)`), Play, Next (`store.step(1)`), then `SeekBar`, then `VolumeControl`. Labels match the transport bar's ("Previous", "Play"/"Pause", "Next"). The controls are disabled when `!snap.currentId`. Keep the row compact (two lines at most at 420 px), so the lyrics keep the rest. Space toggles play only when focus isn't in a range input.

- [ ] **Step 1: Extend the e2e test** (Chromium only, as the existing test already skips without Document Picture-in-Picture). Before playing, `floating.getByRole('button', { name: 'Play', exact: true })` is visible. Press it there and expect `.lyrics .line` first active in the floating window. Press "Pause" there and expect the page's Play button to read "Play". Set the floating seek bar to 30 (`fill` on the range) and `expect.poll(() => shown(page)).toBeGreaterThan(29.5)`. Set volume to 0.2 there and expect `store` volume 0.2 via `window.taikoStore`. Press "Next" with one track and expect no error (the button exists and the song stays).
- [ ] **Step 2: Run** `npx playwright test tests/e2e/local.spec.ts --project=chromium -g "float"`. Expected: FAIL.
- [ ] **Step 3: Implement** the extraction and the window row. Check by eye that the transport bar looks unchanged (run `npm run dev`).
- [ ] **Step 4: Run** `npx playwright test tests/e2e/local.spec.ts`, `npm test` and `npm run typecheck`. Expected: PASS. Firefox skips the float test.
- [ ] **Step 5: Commit** with the message "Floating lyrics: play, skip, seek and set the volume from the window".

### Task 6: The furigana aligner

**Files:**
- Create: `src/lyrics/furigana.ts`
- Test: `src/lyrics/furigana.test.ts`

**Interfaces:**
- Produces:
  - `type RubyPart = { text: string; reading?: string }`. A word is split into parts, and kanji parts carry `reading`.
  - `romajiToHiragana(romaji: string): string | null` returns null when something can't be read.
  - `rubyFor(surface: string, romaji: string): RubyPart[] | null` returns null when the word has no kanji, nothing fits, or more than one alignment fits.
  - `alignments(surface: string, kana: string): RubyPart[][]` returns every fitting alignment. `rubyFor` takes the one only when `length === 1`. This is the hook for a later tie-breaker.
  - `furiganaForLine(original: Piece[], roman: Piece[] | null): (RubyPart[] | null)[]`, one entry per `original` piece. It pairs words by equal `begin` and `end`. When pairing isn't one to one, it aligns the whole line's joined text against the whole roman line and then cuts the result back at the original pieces' boundaries. When any step fails, every entry is null.

Rules (from the spec): kanji are `\p{Script=Han}` and `々`. Katakana in the surface compare as hiragana. Spaces in the romaji are ignored. Long vowels: `romajiToHiragana` writes `ō`/`ô` as `おう`, `ū` as `うう`, `ā` as `ああ`, `ē` as `えい`, and marks those positions as uncertain. Inside a kana run, an uncertain `おう` also matches `おお` (and `えい` matches `ええ`), and the katakana `ー` matches the vowel before it. Inside a kanji reading, an uncertain long vowel makes the whole word null: `ō` can't tell 大(おお) from 王(おう) without a dictionary, and a wrong reading is the failure the spec names. Doubled consonants → `っ`. `n'` and `n` before a non-vowel or at the end → `ん`. A surface `は`/`へ`/`を` also matches `wa`/`e`/`o`. Spaces, punctuation and Latin letters in the surface must appear verbatim in the romaji, or are skipped when they're punctuation.

Alignment algorithm: split the surface into runs, alternating kanji and other. Match recursively from the left. An "other" run must match exactly at the current position, under the equivalences above. A kanji run takes 1 or more kana, trying every length. Collect every complete match.

- [ ] **Step 1: Write the failing tests** (made-up lyrics only):
  - `rubyFor('渡る','wataru')` returns `[{text:'渡',reading:'わた'},{text:'る'}]`
  - `rubyFor('灯籠','tourou')` returns `[{text:'灯籠',reading:'とうろう'}]`. `rubyFor('灯籠','tōrō')` returns `null`: macrons are uncertain inside a kanji reading
  - `rubyFor('通りを','toori o')` returns `[{text:'通',reading:'とお'},{text:'りを'}]`. `rubyFor('ビール','bīru')` returns `null` (no kanji), and `romajiToHiragana('bīru')` doesn't throw
  - `rubyFor('夜を','yoru o')` returns `[{text:'夜',reading:'よる'},{text:'を'}]`
  - `rubyFor('君は','kimi wa')` returns `[{text:'君',reading:'きみ'},{text:'は'}]`
  - `rubyFor('光るネオン','hikaru neon')` returns `[{text:'光',reading:'ひか'},{text:'るネオン'}]`
  - `rubyFor('一緒','issho')` returns `[{text:'一緒',reading:'いっしょ'}]`
  - `rubyFor('本音','honne')` returns `[{text:'本音',reading:'ほんね'}]`
  - `rubyFor('時々','tokidoki')` returns `[{text:'時々',reading:'ときどき'}]`
  - `rubyFor('好き嫌い','sukikirai')` returns `null` (ambiguous), and `alignments('好き嫌い','すききらい')` has length 2
  - `rubyFor('渡る','yoru')` returns `null` (mismatch)
  - `rubyFor('ネオン','neon')` returns `null` (no kanji)
  - `furiganaForLine` on the `lyrics.test.ts` line L1 (`紙の`/`kami no`, `灯籠`/`tourou`, timed alike) returns ruby for both pieces
  - `furiganaForLine` on one roman piece spanning the line `紙の灯籠` with `kami no tourou` returns ruby for both pieces
  - `furiganaForLine(x, null)` returns all nulls
- [ ] **Step 2: Run** `npx vitest run src/lyrics/furigana.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** to the interfaces and rules above.
- [ ] **Step 4: Run** the same command and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Furigana: work out readings of kanji from the romanization".

### Task 7: Showing furigana, and the switch

**Files:**
- Modify: `src/player/persist.ts` (`showFurigana`, default `false`, read defensively), `src/player/store.ts` (snapshot field, `setShowFurigana(on: boolean): void`, `keepSettings`), `src/ui/TransportBar.tsx` (the "Furigana" toggle after "Romanization"), `src/ui/App.tsx` and `src/ui/FloatingLyrics.tsx` (`no-furigana` class like `no-roman`), `src/ui/LyricsView.tsx` (`row` builds ruby for the original row), `src/ui/styles.css`
- Test: `src/player/persist.test.ts`, `tests/e2e/local.spec.ts`

**Interfaces:**
- Consumes: `furiganaForLine`, `RubyPart` from Task 6.
- Produces: `Settings.showFurigana: boolean`, `Snapshot.showFurigana`.

In `LyricsView`, compute `furiganaForLine(line.original, line.roman)` per line and pass it to `row('original', …)`. A word with ruby is built as the existing word element, containing, per part, a text node or `<ruby>kanji<rt>reading</rt></ruby>`. The word's `--p` fill applies to the whole word element, so the rt fills with its kanji. Ruby is built regardless of the switch. `.no-furigana rt { display: none }`. When the song has any ruby and furigana are on, the original row gets room via `ruby-position: over` and a line-height bump on `.has-furigana` (a class on `.lyrics` set when any line got ruby).

- [ ] **Step 1: Write the failing tests:**
  - `persist.test.ts`: `it('keeps the furigana switch, off by default')` checks that `DEFAULT_SETTINGS.showFurigana` is `false`, a saved `true` reads back `true`, and a saved `'yes'` reads back `false`.
  - e2e `test('furigana show over kanji when the switch is on')`: pick `lanterns()` with the roman version (`versions` in `local.spec.ts` holds it). Expect no visible `.lyrics rt`. Open Options and check "Furigana". Expect `.lyrics .line').first().locator('rt').first()` to have text `かみ`. Uncheck it, and the rt is hidden.
- [ ] **Step 2: Run** `npx vitest run src/player/persist.test.ts` and `npx playwright test tests/e2e/local.spec.ts -g furigana`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`, `npm run typecheck` and `npm run test:e2e`. Expected: PASS.
- [ ] **Step 5: Commit** with the message "Lyrics: furigana over kanji, from the romanization, behind a switch".

### Task 8: Docs

- [ ] Update `CLAUDE.md`. Under Architecture, add one sentence each for lyric links (`server/src/lyric-links.ts`, `DATA_DIR/lyric-links.json`, `PUT/DELETE tracks/:id/lyrics-from`), the window's controls (`ui/PlaybackControls.tsx`) and furigana (`src/lyrics/furigana.ts`). Add `lyric-links.ts` to the `server/src/` list.
- [ ] Commit with the message "CLAUDE.md: borrowed lyrics, window controls, furigana".
