/**
 * Playlists as they are stored (in the browser, and on the NAS for every paired device to share), and how a
 * device's copy and the NAS's copy are brought together. Used by the player and the server, so it touches neither
 * the DOM nor Node.
 */
import type { NasTrack } from './api';

/** A NAS song as it is stored: what the folder browser said about it, without its lyrics list or cover address. */
export type SavedTrack = Omit<NasTrack, 'lyrics'>;

/**
 * Who but its owner may use a playlist: nobody (`private`, also what a missing value means), every user of the NAS
 * to see and play (`public`), or every user to change its songs as well (`collaborative`).
 */
export type PlaylistAccess = 'private' | 'public' | 'collaborative';

/**
 * How one song of a playlist hands over to the next, when the listener has shaped that join themselves: with no
 * fade (`cut`) or a crossfade of `seconds`; `leave` seconds before the first song's end (to skip an outro); and
 * starting the next song `startAt` seconds in (to skip an intro).
 */
export interface Transition {
  kind: 'cut' | 'fade';
  seconds: number;
  leave: number;
  startAt: number;
}

export const MAX_TRANSITION_SECONDS = 20;
export const MAX_TRANSITION_TRIM = 120;

/** What names a join in a playlist's `transitions`: the song before and the song after, by id. */
export const transitionKey = (from: string, to: string): string => `${from}>${to}`;

/** The most missing songs a link lists by name; `missingCount` says how many there are in all. */
export const MAX_MISSING_LISTED = 500;
const MAX_APPLE_ID = 200;
const MAX_LINK_TEXT = 300;

/**
 * What ties a playlist to an Apple Music playlist it is kept in step with. Taiko never talks to Apple: a companion
 * paired as one of the owner's devices (Ringobushi) does the syncing through the playlist routes, and only it
 * writes this. The player shows it and carries it through its own changes.
 */
export interface AppleLink {
  /** The Apple Music library playlist this one follows (`p.…`). */
  id: string;
  /** A number the companion raises each time it writes this playlist's songs, name or link. */
  rev: number;
  /** Songs of the Apple playlist that aren't on the NAS, in the playlist's order. At most `MAX_MISSING_LISTED`. */
  missing: { title: string; artist: string }[];
  /** How many are missing in all. */
  missingCount: number;
  /** Set when the last sync couldn't finish or is held: a sentence the player shows as it is. */
  problem?: string;
  /** Only ever sent, never kept: the companion's word that the link is over. The NAS then keeps the playlist without a link. */
  ended?: true;
}

export interface Playlist {
  id: string;
  name: string;
  tracks: SavedTrack[];
  /**
   * What the playlist is for, in the listener's words (line breaks allowed), and the name of the folder it is filed
   * under (one level: a name, not a path). For both, a missing key and an empty text are different things on the
   * way to the NAS: missing means the sender doesn't know the field, and the NAS keeps what it has (so an older
   * player, or the Apple Music sync, can't erase it); empty means the listener cleared it. The NAS never keeps or
   * returns an empty one.
   */
  description?: string;
  folder?: string;
  access?: PlaylistAccess;
  /** The joins the listener has shaped, by `transitionKey`. Every other join is as the player's settings say. */
  transitions?: Record<string, Transition>;
  /** Present when the playlist is kept in step with an Apple Music playlist. */
  apple?: AppleLink;
  /** ISO time the NAS last saw this playlist's name or its sequence of songs change. The NAS's alone: what a device sends is ignored. */
  changedAt?: string;
}

/** A stored link, or null when what was stored isn't one. Its lists and texts are kept inside what the NAS keeps. */
export function toAppleLink(value: unknown): AppleLink | null {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id || value.id.length > MAX_APPLE_ID) return null;
  if (typeof value.rev !== 'number' || !Number.isSafeInteger(value.rev) || value.rev < 0) return null;
  const missing = (Array.isArray(value.missing) ? value.missing : [])
    .flatMap((entry): AppleLink['missing'] => (isObject(entry) && typeof entry.title === 'string' ? [{ title: entry.title.slice(0, MAX_LINK_TEXT), artist: text(entry.artist).slice(0, MAX_LINK_TEXT) }] : []))
    .slice(0, MAX_MISSING_LISTED);
  const counted = typeof value.missingCount === 'number' && Number.isSafeInteger(value.missingCount) ? value.missingCount : 0;
  const problem = text(value.problem).slice(0, MAX_LINK_TEXT);
  return { id: value.id, rev: value.rev, missing, missingCount: Math.max(counted, missing.length), ...(problem ? { problem } : {}), ...(value.ended === true ? { ended: true } : {}) };
}

/** A stored transition, or null when what was stored isn't one. Numbers are kept inside what the player allows. */
export function toTransition(value: unknown): Transition | null {
  if (!isObject(value) || (value.kind !== 'cut' && value.kind !== 'fade')) return null;
  const within = (number: unknown, max: number): number => (typeof number === 'number' && Number.isFinite(number) ? Math.max(0, Math.min(max, Math.round(number * 10) / 10)) : 0);
  const seconds = value.kind === 'fade' ? Math.max(1, within(value.seconds, MAX_TRANSITION_SECONDS)) : 0;
  return { kind: value.kind, seconds, leave: within(value.leave, MAX_TRANSITION_TRIM), startAt: within(value.startAt, MAX_TRANSITION_TRIM) };
}

function toTransitions(value: unknown): Record<string, Transition> | null {
  if (!isObject(value)) return null;
  const out: Record<string, Transition> = {};
  for (const [key, entry] of Object.entries(value).slice(0, MAX_PLAYLIST_TRACKS)) {
    const transition = toTransition(entry);
    if (transition && key.length <= 2 * MAX_ID + 1) out[key] = transition;
  }
  return Object.keys(out).length ? out : null;
}

/** The playlist's shaped joins without those whose songs are no longer both in it. */
export function withoutLostTransitions(playlist: Playlist): Playlist {
  if (!playlist.transitions) return playlist;
  const ids = new Set(playlist.tracks.map((track) => track.id));
  const kept = Object.entries(playlist.transitions).filter(([key]) => {
    const [from, to] = key.split('>');
    return ids.has(from) && ids.has(to);
  });
  const { transitions: _all, ...rest } = playlist;
  return kept.length ? { ...rest, transitions: Object.fromEntries(kept) } : rest;
}

/**
 * A linked playlist as the NAS has it, with what can safely be taken from a device's copy made before the last
 * sync wrote it: the device's songs that the NAS's copy lacks go on the end, and its sharing and joins are kept.
 * The songs the sync added stay, so the sync never takes them for songs the listener removed (and removes them
 * from Apple Music). The device's removals, order and name from that time are lost.
 */
export function withStaleCopy(nas: Playlist, device: Playlist): Playlist {
  const has = new Set(nas.tracks.map((track) => track.id));
  const { access: _access, transitions: _transitions, ...kept } = nas;
  return withoutLostTransitions({
    ...kept,
    tracks: [...nas.tracks, ...device.tracks.filter((track) => !has.has(track.id))],
    ...(device.access ? { access: device.access } : {}),
    ...(device.transitions ? { transitions: device.transitions } : {}),
    ...(device.description !== undefined ? { description: device.description } : {}),
    ...(device.folder !== undefined ? { folder: device.folder } : {}),
  });
}

/** Someone else's playlist, as the NAS shows it to a user who may see it. */
export interface SharedPlaylist extends Playlist {
  access: 'public' | 'collaborative';
  owner: { id: string; name: string };
}

/** The most the NAS keeps: playlists, songs in one, and characters in a name or an id. */
export const MAX_PLAYLISTS = 500;
export const MAX_PLAYLIST_TRACKS = 5000;
export const MAX_PLAYLIST_NAME = 80;
export const MAX_PLAYLIST_DESCRIPTION = 300;
const MAX_ID = 2000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A stored song, or null when what was stored isn't one. */
export function toSavedTrack(value: unknown): SavedTrack | null {
  if (!isObject(value) || typeof value.id !== 'string' || !value.id || typeof value.title !== 'string') return null;
  const track: SavedTrack = {
    id: value.id,
    title: value.title,
    artist: text(value.artist),
    album: text(value.album),
    trackNumber: count(value.trackNumber),
    discNumber: count(value.discNumber),
    durationSeconds: count(value.durationSeconds),
  };
  for (const key of ['titleRoman', 'artistRoman', 'albumRoman', 'titleEnglish', 'artistEnglish', 'albumEnglish', 'appleSongId', 'isrc', 'albumArtist', 'albumArtistRoman', 'date'] as const) {
    if (typeof value[key] === 'string' && value[key]) track[key] = value[key] as string;
  }
  return track;
}

export const toSavedTracks = (value: unknown): SavedTrack[] =>
  (Array.isArray(value) ? value : []).map(toSavedTrack).filter((track): track is SavedTrack => track !== null);

/** Stored playlists, leaving out anything that isn't one. */
export function toPlaylists(value: unknown): Playlist[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry): Playlist[] => {
    if (!isObject(entry) || typeof entry.id !== 'string' || !entry.id || typeof entry.name !== 'string') return [];
    const access: { access?: PlaylistAccess } = entry.access === 'public' || entry.access === 'collaborative' ? { access: entry.access } : {};
    const transitions = toTransitions(entry.transitions);
    const apple = toAppleLink(entry.apple);
    const changedAt = typeof entry.changedAt === 'string' && Number.isFinite(Date.parse(entry.changedAt)) ? entry.changedAt : null;
    const details: Pick<Playlist, 'description' | 'folder'> = {
      ...(typeof entry.description === 'string' ? { description: entry.description } : {}),
      ...(typeof entry.folder === 'string' ? { folder: entry.folder } : {}),
    };
    return [{ id: entry.id, name: entry.name, tracks: toSavedTracks(entry.tracks), ...details, ...access, ...(transitions ? { transitions } : {}), ...(apple ? { apple } : {}), ...(changedAt ? { changedAt } : {}) }];
  });
}

/**
 * Playlists a device sent, as the NAS will keep them, or null when they are more or longer than it keeps. Unknown
 * fields are dropped, so nothing but playlists is ever stored.
 */
export function acceptPlaylists(value: unknown): Playlist[] | null {
  if (!Array.isArray(value) || value.length > MAX_PLAYLISTS) return null;
  const playlists = toPlaylists(value);
  if (playlists.length !== value.length || new Set(playlists.map((playlist) => playlist.id)).size !== playlists.length) return null;
  const long = (s: string | undefined, max: number) => (s?.length ?? 0) > max;
  for (const playlist of playlists) {
    if (long(playlist.id, MAX_ID) || long(playlist.name, MAX_PLAYLIST_NAME) || playlist.tracks.length > MAX_PLAYLIST_TRACKS) return null;
    if (long(playlist.description, MAX_PLAYLIST_DESCRIPTION) || long(playlist.folder, MAX_PLAYLIST_NAME)) return null;
    if (playlist.tracks.some((track) => Object.values(track).some((field) => typeof field === 'string' && field.length > MAX_ID))) return null;
  }
  return playlists;
}

/** Songs a collaborator sent for someone's playlist, as the NAS will keep them, or null when they are too many or too long. */
export function acceptTracks(value: unknown): SavedTrack[] | null {
  if (!Array.isArray(value) || value.length > MAX_PLAYLIST_TRACKS) return null;
  const tracks = toSavedTracks(value);
  if (tracks.length !== value.length) return null;
  if (tracks.some((track) => Object.values(track).some((field) => typeof field === 'string' && field.length > MAX_ID))) return null;
  return tracks;
}

const unlinked = ({ apple: _apple, ...playlist }: Playlist): Playlist => playlist;

/** What a device remembers about sharing its playlists with a NAS. */
export interface PlaylistSync {
  /** The version of the NAS's playlists this device last agreed with; null before the first time. */
  version: number | null;
  /** Playlists made or changed here since then, and playlists deleted here since then, by id. */
  dirty: string[];
  deleted: string[];
  /** Of the changed ones, those whose description or folder was changed here. Left out when there are none. */
  details?: string[];
}

export const NEVER_SYNCED: PlaylistSync = { version: null, dirty: [], deleted: [] };

/**
 * Brings a device's playlists and the NAS's together. The NAS's are the base. A playlist changed here since the
 * last agreement replaces the NAS's copy whole (the last change wins; two devices' changes to one playlist aren't
 * mixed), one made here is added, and one deleted here is left out. The first time, every playlist on the device
 * that the NAS doesn't have is added, so nothing made before sharing began is lost. `push` says whether the
 * result differs from the NAS's and should be sent to it.
 *
 * The link to Apple Music is the NAS's to say, never a device's: a copy changed here carries the link the NAS's
 * copy has, or none, and a playlist only this device has goes up without one. And a linked playlist isn't replaced
 * by a copy changed here unless that copy saw the same link at the same revision; otherwise a sync wrote the
 * playlist since this device last agreed, and the two are brought together by `withStaleCopy`.
 */
/** A copy changed on this device, with the description and folder the NAS has: this device didn't change those. */
function withDetailsOf(remote: Playlist, { description: _description, folder: _folder, ...changed }: Playlist): Playlist {
  return {
    ...changed,
    ...(remote.description === undefined ? {} : { description: remote.description }),
    ...(remote.folder === undefined ? {} : { folder: remote.folder }),
  };
}

export function reconcile(local: Playlist[], remote: Playlist[], sync: PlaylistSync): { playlists: Playlist[]; push: boolean } {
  const mine = new Map(local.map((playlist) => [playlist.id, playlist]));
  const theirs = new Set(remote.map((playlist) => playlist.id));
  const first = sync.version === null;
  const dirty = new Set(sync.dirty);
  const deleted = new Set(sync.deleted);
  const details = new Set(sync.details);
  let push = false;
  const playlists: Playlist[] = [];
  for (const playlist of remote) {
    if (deleted.has(playlist.id)) { push = true; continue; }
    // A description or folder this device didn't change stays as the NAS has it, so a change to the songs here
    // doesn't undo what another device wrote there.
    const held = dirty.has(playlist.id) ? mine.get(playlist.id) : undefined;
    const changed = held && !details.has(playlist.id) ? withDetailsOf(playlist, held) : held;
    if (changed) push = true;
    if (!changed) playlists.push(playlist);
    else if (!playlist.apple) playlists.push(unlinked(changed));
    else if (changed.apple?.id === playlist.apple.id && changed.apple.rev === playlist.apple.rev) playlists.push({ ...changed, apple: playlist.apple });
    else playlists.push(withStaleCopy(playlist, changed));
  }
  for (const playlist of local) {
    if (theirs.has(playlist.id) || !(first || dirty.has(playlist.id))) continue;
    playlists.push(unlinked(playlist));
    push = true;
  }
  return { playlists, push };
}

/** What changed between two lists of playlists on a device, added to what it already had to tell the NAS. */
export function noteChanges(before: Playlist[], after: Playlist[], sync: PlaylistSync): PlaylistSync {
  const was = new Map(before.map((playlist) => [playlist.id, playlist]));
  const now = new Set(after.map((playlist) => playlist.id));
  const dirty = new Set(sync.dirty);
  const deleted = new Set(sync.deleted);
  const details = new Set(sync.details);
  for (const playlist of after) {
    const old = was.get(playlist.id);
    if (old !== playlist) dirty.add(playlist.id);
    if ((old?.description ?? '') !== (playlist.description ?? '') || (old?.folder ?? '') !== (playlist.folder ?? '')) details.add(playlist.id);
    deleted.delete(playlist.id);
  }
  for (const id of was.keys()) {
    if (!now.has(id)) { deleted.add(id); dirty.delete(id); details.delete(id); }
  }
  return { version: sync.version, dirty: [...dirty], deleted: [...deleted], ...(details.size ? { details: [...details] } : {}) };
}
