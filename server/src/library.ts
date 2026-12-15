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

/** A line of a song as the search keeps it: its forms as written, and each folded for comparing. */
interface IndexedLine {
  at: number | null;
  text: string;
  roman: string;
  translation: string;
  folded: [string, string, string];
  /** The words as written, folded, with their spaces taken out: Japanese is typed without the spaces a file may put between its words. */
  joined: string;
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
 * The versions of one song's lyrics as one list of lines. Apple serves the same lines once per extra (a
 * romanization, a translation), so a line is the same line when it starts at the same time with the same words;
 * each version fills in the forms the others lack. Bounded in lines and in the length of each form.
 */
function indexedLines(versions: LyricText[][]): IndexedLine[] {
  const byLine = new Map<string, IndexedLine>();
  const cut = (text: string) => (text.length > MAX_LYRIC_CHARS ? text.slice(0, MAX_LYRIC_CHARS) : text);
  for (const version of versions) {
    for (const line of version) {
      const key = `${line.at ?? ''}\n${line.text}`;
      const had = byLine.get(key);
      if (had) {
        if (!had.roman && line.roman) { had.roman = cut(line.roman); had.folded[1] = folded(had.roman); }
        if (!had.translation && line.translation) { had.translation = cut(line.translation); had.folded[2] = folded(had.translation); }
      } else if (byLine.size < MAX_LYRIC_LINES) {
        const text = cut(line.text);
        const roman = cut(line.roman);
        const translation = cut(line.translation);
        byLine.set(key, { at: line.at, text, roman, translation, folded: [folded(text), folded(roman), folded(translation)], joined: folded(text).replace(/\s+/g, '') });
      }
    }
  }
  return [...byLine.values()];
}

/** Text as the search compares it: full-width letters, ligatures and the like folded to their plain forms, in lower case. */
function folded(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

interface ScannedAlbum {
  album: LibraryAlbum;
  /** In file-name order, as `browse` lists them. */
  tracks: NasTrack[];
  /** The lines of the songs that have lyrics, by track id. */
  lines: Map<string, IndexedLine[]>;
  /** The lyrics files those were read from. */
  lyricFiles: string[];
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
  /** Each song's lines, by track id, for the songs that have lyrics beside them. */
  private lines = new Map<string, IndexedLine[]>();
  /** The lines read from each lyrics file, until the file changes. */
  private readonly lyricFiles = new Map<string, { size: number; mtimeMs: number; lines: LyricText[] }>();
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
    const words = folded(query).split(/\s+/).filter(Boolean);
    if (words.join('').length < 2) return [];
    const out: LyricMatch[] = [];
    for (const track of this.tracks) {
      if (without.has(track.id)) continue;
      const lines = this.lines.get(track.id);
      if (!lines) continue;
      for (const line of lines) {
        const form = line.folded.findIndex((text, which) => text !== '' && words.every((word) => text.includes(word) || (which === 0 && UNSPACED.test(word) && line.joined.includes(word))));
        if (form < 0) continue;
        out.push({ track, at: line.at, line: line.text, matched: form === 1 ? line.roman : form === 2 ? line.translation : '' });
        break;
      }
      if (out.length >= LYRIC_SEARCH_LIMIT) break;
    }
    return out;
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
    this.lines = new Map(scanned.flatMap((entry) => [...entry.lines]));
    // A lyrics file that is gone (or whose root is) is forgotten.
    const seen = new Set(scanned.flatMap((entry) => entry.lyricFiles));
    for (const file of this.lyricFiles.keys()) if (!seen.has(file)) this.lyricFiles.delete(file);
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
    const lines = new Map<string, IndexedLine[]>();
    const lyricFiles: string[] = [];
    for (let i = 0; i < files.length; i++) {
      try {
        songs.push({ tags: read[i], mtimeMs: (await stat(files[i].path)).mtimeMs });
        const track = nasTrack(here, files[i], read[i]);
        tracks.push(track);
        const versions: LyricText[][] = [];
        for (const file of files[i].lyrics) {
          const found = await this.readLyrics(file.path);
          if (found) { versions.push(found); lyricFiles.push(file.path); }
        }
        const indexed = indexedLines(versions);
        if (indexed.length) lines.set(track.id, indexed);
      } catch {
        // Gone since the folder was listed.
      }
    }
    if (!songs.length) return null;
    // When the folder was made, where the disk keeps that: retagging rewrites the songs but leaves this alone.
    const createdMs = await stat(dir).then((stats) => stats.birthtimeMs, () => 0);
    return { album: albumOf(here.join('/'), here[here.length - 1], songs, (await findCover(dir)) !== null, createdMs), tracks, lines, lyricFiles };
  }

  /** A lyrics file's lines, read again only when the file has changed. Null when it can't be read or is too large. */
  private async readLyrics(file: string): Promise<LyricText[] | null> {
    try {
      const stats = await stat(file);
      const known = this.lyricFiles.get(file);
      if (known && known.size === stats.size && known.mtimeMs === stats.mtimeMs) return known.lines;
      const lines = stats.size > MAX_LYRICS_BYTES ? [] : lyricLines(textOf(await readFile(file))).slice(0, MAX_LYRIC_LINES);
      this.lyricsRead++;
      this.lyricFiles.set(file, { size: stats.size, mtimeMs: stats.mtimeMs, lines });
      return lines;
    } catch {
      return null;
    }
  }
}
