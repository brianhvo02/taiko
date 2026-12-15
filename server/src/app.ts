/** The request handler: every route of `src/shared/api.ts`, mounted at the path of `PUBLIC_BASE`. */
import { readFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  ApiError, ArtistResponse, BrowseResponse, HealthResponse, LibraryResponse, LookupResponse, MeResponse, PairResponse, ScanResponse, SearchResponse,
  FavouritesResponse, HistoryResponse, InviteResponse, MovedResponse, NasTrack, NasUser, PlayCountsResponse, PlaybackState, RemoteCommand, PlaylistsResponse, SharedPlaylistsResponse, TicketRequest, TicketResponse,
} from '../../src/shared/api';
import { MAX_LOOKUP_KEYS, MAX_MOVED_IDS, MAX_SHARED_QUEUE } from '../../src/shared/api';
import { acceptPlaylists, acceptTracks, toSavedTrack } from '../../src/shared/playlists';
import type { SharedPlaylist } from '../../src/shared/playlists';
import { MAX_DEVICE_NAME_LENGTH, RateLimiter, TICKET_LIFETIME_SECONDS, signTicket, verifyTicket } from './auth';
import type { Device, PairingStore, User } from './auth';
import { DEFAULT_PAIR_ATTEMPTS } from './config';
import type { Config } from './config';
import { flacSeek } from './flac-file';
import { lyricsList, nasTrack } from './library';
import type { Library } from './library';
import type { PlaylistStore } from './playlists';
import type { ListeningStore } from './listening';
import type { LyricLinkStore } from './lyric-links';
import { LiveHub } from './live';
import { MovedRecord } from './moved';
import { LibraryPaths, byNameNumeric, decodeTrackId, encodeTrackId, listFolder, stemOf } from './paths';
import type { FolderListing, ResolvedTrack } from './paths';
import { sendAudioFile } from './ranges';
import { BUILD } from './build';
import { TagCache } from './tag-cache';
import { findCover, sendCover } from './cover';

export const MAX_JSON_BODY_BYTES = 16 * 1024;
/** The playlists arrive whole, so their body may be far larger than any other. */
export const MAX_PLAYLISTS_BODY_BYTES = 8 * 1024 * 1024;
export const MAX_MOVED_BODY_BYTES = 4 * 1024 * 1024;
export const MAX_LOOKUP_BODY_BYTES = 1024 * 1024;
/** The most characters in one Apple song id or ISRC asked for. */
export const MAX_LOOKUP_KEY_CHARS = 64;
/** What a device says it is playing may carry its queue. */
export const MAX_STATE_BODY_BYTES = 2 * 1024 * 1024;
export { DEFAULT_PAIR_ATTEMPTS as PAIR_ATTEMPTS } from './config';
export const PAIR_WINDOW_MS = 10 * 60 * 1000;
/** Invites a device may make for its own user in that window, and how long each lasts. */
export const DEVICE_INVITES = 5;
export const DEVICE_INVITE_DAYS = 1;
/** A device may ask for a rescan this often; sooner, it is told none was started. */
export const SCAN_REQUEST_GAP_MS = 10_000;
export const MAX_SEARCH_CHARS = 200;

export interface AppDeps {
  config: Pick<Config, 'publicBase' | 'basePath' | 'serverName' | 'appOrigins' | 'roots'> & Partial<Pick<Config, 'pairAttempts' | 'lanBase'>>;
  /** The albums and songs of the scanned roots; off and empty when `LIBRARY_SCAN` names none. */
  library: Pick<Library, 'enabled' | 'scanning' | 'scannedAt' | 'albums' | 'search' | 'searchLyrics' | 'byArtist' | 'lookup' | 'scan'>;
  /** The cache the library scan reads tags through, so the browser shares it. Left out: one of the app's own. */
  tags?: TagCache;
  pairing: PairingStore;
  /** The playlists the paired devices share. */
  playlists: PlaylistStore;
  /** The live connections to open players. Left out: one of the app's own. */
  hub?: LiveHub;
  /** Each user's favourites and listening history. Left out: none are kept, and the routes answer 404. */
  listening?: ListeningStore;
  /** Which songs borrow another song's lyrics. Left out: the route answers 404, as an older server does. */
  lyricLinks?: LyricLinkStore;
  /** Signs tickets. */
  secret: Buffer;
  now?: () => number;
  log?: (message: string) => void;
}

const publicUser = (user: User): NasUser => ({ id: user.id, name: user.name, owner: user.owner === true });

/** An error answered as `{ error: code }` with `status`. */
class HttpError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

const LOCAL_ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/;

/** Whether a browser page at `origin` may call the server: the players of `APP_URL`, and localhost for development. */
export function originAllowed(origin: string | undefined, appOrigins: readonly string[]): boolean {
  if (!origin) return false;
  return appOrigins.includes(origin) || LOCAL_ORIGIN.test(origin);
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : text);
}

function sendError(req: IncomingMessage, res: ServerResponse, status: number, code: string): void {
  sendJson(req, res, status, { error: code } satisfies ApiError);
}

/** The request's JSON object. `optional` takes no body at all (or only white space) as `{}`. */
async function readJsonBody(req: IncomingMessage, optional = false, limit = MAX_JSON_BODY_BYTES): Promise<Record<string, unknown>> {
  if (Number(req.headers['content-length'] ?? 0) > limit) throw new HttpError(413, 'too-large');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'too-large');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  if (optional && !text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new HttpError(400, 'bad-request');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new HttpError(400, 'bad-request');
  return parsed as Record<string, unknown>;
}

/** A lyrics file as UTF-8. Files saved as UTF-16 (with a byte-order mark) are converted; anything else goes as stored. */
function lyricsText(bytes: Buffer): Buffer {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return Buffer.from(new TextDecoder('utf-16le').decode(bytes));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(new TextDecoder('utf-16be').decode(bytes));
  return bytes;
}

export function createApp(deps: AppDeps): (req: IncomingMessage, res: ServerResponse) => void {
  const { config, library, pairing, secret } = deps;
  const now = deps.now ?? Date.now;
  const log = deps.log ?? (() => {});
  const pairLimit = new RateLimiter(config.pairAttempts ?? DEFAULT_PAIR_ATTEMPTS, PAIR_WINDOW_MS);
  const inviteLimit = new RateLimiter(DEVICE_INVITES, PAIR_WINDOW_MS);
  const paths = new LibraryPaths(config.roots);
  const moved = new MovedRecord(config.roots);
  // Who has the player open, and what they are playing: kept in memory only.
  const hub = deps.hub ?? new LiveHub(now);
  const { listening, lyricLinks } = deps;
  const tags = deps.tags ?? new TagCache();
  /** When each device last asked for a rescan. */
  const scanAsked = new Map<string, number>();

  function requireDevice(req: IncomingMessage): Device {
    const match = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '');
    const device = match ? pairing.authenticate(match[1]) : null;
    if (!device) throw new HttpError(401, 'unauthorized');
    return device;
  }

  function allow(req: IncomingMessage, ...methods: string[]): void {
    const method = req.method === 'HEAD' ? 'GET' : req.method ?? '';
    if (!methods.includes(method)) throw new HttpError(405, 'method-not-allowed');
  }

  /** The file a track id names. The id is checked here on every request; no scan has to have listed it. */
  async function requireTrack(id: string): Promise<ResolvedTrack> {
    const track = await paths.resolveTrack(id);
    if (!track) throw new HttpError(404, 'not-found');
    return track;
  }

  /**
   * The song whose lyrics `id` borrows, or null when it has no link or the source can't be found. A source that is
   * gone from its path but has a record of where it went is followed, and the link is repaired.
   */
  async function linkedSource(id: string): Promise<ResolvedTrack | null> {
    const link = lyricLinks?.get(id);
    if (!lyricLinks || !link) return null;
    const source = await paths.resolveTrack(link.from);
    if (source) return source;
    const old = decodeTrackId(link.from);
    const where = old === null ? undefined : await moved.lookup(old);
    if (!where) return null;
    const [root, ...rest] = where.split('/');
    const fresh = encodeTrackId(root, rest);
    const found = await paths.resolveTrack(fresh);
    if (!found) return null;
    try {
      lyricLinks.repoint(id, fresh);
    } catch {
      // A repair that can't be saved is made again on the next read; the song still has its lyrics now.
    }
    return found;
  }

  /** The id the song `id` named has now, when its file is gone and a record says where its copy went. */
  async function movedTo(id: string): Promise<string | null> {
    const old = decodeTrackId(id);
    if (old === null || (await paths.resolveTrack(id))) return null;
    const where = await moved.lookup(old);
    if (!where) return null;
    const [root, ...rest] = where.split('/');
    const fresh = encodeTrackId(root, rest);
    return (await paths.resolveTrack(fresh)) ? fresh : null;
  }

  /**
   * Moves the links of songs whose album was replaced to the songs' fresh copies, so a link outlives a replacement
   * though no player asked where the song went. Done again only when the records of moves or the links change.
   */
  let swept = '';
  let sweeping: Promise<void> | null = null;
  async function sweepOnce(links: LyricLinkStore): Promise<void> {
    try {
      const key = `${await moved.signature()}#${links.version}`;
      if (key === swept) return;
      for (const id of [...links.all().keys()]) {
        const fresh = await movedTo(id);
        if (fresh) links.rekey(id, fresh);
      }
      swept = `${await moved.signature()}#${links.version}`;
    } catch {
      // A sweep that can't be saved is made again next time.
    }
  }
  function sweepLinks(): Promise<void> {
    if (!lyricLinks) return Promise.resolve();
    sweeping ??= sweepOnce(lyricLinks).finally(() => { sweeping = null; });
    return sweeping;
  }
  void sweepLinks();

  /** The tracks with the lyrics they borrow: the source's files, marked, and who the source is. */
  async function withLinks(list: NasTrack[]): Promise<NasTrack[]> {
    if (!lyricLinks) return list;
    await sweepLinks();
    return Promise.all(list.map(async (track) => {
      const source = await linkedSource(track.id);
      if (!source) return track;
      const [read] = await tags.readAll([source.audioPath]);
      return {
        ...track,
        lyrics: lyricsList(await paths.lyricsOf(source)).map((file) => ({ ...file, borrowed: true as const })),
        lyricsFrom: { id: lyricLinks.get(track.id)!.from, title: read.title || stemOf(source.name), artist: read.artist },
      };
    }));
  }

  /**
   * The address of the cover of the folder at `folderPath` (as the browser names it). Signed until the end of the
   * day after next, so it stays the same all day and a browser keeps the picture.
   */
  function coverUrl(folderPath: string): string {
    const exp = (Math.floor(now() / 86_400_000) + 2) * 86_400;
    return `${config.publicBase}cover?path=${encodeURIComponent(folderPath)}&exp=${exp}&sig=${signTicket(secret, `cover:${folderPath}`, exp)}`;
  }

  async function browse(browsePath: string): Promise<BrowseResponse> {
    if (!browsePath) {
      const folders = config.roots.map((root) => ({ name: root.name, path: root.name }));
      return { serverName: config.serverName, path: '', parent: null, folders, tracks: [], cover: null };
    }
    const folder = await paths.resolveFolder(browsePath);
    if (!folder) throw new HttpError(404, 'not-found');
    let listing: FolderListing;
    try {
      listing = await listFolder(folder.real, folder.rootReal);
    } catch {
      throw new HttpError(404, 'not-found');
    }
    const here = [folder.root.name, ...folder.parts];
    // The songs stay in file-name order; their tags name them. Tags are read the first time a folder is opened
    // and remembered while the files don't change (tag-cache.ts).
    const files = [...listing.audio].sort(byNameNumeric);
    const read = await tags.readAll(files.map((file) => file.path));
    const tracks = await withLinks(files.map((file, i) => nasTrack(here, file, read[i])));
    return {
      cover: (await findCover(folder.real)) ? coverUrl(here.join('/')) : null,
      serverName: config.serverName,
      path: here.join('/'),
      parent: here.slice(0, -1).join('/'),
      folders: listing.folders.map((entry) => ({ name: entry.name, path: [...here, entry.name].join('/') })).sort(byNameNumeric),
      tracks,
    };
  }

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://server.invalid');
    } catch {
      throw new HttpError(400, 'bad-request');
    }
    if (!url.pathname.startsWith(config.basePath)) throw new HttpError(404, 'not-found');
    const parts = url.pathname.slice(config.basePath.length).split('/');

    if (parts.length === 1 && parts[0] === 'health') {
      allow(req, 'GET');
      sendJson(req, res, 200, { ok: true, name: 'taiko-server', version: BUILD.version } satisfies HealthResponse);
      return;
    }

    if (parts.length === 1 && parts[0] === 'pair') {
      allow(req, 'POST');
      // The address is the connection's own. Behind a reverse proxy that is the proxy's, so the limit is then shared
      // by everyone, which is still a limit; a forwarded header isn't believed, because anyone can send one.
      if (!pairLimit.allow(req.socket.remoteAddress ?? 'unknown', now())) throw new HttpError(429, 'too-many-attempts');
      const body = await readJsonBody(req);
      const deviceName = typeof body.deviceName === 'string' ? body.deviceName.trim() : '';
      if (typeof body.code !== 'string' || !deviceName || deviceName.length > MAX_DEVICE_NAME_LENGTH) {
        throw new HttpError(400, 'bad-request');
      }
      const paired = pairing.redeem(body.code, deviceName);
      if (!paired) throw new HttpError(403, 'bad-code');
      log(`paired a device: "${paired.device.name}" (${paired.device.id})`);
      sendJson(req, res, 200, { token: paired.token, serverName: config.serverName, deviceName: paired.device.name, user: publicUser(pairing.userOf(paired.device)) } satisfies PairResponse);
      return;
    }

    if (parts.length === 1 && parts[0] === 'me') {
      allow(req, 'GET', 'DELETE');
      const device = requireDevice(req);
      if (req.method === 'DELETE') {
        pairing.removeDevice(device.id);
        log(`a device unpaired itself: "${device.name}" (${device.id})`);
        res.writeHead(204).end();
        return;
      }
      sendJson(req, res, 200, { serverName: config.serverName, deviceName: device.name, user: publicUser(pairing.userOf(device)), server: { version: BUILD.version, channel: BUILD.channel, commit: BUILD.commit } } satisfies MeResponse);
      return;
    }

    if (parts.length === 1 && parts[0] === 'cover') {
      allow(req, 'GET');
      // No token here, as for audio: the signature in the address is the permission, for this folder only.
      const coverPath = url.searchParams.get('path') ?? '';
      const check = verifyTicket(secret, `cover:${coverPath}`, url.searchParams.get('exp') ?? '', url.searchParams.get('sig') ?? '', Math.floor(now() / 1000));
      if (check !== 'ok') throw new HttpError(403, check === 'expired' ? 'expired-ticket' : 'bad-ticket');
      const folder = await paths.resolveFolder(coverPath);
      const cover = folder ? await findCover(folder.real, url.searchParams.get('size') === 'small') : null;
      if (!cover || !(await sendCover(req, res, cover))) throw new HttpError(404, 'not-found');
      return;
    }

    if (parts.length === 1 && parts[0] === 'browse') {
      allow(req, 'GET');
      requireDevice(req);
      sendJson(req, res, 200, await browse(url.searchParams.get('path') ?? ''));
      return;
    }

    if (parts.length === 1 && parts[0] === 'library') {
      allow(req, 'GET');
      requireDevice(req);
      // The covers' addresses are made now, not at scan time: they change by the day.
      sendJson(req, res, 200, {
        serverName: config.serverName,
        enabled: library.enabled,
        scanning: library.scanning,
        scannedAt: library.scannedAt,
        albums: library.albums.map(({ hasCover, ...album }) => ({ ...album, cover: hasCover ? `${coverUrl(album.path)}&size=small` : null })),
      } satisfies LibraryResponse);
      return;
    }

    if (parts.length === 2 && parts[0] === 'library' && parts[1] === 'lookup') {
      allow(req, 'POST');
      requireDevice(req);
      const body = await readJsonBody(req, false, MAX_LOOKUP_BODY_BYTES);
      const keys = (value: unknown): string[] => {
        if (value === undefined) return [];
        if (!Array.isArray(value) || value.length > MAX_LOOKUP_KEYS || !value.every((key) => typeof key === 'string' && key.length <= MAX_LOOKUP_KEY_CHARS)) throw new HttpError(400, 'bad-request');
        return value as string[];
      };
      sendJson(req, res, 200, { tracks: await withLinks(library.lookup(keys(body.appleSongIds), keys(body.isrcs))) } satisfies LookupResponse);
      return;
    }

    if (parts.length === 2 && parts[0] === 'library' && parts[1] === 'artist') {
      allow(req, 'GET');
      requireDevice(req);
      const name = url.searchParams.get('name') ?? '';
      if (!name.trim() || name.length > MAX_SEARCH_CHARS) throw new HttpError(400, 'bad-request');
      sendJson(req, res, 200, { tracks: await withLinks(library.byArtist(name)) } satisfies ArtistResponse);
      return;
    }

    if (parts.length === 2 && parts[0] === 'library' && parts[1] === 'search') {
      allow(req, 'GET');
      requireDevice(req);
      const query = url.searchParams.get('q') ?? '';
      if (query.length > MAX_SEARCH_CHARS) throw new HttpError(400, 'bad-request');
      const tracks = library.search(query);
      const inLyrics = library.searchLyrics(query, new Set(tracks.map((track) => track.id)));
      const linked = await withLinks(inLyrics.map((match) => match.track));
      const lyrics = inLyrics.map((match, index) => ({ ...match, track: linked[index] }));
      sendJson(req, res, 200, { tracks: await withLinks(tracks), ...(lyrics.length ? { lyrics } : {}) } satisfies SearchResponse);
      return;
    }

    if (parts.length === 2 && parts[0] === 'library' && parts[1] === 'scan') {
      allow(req, 'POST');
      const device = requireDevice(req);
      // Asked again too soon, a device is told nothing started; whatever scan is running carries on.
      const at = now();
      const last = scanAsked.get(device.id);
      let started = false;
      if (last === undefined || at - last >= SCAN_REQUEST_GAP_MS) {
        scanAsked.set(device.id, at);
        started = library.scan();
      }
      sendJson(req, res, 200, { started } satisfies ScanResponse);
      return;
    }

    if (listening && parts[0] === 'favourites' && parts.length === 1) {
      allow(req, 'GET');
      const device = requireDevice(req);
      sendJson(req, res, 200, listening.favourites(device.userId) satisfies FavouritesResponse);
      return;
    }

    if (listening && parts[0] === 'favourites' && parts.length === 3 && (parts[1] === 'songs' || parts[1] === 'albums')) {
      allow(req, 'PUT', 'DELETE');
      const device = requireDevice(req);
      const on = req.method === 'PUT';
      const named = decodeTrackId(parts[2]);
      if (named === null) throw new HttpError(400, 'bad-request');
      const body = on ? await readJsonBody(req) : {};
      let kept: boolean;
      if (parts[1] === 'songs') {
        const track = on ? toSavedTrack(body.track) : null;
        if (on && (!track || track.id !== parts[2])) throw new HttpError(400, 'bad-request');
        kept = listening.setSong(device.userId, track ?? { id: parts[2], title: '', artist: '', album: '', trackNumber: null, discNumber: null, durationSeconds: null }, on);
      } else {
        const title = typeof body.title === 'string' ? body.title.slice(0, 500) : '';
        const artist = typeof body.artist === 'string' ? body.artist.slice(0, 500) : '';
        kept = listening.setAlbum(device.userId, { path: named, title, artist }, on);
      }
      if (!kept) throw new HttpError(400, 'too-many');
      res.writeHead(204).end();
      return;
    }

    if (listening && parts[0] === 'plays' && parts.length === 1) {
      allow(req, 'POST');
      const device = requireDevice(req);
      const body = await readJsonBody(req);
      const track = toSavedTrack(body.track);
      if (!track || decodeTrackId(track.id) === null) throw new HttpError(400, 'bad-request');
      listening.addPlay(device.userId, track, typeof body.at === 'string' ? body.at : undefined);
      res.writeHead(204).end();
      return;
    }

    if (listening && parts[0] === 'plays' && parts.length === 2 && parts[1] === 'counts') {
      allow(req, 'POST');
      const device = requireDevice(req);
      const { ids } = await readJsonBody(req, false, MAX_MOVED_BODY_BYTES);
      if (!Array.isArray(ids) || ids.length > MAX_MOVED_IDS || !ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'bad-request');
      sendJson(req, res, 200, { counts: listening.counts(device.userId, ids as string[]) } satisfies PlayCountsResponse);
      return;
    }

    if (listening && parts[0] === 'history' && parts.length === 1) {
      allow(req, 'GET');
      const device = requireDevice(req);
      sendJson(req, res, 200, listening.history(device.userId) satisfies HistoryResponse);
      return;
    }

    if (parts.length === 1 && parts[0] === 'events') {
      allow(req, 'GET');
      const device = requireDevice(req);
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
      res.write(': connected\n\n');
      const leave = hub.connect(device, res);
      req.on('close', leave);
      return;
    }

    if (parts.length === 1 && parts[0] === 'state') {
      allow(req, 'POST');
      const device = requireDevice(req);
      const body = await readJsonBody(req, false, MAX_STATE_BODY_BYTES);
      const number = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined);
      const state: Partial<PlaybackState> = {};
      if (typeof body.playing === 'boolean') state.playing = body.playing;
      for (const key of ['position', 'at', 'duration'] as const) {
        const value = number(body[key]);
        if (value !== undefined) state[key] = value;
      }
      if ('track' in body) state.track = toSavedTrack(body.track);
      if (Array.isArray(body.queue)) {
        // The queue and its order go together: an order that doesn't fit the queue is left out.
        const queue = acceptTracks(body.queue.slice(0, MAX_SHARED_QUEUE)) ?? [];
        const order = Array.isArray(body.order) ? body.order : [];
        state.queue = queue;
        state.order = order.length === queue.length && new Set(order).size === queue.length && order.every((index) => Number.isInteger(index) && index >= 0 && index < queue.length)
          ? order as number[] : queue.map((_, index) => index);
      }
      hub.setState(device, state);
      res.writeHead(204).end();
      return;
    }

    if (parts.length === 3 && parts[0] === 'devices' && parts[2] === 'command') {
      allow(req, 'POST');
      const device = requireDevice(req);
      const body = await readJsonBody(req);
      const actions = ['play', 'pause', 'next', 'previous', 'seek'];
      if (typeof body.action !== 'string' || !actions.includes(body.action)) throw new HttpError(400, 'bad-request');
      const value = typeof body.value === 'number' && Number.isFinite(body.value) && body.value >= 0 ? body.value : undefined;
      if (body.action === 'seek' && value === undefined) throw new HttpError(400, 'bad-request');
      const command: RemoteCommand = { action: body.action as RemoteCommand['action'], ...(value !== undefined ? { value } : {}) };
      if (!hub.command(device, parts[1], command)) throw new HttpError(404, 'not-found');
      res.writeHead(204).end();
      return;
    }

    if (parts.length === 1 && parts[0] === 'room') {
      allow(req, 'POST', 'DELETE');
      const device = requireDevice(req);
      hub.share(device, pairing.userOf(device).name, req.method === 'POST');
      res.writeHead(204).end();
      return;
    }

    if (parts.length === 3 && parts[0] === 'rooms' && parts[2] === 'join') {
      allow(req, 'POST', 'DELETE');
      const device = requireDevice(req);
      if (!hub.follow(device, req.method === 'POST' ? parts[1] : null)) throw new HttpError(404, 'not-found');
      res.writeHead(204).end();
      return;
    }

    if (parts.length === 1 && parts[0] === 'moved') {
      allow(req, 'POST');
      requireDevice(req);
      const { ids } = await readJsonBody(req, false, MAX_MOVED_BODY_BYTES);
      if (!Array.isArray(ids) || ids.length > MAX_MOVED_IDS || !ids.every((id) => typeof id === 'string')) throw new HttpError(400, 'bad-request');
      const found: Record<string, string | null> = {};
      // A song has moved when its file is gone and a record says where its fresh copy is, and that copy is there.
      const look = async (id: string): Promise<void> => {
        const old = decodeTrackId(id);
        if (old === null || (await paths.resolveTrack(id))) return;
        const where = await moved.lookup(old);
        if (where === undefined) return;
        if (!where) {
          found[id] = null;
          return;
        }
        const [root, ...rest] = where.split('/');
        const fresh = encodeTrackId(root, rest);
        if (!(await paths.resolveTrack(fresh))) return;
        found[id] = fresh;
        lyricLinks?.rekey(id, fresh);
      };
      const asked = [...new Set(ids as string[])];
      for (let at = 0; at < asked.length; at += 16) await Promise.all(asked.slice(at, at + 16).map(look));
      sendJson(req, res, 200, { moved: found } satisfies MovedResponse);
      return;
    }

    if (parts.length === 1 && parts[0] === 'invite') {
      allow(req, 'POST');
      const device = requireDevice(req);
      // For another device of the same user, so nobody needs the owner for each new phone. Counted like pairing attempts.
      if (!inviteLimit.allow(device.id, now())) throw new HttpError(429, 'too-many-attempts');
      const { code, expiresAt } = pairing.createCode(DEVICE_INVITE_DAYS, device.userId);
      log(`"${device.name}" made an invite for another device of ${pairing.userOf(device).name}`);
      const origin = req.headers.origin;
      const app = config.appOrigins.find((allowed) => allowed === origin) ?? config.appOrigins[0] ?? '';
      sendJson(req, res, 200, { code, link: `${app}/#pair=${encodeURIComponent(config.publicBase)}&code=${code}`, expiresAt } satisfies InviteResponse);
      return;
    }

    if (parts.length === 2 && parts[0] === 'playlists' && parts[1] === 'shared') {
      allow(req, 'GET');
      const device = requireDevice(req);
      const names = new Map(pairing.listUsers().map((user) => [user.id, user]));
      const playlists = deps.playlists.sharedWith(device.userId).flatMap(({ ownerId, playlist }): SharedPlaylist[] => {
        const owner = names.get(ownerId);
        // (Which folder its owner files it under is the owner's business.)
        const { folder: _folder, ...shown } = playlist;
        return owner ? [{ ...shown, access: playlist.access === 'collaborative' ? 'collaborative' : 'public', owner: { id: owner.id, name: owner.name } }] : [];
      });
      sendJson(req, res, 200, { playlists } satisfies SharedPlaylistsResponse);
      return;
    }

    if (parts.length === 4 && parts[0] === 'playlists' && parts[1] === 'shared') {
      allow(req, 'PUT');
      const device = requireDevice(req);
      const owner = pairing.listUsers().find((user) => user.id === parts[2]);
      const tracks = acceptTracks((await readJsonBody(req, false, MAX_PLAYLISTS_BODY_BYTES)).tracks);
      if (!tracks) throw new HttpError(400, 'bad-request');
      const changed = owner && owner.id !== device.userId ? deps.playlists.replaceTracks(owner.id, decodeURIComponent(parts[3]), tracks) : 'missing';
      if (changed === 'missing' || !owner) throw new HttpError(404, 'not-found');
      if (changed === 'closed') throw new HttpError(403, 'not-collaborative');
      log(`"${changed.name}" (${owner.name}'s playlist) changed by ${pairing.userOf(device).name}: now ${changed.tracks.length} songs`);
      const { folder: _folder, ...shown } = changed;
      sendJson(req, res, 200, { ...shown, access: 'collaborative', owner: { id: owner.id, name: owner.name } } satisfies SharedPlaylist);
      return;
    }

    if (parts.length === 1 && parts[0] === 'playlists') {
      allow(req, 'GET', 'PUT');
      const device = requireDevice(req);
      if (req.method !== 'PUT') {
        sendJson(req, res, 200, { ...deps.playlists.of(device.userId), details: true } satisfies PlaylistsResponse);
        return;
      }
      const body = await readJsonBody(req, false, MAX_PLAYLISTS_BODY_BYTES);
      const playlists = acceptPlaylists(body.playlists);
      if (typeof body.base !== 'number' || !Number.isSafeInteger(body.base) || body.base < 0 || !playlists) throw new HttpError(400, 'bad-request');
      const saved = deps.playlists.replace(device.userId, body.base, playlists);
      if (!saved) throw new HttpError(409, 'conflict');
      log(`playlists changed by "${device.name}": now ${saved.playlists.length}, version ${saved.version}`);
      sendJson(req, res, 200, { ...saved, details: true } satisfies PlaylistsResponse);
      return;
    }

    if (parts.length === 3 && parts[0] === 'tracks' && parts[2] === 'ticket') {
      allow(req, 'POST');
      requireDevice(req);
      const { fromSeconds = 0, lan = false }: TicketRequest = await readJsonBody(req, true);
      if (typeof fromSeconds !== 'number' || !Number.isFinite(fromSeconds) || fromSeconds < 0) throw new HttpError(400, 'bad-request');
      // A Cast speaker or TV fetches the audio itself, from the home network.
      const base = lan === true ? config.lanBase ?? '' : config.publicBase;
      if (!base) throw new HttpError(409, 'no-lan');
      const track = await requireTrack(parts[1]);
      // For a FLAC file, the frame holding `fromSeconds`; any other file (or a damaged one) is played whole.
      const seek = await flacSeek(track.audioPath, fromSeconds);
      const exp = Math.floor(now() / 1000) + TICKET_LIFETIME_SECONDS;
      const sig = signTicket(secret, parts[1], exp);
      // `at` isn't signed: it only chooses where in an already permitted file to start, and the audio route checks it.
      const at = seek.at === null ? '' : `&at=${seek.at}`;
      sendJson(req, res, 200, {
        url: `${base}tracks/${parts[1]}/audio?exp=${exp}&sig=${sig}${at}`,
        expiresAt: new Date(exp * 1000).toISOString(),
        exactSeek: seek.exactSeek,
        startSeconds: seek.startSeconds,
        totalSeconds: seek.totalSeconds,
      } satisfies TicketResponse);
      return;
    }

    if (lyricLinks && parts.length === 3 && parts[0] === 'tracks' && parts[2] === 'lyrics-from') {
      allow(req, 'PUT', 'DELETE');
      const device = requireDevice(req);
      const id = parts[1];
      let from: string | null = null;
      if (req.method === 'PUT') {
        const body = await readJsonBody(req);
        if (typeof body.from !== 'string' || body.from === id) throw new HttpError(400, 'bad-request');
        from = body.from;
      }
      const track = await paths.resolveTrack(id);
      const source = from === null ? null : await paths.resolveTrack(from);
      if (!track || (from !== null && !source)) throw new HttpError(404, 'unknown-track');
      let listing: FolderListing;
      try {
        listing = await listFolder(track.folder.real, track.folder.rootReal);
      } catch {
        throw new HttpError(404, 'unknown-track');
      }
      const entry = listing.audio.find((song) => song.name === track.name);
      if (!entry) throw new HttpError(404, 'unknown-track');
      const who = pairing.userOf(device).name;
      const place = (found: ResolvedTrack) => [found.folder.root.name, ...found.folder.parts, found.name].join('/');
      if (from !== null && source) {
        lyricLinks.set(id, from, pairing.userOf(device).id);
        log(`${who} set the lyrics of ${place(track)} from ${place(source)}`);
      } else {
        lyricLinks.clear(id);
        log(`${who} stopped using borrowed lyrics for ${place(track)}`);
      }
      const [read] = await tags.readAll([track.audioPath]);
      const [answer] = await withLinks([nasTrack([track.folder.root.name, ...track.folder.parts], entry, read)]);
      sendJson(req, res, 200, answer);
      return;
    }

    if (parts.length === 4 && parts[0] === 'tracks' && parts[2] === 'lyrics') {
      allow(req, 'GET');
      requireDevice(req);
      const track = await requireTrack(parts[1]);
      // The same listing the browser shows (files over 5 MB already left out), so the index means the same file.
      const file = /^\d{1,4}$/.test(parts[3]) ? (await paths.lyricsOf((await linkedSource(parts[1])) ?? track))[Number(parts[3])] : undefined;
      if (!file) throw new HttpError(404, 'not-found');
      let text: Buffer;
      try {
        text = lyricsText(await readFile(file.path));
      } catch {
        throw new HttpError(404, 'not-found');
      }
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': text.length, 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : text);
      return;
    }

    if (parts.length === 3 && parts[0] === 'tracks' && parts[2] === 'audio') {
      allow(req, 'GET');
      // No token here: the signed ticket in the query string is the permission.
      const check = verifyTicket(secret, parts[1], url.searchParams.get('exp') ?? '', url.searchParams.get('sig') ?? '', Math.floor(now() / 1000));
      if (check !== 'ok') throw new HttpError(403, check === 'expired' ? 'expired-ticket' : 'bad-ticket');
      const atText = url.searchParams.get('at');
      if (atText !== null && !/^\d{1,15}$/.test(atText)) throw new HttpError(400, 'bad-request');
      const track = await requireTrack(parts[1]);
      const sent = await sendAudioFile(req, res, track.audioPath, atText === null ? undefined : Number(atText));
      if (sent === 'missing') throw new HttpError(404, 'not-found');
      if (sent === 'bad-start') throw new HttpError(400, 'bad-request');
      return;
    }

    throw new HttpError(404, 'not-found');
  }

  return (req, res) => {
    const origin = req.headers.origin;
    const allowed = originAllowed(origin, config.appOrigins);
    res.setHeader('Vary', 'Origin');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin!);
      res.setHeader('Access-Control-Expose-Headers', 'content-range, accept-ranges, content-length');
    }
    if (req.method === 'OPTIONS') {
      if (allowed) {
        res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type, range');
        res.setHeader('Access-Control-Max-Age', '600');
        // Chrome asks this before a public page may call a server on a private address (a NAS reached over the LAN).
        if (req.headers['access-control-request-private-network']) res.setHeader('Access-Control-Allow-Private-Network', 'true');
      }
      res.writeHead(204).end();
      return;
    }
    route(req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof HttpError) {
        sendError(req, res, error.status, error.code);
      } else {
        log(`request failed: ${String(error)}`);
        sendError(req, res, 500, 'server-error');
      }
    });
  };
}
