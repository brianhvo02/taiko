import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Playlist } from '../../src/shared/playlists';
import { PlaylistStore } from './playlists';
import { removeDir, tempDir, writeFile } from './test-helpers';

const song = (id: string) => ({ id, title: id, artist: '', album: '', trackNumber: null, discNumber: null, durationSeconds: null });
const list = (id: string, ...songs: string[]): Playlist => ({ id, name: id, tracks: songs.map(song) });

describe('when a playlist last changed', () => {
  let dir: string;
  let clock: Date;
  let store: PlaylistStore;
  const FIRST = '2026-12-14T03:00:00.000Z';
  const LATER = '2026-12-14T04:00:00.000Z';
  /** Sends the owner's whole set from the version it is at, and gives back what was kept. */
  const send = (...playlists: Playlist[]): Playlist[] => store.replace('owner', store.of('owner').version, playlists)!.playlists;

  beforeEach(() => {
    dir = tempDir();
    clock = new Date(FIRST);
    store = new PlaylistStore(dir, () => clock);
  });
  afterEach(() => removeDir(dir));

  it('is noted for a new playlist, and kept while its name and songs stay the same', () => {
    expect(send(list('a', 'x', 'y'))).toEqual([{ ...list('a', 'x', 'y'), changedAt: FIRST }]);
    clock = new Date(LATER);
    expect(send(list('a', 'x', 'y'))[0].changedAt).toBe(FIRST);
    expect(store.of('owner').playlists[0].changedAt).toBe(FIRST);
  });

  it('moves on with a rename, an added song, a removed song and a reorder', () => {
    for (const changed of [{ ...list('a', 'x', 'y'), name: 'Evening' }, list('a', 'x', 'y', 'z'), list('a', 'x'), list('a', 'y', 'x')]) {
      clock = new Date(FIRST);
      send();
      send(list('a', 'x', 'y'));
      clock = new Date(LATER);
      expect(send(changed)[0].changedAt).toBe(LATER);
    }
  });

  it('stays for a change to who may use it, its joins or its Apple Music link alone', () => {
    send(list('a', 'x', 'y'));
    clock = new Date(LATER);
    const link = { id: 'p.abc', rev: 1, missing: [], missingCount: 0 };
    const [kept] = send({ ...list('a', 'x', 'y'), access: 'public', transitions: { 'x>y': { kind: 'cut', seconds: 0, leave: 0, startAt: 0 } }, apple: link });
    expect(kept).toMatchObject({ access: 'public', apple: link, changedAt: FIRST });
  });

  it('is never what a device says it is', () => {
    const forged = '2001-01-01T00:00:00.000Z';
    expect(send({ ...list('a', 'x'), changedAt: forged })[0].changedAt).toBe(FIRST);
    clock = new Date(LATER);
    expect(send({ ...list('a', 'x'), changedAt: forged })[0].changedAt).toBe(FIRST);
    expect(send({ ...list('a', 'x', 'y'), changedAt: forged })[0].changedAt).toBe(LATER);
  });

  it('stays unknown for a playlist stored before it was noted, until that playlist changes', () => {
    // As a server from before this wrote it.
    writeFile(path.join(dir, 'playlists.json'), JSON.stringify({ format: 2, users: { owner: { version: 3, playlists: [list('a', 'x')] } } }));
    clock = new Date(LATER);
    expect(send(list('a', 'x'))).toEqual([list('a', 'x')]);
    expect(send(list('a', 'x', 'y'))[0].changedAt).toBe(LATER);
  });

  it('moves on when a collaborator changes the songs', () => {
    store.replace('friend', 0, [{ ...list('a', 'x'), access: 'collaborative' }]);
    clock = new Date(LATER);
    const changed = store.replaceTracks('friend', 'a', [song('x'), song('y')]);
    expect(changed).toMatchObject({ changedAt: LATER });
    expect(store.replaceTracks('friend', 'a', [song('x'), song('y')])).toMatchObject({ changedAt: LATER });
  });
});
