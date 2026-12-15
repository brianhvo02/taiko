# Keyboard shortcuts and a private session

## Why

Round 2 of four (see `2026-12-14-lyrics-voices-share-design.md`). The owner asked for more keyboard shortcuts and a private session, after Spotify's and Apple Music's. Today only Space, F, Escape and the left and right arrows do anything, and every NAS song heard for half its length goes into the listener's history, with no way to listen to something without it counting.

The owner asked for the work to run unattended on the designer's recommendations, so every call here is the designer's.

## Goals

- The keys a listener expects from a music player work anywhere on the page that isn't a text field.
- A list of the shortcuts is one key away.
- A switch that stops this device's listening from being counted, that can't be left on by accident.

## Non-goals

- No customising of shortcuts, and no shortcuts with Ctrl, Cmd or Alt (those are the browser's).
- No media keys work: the browser's Media Session already handles them.
- No server change. A private session is this device declining to tell the NAS things; the NAS needs no new route.
- A private session doesn't hide this device from the listener's own other devices: remote control is theirs alone.

## Anti-goals

- A shortcut must never fire while the listener is typing (a field, a select, a dialog's inputs), or steal a key from a focused control (Space on a button, arrows on a slider).
- A private session must never silently drop history for days: it ends with the tab.

## Approaches

**Shortcuts**
- **One table of keys in a module of its own (chosen).** `src/ui/shortcuts.ts` holds the list (key, what it says, what it does); `App.tsx`'s handler looks a key up in it, and the help dialog renders the same list, so the two can't drift.
- **More `if`s in `App.tsx`'s handler (rejected).** The help list would be a second copy.

**Private session**
- **A flag in the store, kept in `sessionStorage` (chosen).** It survives a reload, ends when the tab closes, and is per tab.
- **A setting in `localStorage` (rejected).** Left on by accident, it would quietly stop history for good.
- **A flag on the NAS (rejected).** Needs a server change and a deploy for something the device can do by not sending.

## Design

### Shortcuts (`src/ui/shortcuts.ts`, `src/ui/ShortcutsDialog.tsx`, `App.tsx`)

| Key | Does |
| --- | --- |
| Space | Play or pause (as now) |
| Left / Right | Back / forward 5 seconds (as now) |
| P / N, or Shift+Left / Shift+Right | Previous / next song |
| Shift+Up / Shift+Down | Volume up / down by 5% (where the page can set the volume) |
| M | Mute or unmute |
| L | Favourite the open song, or take that back (a NAS song, on a NAS with users) |
| S | Shuffle on or off |
| R | Repeat: off, all, one |
| F | Lyrics on the full screen (as now) |
| / | Go to the library's search |
| ? | Show this list |
| Escape | Close what is open (as now) |

- `shortcuts.ts` exports `SHORTCUTS` (for the list: the keys as shown, what they do) and `shortcutFor(event)`, which gives the action for a key or null. It gives null whenever Ctrl, Cmd or Alt is held.
- `App.tsx` acts on nothing while a text field, select or textarea has focus, or while a dialog (`.scrim`) is open, apart from `?` and Escape closing the list itself. Space is left to a focused button. The plain Up and Down arrows keep scrolling the lyrics, which is why the volume needs Shift.
- Each action calls the store method the matching button calls, under the same condition the button shows under, so a shortcut can't do what a button can't.
- The list is shown by `?` and by a "Keyboard shortcuts" button in Options. It is a dialog like the others (`ShortcutsDialog.tsx`).

### Private session (`store.ts`, `persist.ts`, `TransportBar.tsx`)

- `Snapshot.privateSession: boolean`; `store.setPrivateSession(on)`. Kept under `taiko:private` in `sessionStorage`, read defensively.
- While on:
  - `noteHeard` counts nothing and tells the NAS of no play. Time heard before it was turned on is thrown away for the open song, and a song is only counted after it is turned off if half of it (or four minutes) is heard from then on.
  - Plays already waiting to be sent (heard before it was turned on) are still sent.
  - If this device is sharing its listening with the NAS, that stops; "Let others listen along" is disabled, with a line saying why.
  - `POST state` still goes to the listener's own devices.
- Shown: a "Private session" checkbox in Options (only when paired with a NAS that has users, since only then is anything counted), with the note "Nothing you play is added to your history until you turn this off or close this tab." While on, the transport bar shows a small "Private" mark by the song's name.

### Tests

- `shortcuts.test.ts`: the lookup (key and shift to action; nothing with Ctrl/Cmd/Alt).
- Browser (`local.spec.ts`): N and P walk the queue, M mutes, Up changes the volume, S and R change shuffle and repeat, `/` focuses the search, `?` shows the list and Escape closes it; typing "n" in the search field doesn't skip.
- Browser (`nas.spec.ts` or `state.spec.ts`, wherever history is tested): with a private session on, a song heard past half adds nothing to history; turned off, the next one does; the switch survives a reload; L favourites the open song.

### Words

- Changelog, Unreleased / Added: one line each.
- `CLAUDE.md`: a sentence on `shortcuts.ts` and on the private session under Listening.
