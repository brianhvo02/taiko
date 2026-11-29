/**
 * Furigana from the romanization the lyrics already carry: the romaji is turned into kana, and the kana is laid
 * along the word so that each run of kanji takes what falls between the kana around it. A word gets a reading only
 * when exactly one way fits; a wrong reading is the one failure, so anything unsure gives none. There is no
 * dictionary. `alignments` lists every way that fits so a later tie-breaker could rank them.
 */
import type { Piece } from './ttml';

/** A piece of a word. Kanji parts carry their reading. */
export type RubyPart = { text: string; reading?: string };

/** Settings for a song. `trustN`: the song writes n' for ん before a vowel, so a bare n before a vowel is な行. */
export interface FuriganaOptions {
  trustN?: boolean;
}

/** One unit of a reading: a kana, or a Latin letter or digit kept as written. */
interface Unit {
  ch: string;
  /** The second kana a macron added (ō as おう), which might be either of two. */
  loose?: boolean;
  /** The に of にゃ/にゅ/にょ: n + y might be ん + や行. */
  ny?: boolean;
  /** A な行 kana whose n follows a vowel: without an apostrophe it might be ん + a vowel. */
  nAfterVowel?: boolean;
}

const KANJI = /^[\p{Script=Han}々]$/u;
const LATIN = /^[a-z0-9]$/;
const SKIPPED = /^[\s\p{P}\p{S}]$/u;
const APOSTROPHE = /^['’]$/;
const SMALL = new Set('ゃゅょゎぁぃぅぇぉっん');
const VOWELS = 'aiueo';

// Hepburn onsets, each a row for a, i, u, e, o. '' is the vowels themselves.
const ROWS: Record<string, (string | null)[]> = {
  '': ['あ', 'い', 'う', 'え', 'お'],
  k: ['か', 'き', 'く', 'け', 'こ'],
  g: ['が', 'ぎ', 'ぐ', 'げ', 'ご'],
  s: ['さ', null, 'す', 'せ', 'そ'],
  z: ['ざ', null, 'ず', 'ぜ', 'ぞ'],
  j: ['じゃ', 'じ', 'じゅ', 'じぇ', 'じょ'],
  t: ['た', null, null, 'て', 'と'],
  d: ['だ', null, null, 'で', 'ど'],
  n: ['な', 'に', 'ぬ', 'ね', 'の'],
  h: ['は', 'ひ', 'ふ', 'へ', 'ほ'],
  f: ['ふぁ', 'ふぃ', 'ふ', 'ふぇ', 'ふぉ'],
  b: ['ば', 'び', 'ぶ', 'べ', 'ぼ'],
  p: ['ぱ', 'ぴ', 'ぷ', 'ぺ', 'ぽ'],
  m: ['ま', 'み', 'む', 'め', 'も'],
  y: ['や', null, 'ゆ', null, 'よ'],
  r: ['ら', 'り', 'る', 'れ', 'ろ'],
  w: ['わ', null, null, null, 'を'],
  v: ['ゔぁ', 'ゔぃ', 'ゔ', 'ゔぇ', 'ゔぉ'],
  sh: ['しゃ', 'し', 'しゅ', 'しぇ', 'しょ'],
  ch: ['ちゃ', 'ち', 'ちゅ', 'ちぇ', 'ちょ'],
  ts: [null, null, 'つ', null, null],
  ky: ['きゃ', null, 'きゅ', null, 'きょ'],
  gy: ['ぎゃ', null, 'ぎゅ', null, 'ぎょ'],
  ny: ['にゃ', null, 'にゅ', null, 'にょ'],
  hy: ['ひゃ', null, 'ひゅ', null, 'ひょ'],
  by: ['びゃ', null, 'びゅ', null, 'びょ'],
  py: ['ぴゃ', null, 'ぴゅ', null, 'ぴょ'],
  my: ['みゃ', null, 'みゅ', null, 'みょ'],
  ry: ['りゃ', null, 'りゅ', null, 'りょ'],
  jy: ['じゃ', null, 'じゅ', null, 'じょ'],
};

// A macron or circumflex: the vowel, then a second kana that might be either of two (おう or おお).
const LONG: Record<string, [string, string]> = {
  ā: ['a', 'あ'], â: ['a', 'あ'],
  ī: ['i', 'い'], î: ['i', 'い'],
  ū: ['u', 'う'], û: ['u', 'う'],
  ē: ['e', 'い'], ê: ['e', 'い'],
  ō: ['o', 'う'], ô: ['o', 'う'],
};

const isVowel = (c: string | undefined) => c !== undefined && (VOWELS.includes(c) || c in LONG);

/** Romaji without Latin words to keep into kana units, or null when some part can't be read. */
function romajiUnits(romaji: string): Unit[] | null {
  const text = romaji.normalize('NFC').toLowerCase();
  const out: Unit[] = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (SKIPPED.test(c)) {
      i++;
      continue;
    }
    if (c === 'n' && !isVowel(text[i + 1]) && text[i + 1] !== 'y') {
      out.push({ ch: 'ん' });
      i += APOSTROPHE.test(text[i + 1] ?? '') ? 2 : 1;
      continue;
    }
    if (c === text[i + 1] && !isVowel(c) && /[a-z]/.test(c)) {
      out.push({ ch: 'っ' });
      i++;
      continue;
    }
    if (c === 't' && text.startsWith('ch', i + 1)) {
      out.push({ ch: 'っ' });
      i++;
      continue;
    }
    let read = false;
    for (const length of [2, 1, 0]) {
      const onset = text.slice(i, i + length);
      const row = ROWS[onset];
      const v = text[i + length];
      if (onset.length !== length || !row || !isVowel(v)) continue;
      const [base, extra] = v in LONG ? LONG[v] : [v, null];
      const kana = row[VOWELS.indexOf(base)];
      if (!kana) continue;
      const first: Unit = { ch: kana[0] };
      if (onset === 'ny') first.ny = true;
      if (onset.startsWith('n') && isVowel(text[i - 1])) first.nAfterVowel = true;
      out.push(first);
      for (const k of kana.slice(1)) out.push({ ch: k });
      if (extra) out.push({ ch: extra, loose: true });
      i += length + 1;
      read = true;
      break;
    }
    if (!read) return null;
  }
  return out;
}

/** Romaji as hiragana, or null when something can't be read. A macron is written out (ō as おう, ē as えい). */
export function romajiToHiragana(romaji: string): string | null {
  const units = romajiUnits(romaji);
  return units ? units.map((u) => u.ch).join('') : null;
}

const fold = (c: string) => c.normalize('NFKC').toLowerCase();

/** A surface character as it is compared: katakana as hiragana, Latin as lower case; '' when it is skipped. */
function compared(c: string): string {
  const code = c.charCodeAt(0);
  if (code >= 0x30a1 && code <= 0x30f4) return String.fromCharCode(code - 0x60);
  if (SKIPPED.test(c)) return '';
  const folded = fold(c);
  return LATIN.test(folded) ? folded : c;
}

/** The romaji for a word as units, with the word's own Latin letters kept as written. */
function readingUnits(surface: string, romaji: string): Unit[] | null {
  const latinWords = fold(surface).match(/[a-z0-9]+/g) ?? [];
  const text = romaji.normalize('NFC').toLowerCase();
  const out: Unit[] = [];
  let cursor = 0;
  for (const latin of latinWords) {
    const at = text.indexOf(latin, cursor);
    if (at < 0) return null;
    const before = romajiUnits(text.slice(cursor, at));
    if (!before) return null;
    out.push(...before, ...Array.from(latin, (ch) => ({ ch })));
    cursor = at + latin.length;
  }
  const rest = romajiUnits(text.slice(cursor));
  return rest ? [...out, ...rest] : null;
}

interface Run {
  kanji: boolean;
  text: string;
  /** Where the run starts in the surface. */
  start: number;
  /** For a run of other characters, what each must match, skipped ones left out. */
  pattern: string[];
  /** A single kanji, or a kanji and 々: one morpheme, where 連呼 can be trusted. */
  single?: boolean;
}

function runsOf(surface: string): Run[] {
  const runs: Run[] = [];
  let at = 0;
  for (const c of surface) {
    const kanji = KANJI.test(c);
    const last = runs[runs.length - 1];
    const run = last && last.kanji === kanji ? last : { kanji, text: '', start: at, pattern: [] };
    if (run !== last) runs.push(run);
    run.text += c;
    if (!kanji) {
      const cmp = compared(c);
      if (cmp) run.pattern.push(cmp);
    }
    at += c.length;
  }
  for (const run of runs) run.single = run.kanji && /^.々?$/u.test(run.text);
  return runs;
}

const VOWEL_OF: Record<string, string> = {};
for (const row of Object.values(ROWS)) {
  row.forEach((kana, v) => {
    if (kana) VOWEL_OF[kana[kana.length - 1]] = VOWELS[v];
  });
}
Object.assign(VOWEL_OF, { ゃ: 'a', ゅ: 'u', ょ: 'o', ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o', し: 'i', ち: 'i', つ: 'u' });

const SAME: Record<string, string[]> = {
  は: ['わ'],
  へ: ['え'],
  を: ['お'],
  ぢ: ['じ'],
  づ: ['ず'],
  ヶ: ['か', 'が'],
};

/** Whether a surface character in a kana run matches a reading unit, `before` being the unit ahead of it. */
function matches(s: string, unit: Unit, before: Unit | undefined): boolean {
  if (s === unit.ch || SAME[s]?.includes(unit.ch)) return true;
  const vowel = before ? VOWEL_OF[before.ch] : undefined;
  if (!vowel) return false;
  // ー lengthens the vowel before it, however the romaji spelled the length.
  if (s === 'ー') {
    return unit.ch === 'あいうえお'[VOWELS.indexOf(vowel)] || (vowel === 'o' && unit.ch === 'う') || (vowel === 'e' && unit.ch === 'い');
  }
  // In kana the length is compared loosely: ou may stand for おお, and ei for ええ.
  return (vowel === 'o' && s === 'お' && unit.ch === 'う') || (vowel === 'e' && s === 'え' && unit.ch === 'い');
}

const isKana = (c: string) => /^[ぁ-ゖ]$/.test(c);

/** Enough to know a word is ambiguous, and a bound on the work for a long one. */
const CAP = 16;

interface Fit {
  /** Where each run ends in the reading. */
  ends: number[];
  /** Whether a kanji reading holds a kana it can't be sure of: one a macron added, or a じ/ず that might be ぢ/づ. */
  unsure: boolean;
}

// 連呼: ず right after つ is づ, and じ right after ち is ぢ (続く つづく, 縮む ちぢむ).
const REPEATED: Record<string, [string, string]> = { ず: ['つ', 'づ'], じ: ['ち', 'ぢ'] };

/**
 * A kanji reading's kana at `at`, with 連呼 written as ぢ/づ. Only within a single kanji: across two (地上 ちじょう,
 * 知事 ちじ) ち+じ is not 連呼.
 */
const readingKana = (units: Unit[], from: number, at: number, single: boolean | undefined) => {
  const ch = units[at].ch;
  const repeated = REPEATED[ch];
  return single && at > from && repeated && units[at - 1].ch === repeated[0] ? repeated[1] : ch;
};

interface Context {
  trustN: boolean;
  /** The word directly follows another word, so its first kanji's じ/ず might be rendaku (気|付く き|づく). */
  afterWord: boolean;
}

/**
 * Whether a kana in a kanji reading is unsure. Past the reading's first kana: rendaku could make じ/ず into ぢ/づ
 * (気付く きづく, 三日月 みかづき) and Hepburn writes them alike, so only 連呼 is certain; n + y might be ん + や行
 * (今夜 こんや); and n after a vowel might be ん + a vowel (恋愛 れんあい) unless the song writes n' for that. The
 * last two hold for a reading's first kana too when other kana come before it.
 */
function unsureKana(units: Unit[], from: number, at: number, run: Run, edge: boolean, context: Context): boolean {
  const unit = units[at];
  if (unit.loose) return true;
  const nUnsure = !!unit.ny || (!!unit.nAfterVowel && !context.trustN);
  // A reading's first kana after other kana (a line read whole: 今 夜 against konya) could also be ん ending the last.
  if (at === from) return (edge && unit.ch in REPEATED) || (from > 0 && nUnsure);
  if (unit.ch in REPEATED && readingKana(units, from, at, run.single) === unit.ch) return true;
  return nUnsure;
}

/** Every way the reading fits along the runs, up to `CAP`. */
function fits(runs: Run[], units: Unit[], context: Context = { trustN: false, afterWord: false }): Fit[] {
  const firstKanji = runs.findIndex((run) => run.kanji);
  const found: Fit[] = [];
  const dead = new Set<number>();
  const ends: number[] = [];
  const go = (r: number, pos: number, unsure: boolean): boolean => {
    if (found.length >= CAP) return true;
    if (r === runs.length) {
      if (pos !== units.length) return false;
      found.push({ ends: [...ends], unsure });
      return true;
    }
    const key = r * (units.length + 1) + pos;
    if (dead.has(key)) return false;
    let any = false;
    const run = runs[r];
    if (!run.kanji) {
      let p = pos;
      for (const s of run.pattern) {
        if (p >= units.length || !matches(s, units[p], units[p - 1])) {
          dead.add(key);
          return false;
        }
        p++;
      }
      ends.push(p);
      any = go(r + 1, p, unsure);
      ends.pop();
    } else if (pos < units.length && !SMALL.has(units[pos].ch)) {
      let held = unsure;
      for (let end = pos + 1; end <= units.length; end++) {
        if (!isKana(units[end - 1].ch)) break;
        held ||= unsureKana(units, pos, end - 1, run, context.afterWord && r === firstKanji, context);
        ends.push(end);
        if (go(r + 1, end, held)) any = true;
        ends.pop();
        if (found.length >= CAP) return true;
      }
    }
    if (!any) dead.add(key);
    return any;
  };
  go(0, 0, false);
  return found;
}

function partsOf(runs: Run[], units: Unit[], fit: Fit): RubyPart[] {
  return runs.map((run, r) => {
    if (!run.kanji) return { text: run.text };
    const from = r ? fit.ends[r - 1] : 0;
    let reading = '';
    for (let at = from; at < fit.ends[r]; at++) reading += readingKana(units, from, at, run.single);
    return { text: run.text, reading };
  });
}

/** Every way a kana reading fits along a word (up to a cap), each as the word's parts. */
export function alignments(surface: string, kana: string): RubyPart[][] {
  const units = Array.from(kana, (c) => ({ ch: compared(c) || c }));
  const runs = runsOf(surface);
  return fits(runs, units).map((fit) => partsOf(runs, units, fit));
}

/** The one fitting alignment of the romaji along the word, with the runs and units it was made from. */
function solve(surface: string, romaji: string, context: Context): { runs: Run[]; units: Unit[]; fit: Fit } | null {
  const runs = runsOf(surface);
  if (!runs.some((run) => run.kanji)) return null;
  const units = readingUnits(surface, romaji);
  if (!units) return null;
  const found = fits(runs, units, context);
  if (found.length !== 1 || found[0].unsure) return null;
  return { runs, units, fit: found[0] };
}

/** Readings for a word's kanji from its romaji, or null when it has no kanji, nothing fits, or more than one way does. */
export function rubyFor(surface: string, romaji: string, options: FuriganaOptions = {}): RubyPart[] | null {
  return ruby(surface, romaji, { trustN: !!options.trustN, afterWord: false });
}

function ruby(surface: string, romaji: string, context: Context): RubyPart[] | null {
  const solved = solve(surface, romaji, context);
  return solved ? partsOf(solved.runs, solved.units, solved.fit) : null;
}

const words = (pieces: Piece[]) => pieces.filter((p) => p.kind === 'word');

/** Whether a song's romanization writes n' for ん before a vowel or y (not an English "don't"), so a bare n there can be trusted. */
export function songUsesApostrophes(lines: { roman: Piece[] | null }[]): boolean {
  return lines.some((line) => line.roman?.some((p) => p.kind === 'word' && /n['’][aiueoyāīūēōâîûêô]/i.test(p.text)));
}

/**
 * Ruby for each piece of a line, paired with the romanized words that have the same begin and end. When they don't
 * pair one to one, the whole line is aligned against the whole romanization and cut back at the pieces; if that
 * fails, every piece gets null.
 */
export function furiganaForLine(
  original: Piece[],
  roman: Piece[] | null,
  options: FuriganaOptions = {},
): (RubyPart[] | null)[] {
  const trustN = !!options.trustN;
  const none = original.map(() => null);
  if (!roman) return none;
  const romanWords = words(roman);
  const pairs = original.map((piece) => {
    if (piece.kind !== 'word') return undefined;
    const same = romanWords.filter((w) => w.begin === piece.begin && w.end === piece.end);
    return same.length === 1 ? same[0] : null;
  });
  const paired = pairs.filter((p) => p !== undefined);
  if (paired.every((p) => p) && new Set(paired).size === romanWords.length && paired.length === romanWords.length) {
    return original.map((piece, i) =>
      piece.kind === 'word'
        ? ruby(piece.text, pairs[i]?.text ?? '', { trustN, afterWord: original[i - 1]?.kind === 'word' })
        : null,
    );
  }
  return wholeLine(original, romanWords.map((w) => w.text).join(' '), trustN) ?? none;
}

function wholeLine(original: Piece[], romaji: string, trustN: boolean): (RubyPart[] | null)[] | null {
  const texts = original.map((p) => (p.kind === 'word' ? p.text : ' '));
  const solved = solve(texts.join(''), romaji, { trustN, afterWord: false });
  if (!solved) return null;
  const parts = partsOf(solved.runs, solved.units, solved.fit).map((part, r) => ({ ...part, start: solved.runs[r].start }));
  const out: (RubyPart[] | null)[] = [];
  let from = 0;
  for (const [i, piece] of original.entries()) {
    const to = from + texts[i].length;
    const mine: RubyPart[] = [];
    for (const part of parts) {
      const end = part.start + part.text.length;
      if (end <= from || part.start >= to) continue;
      const inside = part.start >= from && end <= to;
      // A kanji run that crosses a piece's edge can't have its reading cut.
      if (part.reading !== undefined && !inside) return null;
      const text = part.text.slice(Math.max(from, part.start) - part.start, Math.min(to, end) - part.start);
      mine.push(part.reading !== undefined ? { text, reading: part.reading } : { text });
    }
    out.push(piece.kind === 'word' && mine.some((p) => p.reading !== undefined) ? mine : null);
    from = to;
  }
  return out;
}
