/**
 * The keyboard's shortcuts: which key does what. One table serves the key handler (`App.tsx`) and the list the
 * listener can call up with "?" (`ShortcutsDialog.tsx`), so the two can't drift apart.
 */
export type ShortcutAction = 'toggle' | 'back' | 'forward' | 'previous' | 'next' | 'volumeUp' | 'volumeDown' | 'mute' | 'favourite' | 'shuffle' | 'repeat' | 'fullScreen' | 'search' | 'help';

/** The list as it is shown: the keys of each row, as their caps read, and what they do. */
export const SHORTCUTS: { keys: string[]; does: string }[] = [
  { keys: ['Space'], does: 'Play or pause' },
  { keys: ['←', '→'], does: 'Back or forward 5 seconds' },
  { keys: ['N', 'Shift →'], does: 'Next song' },
  { keys: ['P', 'Shift ←'], does: 'Previous song' },
  { keys: ['Shift ↑', 'Shift ↓'], does: 'Volume up or down' },
  { keys: ['M'], does: 'Mute or unmute' },
  { keys: ['L'], does: 'Add the song to your favourites, or take it out' },
  { keys: ['S'], does: 'Shuffle on or off' },
  { keys: ['R'], does: 'Repeat: off, all, one' },
  { keys: ['F'], does: 'Lyrics on the full screen' },
  { keys: ['/'], does: 'Search your library' },
  { keys: ['?'], does: 'Show this list' },
  { keys: ['Esc'], does: 'Close what is open' },
];

const LETTERS: Record<string, ShortcutAction> = { p: 'previous', n: 'next', m: 'mute', l: 'favourite', s: 'shuffle', r: 'repeat', f: 'fullScreen' };
/** Characters, read however the keyboard makes them: "/" is Shift+7 on a German keyboard. */
const CHARACTERS: Record<string, ShortcutAction> = { ' ': 'toggle', '/': 'search', '?': 'help' };
const ARROWS: Record<string, ShortcutAction> = { ArrowLeft: 'back', ArrowRight: 'forward' };
const SHIFT_ARROWS: Record<string, ShortcutAction> = { ArrowLeft: 'previous', ArrowRight: 'next', ArrowUp: 'volumeUp', ArrowDown: 'volumeDown' };

/**
 * What a key press asks for, or null. Nothing with Ctrl, Cmd or Alt held: those are the browser's. A letter is read
 * as typed; on a keyboard set to another alphabet (Cyrillic, kana) it is read by the key's place instead (`code`).
 */
export function shortcutFor(event: { key: string; code?: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): ShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const { key } = event;
  if (/^[a-z]$/i.test(key)) return LETTERS[key.toLowerCase()] ?? null;
  if (key in CHARACTERS) return CHARACTERS[key];
  const placed = Array.from(key).length === 1 && key.charCodeAt(0) > 0x7f ? /^Key([A-Z])$/.exec(event.code ?? '') : null;
  if (placed) return LETTERS[placed[1].toLowerCase()] ?? null;
  return (event.shiftKey ? SHIFT_ARROWS : ARROWS)[key] ?? null;
}
