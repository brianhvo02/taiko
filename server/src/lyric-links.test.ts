import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LyricLinkStore } from './lyric-links';
import { removeDir, tempDir, writeFile } from './test-helpers';

describe('LyricLinkStore', () => {
  let dir: string;
  const now = () => Date.UTC(2026, 0, 2, 3, 4, 5);
  beforeEach(() => { dir = tempDir(); });
  afterEach(() => removeDir(dir));

  it('keeps a link across a restart', () => {
    new LyricLinkStore(dir, now).set('a', 'b', 'owner');
    expect(new LyricLinkStore(dir).get('a')).toEqual({ from: 'b', by: 'owner', setAt: '2026-01-02T03:04:05.000Z' });
  });

  it('clears a link', () => {
    const store = new LyricLinkStore(dir, now);
    store.set('a', 'b', 'owner');
    store.clear('a');
    expect(store.get('a')).toBeUndefined();
    expect(new LyricLinkStore(dir).get('a')).toBeUndefined();
  });

  it('moves a link to a new id', () => {
    const store = new LyricLinkStore(dir, now);
    store.set('a', 'b', 'owner');
    store.rekey('a', 'c');
    expect(store.get('c')?.from).toBe('b');
    expect(store.get('a')).toBeUndefined();
    expect(new LyricLinkStore(dir).get('c')?.from).toBe('b');
  });

  it('keeps a link already made on the new id', () => {
    const store = new LyricLinkStore(dir, now);
    store.set('a', 'b', 'owner');
    store.set('c', 'd', 'owner');
    store.rekey('a', 'c');
    expect(store.get('c')?.from).toBe('d');
    expect(store.get('a')?.from).toBe('b');
  });

  it('repoints a link and keeps who made it and when', () => {
    const store = new LyricLinkStore(dir, now);
    store.set('a', 'b', 'owner');
    const later = new LyricLinkStore(dir, () => Date.UTC(2030, 0, 1));
    later.repoint('a', 'c');
    expect(new LyricLinkStore(dir).get('a')).toEqual({ from: 'c', by: 'owner', setAt: '2026-01-02T03:04:05.000Z' });
  });

  it('starts empty with no file, and skips damaged entries', () => {
    expect(new LyricLinkStore(dir).all().size).toBe(0);
    writeFile(path.join(dir, 'lyric-links.json'), JSON.stringify({ links: { a: { from: 3 } } }));
    expect(new LyricLinkStore(dir).get('a')).toBeUndefined();
  });
});
