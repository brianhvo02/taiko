import { describe, expect, it } from 'vitest';
import { alignments, furiganaForLine, romajiToHiragana, rubyFor } from './furigana';
import type { Piece } from './ttml';

const word = (text: string, begin: number, end: number): Piece => ({ kind: 'word', text, begin, end });
const space: Piece = { kind: 'space' };

describe('romajiToHiragana', () => {
  it('writes Hepburn as hiragana', () => {
    expect(romajiToHiragana('wataru')).toBe('わたる');
    expect(romajiToHiragana('issho')).toBe('いっしょ');
    expect(romajiToHiragana('honne')).toBe('ほんね');
    expect(romajiToHiragana("kin'en")).toBe('きんえん');
    expect(romajiToHiragana('kami no tourou')).toBe('かみのとうろう');
    expect(romajiToHiragana('tōrō')).toBe('とうろう');
  });

  it('returns null for what it cannot read, and does not throw on a long vowel', () => {
    expect(() => romajiToHiragana('bīru')).not.toThrow();
    expect(romajiToHiragana('xqz')).toBeNull();
  });
});

describe('rubyFor', () => {
  it('reads okurigana', () => {
    expect(rubyFor('渡る', 'wataru')).toEqual([{ text: '渡', reading: 'わた' }, { text: 'る' }]);
  });

  it('reads a whole kanji word, but not through a macron', () => {
    expect(rubyFor('灯籠', 'tourou')).toEqual([{ text: '灯籠', reading: 'とうろう' }]);
    expect(rubyFor('灯籠', 'tōrō')).toBeNull();
  });

  it('reads particles and leaves words without kanji alone', () => {
    expect(rubyFor('通りを', 'toori o')).toEqual([{ text: '通', reading: 'とお' }, { text: 'りを' }]);
    expect(rubyFor('ビール', 'bīru')).toBeNull();
    expect(rubyFor('夜を', 'yoru o')).toEqual([{ text: '夜', reading: 'よる' }, { text: 'を' }]);
    expect(rubyFor('君は', 'kimi wa')).toEqual([{ text: '君', reading: 'きみ' }, { text: 'は' }]);
  });

  it('compares katakana as hiragana', () => {
    expect(rubyFor('光るネオン', 'hikaru neon')).toEqual([{ text: '光', reading: 'ひか' }, { text: 'るネオン' }]);
    expect(rubyFor('ネオン', 'neon')).toBeNull();
  });

  it('reads っ, ん and 々', () => {
    expect(rubyFor('一緒', 'issho')).toEqual([{ text: '一緒', reading: 'いっしょ' }]);
    expect(rubyFor('本音', 'honne')).toEqual([{ text: '本音', reading: 'ほんね' }]);
    expect(rubyFor('時々', 'tokidoki')).toEqual([{ text: '時々', reading: 'ときどき' }]);
  });

  it('gives nothing where rendaku could make じ/ず into ぢ/づ', () => {
    expect(rubyFor('気付く', 'kizuku')).toBeNull();
    // The accepted cost: 水 is みず, but ず past a reading's first kana might be づ. A dictionary tie-breaker would restore it.
    expect(rubyFor('水', 'mizu')).toBeNull();
  });

  it('writes ず after つ as づ and じ after ち as ぢ, and trusts じ/ず at the start of a reading or in kana', () => {
    expect(rubyFor('続く', 'tsuzuku')).toEqual([{ text: '続', reading: 'つづ' }, { text: 'く' }]);
    expect(rubyFor('縮む', 'chijimu')).toEqual([{ text: '縮', reading: 'ちぢ' }, { text: 'む' }]);
    expect(rubyFor('自分', 'jibun')).toEqual([{ text: '自分', reading: 'じぶん' }]);
    expect(rubyFor('恥ずかしい', 'hazukashii')).toEqual([{ text: '恥', reading: 'は' }, { text: 'ずかしい' }]);
  });

  it('gives nothing when the reading fits two ways', () => {
    expect(rubyFor('好き嫌い', 'sukikirai')).toBeNull();
    expect(alignments('好き嫌い', 'すききらい')).toHaveLength(2);
  });

  it('gives nothing when the reading does not fit', () => {
    expect(rubyFor('渡る', 'wataro')).toBeNull();
    expect(rubyFor('夜を', 'yoru ga')).toBeNull();
    expect(rubyFor('渡る', '')).toBeNull();
  });

  it('cannot tell a wrong reading that still fits, without a dictionary', () => {
    // 渡 read as よ fits the kana around it; only a dictionary could refuse it.
    expect(rubyFor('渡る', 'yoru')).toEqual([{ text: '渡', reading: 'よ' }, { text: 'る' }]);
  });

  it('matches a long-vowel mark and a loose long vowel in kana', () => {
    expect(rubyFor('光るボール', 'hikaru bōru')).toEqual([{ text: '光', reading: 'ひか' }, { text: 'るボール' }]);
    expect(rubyFor('光るボール', 'hikaru bouru')).toEqual([{ text: '光', reading: 'ひか' }, { text: 'るボール' }]);
  });

  it('keeps Latin letters and skips punctuation', () => {
    expect(rubyFor('紙のLove!', 'kami no love')).toEqual([{ text: '紙', reading: 'かみ' }, { text: 'のLove!' }]);
  });

  it('survives a long word', () => {
    const surface = '紙の'.repeat(30);
    const romaji = 'kami no '.repeat(30);
    expect(rubyFor(surface, romaji)?.[0]).toEqual({ text: '紙', reading: 'かみ' });
    expect(rubyFor('あ'.repeat(40) + '紙', 'a'.repeat(40) + 'kamu')).toEqual([
      { text: 'あ'.repeat(40) },
      { text: '紙', reading: 'かむ' },
    ]);
  });
});

describe('furiganaForLine', () => {
  const line = [word('紙の', 1, 2), word('灯籠', 2, 3)];

  it('pairs words timed alike', () => {
    const roman = [word('kami no', 1, 2), space, word('tourou', 2, 3)];
    expect(furiganaForLine(line, roman)).toEqual([
      [{ text: '紙', reading: 'かみ' }, { text: 'の' }],
      [{ text: '灯籠', reading: 'とうろう' }],
    ]);
  });

  it('aligns the whole line when one roman piece spans it', () => {
    expect(furiganaForLine(line, [word('kami no tourou', 1, 3)])).toEqual([
      [{ text: '紙', reading: 'かみ' }, { text: 'の' }],
      [{ text: '灯籠', reading: 'とうろう' }],
    ]);
  });

  it('keeps space pieces and words without kanji null', () => {
    const spaced = [word('夜を', 3, 4.5), space, word('ネオン', 4.5, 6)];
    expect(furiganaForLine(spaced, [word('yoru o neon', 3, 6)])).toEqual([
      [{ text: '夜', reading: 'よる' }, { text: 'を' }],
      null,
      null,
    ]);
  });

  it('gives nothing when the whole line does not fit', () => {
    expect(furiganaForLine(line, [word('mata ashita', 1, 3)])).toEqual([null, null]);
  });

  it('gives nothing without a romanization', () => {
    expect(furiganaForLine(line, null)).toEqual([null, null]);
  });
});
