/**
 * Every user's playlists, in `DATA_DIR/playlists.json`. Each user has their own set with its own `version`; a set
 * is replaced whole by its owner's devices, which say which version their change was made from and are refused
 * when the set changed in between, so they can look again and bring the two together.
 *
 * A playlist is private unless its owner says otherwise: `public` lets the other users see and play it, and
 * `collaborative` lets them change its songs too. A collaborator's change raises the owner's version, so the
 * owner's devices take it up like any other change.
 *
 * The store notes when each playlist last changed (`changedAt`): the time it first saw the playlist, or saw its name
 * or its sequence of songs differ from what was kept. A device's own value for it is never used, so the time can be
 * set beside another service's (the Apple Music sync asks which side was edited last).
 *
 * A playlist linked to Apple Music (`apple`) is guarded here, whatever player sent the change: only a copy that
 * carries the same link at the stored revision replaces the stored one whole. A copy without the link (an older player
 * drops it) or at a lower revision was made before the last sync wrote the playlist, and is brought together with
 * the stored one by `withStaleCopy`. A higher revision is the companion's own write: it is taken whole, and ends
 * the link when it says `ended`. Devices never change the link itself.
 *
 * The file is read on every request and written whole, like the pairing store. A file from before there were users
 * holds one set, which becomes the owner's.
 */
import path from 'node:path';
import { toPlaylists, withStaleCopy } from '../../src/shared/playlists';
import type { Playlist, SavedTrack } from '../../src/shared/playlists';
import { OWNER_ID } from './auth';
import { readJsonFile, writeJsonAtomic } from './store';

export interface PlaylistData {
  version: number;
  playlists: Playlist[];
}

interface PlaylistFile {
  format: 2;
  users: Record<string, PlaylistData>;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function toData(raw: unknown): PlaylistData {
  const data = isObject(raw) ? raw : {};
  const version = typeof data.version === 'number' && Number.isSafeInteger(data.version) && data.version > 0 ? data.version : 0;
  return { version, playlists: toPlaylists(data.playlists) };
}

const sameSongs = (a: Playlist, b: Playlist): boolean => a.tracks.length === b.tracks.length && a.tracks.every((track, index) => track.id === b.tracks[index].id);

/** A playlist as it will be kept: with the time it last changed, which is `now` when it is new or differs from `stored` in name or songs. */
function stamped(stored: Playlist | undefined, playlist: Playlist, now: string): Playlist {
  const { changedAt: _sent, ...rest } = playlist;
  if (!stored || stored.name !== playlist.name || !sameSongs(stored, playlist)) return { ...rest, changedAt: now };
  return stored.changedAt ? { ...rest, changedAt: stored.changedAt } : rest;
}

/**
 * A sent playlist with the description and folder the sender didn't mention: a missing key means the sender
 * doesn't know the field (an older player, the Apple Music sync), so what is stored stays.
 */
function withKept(stored: Playlist | undefined, sent: Playlist): Playlist {
  return {
    ...sent,
    ...(sent.description === undefined && stored?.description ? { description: stored.description } : {}),
    ...(sent.folder === undefined && stored?.folder ? { folder: stored.folder } : {}),
  };
}

/** A playlist as it is kept: an empty description or folder (the listener cleared it) isn't kept at all. */
function settled(playlist: Playlist): Playlist {
  const { description: said, folder: filed, ...rest } = playlist;
  // (Trimmed, so text that is only spaces and line breaks is none.)
  const description = said?.trim();
  const folder = filed?.trim();
  return { ...rest, ...(description ? { description } : {}), ...(folder ? { folder } : {}) };
}

/** A playlist a device sent, as it may replace the stored one (see the guard on linked playlists above). */
function guarded(stored: Playlist | undefined, sent: Playlist): Playlist {
  const { apple, ...unlinked } = sent;
  const has = stored?.apple;
  // No link to guard: the link sent, if it is a live one, begins here.
  if (!has) return apple && !apple.ended ? sent : unlinked;
  // A copy that carries some other link, whatever its revision, never saw this one.
  const same = apple?.id === has.id ? apple : undefined;
  if (same && same.rev > has.rev) return same.ended ? unlinked : sent;
  if (same && same.rev === has.rev) return { ...unlinked, apple: has };
  return withStaleCopy(stored, sent);
}

export class PlaylistStore {
  private readonly file: string;

  constructor(dataDir: string, private readonly now: () => Date = () => new Date()) {
    this.file = path.join(dataDir, 'playlists.json');
  }

  private read(): PlaylistFile {
    const raw = readJsonFile(this.file);
    const users: Record<string, PlaylistData> = {};
    if (isObject(raw) && isObject(raw.users)) {
      for (const [id, data] of Object.entries(raw.users)) users[id] = toData(data);
    } else if (isObject(raw)) {
      // From before there were users: one set, shared by every device. It is the owner's now.
      users[OWNER_ID] = toData(raw);
    }
    return { format: 2, users };
  }

  /** A user's own playlists. */
  of(userId: string): PlaylistData {
    return this.read().users[userId] ?? { version: 0, playlists: [] };
  }

  /** Replaces a user's playlists when they are still at version `base`. Null when another change got there first. */
  replace(userId: string, base: number, playlists: Playlist[]): PlaylistData | null {
    const file = this.read();
    const current = file.users[userId] ?? { version: 0, playlists: [] };
    if (current.version !== base) return null;
    const stored = new Map(current.playlists.map((playlist) => [playlist.id, playlist]));
    const now = this.now().toISOString();
    file.users[userId] = { version: current.version + 1, playlists: playlists.map((playlist) => settled(stamped(stored.get(playlist.id), guarded(stored.get(playlist.id), withKept(stored.get(playlist.id), playlist)), now))) };
    writeJsonAtomic(this.file, file);
    return file.users[userId];
  }

  /** The playlists other users let `userId` see, each with whose it is. */
  sharedWith(userId: string): { ownerId: string; playlist: Playlist }[] {
    return Object.entries(this.read().users)
      .filter(([ownerId]) => ownerId !== userId)
      .flatMap(([ownerId, data]) => data.playlists.filter((playlist) => playlist.access === 'public' || playlist.access === 'collaborative').map((playlist) => ({ ownerId, playlist })));
  }

  /**
   * Replaces the songs of someone's collaborative playlist. 'missing' when there is no such playlist to be seen,
   * 'closed' when it is only public.
   */
  replaceTracks(ownerId: string, playlistId: string, tracks: SavedTrack[]): Playlist | 'missing' | 'closed' {
    const file = this.read();
    const data = file.users[ownerId];
    const playlist = data?.playlists.find((candidate) => candidate.id === playlistId);
    if (!data || !playlist || !playlist.access || playlist.access === 'private') return 'missing';
    if (playlist.access !== 'collaborative') return 'closed';
    const changed = stamped(playlist, { ...playlist, tracks }, this.now().toISOString());
    file.users[ownerId] = { version: data.version + 1, playlists: data.playlists.map((candidate) => (candidate === playlist ? changed : candidate)) };
    writeJsonAtomic(this.file, file);
    return changed;
  }

  /** A user is gone: the playlists they shared pass to the owner, the private ones go. How many passed on. */
  removeUser(userId: string): number {
    const file = this.read();
    const data = file.users[userId];
    if (!data || userId === OWNER_ID) return 0;
    const kept = data.playlists.filter((playlist) => playlist.access === 'public' || playlist.access === 'collaborative');
    delete file.users[userId];
    if (kept.length) {
      const owner = file.users[OWNER_ID] ?? { version: 0, playlists: [] };
      const taken = new Set(owner.playlists.map((playlist) => playlist.id));
      // (Without the folder each was filed under: that was the other user's filing, not the owner's.)
      const passed = kept.filter((playlist) => !taken.has(playlist.id)).map(({ folder: _folder, ...playlist }) => playlist);
      file.users[OWNER_ID] = { version: owner.version + 1, playlists: [...owner.playlists, ...passed] };
    }
    writeJsonAtomic(this.file, file);
    return kept.length;
  }
}
