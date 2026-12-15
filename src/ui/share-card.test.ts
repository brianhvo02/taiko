import { describe, expect, it } from 'vitest';
import type { Piece, Song } from '../lyrics/ttml';
import { cardLines, layoutCard } from './share-card';
import type { CardRow } from './share-card';

// Every character of Japanese is as wide as it is tall; a Latin one half that.
const measure = (text: string, size: number) => Array.from(text).length * size * (/[^\x00-\x7f]/.test(text) ? 1 : 0.5);
const WIDTH = 888;
const BOTTOM = 1010;
const word = (text: string): Piece => ({ kind: 'word', text, begin: 0, end: 1 });
const line = (original: Piece[], translation = '', background: Piece[] | null = null) =>
  ({ begin: 0, end: 1, original, roman: null, translation, side: 'start' as const, background: background ? { original: background, roman: null } : null });
const song = (...lines: ReturnType<typeof line>[]): Song =>
  ({ parts: [{ name: '', lines: lines.slice(0, 2) }, { name: '', lines: lines.slice(2) }], language: 'ja', translationLanguage: 'en', writers: [], hasRoman: false, hasTranslation: true, hasSides: false, wordTimed: false, timed: true });
const lyric = (rows: CardRow[]) => rows.filter((row) => row.kind === 'lyric');
const fits = (rows: CardRow[]) => rows.every((row) => measure(row.text, row.size) <= WIDTH);

describe('cardLines', () => {
  const made = song(
    line([word('紙の'), word('灯籠')], 'Paper lanterns'),
    line([word('yoru o'), { kind: 'space' }, word('wataru')], 'Crossing the night'),
    line([], '', [word('(ねえ)')]),
    line([word('また明日')], 'See you tomorrow', [word('(ああ)')]),
  );

  it('joins the words of the chosen lines, in the song\'s order', () => {
    expect(cardLines(made, [3, 0, 1], false)).toEqual([
      { text: '紙の灯籠', translation: '' },
      { text: 'yoru o wataru', translation: '' },
      { text: 'また明日', translation: '' },
    ]);
  });

  it('gives a line that is only backing vocals those words', () => {
    expect(cardLines(made, [2], false)).toEqual([{ text: '(ねえ)', translation: '' }]);
  });

  it('adds each line\'s translation when asked', () => {
    expect(cardLines(made, [0], true)).toEqual([{ text: '紙の灯籠', translation: 'Paper lanterns' }]);
  });

  it('leaves out a place the song has no line at', () => {
    expect(cardLines(made, [0, 9], false)).toHaveLength(1);
  });
});

describe('layoutCard', () => {
  it('sets one short line at the largest size', () => {
    const rows = layoutCard([{ text: 'また明日', translation: '' }], measure);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ text: 'また明日', kind: 'lyric', size: 88 });
  });

  it('wraps a long Latin line at its spaces', () => {
    const text = 'paper lanterns crossing the night over the harbour lights again and again';
    const rows = layoutCard([{ text, translation: '' }], measure);
    expect(rows.length).toBeGreaterThan(1);
    expect(fits(rows)).toBe(true);
    expect(rows.map((row) => row.text).join(' ')).toBe(text);
  });

  it('wraps Japanese between any two characters', () => {
    const text = 'かみのとうろうよるをわたるまたあした'.repeat(3).slice(0, 40);
    const rows = layoutCard([{ text, translation: '' }], measure);
    expect(rows.length).toBeGreaterThan(1);
    expect(fits(rows)).toBe(true);
    expect(rows.map((row) => row.text).join('')).toBe(text);
  });

  it('keeps a word with accents, or in another alphabet, whole', () => {
    const text = 'corazón señorita déjà привет мир καλημέρα 안녕하세요 corazón señorita déjà привет мир';
    const rows = layoutCard([{ text, translation: '' }], measure);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.map((row) => row.text).join(' ')).toBe(text);
  });

  it('breaks inside one very long word', () => {
    const text = 'a'.repeat(60);
    const rows = layoutCard([{ text, translation: '' }], measure);
    expect(rows.length).toBeGreaterThan(1);
    expect(fits(rows)).toBe(true);
    expect(rows.map((row) => row.text).join('')).toBe(text);
  });

  it('shrinks five long lines until they fit', () => {
    const lines = Array.from({ length: 5 }, (_, i) => ({ text: `line ${i} ` + 'lanterns over the water '.repeat(3).trim().slice(0, 53), translation: '' }));
    const rows = layoutCard(lines, measure);
    expect(fits(rows)).toBe(true);
    expect(rows[rows.length - 1].y).toBeLessThanOrEqual(BOTTOM);
    expect(rows[0].size).toBeLessThan(72);
    expect(rows[0].size).toBeGreaterThanOrEqual(32);
    expect(new Set(lyric(rows).map((row) => row.size)).size).toBe(1);
  });

  it('cuts text that can\'t fit even at the smallest size', () => {
    const rows = layoutCard(Array.from({ length: 5 }, () => ({ text: 'x'.repeat(400), translation: '' })), measure);
    expect(rows[0].size).toBe(32);
    expect(rows[rows.length - 1].y).toBeLessThanOrEqual(BOTTOM);
    expect(rows[rows.length - 1].text.endsWith('…')).toBe(true);
    expect(fits(rows)).toBe(true);
  });

  it('sets a translation under its line at half the size', () => {
    const rows = layoutCard([{ text: '紙の灯籠', translation: 'Paper lanterns' }, { text: 'また明日', translation: 'See you tomorrow' }], measure);
    expect(rows.map((row) => row.kind)).toEqual(['lyric', 'translation', 'lyric', 'translation']);
    expect(rows[1].size).toBe(rows[0].size / 2);
    expect(rows[1].y).toBeGreaterThan(rows[0].y);
    expect(rows[2].y).toBeGreaterThan(rows[1].y);
  });

  it('lays nothing out for no lines', () => {
    expect(layoutCard([], measure)).toEqual([]);
  });
});
