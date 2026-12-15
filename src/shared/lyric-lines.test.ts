import { describe, expect, it } from 'vitest';
import { lyricLines } from './lyric-lines';

// Made-up lyrics in the shape Apple Music serves them.
const HEAD = '<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="ja"><head><metadata><ttm:agent type="person" xml:id="v1"/><iTunesMetadata xmlns="http://music.apple.com/lyric-ttml-internal">';
const ROMAN = '<transliterations><transliteration xml:lang="ja-Latn"><text for="L1"><span begin="1.000" end="2.000" xmlns="http://www.w3.org/ns/ttml">kami no</span> <span begin="2.000" end="3.000" xmlns="http://www.w3.org/ns/ttml">tourou</span></text><text for="L2"><span xmlns="http://www.w3.org/ns/ttml">yoru o wataru</span></text></transliteration><transliteration xml:lang="ko"><text for="L1">second romanization</text></transliteration></transliterations>';
const ENGLISH = '<translations><translation type="subtitle" xml:lang="en-US"><text for="L1">Paper lanterns &amp; rain</text><text for="L3">See you tomorrow</text></translation></translations>';
const BODY = '</iTunesMetadata></metadata></head><body dur="1:20.000"><div begin="1.000" end="6.000" itunes:songPart="Verse">'
  + '<p begin="1.000" end="3.000" itunes:key="L1" ttm:agent="v1"><span begin="1.000" end="2.000">紙の</span><span begin="2.000" end="3.000">灯籠</span><span ttm:role="x-bg"><span begin="2.500" end="3.500">(ああ)</span></span></p>'
  + '<p begin="3.000" end="6.000" itunes:key="L2" ttm:agent="v1"><span begin="3.000" end="4.500">夜を</span> <span begin="4.500" end="6.000">渡る</span></p></div>'
  + '<div><p begin="1:10.000" end="1:15.000" itunes:key="L3">また明日</p><p begin="1:16.000" end="1:17.000" itunes:key="L4"> </p></div></body></tt>';
const wrap = (xml: string) => JSON.stringify({ data: [{ id: '1', attributes: { playParams: { catalogId: '1' }, ttmlLocalizations: xml } }] });

describe('lyricLines', () => {
  it('reads the lines of a TTML file, with when each starts', () => {
    expect(lyricLines(HEAD + BODY)).toEqual([
      { at: 1, text: '紙の灯籠(ああ)', roman: '', translation: '' },
      { at: 3, text: '夜を 渡る', roman: '', translation: '' },
      { at: 70, text: 'また明日', roman: '', translation: '' },
    ]);
  });

  it('reads the romanization and the translation beside each line', () => {
    const lines = lyricLines(HEAD + ENGLISH + ROMAN + BODY);
    expect(lines[0]).toEqual({ at: 1, text: '紙の灯籠(ああ)', roman: 'kami no tourou', translation: 'Paper lanterns & rain' });
    expect(lines[1]).toEqual({ at: 3, text: '夜を 渡る', roman: 'yoru o wataru', translation: '' });
    expect(lines[2]).toEqual({ at: 70, text: 'また明日', roman: '', translation: 'See you tomorrow' });
  });

  it('reads the TTML inside an Apple Music JSON response', () => {
    expect(lyricLines(wrap(HEAD + ENGLISH + BODY)).map((line) => line.translation)).toEqual(['Paper lanterns & rain', '', 'See you tomorrow']);
    expect(lyricLines(`﻿  ${wrap(HEAD + BODY)}`)).toHaveLength(3);
  });

  it('reads lyrics with no times as lines with none', () => {
    const untimed = '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p>First line</p><p>Second &#x6b4c; &#27468; &lt;line&gt;</p></div></body></tt>';
    expect(lyricLines(untimed)).toEqual([
      { at: null, text: 'First line', roman: '', translation: '' },
      { at: null, text: 'Second 歌 歌 <line>', roman: '', translation: '' },
    ]);
  });

  it('reads an LRC file, its word tags and its offset', () => {
    expect(lyricLines('[ti:Paper Lanterns]\n[00:01.00]Paper lanterns\n[00:03.50]<00:03.50>Crossing <00:04.00>the night\n[00:06.00]\n[00:20.00][00:30.00]again')).toEqual([
      { at: 1, text: 'Paper lanterns', roman: '', translation: '' },
      { at: 3.5, text: 'Crossing the night', roman: '', translation: '' },
      { at: 20, text: 'again', roman: '', translation: '' },
      { at: 30, text: 'again', roman: '', translation: '' },
    ]);
    expect(lyricLines('[offset:500]\n[00:10.00]one')[0].at).toBe(9.5);
  });

  it('gives nothing for what it cannot read, and never throws', () => {
    for (const text of ['', '   ', 'just some words', '{"data": 3}', '{"data": [', '<tt><body><p begin="1.0">never closed', '<html><p>not lyrics</p></html>', '[1, 2, 3]']) {
      expect(lyricLines(text)).toEqual([]);
    }
  });

  it('is quick with files made to be slow', () => {
    const cases = [
      `<tt><body>${'<'.repeat(1_000_000)}</body></tt>`,
      `<tt><body>${'<p begin="1.0">'.repeat(50_000)}</body></tt>`,
      `<tt><head><transliteration>${'<text for="'.repeat(50_000)}</head><body><p>x</p></body></tt>`,
      `${'['.repeat(10_000)}"<tt>"${']'.repeat(10_000)}`,
      `[00:01.00]${'<'.repeat(500_000)}`,
    ];
    for (const text of cases) {
      const started = performance.now();
      expect(() => lyricLines(text)).not.toThrow();
      expect(performance.now() - started).toBeLessThan(500);
    }
  });
});
