/**
 * What a playlist looks like in a list: the cover made from its songs' albums, and the folders playlists are filed
 * under. Pure: nothing here is stored.
 */
import type { NasAlbum } from '../shared/api';
import { albumPathOf } from './tracks';

/**
 * The pictures a playlist's cover is made of: those of the first four different albums among its songs, in order,
 * when there are four; else the first one alone; else none. An album is a song's folder; one the library doesn't
 * list, or lists without a picture, is passed over.
 */
export function playlistCovers(tracks: { id: string }[], albums: Pick<NasAlbum, 'path' | 'cover'>[]): string[] {
  // Asked for at every drawing of a list of playlists: worked out once for the same songs and albums. (Both lists
  // are replaced, never changed in place, when they change.)
  const known = worked.get(tracks);
  if (known?.albums === albums) return known.covers;
  const covers = coversOf(tracks, albums);
  worked.set(tracks, { albums, covers });
  return covers;
}

type Albums = Pick<NasAlbum, 'path' | 'cover'>[];
const worked = new WeakMap<object, { albums: Albums; covers: string[] }>();
const byPath = new WeakMap<Albums, Map<string, string | null | undefined>>();

function coversOf(tracks: { id: string }[], albums: Albums): string[] {
  let covers = byPath.get(albums);
  if (!covers) {
    covers = new Map(albums.map((album) => [album.path, album.cover]));
    byPath.set(albums, covers);
  }
  const seen = new Set<string>();
  const found: string[] = [];
  for (const track of tracks) {
    const album = albumPathOf(track);
    if (!album || seen.has(album)) continue;
    seen.add(album);
    const cover = covers.get(album);
    if (cover) found.push(cover);
    if (found.length === 4) return found;
  }
  return found.slice(0, 1);
}

/**
 * Playlists as they are listed: those filed under no folder first, then each folder in alphabetical order, the
 * playlists of each in the order they were given.
 */
export function playlistsByFolder<P extends { folder?: string }>(playlists: P[]): { folder: string; playlists: P[] }[] {
  const groups = new Map<string, P[]>();
  for (const playlist of playlists) {
    const folder = playlist.folder ?? '';
    const group = groups.get(folder);
    if (group) group.push(playlist);
    else groups.set(folder, [playlist]);
  }
  return [...groups].map(([folder, list]) => ({ folder, playlists: list }))
    .sort((a, b) => (a.folder === '' ? -1 : b.folder === '' ? 1 : a.folder.localeCompare(b.folder, undefined, { sensitivity: 'base' })));
}
