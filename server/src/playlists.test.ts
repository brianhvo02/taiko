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

describe('a playlist linked to Apple Music', () => {
  let dir: string;
  let store: PlaylistStore;
  const link = (rev: number) => ({ id: 'p.abc', rev, missing: [], missingCount: 0 });
  const linked = (rev: number, ...songs: string[]): Playlist => ({ ...list('a', ...songs), apple: link(rev) });
  const send = (...playlists: Playlist[]): Playlist[] => store.replace('owner', store.of('owner').version, playlists)!.playlists;
  const ids = (playlist: Playlist): string[] => playlist.tracks.map((track) => track.id);

  beforeEach(() => {
    dir = tempDir();
    store = new PlaylistStore(dir, () => new Date('2026-12-14T03:00:00.000Z'));
    send(linked(4, 'a', 'b', 'c'));
  });
  afterEach(() => removeDir(dir));

  it('keeps what a sync wrote when a device that has not seen it sends its copy', () => {
    // A player from before there were links sends the playlist without its link.
    const [fromOld] = send(list('a', 'c', 'a', 'x'));
    expect(ids(fromOld)).toEqual(['a', 'b', 'c', 'x']);
    expect(fromOld.apple).toEqual(link(4));
    // A device that last saw an earlier sync.
    const [fromStale] = send(linked(3, 'y'));
    expect(ids(fromStale)).toEqual(['a', 'b', 'c', 'x', 'y']);
    expect(fromStale.apple).toEqual(link(4));
    expect(store.of('owner').playlists).toEqual([fromStale]);
  });

  it('takes a device\'s copy whole when it has seen the last sync, but never its word on the link', () => {
    const [kept] = send({ ...linked(4, 'c', 'a'), apple: { ...link(4), missingCount: 9, problem: 'made up' } });
    expect(ids(kept)).toEqual(['c', 'a']);
    expect(kept.apple).toEqual(link(4));
    expect(send({ ...linked(4, 'c'), apple: { ...link(4), ended: true } })[0].apple).toEqual(link(4));
  });

  it('takes the companion\'s write, which carries a higher revision, whole', () => {
    const next = { ...link(5), missing: [{ title: 'Paper Lanterns', artist: 'Midori Vale' }], missingCount: 1 };
    expect(send({ ...linked(5, 'b'), apple: next })).toMatchObject([{ tracks: [{ id: 'b' }], apple: next }]);
  });

  it('ends the link when the companion says so, and is then a playlist like any other', () => {
    const [ended] = send({ ...linked(5, 'a', 'b', 'c'), apple: { ...link(5), ended: true } });
    expect(ended).not.toHaveProperty('apple');
    expect(ids(send(list('a', 'c'))[0])).toEqual(['c']);
  });

  it('takes a copy linked to some other Apple playlist for one that has not seen this link, whatever its revision', () => {
    const other = (rev: number, ...songs: string[]): Playlist => ({ ...list('a', ...songs), apple: { ...link(rev), id: 'p.other' } });
    for (const rev of [4, 9]) {
      const [kept] = send(other(rev, 'c'));
      expect(ids(kept)).toEqual(['a', 'b', 'c']);
      expect(kept.apple).toEqual(link(4));
    }
  });

  it('lets a device delete it', () => {
    expect(send()).toEqual([]);
  });

  it('takes a link on a playlist that had none, but not one that is already ended', () => {
    send(list('b', 'x'));
    expect(send({ ...list('b', 'x'), apple: link(1) })[0].apple).toEqual(link(1));
    expect(send({ ...list('c', 'x'), apple: { ...link(1), ended: true } })[0]).not.toHaveProperty('apple');
  });
});
