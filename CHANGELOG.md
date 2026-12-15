# Changelog

What changes in Taiko from one version to the next. The newest version is on top.

There are two channels. **Stable** is <https://taiko-player.pages.dev>; it changes only when a version is released. **Beta** is <https://beta.taiko-player.pages.dev>; it gets every change first, listed under **Unreleased** until the next version. The beta site is a separate site to your browser, so it is paired with your NAS on its own, and keeps its own settings, playlists and kept songs. The NAS server has no channel of its own: it is built from a copy of this repository, and says which version it was built from. To run one, see [Run your own server](docs/self-hosting.md).

## Unreleased

### Added

- **Duets and backing vocals:** when a lyrics file says who sings each line, the second singer's lines sit on the right, and backing vocals show smaller under their line, filling as they are sung.
- **Share lines of a song:** choose up to five lines and get a picture of them to save or share; for a song on your NAS, also a link that opens it at the first of them.
- **Keyboard shortcuts:** next and previous, volume, mute, favourite, shuffle, repeat and search from the keyboard; press ? for the list.
- **Private session:** a switch in Options that keeps what you play out of your history, until you turn it off or close the tab. Nobody can listen along while it is on.
- **Search by lyrics:** type a few words of a song, as written, romanized or translated, and the library's search finds the songs on your NAS that have them; pressing one plays it from that line.
- **Fuller artist pages:** an artist's page can play or shuffle everything by them, and shows the songs of theirs you play most, the other albums they appear on, and your playlists that hold them.
- **Playlists with a face:** a playlist can have a description and be filed under a folder, and shows a cover made from its first albums. The Playlists shelf lists them as tiles, folder by folder.

### For self-hosters

- Search by lyrics and the new parts of an artist's page need the server updated (`npm run server:deploy`); until then the player looks as it did. The library scan now also reads the lyrics files beside each song and keeps their lines in memory: the first scan after each start of the server takes a little longer, and the server uses about 10 MB more memory for every thousand songs that have lyrics.
- Descriptions and folders for playlists are offered only once the server is updated, since an older one would drop them. Ringobushi needs no change: a playlist written without the two keeps what the NAS has.

## 1.0.0 — 2026-12-14

The first numbered version. Everything Taiko does at 1.0.0, by area:

### Added

- **Lyrics in time with the song:** each word fills as it is sung, from Apple Music lyrics JSON, TTML or LRC files you bring. Versions of one song are combined, so the reading in Latin letters and the translation show under each line, and furigana over the kanji. You can nudge a song's timing, and choose how large the lyrics are.
- **Lyrics on the full screen, or floating:** the lyrics alone on a ground tinted from the cover, or in a small window that stays on top of your other work.
- **Your own files:** choose audio files or a whole folder (FLAC, MP3, or anything your browser plays). They are read on your device and never uploaded, and the browser keeps a copy for next time.
- **Music on your NAS:** pair a device with a Taiko server from an invite link and play its library from anywhere: albums and artists with their covers, a folder browser, and a search across every name a song has, Japanese, romanized or English.
- **Exact seeking in FLAC,** so the lyrics stay in time wherever you jump to.
- **A queue you can shape:** shuffle, repeat, play next, add to the end, reorder and remove; the player picks up where you left off on your next visit.
- **Playlists** that follow you to every device you pair. Share one for others on the NAS to play, or let them change its songs too. Shape a single join between two songs: a cut or a crossfade, leaving one early, starting the next part-way in.
- **Favourites and history:** mark songs and albums, and see what you played lately and most.
- **People:** the owner adds family and friends, each with their own devices, playlists, favourites and history. No passwords: a device is paired from an invite.
- **Even volume, crossfade and gapless playback:** songs are levelled from their ReplayGain tags, one song can fade into the next, and the songs of an album played in order join with no gap.
- **Your other devices:** see what each is playing, steer it from here, or bring its music over to this one. Listen together with others on the NAS, kept on the same song.
- **Speakers and TVs:** send a song to a Google Cast device, or to an AirPlay speaker from Safari.
- **With no connection:** keep an album or a playlist on a device, lyrics and all, and the player itself opens offline.
- **Lyrics for instrumentals:** an off-vocal track can borrow the lyrics of the song it belongs to.
- **Names and art from Apple Music's catalog** for songs that lack them, and a link to find a song there.
- **Which version this is:** the player says its version at the foot of the first screen and of the options, and which version your NAS runs.

### For self-hosters

- **A beta site.** To use <https://beta.taiko-player.pages.dev> with your NAS, add it to `APP_URL` after the stable site: `APP_URL=https://taiko-player.pages.dev/,https://beta.taiko-player.pages.dev/`. Pairing links open the first address.
- **The server says which version it is** when it starts, and to the devices paired with it. Build it from a release tag (`git checkout v1.0.0`) to run exactly that version.
- **Groundwork for keeping playlists in step with Apple Music:** the server reads each song's `ISRC` tag, finds songs by Apple song id or ISRC (`POST library/lookup`), and guards a playlist that a companion program has linked to an Apple Music playlist. Nothing shows in the player until such a companion links one.
