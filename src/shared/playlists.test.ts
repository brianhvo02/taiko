import { describe, expect, it } from 'vitest';
import { MAX_MISSING_LISTED, MAX_PLAYLIST_DESCRIPTION, NEVER_SYNCED, acceptPlaylists, noteChanges, reconcile, toAppleLink, toPlaylists, toSavedTrack, withStaleCopy, withoutLostTransitions } from './playlists';
import type { Playlist } from './playlists';

const song = (id: string) => ({ id, title: id, artist: '', album: '', trackNumber: null, discNumber: null, durationSeconds: null });
const list = (id: string, ...songs: string[]): Playlist => ({ id, name: id, tracks: songs.map(song) });

describe('reconcile', () => {
  it('adds what a device had before sharing began, the first time', () => {
    const merged = reconcile([list('a', 'x'), list('b')], [list('b', 'y'), list('c')], NEVER_SYNCED);
    expect(merged.playlists.map((p) => p.id)).toEqual(['b', 'c', 'a']);
    // The NAS's copy of a playlist both have is kept.
    expect(merged.playlists[0].tracks).toHaveLength(1);
    expect(merged.push).toBe(true);
    expect(reconcile([], [list('c')], NEVER_SYNCED)).toEqual({ playlists: [list('c')], push: false });
  });

  it('takes the NAS as it is when nothing changed here, dropping what another device deleted', () => {
    const merged = reconcile([list('a'), list('gone')], [list('a', 'x'), list('new')], { version: 3, dirty: [], deleted: [] });
    expect(merged).toEqual({ playlists: [list('a', 'x'), list('new')], push: false });
  });

  it('sends what was made, changed and deleted here', () => {
    const local = [list('a', 'mine'), list('made')];
    const merged = reconcile(local, [list('a', 'theirs'), list('b'), list('c')], { version: 3, dirty: ['a', 'made'], deleted: ['b'] });
    expect(merged.playlists).toEqual([list('a', 'mine'), list('c'), list('made')]);
    expect(merged.push).toBe(true);
    // Changed here but deleted elsewhere: the change brings it back.
    expect(reconcile([list('a', 'mine')], [], { version: 3, dirty: ['a'], deleted: [] }).playlists).toEqual([list('a', 'mine')]);
  });
});

describe('noteChanges', () => {
  it('marks playlists made, changed and deleted', () => {
    const a = list('a');
    const b = list('b');
    const sync = noteChanges([a, b], [{ ...a, name: 'renamed' }, list('c')], { version: 2, dirty: ['b'], deleted: [] });
    expect(sync).toEqual({ version: 2, dirty: ['a', 'c'], deleted: ['b'] });
    // The same list changes nothing; a deleted playlist made again is no longer deleted.
    expect(noteChanges([a], [a], { version: 2, dirty: [], deleted: [] })).toEqual({ version: 2, dirty: [], deleted: [] });
    expect(noteChanges([], [b], sync).deleted).toEqual([]);
  });
});

describe('transitions', () => {
  it('are kept with the playlist, inside what the player allows, and dropped when they are not transitions', () => {
    const kept = acceptPlaylists([{ ...list('a', 'x', 'y'), transitions: {
      'x>y': { kind: 'fade', seconds: 99, leave: 12.34, startAt: -3, extra: true },
      'y>x': { kind: 'cut', seconds: 8, leave: 500, startAt: 2 },
      'x>z': { kind: 'wipe', seconds: 4 },
      nonsense: 'yes',
    } }]);
    expect(kept![0].transitions).toEqual({
      'x>y': { kind: 'fade', seconds: 20, leave: 12.3, startAt: 0 },
      'y>x': { kind: 'cut', seconds: 0, leave: 120, startAt: 2 },
    });
    expect(acceptPlaylists([{ ...list('a'), transitions: { 'x>y': 1 } }])![0]).not.toHaveProperty('transitions');
  });

  it('go when one of their two songs leaves the playlist', () => {
    const fade = { kind: 'fade' as const, seconds: 4, leave: 0, startAt: 0 };
    const playlist = { ...list('a', 'x', 'y'), transitions: { 'x>y': fade, 'y>z': fade } };
    expect(withoutLostTransitions(playlist).transitions).toEqual({ 'x>y': fade });
    expect(withoutLostTransitions({ ...list('a', 'x'), transitions: { 'x>y': fade } })).not.toHaveProperty('transitions');
  });
});

describe('toSavedTrack', () => {
  it('keeps a song\'s Apple id and ISRC', () => {
    expect(toSavedTrack({ ...song('x'), appleSongId: '101', isrc: 'JPAB12600001', lyrics: [] })).toEqual({ ...song('x'), appleSongId: '101', isrc: 'JPAB12600001' });
  });
});

describe('acceptPlaylists', () => {
  it('keeps playlists and drops fields that are not theirs', () => {
    expect(acceptPlaylists([{ id: 'a', name: 'A', extra: 1, tracks: [{ ...song('x'), cover: 'http://x', lyrics: [] }] }])).toEqual([list('a', 'x')].map((p) => ({ ...p, name: 'A' })));
  });

  it('refuses anything misshapen, repeated or too long', () => {
    expect(acceptPlaylists('no')).toBeNull();
    expect(acceptPlaylists([{ id: 'a' }])).toBeNull();
    expect(acceptPlaylists([list('a'), list('a')])).toBeNull();
    expect(acceptPlaylists([{ ...list('a'), name: 'n'.repeat(81) }])).toBeNull();
    expect(acceptPlaylists([list('a', 'x'.repeat(2001))])).toBeNull();
    expect(acceptPlaylists(Array.from({ length: 501 }, (_, i) => list(`p${i}`)))).toBeNull();
  });
});

describe('the Apple Music link', () => {
  const link = { id: 'p.abc', rev: 2, missing: [{ title: 'Paper Lanterns', artist: 'Midori Vale' }], missingCount: 1 };

  it('is read as it was written', () => {
    expect(toAppleLink(link)).toEqual(link);
    expect(toAppleLink({ ...link, problem: 'Apple Music could not be reached.' })).toEqual({ ...link, problem: 'Apple Music could not be reached.' });
    expect(toAppleLink({ id: 'p.abc', rev: 0 })).toEqual({ id: 'p.abc', rev: 0, missing: [], missingCount: 0 });
  });

  it('is nothing without an id and a whole revision number', () => {
    for (const bad of [null, 'p.abc', { rev: 1 }, { id: '', rev: 1 }, { id: 5, rev: 1 }, { id: 'x'.repeat(201), rev: 1 }, { id: 'p', rev: -1 }, { id: 'p', rev: 1.5 }, { id: 'p', rev: '2' }]) {
      expect(toAppleLink(bad)).toBeNull();
    }
  });

  it('lists at most 500 missing songs, leaves out what is not one, and counts at least what it lists', () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ title: `Song ${i}`, artist: '' }));
    const cut = toAppleLink({ ...link, missing: many, missingCount: 600 })!;
    expect(cut.missing).toHaveLength(MAX_MISSING_LISTED);
    expect(cut.missingCount).toBe(600);
    const mixed = toAppleLink({ ...link, missing: [{ title: 'Kept', artist: 7 }, { artist: 'No title' }, 'x', { title: 't'.repeat(400), artist: 'a'.repeat(400) }], missingCount: 1 })!;
    expect(mixed.missing).toEqual([{ title: 'Kept', artist: '' }, { title: 't'.repeat(300), artist: 'a'.repeat(300) }]);
    expect(mixed.missingCount).toBe(2);
    expect(toAppleLink({ ...link, missingCount: 'many' })!.missingCount).toBe(1);
    expect(toAppleLink({ ...link, problem: '' })).not.toHaveProperty('problem');
    expect(toAppleLink({ ...link, problem: 'p'.repeat(400) })!.problem).toHaveLength(300);
  });

  it('stays on a stored playlist, with when it last changed', () => {
    const stored = { ...list('a', 'x'), apple: link, changedAt: '2026-12-14T03:00:00.000Z' };
    expect(toPlaylists([stored])).toEqual([stored]);
    expect(acceptPlaylists([stored])).toEqual([stored]);
  });

  it('is dropped when misshapen, and the playlist is kept', () => {
    expect(toPlaylists([{ ...list('a', 'x'), apple: { id: 5 }, changedAt: 'soon' }])).toEqual([list('a', 'x')]);
    expect(acceptPlaylists([{ ...list('a', 'x'), apple: { id: 5 }, changedAt: 12 }])).toEqual([list('a', 'x')]);
    // A playlist from before there were links is as it was.
    expect(acceptPlaylists([list('a', 'x')])).toEqual([list('a', 'x')]);
  });
});

describe('a stale copy of a linked playlist', () => {
  const linked = (rev: number, ...songs: string[]): Playlist => ({ ...list('a', ...songs), apple: { id: 'p.abc', rev, missing: [], missingCount: 0 } });
  const cut = { kind: 'cut' as const, seconds: 0, leave: 0, startAt: 0 };
  const nas = { ...linked(4, 'a', 'b', 'c'), name: 'From Apple', changedAt: '2026-12-14T03:00:00.000Z' };
  const dirty = { version: 7, dirty: ['a'], deleted: [] };

  it('adds its new songs to the NAS\'s copy, and loses its removals, order and name', () => {
    const stale = { ...linked(3, 'c', 'a', 'x'), name: 'Old name', access: 'public' as const, transitions: { 'c>a': cut, 'a>gone': cut } };
    expect(withStaleCopy(nas, stale)).toEqual({ ...linked(4, 'a', 'b', 'c', 'x'), name: 'From Apple', changedAt: nas.changedAt, access: 'public', transitions: { 'c>a': cut } });
  });

  it('is what a device\'s changed copy becomes when a sync wrote the playlist since', () => {
    const merged = reconcile([linked(3, 'c', 'a', 'x')], [nas], dirty);
    expect(merged.push).toBe(true);
    expect(merged.playlists).toEqual([{ ...linked(4, 'a', 'b', 'c', 'x'), name: 'From Apple', changedAt: nas.changedAt }]);
  });

  it('replaces the NAS\'s copy whole when no sync came between, with the link as the NAS has it', () => {
    expect(reconcile([linked(4, 'c', 'a')], [nas], dirty).playlists).toEqual([linked(4, 'c', 'a')]);
    const forged = { ...linked(4, 'c', 'a'), apple: { id: 'p.abc', rev: 4, missing: [], missingCount: 7 } };
    expect(reconcile([forged], [nas], dirty).playlists).toEqual([linked(4, 'c', 'a')]);
  });

  it('is brought together with the NAS\'s copy when the link is new to the device, or is another link at the same revision', () => {
    // The playlist was linked while this device was changing its plain copy.
    expect(reconcile([list('a', 'c', 'x')], [nas], dirty).playlists).toEqual([{ ...linked(4, 'a', 'b', 'c', 'x'), name: 'From Apple', changedAt: nas.changedAt }]);
    // Unlinked and linked again to another Apple playlist, whose count happens to match.
    const other = { ...linked(4, 'c', 'x'), apple: { id: 'p.other', rev: 4, missing: [], missingCount: 0 } };
    expect(reconcile([other], [nas], dirty).playlists).toEqual([{ ...linked(4, 'a', 'b', 'c', 'x'), name: 'From Apple', changedAt: nas.changedAt }]);
  });

  it('never brings back a link the NAS no longer has', () => {
    // The link was ended since: the device's changed copy replaces the plain playlist, as a plain playlist.
    expect(reconcile([linked(3, 'c')], [list('a', 'a', 'b')], dirty).playlists).toEqual([list('a', 'c')]);
    // The playlist is gone from the NAS, and comes back from a device that changed it: without its link.
    expect(reconcile([linked(3, 'c')], [], dirty)).toEqual({ playlists: [list('a', 'c')], push: true });
    expect(reconcile([linked(3, 'c')], [], NEVER_SYNCED).playlists).toEqual([list('a', 'c')]);
  });

  it('stays deleted when the device deleted it', () => {
    expect(reconcile([], [nas], { version: 7, dirty: [], deleted: ['a'] })).toEqual({ playlists: [], push: true });
  });

  it('keeps that a link has ended only when it says so', () => {
    expect(toAppleLink({ id: 'p.abc', rev: 5, ended: true })).toEqual({ id: 'p.abc', rev: 5, missing: [], missingCount: 0, ended: true });
    expect(toAppleLink({ id: 'p.abc', rev: 5, ended: 'yes' })).not.toHaveProperty('ended');
  });
});

describe('a description changed on one device while another changes the songs', () => {
  const described = { ...list('a', 'x', 'y'), description: 'Old words', folder: 'Evenings' };
  const reordered = { ...described, tracks: [song('y'), song('x')] };

  it('notes that the details changed only when they did', () => {
    expect(noteChanges([described], [reordered], { version: 3, dirty: [], deleted: [] }).details ?? []).toEqual([]);
    expect(noteChanges([described], [{ ...described, description: '' }], { version: 3, dirty: [], deleted: [] }).details).toEqual(['a']);
    expect(noteChanges([described], [{ ...described, folder: 'Mornings' }], { version: 3, dirty: [], deleted: [] }).details).toEqual(['a']);
    // Once noted, a later change to the songs doesn't forget it.
    expect(noteChanges([described], [reordered], { version: 3, dirty: ['a'], deleted: [], details: ['a'] }).details).toEqual(['a']);
  });

  it('keeps what the other device wrote when this one only changed the songs', () => {
    const rewritten = { ...described, description: 'Rewritten on the phone' };
    const { playlists, push } = reconcile([reordered], [rewritten], { version: 3, dirty: ['a'], deleted: [] });
    expect(push).toBe(true);
    expect(playlists[0]).toMatchObject({ description: 'Rewritten on the phone', folder: 'Evenings' });
    expect(playlists[0].tracks.map((track) => track.id)).toEqual(['y', 'x']);
  });

  it('keeps a description cleared on the other device cleared', () => {
    const { description: _gone, ...cleared } = described;
    const { playlists } = reconcile([reordered], [cleared], { version: 3, dirty: ['a'], deleted: [] });
    expect(playlists[0]).not.toHaveProperty('description');
    expect(playlists[0].folder).toBe('Evenings');
  });

  it('sends this device\'s own change to the details', () => {
    const mine = { ...reordered, description: '' };
    const { playlists } = reconcile([mine], [{ ...described, description: 'Rewritten on the phone' }], { version: 3, dirty: ['a'], deleted: [], details: ['a'] });
    expect(playlists[0].description).toBe('');
  });
});

describe('a description and a folder', () => {
  const linked = (rev: number, ...songs: string[]): Playlist => ({ ...list('a', ...songs), apple: { id: 'p.abc', rev, missing: [], missingCount: 0 } });

  it('are kept with the playlist, an empty one too, and dropped when they are not text', () => {
    const [kept] = toPlaylists([{ ...list('a', 'x'), description: 'For the\nlate train <b>home</b>', folder: 'Evenings' }]);
    expect(kept).toEqual({ ...list('a', 'x'), description: 'For the\nlate train <b>home</b>', folder: 'Evenings' });
    // Empty means "cleared", which a device has to be able to tell the NAS.
    expect(toPlaylists([{ ...list('a'), description: '', folder: '' }])).toEqual([{ ...list('a'), description: '', folder: '' }]);
    expect(toPlaylists([{ ...list('a'), description: 7, folder: ['x'] }])).toEqual([list('a')]);
    expect(toPlaylists([list('a')])).toEqual([list('a')]);
  });

  it('are refused when too long', () => {
    expect(MAX_PLAYLIST_DESCRIPTION).toBe(300);
    expect(acceptPlaylists([{ ...list('a'), description: 'd'.repeat(300), folder: 'f'.repeat(80) }])).toHaveLength(1);
    expect(acceptPlaylists([{ ...list('a'), description: 'd'.repeat(301) }])).toBeNull();
    expect(acceptPlaylists([{ ...list('a'), folder: 'f'.repeat(81) }])).toBeNull();
  });

  it('go to the NAS with a playlist changed here, and come from it with one that was not', () => {
    const mine = { ...list('a', 'x'), description: 'Mine', folder: 'Evenings' };
    const theirs = { ...list('a', 'x'), description: 'Theirs' };
    expect(reconcile([mine], [theirs], { version: 3, dirty: ['a'], deleted: [], details: ['a'] })).toEqual({ playlists: [mine], push: true });
    expect(reconcile([mine], [theirs], { version: 3, dirty: [], deleted: [] })).toEqual({ playlists: [theirs], push: false });
    // Cleared here: the empty text goes up, so the NAS knows it was cleared and not just unknown.
    expect(reconcile([{ ...list('a', 'x'), description: '' }], [theirs], { version: 3, dirty: ['a'], deleted: [], details: ['a'] }).playlists).toEqual([{ ...list('a', 'x'), description: '' }]);
  });

  it('are the device\'s on a stale copy of a linked playlist when the device has them, else the NAS\'s', () => {
    const nas = { ...linked(4, 'a', 'b'), description: 'On the NAS', folder: 'Synced' };
    expect(withStaleCopy(nas, linked(3, 'a'))).toEqual(nas);
    expect(withStaleCopy(nas, { ...linked(3, 'a'), description: 'Typed here' })).toEqual({ ...nas, description: 'Typed here' });
    expect(withStaleCopy(nas, { ...linked(3, 'a'), description: '', folder: '' })).toEqual({ ...nas, description: '', folder: '' });
    expect(withStaleCopy(linked(4, 'a'), { ...linked(3, 'a'), folder: 'Evenings' })).toEqual({ ...linked(4, 'a'), folder: 'Evenings' });
  });
});
