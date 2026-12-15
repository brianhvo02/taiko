/**
 * The library: the albums and songs in the roots `LIBRARY_SCAN` names, from the songs' tags. The other roots are
 * reached through the folder browser only; a `Library` given no roots is off and stays empty.
 *
 * An album is a folder that directly holds audio files. The scan only lists: playing a song never consults it (a
 * track id names its file, and `paths.ts` resolves it), and an album's songs come from `browse` on its folder.
 * Tags are read through the `TagCache` the folder browser uses, so opening a scanned album reads no file again.
 */
import { readFile, realpath, stat } from 'node:fs/promises';
import type { LyricMatch, LyricsFormat, NasAlbum, NasTrack } from '../../src/shared/api';
import { lyricLines } from '../../src/shared/lyric-lines';
import type { LyricText } from '../../src/shared/lyric-lines';
import { toIsrc } from '../../src/shared/tags';
import type { Tags } from '../../src/shared/tags';
import type { LibraryRoot } from './config';
import { findCover } from './cover';
import { byNameNumeric, encodeTrackId, extensionOf, listFolder, stemOf } from './paths';
import type { AudioEntry, FolderEntry, FolderListing } from './paths';
import type { TagCache } from './tag-cache';

/** Folders below a root are followed this many levels down (the root itself is level 0). */
export const MAX_DEPTH = 8;
/** `search` gives at most this many songs. */
export const SEARCH_LIMIT = 50;

/** `byArtist` gives at most this many songs. */
export const ARTIST_LIMIT = 2000;
/** `searchLyrics` gives at most this many songs. */
export const LYRIC_SEARCH_LIMIT = 20;
/** What is kept of one song's lyrics for searching: this many lines, each form of a line this long. */
const MAX_LYRIC_LINES = 400;
const MAX_LYRIC_CHARS = 300;
/** A lyrics file larger than this isn't read for searching. */
const MAX_LYRICS_BYTES = 2 * 1024 * 1024;

/** A word in writing that doesn't space its words (kana, Han): it may be found across the spaces of a line. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff]/;

/** `searchLyrics` looks for at most this many different words of a query: the longest. */
const MAX_LYRIC_WORDS = 20;

/**
 * A song's lines as the search keeps them, made to be small: a library of tens of thousands of songs is held in
 * memory. Each form of the lyrics is one string with a line to a row (a line break between rows, an empty row where
 * a line lacks the form, and an empty string when no line has it).
 */
interface SongLines {
  /** When each line starts. */
  at: (number | null)[];
  /** As written, romanized, translated. */
  forms: [string, string, string];
  /** The same as the search compares them; the very same string where folding changes nothing. */
  folded: [string, string, string];
  /** The written form, folded, without the spaces inside its rows; '' unless it has both spaces and unspaced script. */
  joined: string;
  /** The lyrics files this was read from, with their sizes and times: while it is the same, they aren't read again. */
  signature: string;
}

/** Row `n` of a string of rows. */
function nthRow(rows: string, n: number): string {
  let start = 0;
  for (let i = 0; i < n; i++) start = rows.indexOf('\n', start) + 1;
  const end = rows.indexOf('\n', start);
  return rows.slice(start, end < 0 ? rows.length : end);
}

/**
 * The first row of `rows` that `holds` every word, or -1. Only the rows with the first word in them are looked at,
 * so a song is passed over quickly.
 */
function rowWithAll(rows: string, words: string[], holds: (row: string, number: () => number) => boolean = (row) => words.every((word) => row.includes(word))): number {
  let from = 0;
  let counted = 0;
  let countedTo = 0;
  while (rows) {
    const hit = rows.indexOf(words[0], from);
    if (hit < 0) return -1;
    const start = rows.lastIndexOf('\n', hit) + 1;
    const next = rows.indexOf('\n', hit);
    const end = next < 0 ? rows.length : next;
    const number = (): number => {
      for (let at = rows.indexOf('\n', countedTo); at >= 0 && at < start; at = rows.indexOf('\n', at + 1)) counted++;
      countedTo = start;
      return counted;
    };
    if (holds(rows.slice(start, end), number)) return number();
    if (next < 0) return -1;
    from = next + 1;
  }
  return -1;
}

/**
 * The same for the lyrics as written, where a word in unspaced script (kana, Han) may also be found across the
 * spaces a file puts between a line's words.
 */
function rowOfWritten(song: SongLines, words: string[], unspaced: boolean[]): number {
  if (!song.joined || !unspaced.some(Boolean)) return rowWithAll(song.folded[0], words);
  // Wherever the first word is, it is in the rows without their spaces too (taking spaces out can't hide it).
  const through = unspaced[0] ? song.joined : song.folded[0];
  const other = unspaced[0] ? song.folded[0] : song.joined;
  return rowWithAll(through, words, (row, number) => {
    const twin = nthRow(other, number());
    const [written, joined] = unspaced[0] ? [twin, row] : [row, twin];
    return words.every((word, index) => written.includes(word) || (unspaced[index] && joined.includes(word)));
  });
}

/** A track's `lyrics`, from the files `listFolder` found beside it. */
export function lyricsList(lyrics: FolderEntry[]): NasTrack['lyrics'] {
  return lyrics.map((file, index) => ({ index, name: file.name, format: extensionOf(file.name) as LyricsFormat }));
}

/** The other forms of a song's names that its tags carry, leaving out the ones it doesn't have. */
export function otherNames(tags: Tags): Partial<Tags> {
  const out: Partial<Tags> = {};
  for (const key of ['titleRoman', 'artistRoman', 'albumRoman', 'titleEnglish', 'artistEnglish', 'albumEnglish', 'appleSongId', 'isrc', 'albumArtist', 'albumArtistRoman', 'date'] as const) {
    if (tags[key]) out[key] = tags[key];
  }
  if (tags.sampleRate) out.sampleRate = tags.sampleRate;
  if (tags.bitsPerSample) out.bitsPerSample = tags.bitsPerSample;
  for (const key of ['trackGain', 'trackPeak', 'albumGain', 'albumPeak'] as const) {
    if (tags[key] !== undefined) out[key] = tags[key];
  }
  return out;
}

/** A song as the folder browser, the library and the search all list it. `folder` is the root's name and the folders under it. */
export function nasTrack(folder: string[], file: AudioEntry, tags: Tags): NasTrack {
  return {
    id: encodeTrackId(folder[0], [...folder.slice(1), file.name]),
    title: tags.title || stemOf(file.name),
    artist: tags.artist,
    album: tags.album,
    trackNumber: tags.trackNumber,
    discNumber: tags.discNumber,
    durationSeconds: tags.durationSeconds,
    ...otherNames(tags),
    lyrics: lyricsList(file.lyrics),
  };
}

/** An album as the scan keeps it. The cover's address changes by the day, so it is made when the library is asked for. */
export type LibraryAlbum = Omit<NasAlbum, 'cover'> & { hasCover: boolean };

/** One song of a folder, for `albumOf`: its tags and when its file last changed. */
export interface AlbumSong {
  tags: Tags;
  mtimeMs: number;
}

/** The value most of `values` share, leaving out the empty ones; on a tie, the one met first. */
function commonest(values: (string | undefined)[]): string {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = '';
  let most = 0;
  // A Map keeps the order its keys were first added in, so the first of several equals wins.
  for (const [value, count] of counts) {
    if (count > most) {
      best = value;
      most = count;
    }
  }
  return best;
}

function firstOf(songs: AlbumSong[], key: 'albumRoman' | 'albumEnglish' | 'albumArtistRoman' | 'artistRoman' | 'artistEnglish' | 'date'): string | undefined {
  for (const song of songs) if (song.tags[key]) return song.tags[key];
  return undefined;
}

/**
 * What a folder's songs say their album is. `songs` are in file-name order and there is at least one.
 * `path` is the folder as the browser names it, `folderName` its own name.
 */
export function albumOf(path: string, folderName: string, songs: AlbumSong[], hasCover: boolean, createdMs = 0): LibraryAlbum {
  const tagged = commonest(songs.map((song) => song.tags.album));
  // The songs that carry the title; all of them when the title is only the folder's name.
  const titled = tagged ? songs.filter((song) => song.tags.album === tagged) : songs;
  const titleRoman = tagged ? firstOf(titled, 'albumRoman') : undefined;
  const titleEnglish = tagged ? firstOf(titled, 'albumEnglish') : undefined;

  // The album's own artist where the songs name one; else the artist every song shares; else none (a compilation).
  const albumArtist = commonest(songs.map((song) => song.tags.albumArtist));
  const shared = songs[0].tags.artist && songs.every((song) => song.tags.artist === songs[0].tags.artist) ? songs[0].tags.artist : '';
  const artist = albumArtist || shared;
  const artistRoman = albumArtist
    ? firstOf(songs.filter((song) => song.tags.albumArtist === albumArtist), 'albumArtistRoman')
    : shared ? firstOf(songs, 'artistRoman') : undefined;
  const artistEnglish = artist ? firstOf(songs.filter((song) => song.tags.artist === artist), 'artistEnglish') : undefined;

  const lengths = songs.map((song) => song.tags.durationSeconds);
  return {
    path,
    title: tagged || folderName,
    ...(titleRoman ? { titleRoman } : {}),
    ...(titleEnglish ? { titleEnglish } : {}),
    artist,
    ...(artistRoman ? { artistRoman } : {}),
    ...(artistEnglish ? { artistEnglish } : {}),
    date: firstOf(titled, 'date') ?? '',
    trackCount: songs.length,
    durationSeconds: lengths.every((length) => length !== null) ? lengths.reduce<number>((sum, length) => sum + (length ?? 0), 0) : null,
    hasCover,
    addedAt: createdMs > 0 ? createdMs : Math.max(...songs.map((song) => song.mtimeMs)),
  };
}

const collator = new Intl.Collator('en', { sensitivity: 'base', numeric: true });

/**
 * By artist (albums with none last), then date, then title. Names sort by their reading in Latin script when they
 * have one, so Japanese names fall in among the others by their romaji.
 */
export function compareAlbums(a: LibraryAlbum, b: LibraryAlbum): number {
  return (
    Number(!a.artist) - Number(!b.artist) ||
    collator.compare(a.artistRoman ?? a.artist, b.artistRoman ?? b.artist) ||
    // An artist's undated albums come after the dated ones.
    Number(!a.date) - Number(!b.date) ||
    collator.compare(a.date, b.date) ||
    collator.compare(a.titleRoman ?? a.title, b.titleRoman ?? b.title) ||
    (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  );
}

/** A lyrics file's bytes as text: UTF-8, or UTF-16 when it starts with that byte-order mark. */
function textOf(bytes: Buffer): string {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le');
  return bytes.toString('utf8');
}

/**
 * The versions of one song's lyrics as the search keeps them. Apple serves the same lines once per extra (a
 * romanization, a translation), so a line is the same line when it starts at the same time with the same words;
 * each version fills in the forms the others lack. Bounded in lines and in the length of each form. The strings
 * made here are new ones, so nothing of a file's text stays in memory but this.
 */
function songLines(versions: LyricText[][], signature: string): SongLines {
  const byLine = new Map<string, LyricText>();
  const cut = (text: string) => (text.length > MAX_LYRIC_CHARS ? text.slice(0, MAX_LYRIC_CHARS) : text);
  for (const version of versions) {
    for (const line of version) {
      const key = `${line.at ?? ''}\n${line.text}`;
      const had = byLine.get(key);
      if (had) {
        had.roman ||= line.roman;
        had.translation ||= line.translation;
      } else if (byLine.size < MAX_LYRIC_LINES) byLine.set(key, { ...line });
    }
  }
  const lines = [...byLine.values()];
  const rows = (form: 'text' | 'roman' | 'translation'): string => (lines.some((line) => line[form]) ? lines.map((line) => cut(line[form])).join('\n') : '');
  const forms: SongLines['forms'] = [rows('text'), rows('roman'), rows('translation')];
  const fold = (text: string): string => {
    const made = folded(text);
    return made === text ? text : made;
  };
  const foldedForms: SongLines['folded'] = [fold(forms[0]), fold(forms[1]), fold(forms[2])];
  const joined = /[^\S\n]/.test(foldedForms[0]) && UNSPACED.test(foldedForms[0]) ? foldedForms[0].replace(/[^\S\n]+/g, '') : '';
  return { at: lines.map((line) => line.at), forms, folded: foldedForms, joined, signature };
}

/** Text as the search compares it: full-width letters, ligatures and the like folded to their plain forms, in lower case. */
function folded(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

interface ScannedAlbum {
  album: LibraryAlbum;
  /** In file-name order, as `browse` lists them. */
  tracks: NasTrack[];
  /** The lines of the songs that have lyrics files, by track id. */
  lines: Map<string, SongLines>;
}

interface SearchEntry {
  track: NasTrack;
  /** The title in all its forms, folded. */
  title: string;
  /** Every name the search looks in, folded. */
  all: string;
}

export class Library {
  /** Whether there is a library at all: false when no root is scanned. */
  readonly enabled: boolean;
  /** Whether a scan is running now. */
  scanning = false;
  /** ISO time of the last finished scan, or null before the first one finishes (always, while the library is off). */
  scannedAt: string | null = null;
  /** Sorted by artist, then date, then title. */
  albums: LibraryAlbum[] = [];
  /** Every scanned song: album by album in the albums' order, each album's songs in file-name order. */
  tracks: NasTrack[] = [];

  /** How many lyrics files have been read since the server started (one that hasn't changed isn't read again). */
  lyricsRead = 0;

  private searchable: SearchEntry[] = [];
  /** Each song's lines, by track id, for the songs that have lyrics files beside them. */
  private lines = new Map<string, SongLines>();
  private readonly byRoot = new Map<string, ScannedAlbum[]>();
  private running: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private logged = '';

  /** `roots` are the roots to scan (none: the library is off); `tags` is the cache the folder browser reads through. */
  constructor(
    private readonly roots: LibraryRoot[],
    private readonly tags: TagCache,
    private readonly log: (message: string) => void = () => {},
  ) {
    this.enabled = roots.length > 0;
  }

  /** Starts a scan unless one is running or the library is off. Says whether it started one; never waits for it. */
  scan(): boolean {
    if (!this.enabled || this.running) return false;
    this.scanning = true;
    this.running = this.scanAll()
      .catch((error) => this.log(`library: the scan failed: ${String(error)}`))
      .finally(() => {
        this.running = null;
        this.scanning = false;
      });
    return true;
  }

  /** Resolves when no scan is running: at once, or when the running one finishes. */
  async idle(): Promise<void> {
    await this.running;
  }

  /** Rescans every `minutes`; 0 never rescans. */
  startRescans(minutes: number): void {
    this.stopRescans();
    if (minutes <= 0 || !this.enabled) return;
    this.timer = setInterval(() => this.scan(), minutes * 60_000);
    this.timer.unref();
  }

  stopRescans(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * The songs matching every word of `query`, in any of their names: those whose title holds every word first, then
   * the rest, each group in library order. At most `SEARCH_LIMIT`.
   */
  search(query: string): NasTrack[] {
    const words = folded(query).split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const inTitle: NasTrack[] = [];
    const elsewhere: NasTrack[] = [];
    for (const entry of this.searchable) {
      if (!words.every((word) => entry.all.includes(word))) continue;
      if (words.every((word) => entry.title.includes(word))) {
        inTitle.push(entry.track);
        if (inTitle.length >= SEARCH_LIMIT) break;
      } else if (elsewhere.length < SEARCH_LIMIT) {
        elsewhere.push(entry.track);
      }
    }
    return [...inTitle, ...elsewhere].slice(0, SEARCH_LIMIT);
  }

  /**
   * Every song whose artist or album artist is the one named (the whole name, compared as the search compares
   * text), in library order: on the artist's own albums and on anyone else's. At most `ARTIST_LIMIT`.
   */
  byArtist(name: string): NasTrack[] {
    const wanted = folded(name).trim();
    if (!wanted) return [];
    const out: NasTrack[] = [];
    for (const track of this.tracks) {
      if (folded(track.artist).trim() !== wanted && folded(track.albumArtist ?? '').trim() !== wanted) continue;
      out.push(track);
      if (out.length >= ARTIST_LIMIT) break;
    }
    return out;
  }

  /**
   * The songs with a line of lyrics that holds every word of `query`, in one of the line's forms (as written,
   * romanized, translated): the first such line of each, in library order, at most `LYRIC_SEARCH_LIMIT`. Songs
   * whose id is in `without` (found by name already) are left out.
   */
  searchLyrics(query: string, without: ReadonlySet<string> = new Set()): LyricMatch[] {
    // Each different word once, the longest first: they are the quickest to rule a song out.
    const words = [...new Set(folded(query).split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length).slice(0, MAX_LYRIC_WORDS);
    if (words.join('').length < 2) return [];
    const unspaced = words.map((word) => UNSPACED.test(word));
    const out: LyricMatch[] = [];
    for (const track of this.tracks) {
      if (without.has(track.id)) continue;
      const song = this.lines.get(track.id);
      if (!song?.at.length) continue;
      // First the song as a whole, which rules nearly every song out at once; then line by line.
      if (!words.every((word, index) => song.folded.some((form) => form.includes(word)) || (unspaced[index] && song.joined.includes(word)))) continue;
      let row = -1;
      let form = 0;
      for (let which = 0; which < 3; which++) {
        const at = which === 0 ? rowOfWritten(song, words, unspaced) : rowWithAll(song.folded[which], words);
        if (at >= 0 && (row < 0 || at < row)) [row, form] = [at, which];
      }
      if (row < 0) continue;
      out.push({ track, at: song.at[row], line: nthRow(song.forms[0], row), matched: form === 0 ? '' : nthRow(song.forms[form], row) });
      if (out.length >= LYRIC_SEARCH_LIMIT) break;
    }
    return out;
  }

  /** What the lyric search holds in memory: the songs with lines, the lines, and the characters kept for them. */
  lyricsHeld(): { songs: number; lines: number; chars: number } {
    let songs = 0;
    let lines = 0;
    let chars = 0;
    for (const song of this.lines.values()) {
      if (!song.at.length) continue;
      songs++;
      lines += song.at.length;
      chars += song.joined.length;
      for (let form = 0; form < 3; form++) chars += song.forms[form].length + (song.folded[form] === song.forms[form] ? 0 : song.folded[form].length);
    }
    return { songs, lines, chars };
  }

  /** The songs that carry one of these Apple song ids or one of these ISRCs, in library order, each once. */
  lookup(appleSongIds: readonly string[], isrcs: readonly string[]): NasTrack[] {
    const ids = new Set(appleSongIds);
    const codes = new Set(isrcs.map(toIsrc));
    if (!ids.size && !codes.size) return [];
    return this.tracks.filter((track) => (track.appleSongId !== undefined && ids.has(track.appleSongId)) || (track.isrc !== undefined && codes.has(track.isrc)));
  }

  private async scanAll(): Promise<void> {
    for (const root of this.roots) {
      const previous = this.byRoot.get(root.name) ?? [];
      try {
        const found = await this.scanRoot(root);
        // A missing or empty root (an unmounted drive leaves an empty folder) keeps the albums of its last scan.
        if (found === null) {
          if (previous.length) this.log(`library: "${root.name}" (${root.dir}) is empty; keeping its ${previous.length} albums from the last scan`);
          else this.byRoot.set(root.name, []);
        } else {
          this.byRoot.set(root.name, found);
        }
      } catch (error) {
        this.log(`library: can't read "${root.name}" (${root.dir}); keeping its ${previous.length} albums from the last scan: ${String(error)}`);
      }
    }
    const scanned = this.roots.flatMap((root) => this.byRoot.get(root.name) ?? []).sort((a, b) => compareAlbums(a.album, b.album));
    this.albums = scanned.map((entry) => entry.album);
    this.tracks = scanned.flatMap((entry) => entry.tracks);
    // Made afresh from what this scan found, so the lines of a song whose lyrics are gone go with them.
    this.lines = new Map(scanned.flatMap((entry) => [...entry.lines]));
    this.searchable = this.tracks.map((track) => ({
      track,
      title: [track.title, track.titleRoman, track.titleEnglish].filter(Boolean).map((name) => folded(name!)).join('\n'),
      all: [
        track.title, track.titleRoman, track.titleEnglish, track.artist, track.artistRoman, track.artistEnglish,
        track.album, track.albumRoman, track.albumEnglish, track.albumArtist,
      ].filter(Boolean).map((name) => folded(name!)).join('\n'),
    }));
    this.scannedAt = new Date().toISOString();
    // One line per scan, and only when it found something different.
    const counts = `${this.albums.length} albums, ${this.tracks.length} songs`;
    if (counts !== this.logged) this.log(`library: ${counts}`);
    this.logged = counts;
  }

  /** The root's albums; null when the root folder has nothing in it. Throws when the root can't be read. */
  private async scanRoot(root: LibraryRoot): Promise<ScannedAlbum[] | null> {
    const rootReal = await realpath(root.dir);
    const listing = await listFolder(rootReal, rootReal);
    if (listing.empty) return null;
    const out: ScannedAlbum[] = [];
    await this.scanFolder(rootReal, rootReal, [root.name], listing, new Set([rootReal]), out);
    return out;
  }

  /** `here` is the root's name and the folders under it; `dir` is that folder's real path. */
  private async scanFolder(rootReal: string, dir: string, here: string[], listing: FolderListing, visited: Set<string>, out: ScannedAlbum[]): Promise<void> {
    if (listing.audio.length) {
      const album = await this.scanAlbum(dir, here, listing.audio);
      if (album) out.push(album);
    }
    if (here.length > MAX_DEPTH) return;
    for (const folder of listing.folders) {
      // A link back to a folder already scanned would list its songs twice (or loop).
      if (visited.has(folder.path)) continue;
      visited.add(folder.path);
      let inner: FolderListing;
      try {
        inner = await listFolder(folder.path, rootReal);
      } catch (error) {
        this.log(`library: skipping a folder that can't be read: ${folder.path}: ${String(error)}`);
        continue;
      }
      await this.scanFolder(rootReal, folder.path, [...here, folder.name], inner, visited, out);
    }
  }

  private async scanAlbum(dir: string, here: string[], audio: AudioEntry[]): Promise<ScannedAlbum | null> {
    const files = [...audio].sort(byNameNumeric);
    const read = await this.tags.readAll(files.map((file) => file.path));
    const songs: AlbumSong[] = [];
    const tracks: NasTrack[] = [];
    const lines = new Map<string, SongLines>();
    for (let i = 0; i < files.length; i++) {
      try {
        songs.push({ tags: read[i], mtimeMs: (await stat(files[i].path)).mtimeMs });
        const track = nasTrack(here, files[i], read[i]);
        tracks.push(track);
        if (files[i].lyrics.length) lines.set(track.id, await this.linesOf(track.id, files[i].lyrics));
      } catch {
        // Gone since the folder was listed.
      }
    }
    if (!songs.length) return null;
    // When the folder was made, where the disk keeps that: retagging rewrites the songs but leaves this alone.
    const createdMs = await stat(dir).then((stats) => stats.birthtimeMs, () => 0);
    return { album: albumOf(here.join('/'), here[here.length - 1], songs, (await findCover(dir)) !== null, createdMs), tracks, lines };
  }

  /**
   * A song's lines from the lyrics files beside it. The files are read only when one of them has changed since the
   * last scan (by size and time); one that can't be read, or is too large, adds nothing.
   */
  private async linesOf(trackId: string, files: FolderEntry[]): Promise<SongLines> {
    const sizes: (number | null)[] = [];
    const parts: string[] = [];
    for (const file of files) {
      try {
        const stats = await stat(file.path);
        sizes.push(stats.size);
        parts.push(`${file.path}|${stats.size}|${stats.mtimeMs}`);
      } catch {
        sizes.push(null);
        parts.push(`${file.path}|gone`);
      }
    }
    const signature = parts.join('\n');
    const known = this.lines.get(trackId);
    if (known?.signature === signature) return known;
    const versions: LyricText[][] = [];
    for (let i = 0; i < files.length; i++) {
      const size = sizes[i];
      if (size === null || size > MAX_LYRICS_BYTES) continue;
      try {
        versions.push(lyricLines(textOf(await readFile(files[i].path))));
        this.lyricsRead++;
      } catch {
        // Gone, or not to be read: the song is searched by its other files.
      }
    }
    return songLines(versions, signature);
  }
}
