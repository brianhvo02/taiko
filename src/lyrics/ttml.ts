/**
 * Timed lyrics. One format is understood throughout: TTML as Apple Music writes it (word-timed `<span>`s inside
 * line `<p>`s, with romanizations and translations in the head, keyed to each line). An Apple Music lyrics JSON
 * response is a wrapper around that TTML, and an LRC file is converted to it on the way in (`lrc.ts`).
 */
import { lrcToTtml } from './lrc';

export const ITUNES_NS = 'http://music.apple.com/lyric-ttml-internal';

export interface Word {
  kind: 'word';
  text: string;
  begin: number;
  end: number;
}

/** A line is timed words with the spaces between them kept, so "de i" + "kiru" reads "de ikiru". */
export type Piece = Word | { kind: 'space' };

export interface LyricLine {
  begin: number;
  end: number;
  original: Piece[];
  roman: Piece[] | null;
  /** One untimed sentence, or '' when the file has no translation of this line. */
  translation: string;
  /**
   * Which side the line is set on: `end` for a singer other than the song's first, `start` for everyone else (the
   * first singer, a group, a line that names nobody).
   */
  side: 'start' | 'end';
  /** The backing vocals sung with this line (Apple marks them `ttm:role="x-bg"`), or null when it has none. */
  background: { original: Piece[]; roman: Piece[] | null } | null;
}

export interface SongPart {
  /** "Verse", "Chorus", "Pre-chorus"…, or '' when the file doesn't say. */
  name: string;
  lines: LyricLine[];
}

export interface Song {
  parts: SongPart[];
  language: string;
  translationLanguage: string;
  writers: string[];
  hasRoman: boolean;
  hasTranslation: boolean;
  /** Whether any line is on the `end` side: a song two or more people sing in turn. */
  hasSides: boolean;
  /**
   * Whether the words have their own timings. False when the file only says when each line starts and ends: a
   * plain LRC file, or Apple's line-timed lyrics. Such a line lights up whole; it is not swept word by word.
   */
  wordTimed: boolean;
  /**
   * Whether the lines say when they are sung. False for lyrics that are words only (Apple marks them
   * `itunes:timing="None"`): they are shown to read, stanza by stanza, and don't follow the song.
   */
  timed: boolean;
}

/** An open lyrics file: the TTML document, and the JSON it came wrapped in, if any. */
export interface LyricsSource {
  doc: Document;
  wrapper: unknown;
  /** Where the TTML text sits inside `wrapper`. */
  place: { holder: Record<string, unknown>; key: string } | null;
  /** The Apple Music song ID, when the file carries one. */
  catalogId: string;
  /** The files this source was read from; more than one after a merge. */
  names: string[];
}

export const all = (root: Document | Element, name: string): Element[] => Array.from(root.getElementsByTagNameNS('*', name));
export const childNamed = (parent: Element, name: string): Element | null =>
  Array.from(parent.children).find((child) => child.localName === name) ?? null;

/** Reads "5.470", "1:11.996" and "1:02:03.5" as seconds. */
export function parseTime(value: string | null): number {
  if (!value) return NaN;
  return value.trim().split(':').reduce((total, part) => total * 60 + parseFloat(part), 0);
}

const isBackground = (el: Element): boolean => el.getAttribute('ttm:role') === 'x-bg';

/** What to read of a line: its own words (`main`), only the backing vocals inside it (`background`), or both as one row (`all`). */
type Layer = 'main' | 'background' | 'all';

function pieces(node: Element, begin: number, end: number, layer: Layer = 'main', out: Piece[] = [], inside = false): Piece[] {
  const wanted = layer !== 'background' || inside;
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === 3) {
      if (!wanted) continue;
      const text = child.nodeValue ?? '';
      if (text.trim()) out.push({ kind: 'word', text, begin, end });
      else if (text) out.push({ kind: 'space' });
    } else if (child.nodeType === 1) {
      const el = child as Element;
      const background = isBackground(el);
      if (background && layer === 'main') continue;
      const b = parseTime(el.getAttribute('begin'));
      const e = parseTime(el.getAttribute('end'));
      const ownBegin = Number.isNaN(b) ? begin : b;
      const ownEnd = Number.isNaN(e) ? end : e;
      if (el.children.length) pieces(el, ownBegin, ownEnd, layer, out, inside || background);
      else if (el.textContent && (wanted || background)) out.push({ kind: 'word', text: el.textContent, begin: ownBegin, end: ownEnd });
    }
  }
  return out;
}

/** A row of words without the spaces left at its ends (where backing vocals were taken out of it, say). */
function trimmed(row: Piece[]): Piece[] {
  let from = 0;
  let to = row.length;
  while (from < to && row[from].kind === 'space') from++;
  while (to > from && row[to - 1].kind === 'space') to--;
  return row.slice(from, to);
}

const wordsOf = (row: Piece[]): Word[] => row.filter((piece): piece is Word => piece.kind === 'word');

/** Builds the song a document describes. Throws when it has no lines. */
export function songFromDoc(doc: Document): Song {
  const body = all(doc, 'body')[0];
  if (!body) throw new Error('no body');

  const romanByKey = new Map<string, Element>();
  for (const entry of all(doc, 'transliteration').flatMap((t) => all(t, 'text'))) {
    const key = entry.getAttribute('for');
    if (key && !romanByKey.has(key)) romanByKey.set(key, entry);
  }
  const translation = all(doc, 'translation')[0];
  const translationByKey = new Map<string, string>();
  for (const entry of translation ? all(translation, 'text') : []) {
    const key = entry.getAttribute('for');
    const sentence = (entry.textContent ?? '').trim();
    if (key && sentence) translationByKey.set(key, sentence);
  }

  // The singers the head lists, and the first of the people among them who sings a line: that one's lines stay on
  // the start side, and every other person's go to the end side.
  const people = new Set(all(doc, 'agent').filter((agent) => agent.getAttribute('type') === 'person').map((agent) => agent.getAttribute('xml:id') ?? ''));
  const singing = new Set(all(body, 'p').map((p) => p.getAttribute('ttm:agent') ?? ''));
  const first = [...people].find((id) => singing.has(id));

  const parts: (SongPart & { node: Node | null })[] = [];
  let wordTimed = false;
  // Lyrics with no times at all are kept as lines to read; among timed lines, one without a time is left out.
  const timed = all(body, 'p').some((p) => !Number.isNaN(parseTime(p.getAttribute('begin'))));
  for (const p of all(body, 'p')) {
    const begin = timed ? parseTime(p.getAttribute('begin')) : 0;
    if (Number.isNaN(begin)) continue;
    if (!timed && !(p.textContent ?? '').trim()) continue;
    const end = parseTime(p.getAttribute('end'));
    const lineEnd = !timed ? 0 : Number.isNaN(end) ? begin + 5 : end;
    const key = p.getAttribute('itunes:key') ?? '';
    const romanEntry = romanByKey.get(key);
    let part = parts[parts.length - 1];
    if (!part || part.node !== p.parentNode) {
      const name = (p.parentNode as Element | null)?.getAttribute?.('itunes:songPart') ?? '';
      part = { node: p.parentNode, name: name.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a}-${b.toLowerCase()}`), lines: [] };
      parts.push(part);
    }
    const original = trimmed(pieces(p, begin, lineEnd));
    const behind = trimmed(pieces(p, begin, lineEnd, 'background'));
    const behindRoman = romanEntry ? trimmed(pieces(romanEntry, begin, lineEnd, 'background')) : [];
    // Word-timed when any word starts or ends at a time that isn't its line's.
    if ([...original, ...behind].some((piece) => piece.kind === 'word' && (piece.begin !== begin || piece.end !== lineEnd))) wordTimed = true;
    const agent = p.getAttribute('ttm:agent') ?? '';
    // The line lasts as long as anything in it is sung, its backing vocals too.
    const times = wordsOf(behind).flatMap((word) => [word.begin, word.end]).filter(Number.isFinite);
    part.lines.push({
      begin: Math.min(begin, ...times),
      end: Math.max(lineEnd, ...times),
      original,
      // A romanization that marks backing vocals the line itself doesn't keeps them in its row, or they would be lost.
      roman: romanEntry ? trimmed(pieces(romanEntry, begin, lineEnd, behind.length ? 'main' : 'all')) : null,
      translation: translationByKey.get(key) ?? '',
      side: first !== undefined && agent !== first && people.has(agent) ? 'end' : 'start',
      background: behind.length ? { original: behind, roman: behindRoman.length ? behindRoman : null } : null,
    });
  }
  if (!parts.length) throw new Error('no lines');

  const lines = parts.flatMap((part) => part.lines);
  return {
    parts: parts.map(({ name, lines: partLines }) => ({ name, lines: partLines })),
    language: doc.documentElement.getAttribute('xml:lang') ?? '',
    translationLanguage: translation?.getAttribute('xml:lang') ?? '',
    writers: all(doc, 'songwriter').map((w) => (w.textContent ?? '').trim()).filter(Boolean),
    hasRoman: lines.some((line) => line.roman),
    hasTranslation: lines.some((line) => line.translation),
    hasSides: lines.some((line) => line.side === 'end'),
    wordTimed,
    timed,
  };
}

function locateTtml(value: unknown): LyricsSource['place'] {
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (typeof child === 'string') {
        if (child.includes('<tt')) return { holder: value as Record<string, unknown>, key };
      } else {
        const found = locateTtml(child);
        if (found) return found;
      }
    }
  }
  return null;
}

function findValue(value: unknown, wanted: string): string {
  if (value && typeof value === 'object') {
    const own = (value as Record<string, unknown>)[wanted];
    if (!Array.isArray(value) && (typeof own === 'string' || typeof own === 'number')) return String(own);
    for (const child of Object.values(value)) {
      const found = findValue(child, wanted);
      if (found) return found;
    }
  }
  return '';
}

const looksLikeLrc = (text: string) => /^\s*\[(\d+:\d|[a-z]+:)/im.test(text);

/** Opens one lyrics file (Apple Music JSON, TTML or LRC). Throws when it holds no timed lyrics. */
export function openLyrics(text: string, name: string): LyricsSource {
  const trimmed = text.replace(/^﻿/, '').trim();
  let wrapper: unknown = null;
  let place: LyricsSource['place'] = null;
  let xml = trimmed;
  if (trimmed.startsWith('{') || (trimmed.startsWith('[') && !looksLikeLrc(trimmed))) {
    wrapper = JSON.parse(trimmed);
    place = locateTtml(wrapper);
    if (!place) throw new Error('no TTML in JSON');
    xml = place.holder[place.key] as string;
  } else if (!trimmed.startsWith('<')) {
    xml = lrcToTtml(trimmed);
  }
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('invalid XML');
  songFromDoc(doc);
  const id = wrapper ? findValue(wrapper, 'catalogId') : '';
  return { doc, wrapper, place, catalogId: /^\d+$/.test(id) ? id : '', names: [name] };
}
