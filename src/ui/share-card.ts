/**
 * The picture of a few lines of a song, to save or share: the lines on a ground tinted from the cover, with the
 * cover, the title and the artist beneath. `layoutCard` decides the rows (pure, so it can be tested with a made-up
 * measure); `drawCard` paints them on a canvas.
 */
import type { Piece, Song } from '../lyrics/ttml';

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;

/** The text area: the lines are set inside it, centred between its top and bottom. */
/** (The brass rule that marks the lines, as it marks a chosen line in the lyrics, stands to the left of it.) */
const LEFT = 120;
const RULE = 72;
const RIGHT = 984;
const TOP = 120;
const BOTTOM = 1010;
const LARGEST = 88;
const SMALLEST = 32;
const STEP = 4;
const LEADING = 1.45;
/** The gap between two chosen lines, in rows of the lyric size. */
const GAP = 0.6;
const LYRIC_FACE = '"Shippori Mincho", "Yu Mincho", "Hiragino Mincho ProN", "Noto Serif JP", serif';
const UI_FACE = '"Zen Kaku Gothic New", "Yu Gothic UI", "Hiragino Sans", system-ui, sans-serif';

export interface CardLine { text: string; translation: string }
/** One row of text on the card: `y` is its baseline. */
export interface CardRow { text: string; kind: 'lyric' | 'translation'; y: number; size: number }
export type Measure = (text: string, size: number, kind: CardRow['kind']) => number;

const textOf = (row: Piece[]): string => row.map((piece) => (piece.kind === 'word' ? piece.text : ' ')).join('').trim();

/** The chosen lines' words, in song order. `translation` is '' unless asked for. */
export function cardLines(song: Song, chosen: number[], withTranslation: boolean): CardLine[] {
  const lines = song.parts.flatMap((part) => part.lines);
  return [...chosen].sort((a, b) => a - b).flatMap((index) => {
    const line = lines[index];
    if (!line) return [];
    // Backing vocals are left out, unless they are all the line has.
    const text = textOf(line.original) || (line.background ? textOf(line.background.original) : '');
    return text ? [{ text, translation: withTranslation ? line.translation : '' }] : [];
  });
}

/** Characters a row may be broken beside: kanji, kana and the full-width forms set with them. */
const breaksAnywhere = (char: string): boolean => /[\p{Script=Han}\u3000-\u30ff\uff00-\uffef]/u.test(char);

/**
 * The pieces a text may be broken between: a word in an alphabet stays whole (accents, Cyrillic and Hangul
 * included), and a kana or kanji may end a row. `spaced` says whether a space came before the piece.
 */
function atoms(text: string): { text: string; spaced: boolean }[] {
  const out: { text: string; spaced: boolean }[] = [];
  let spaced = false;
  let joins = false;
  for (const char of Array.from(text)) {
    if (/\s/.test(char)) { spaced = out.length > 0; joins = false; continue; }
    if (joins && !breaksAnywhere(char) && !spaced) out[out.length - 1].text += char;
    else out.push({ text: char, spaced });
    spaced = false;
    joins = !breaksAnywhere(char);
  }
  return out;
}

/** The text in rows no wider than the text area at this size. */
function wrap(text: string, size: number, kind: CardRow['kind'], measure: Measure): string[] {
  const width = RIGHT - LEFT;
  const rows: string[] = [];
  let row = '';
  const place = (piece: string, spaced: boolean) => {
    const joined = row ? row + (spaced ? ' ' : '') + piece : piece;
    if (measure(joined, size, kind) <= width) { row = joined; return; }
    if (row) { rows.push(row); row = ''; }
    if (measure(piece, size, kind) <= width) { row = piece; return; }
    // One piece wider than the card: broken wherever it has to be.
    for (const char of Array.from(piece)) {
      if (row && measure(row + char, size, kind) > width) { rows.push(row); row = ''; }
      row += char;
    }
  };
  for (const atom of atoms(text)) place(atom.text, atom.spaced);
  if (row) rows.push(row);
  return rows;
}

/** The rows at one lyric size, from a top of 0, and how far down the last one's baseline is. */
function setAt(lines: CardLine[], size: number, measure: Measure): { rows: CardRow[]; depth: number } {
  const rows: CardRow[] = [];
  let top = 0;
  lines.forEach((line, index) => {
    if (index) top += size * LEADING * GAP;
    for (const [text, kind, rowSize] of [[line.text, 'lyric', size], [line.translation, 'translation', size / 2]] as const) {
      for (const piece of text ? wrap(text, rowSize, kind, measure) : []) {
        rows.push({ text: piece, kind, y: top + rowSize, size: rowSize });
        top += rowSize * LEADING;
      }
    }
  });
  return { rows, depth: rows.length ? rows[rows.length - 1].y : 0 };
}

/** Wraps and sizes the lines for the card's text area. `measure` gives a text's width in px at a font size. */
export function layoutCard(lines: CardLine[], measure: Measure): CardRow[] {
  const room = BOTTOM - TOP;
  let size = LARGEST;
  let set = setAt(lines, size, measure);
  while (set.depth > room && size > SMALLEST) {
    size -= STEP;
    set = setAt(lines, size, measure);
  }
  let rows = set.rows;
  if (set.depth > room) {
    // Too much even at the smallest size: what fits is kept, and the last row says there was more.
    rows = rows.filter((row) => row.y <= room);
    const last = rows[rows.length - 1];
    if (last) {
      let text = last.text;
      while (text && measure(`${text}…`, last.size, last.kind) > RIGHT - LEFT) text = Array.from(text).slice(0, -1).join('');
      rows[rows.length - 1] = { ...last, text: `${text}…` };
    }
  }
  if (!rows.length) return [];
  const down = TOP + (room - rows[rows.length - 1].y) / 2;
  return rows.map((row) => ({ ...row, y: row.y + down }));
}

const fontOf = (kind: CardRow['kind'], size: number): string => (kind === 'lyric' ? `700 ${size}px ${LYRIC_FACE}` : `400 ${size}px ${UI_FACE}`);

/** The fonts the card is drawn in, for `document.fonts.load` to fetch before it is drawn. */
const MARK_FONT = `500 24px ${LYRIC_FACE}`;
const TITLE_FONT = `500 34px ${UI_FACE}`;
const ARTIST_FONT = `400 28px ${UI_FACE}`;
export const CARD_FONTS = [fontOf('lyric', LARGEST), fontOf('translation', LARGEST / 2), MARK_FONT, TITLE_FONT, ARTIST_FONT];

/** A measure backed by a canvas, in the faces the card is drawn in. */
export function canvasMeasure(context: CanvasRenderingContext2D): Measure {
  return (text, size, kind) => {
    context.font = fontOf(kind, size);
    return context.measureText(text).width;
  };
}

export interface CardParts { rows: CardRow[]; tint: string | null; cover: CanvasImageSource | null; title: string; artist: string }

/** The text, cut with an ellipsis to fit a width in the context's current font. */
function fitted(context: CanvasRenderingContext2D, text: string, width: number): string {
  if (context.measureText(text).width <= width) return text;
  let cut = Array.from(text);
  while (cut.length && context.measureText(`${cut.join('')}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.join('')}…`;
}

export function drawCard(canvas: HTMLCanvasElement, parts: CardParts): void {
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext('2d');
  if (!context) return;
  const style = getComputedStyle(document.documentElement);
  const colour = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const night = colour('--night', '#111a35');
  const hide = colour('--hide', '#f6efe0');
  const quiet = colour('--quiet', '#a4add2');

  // The ground: the cover's tint at the top, settling into the night, as the full-screen lyrics have it.
  context.fillStyle = night;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  if (parts.tint) {
    const ground = context.createLinearGradient(0, 0, 0, CARD_HEIGHT);
    ground.addColorStop(0, parts.tint);
    ground.addColorStop(1, night);
    context.globalAlpha = 0.75;
    context.fillStyle = ground;
    context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    context.globalAlpha = 1;
  }

  const brass = colour('--brass', '#e3b55c');
  context.textBaseline = 'alphabetic';
  context.textAlign = 'left';
  const first = parts.rows[0];
  const last = parts.rows[parts.rows.length - 1];
  if (first && last) {
    context.fillStyle = brass;
    context.fillRect(RULE, first.y - first.size, 6, last.y + last.size * 0.25 - (first.y - first.size));
  }
  for (const row of parts.rows) {
    context.font = fontOf(row.kind, row.size);
    context.fillStyle = row.kind === 'lyric' ? hide : quiet;
    context.fillText(row.text, LEFT, row.y);
  }

  // The foot: the cover, the song and who it is by, and the player's name beside its drumhead.
  let left = RULE;
  if (parts.cover) {
    context.drawImage(parts.cover, RULE, 1094, 160, 160);
    left += 160 + 32;
  }
  context.font = MARK_FONT;
  const mark = '太鼓 Taiko';
  const markWidth = context.measureText(mark).width;
  context.fillStyle = quiet;
  context.textAlign = 'right';
  context.fillText(mark, RIGHT, 1214);
  context.textAlign = 'left';
  // The drumhead, with its ring of tacks, as the Play button is drawn.
  const head = { x: RIGHT - markWidth - 34, y: 1205, r: 17 };
  context.fillStyle = hide;
  context.beginPath();
  context.arc(head.x, head.y, head.r, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = '#a9762a';
  for (let tack = 0; tack < 12; tack++) {
    const turn = (tack / 12) * Math.PI * 2;
    context.beginPath();
    context.arc(head.x + Math.cos(turn) * head.r * 0.8, head.y + Math.sin(turn) * head.r * 0.8, 1.6, 0, Math.PI * 2);
    context.fill();
  }
  const width = RIGHT - left - markWidth - 34 - head.r - 32;
  context.font = TITLE_FONT;
  context.fillStyle = hide;
  context.fillText(fitted(context, parts.title, width), left, 1168);
  context.font = ARTIST_FONT;
  context.fillStyle = quiet;
  context.fillText(fitted(context, parts.artist, width), left, 1214);
}
