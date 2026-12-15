/**
 * The lines of a lyrics file as plain text, for searching: what each line says, when it starts, and its
 * romanization and translation when the file carries them. It reads the three kinds of file the player does (an
 * Apple Music JSON response, TTML, LRC), but only this much of them, by walking the text: the server has no XML
 * parser, and the player's own reader (`src/lyrics/ttml.ts`) needs a DOM. Every step is a single pass or an
 * `indexOf`, so a file made to be slow isn't; anything it can't read gives no lines, and it never throws.
 */
export interface LyricText {
  /** Seconds into the song the line starts, or null when the file doesn't say. */
  at: number | null;
  text: string;
  /** '' when the file has none for this line. */
  roman: string;
  translation: string;
}

/** Reads "5.470", "1:11.996" and "1:02:03.5" as seconds; null when there is no time. */
function seconds(value: string | null): number | null {
  if (!value) return null;
  const total = value.trim().split(':').reduce((sum, part) => sum * 60 + parseFloat(part), 0);
  return Number.isFinite(total) ? total : null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decoded(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,4});/gi, (whole, name: string) => {
    if (name[0] !== '#') return ENTITIES[name.toLowerCase()] ?? whole;
    const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

/** Marked-up text as its words: tags dropped in one pass, entities decoded, runs of space made one. */
function plain(markup: string): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = markup.indexOf('<', from);
    if (open < 0) { out += markup.slice(from); break; }
    out += markup.slice(from, open);
    const close = markup.indexOf('>', open);
    // A "<" that never closes swallows the rest, as it would in a parser.
    if (close < 0) break;
    from = close + 1;
  }
  return decoded(out).replace(/\s+/g, ' ').trim();
}

const attribute = (tag: string, name: string): string | null => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)?.[1] ?? null;

/**
 * Every `<name …>…</name>` in `xml` between `from` and `to`: the opening tag's attributes and what it holds. A name
 * that is only the start of another's (`translation` in `translations`) isn't taken for it. It stops at an element
 * that never closes.
 */
function elements(xml: string, name: string, from = 0, to = xml.length): { tag: string; inner: string }[] {
  const out: { tag: string; inner: string }[] = [];
  const opening = `<${name}`;
  const closing = `</${name}>`;
  let at = from;
  for (;;) {
    const open = xml.indexOf(opening, at);
    if (open < 0 || open >= to) break;
    const after = xml[open + opening.length];
    if (after !== '>' && after !== ' ' && after !== '\n' && after !== '\t' && after !== '\r' && after !== '/') { at = open + opening.length; continue; }
    const tagEnd = xml.indexOf('>', open);
    if (tagEnd < 0 || tagEnd >= to) break;
    if (xml[tagEnd - 1] === '/') { at = tagEnd + 1; continue; }
    const close = xml.indexOf(closing, tagEnd);
    if (close < 0 || close > to) break;
    out.push({ tag: xml.slice(open + opening.length, tagEnd), inner: xml.slice(tagEnd + 1, close) });
    at = close + closing.length;
  }
  return out;
}

/** The head's entries for each line (`<text for="key">`), from the first block of this kind. */
function byKey(xml: string, block: string, headEnd: number): Map<string, string> {
  const out = new Map<string, string>();
  const first = elements(xml, block, 0, headEnd)[0];
  if (!first) return out;
  for (const entry of elements(first.inner, 'text')) {
    const key = attribute(entry.tag, 'for');
    const words = plain(entry.inner);
    if (key && words && !out.has(key)) out.set(key, words);
  }
  return out;
}

function fromTtml(xml: string): LyricText[] {
  if (!xml.includes('<tt')) return [];
  const body = xml.indexOf('<body');
  if (body < 0) return [];
  const roman = byKey(xml, 'transliteration', body);
  const translation = byKey(xml, 'translation', body);
  const out: LyricText[] = [];
  for (const line of elements(xml, 'p', body)) {
    const text = plain(line.inner);
    if (!text) continue;
    const key = attribute(line.tag, 'itunes:key') ?? '';
    out.push({ at: seconds(attribute(line.tag, 'begin')), text, roman: roman.get(key) ?? '', translation: translation.get(key) ?? '' });
  }
  return out;
}

/** The first string anywhere in a parsed JSON value that holds TTML. Walked with a list, not by recursion. */
function ttmlIn(value: unknown): string | null {
  const waiting: unknown[] = [value];
  for (let seen = 0; waiting.length && seen < 100_000; seen++) {
    const next = waiting.pop();
    if (typeof next === 'string') {
      if (next.includes('<tt')) return next;
    } else if (next && typeof next === 'object') {
      const children = Object.values(next);
      for (let i = children.length - 1; i >= 0; i--) waiting.push(children[i]);
    }
  }
  return null;
}

const LRC_LINE = /^((?:\[\d+:\d+(?:[.:]\d+)?\])+)(.*)$/;
const LRC_STAMP = /\[(\d+):(\d+)(?:[.:](\d+))?\]/g;

function fromLrc(text: string): LyricText[] {
  let offset = 0;
  const out: LyricText[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const offsetTag = /^\[offset:\s*([+-]?\d+)\s*\]$/i.exec(line);
    if (offsetTag) { offset = Number(offsetTag[1]) / 1000; continue; }
    const match = LRC_LINE.exec(line);
    if (!match) continue;
    // Word tags (`<00:10.50>`) go the way of any other tag.
    const words = plain(match[2]);
    if (!words) continue;
    for (const stamp of match[1].matchAll(LRC_STAMP)) {
      const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
      out.push({ at: Number(stamp[1]) * 60 + Number(stamp[2]) + fraction, text: words, roman: '', translation: '' });
    }
  }
  // A positive LRC offset means the lyrics should appear sooner.
  for (const line of out) if (line.at !== null) line.at = Math.max(0, line.at - offset);
  return out.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
}

const looksLikeLrc = (text: string): boolean => /^\s*\[(\d+:\d|[a-z]+:)/im.test(text.slice(0, 2000));

/** The lines of a lyrics file (Apple Music JSON, TTML or LRC), in the order they are sung. */
export function lyricLines(text: string): LyricText[] {
  try {
    const trimmed = text.replace(/^﻿/, '').trim();
    if (!trimmed) return [];
    if (trimmed[0] === '{' || (trimmed[0] === '[' && !looksLikeLrc(trimmed))) {
      const ttml = ttmlIn(JSON.parse(trimmed));
      return ttml ? fromTtml(ttml) : [];
    }
    return trimmed[0] === '<' ? fromTtml(trimmed) : fromLrc(trimmed);
  } catch {
    return [];
  }
}
