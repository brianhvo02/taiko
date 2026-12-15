import { describe, expect, it } from 'vitest';
import { SHORTCUTS, shortcutFor } from './shortcuts';

const press = (key: string, held: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean; code: string }> = {}) =>
  shortcutFor({ key, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...held });

describe('shortcutFor', () => {
  it('reads the keys of the list', () => {
    expect(press(' ')).toBe('toggle');
    expect(press('ArrowLeft')).toBe('back');
    expect(press('ArrowRight')).toBe('forward');
    expect(press('ArrowLeft', { shiftKey: true })).toBe('previous');
    expect(press('ArrowRight', { shiftKey: true })).toBe('next');
    expect(press('ArrowUp', { shiftKey: true })).toBe('volumeUp');
    expect(press('ArrowDown', { shiftKey: true })).toBe('volumeDown');
    expect(press('/')).toBe('search');
    expect(press('?', { shiftKey: true })).toBe('help');
    expect(press('?')).toBe('help');
  });

  it('reads a letter in either case', () => {
    const letters = { p: 'previous', n: 'next', m: 'mute', l: 'favourite', s: 'shuffle', r: 'repeat', f: 'fullScreen' } as const;
    for (const [key, action] of Object.entries(letters)) {
      expect(press(key)).toBe(action);
      expect(press(key.toUpperCase(), { shiftKey: true })).toBe(action);
    }
  });

  it('reads a character however the keyboard makes it', () => {
    // "/" is Shift+7 on a German keyboard; Space is Space with Shift held or not.
    expect(press('/', { shiftKey: true })).toBe('search');
    expect(press(' ', { shiftKey: true })).toBe('toggle');
  });

  it('reads a letter by its place on the keyboard when the layout types another alphabet', () => {
    expect(press('т', { code: 'KeyN' })).toBe('next');
    expect(press('ｍ', { code: 'KeyM' })).toBe('mute');
    expect(press('т', { code: 'KeyN', ctrlKey: true })).toBeNull();
    // A Latin letter is taken as typed: on a French keyboard the key in Q's place types A.
    expect(press('a', { code: 'KeyQ' })).toBeNull();
    expect(press('m', { code: 'Semicolon' })).toBe('mute');
  });

  it('has a row in the list for every key it reads', () => {
    const shown = SHORTCUTS.flatMap((row) => row.keys).join(' ');
    for (const cap of ['Space', '←', '→', 'N', 'P', 'Shift ↑', 'Shift ↓', 'M', 'L', 'S', 'R', 'F', '/', '?', 'Esc']) expect(shown).toContain(cap);
  });

  it('leaves the plain up and down arrows to the page', () => {
    expect(press('ArrowUp')).toBeNull();
    expect(press('ArrowDown')).toBeNull();
  });

  it("leaves the browser's own shortcuts alone", () => {
    for (const held of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) {
      expect(press('r', held)).toBeNull();
      expect(press('f', held)).toBeNull();
      expect(press('ArrowLeft', held)).toBeNull();
    }
  });

  it('knows no other key', () => {
    expect(press('x')).toBeNull();
    expect(press('Enter')).toBeNull();
  });
});

describe('SHORTCUTS', () => {
  it('lists every key with what it does', () => {
    expect(SHORTCUTS.length).toBeGreaterThanOrEqual(11);
    for (const row of SHORTCUTS) {
      expect(row.keys.length).toBeGreaterThan(0);
      expect(row.does).toMatch(/^[A-Z]/);
    }
    expect(SHORTCUTS.map((row) => row.does)).toContain('Next song');
  });
});
