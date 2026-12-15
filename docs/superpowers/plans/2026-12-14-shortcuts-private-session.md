# Keyboard shortcuts and a private session: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The usual music-player keys work, with a list of them one key away; and a switch stops this device's listening being counted until it is turned off or the tab closes.

**Architecture:** One table of shortcuts in `src/ui/shortcuts.ts` drives both the key handler in `App.tsx` and the help dialog. A private session is a flag in `PlayerStore`, kept in `sessionStorage`, that `noteHeard` and `shareListening` respect. No server change.

**Tech stack:** TypeScript, React, vitest, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-14-shortcuts-private-session-design.md`

## Global constraints

- No shortcut fires while typing, with Ctrl/Cmd/Alt held, or under an open dialog.
- A shortcut calls the same store method as its button, under the same condition.
- No server or API change.
- Copy is plain, sentence case. Commit messages: `Player: <sentence>`, with the attribution lines.
- Tests use made-up names.

## Review focus

1. Typing a shortcut's letter in the library search, a playlist's name field or a dialog's field must type the letter and do nothing else. (Task 1)
2. A key held down (auto-repeat) must not skip several songs or flip shuffle back and forth. (Task 1)
3. Shift+Up/Down where the page can't set the volume (a phone) does nothing and doesn't throw. (Task 1)
4. A private session turned on halfway through a song: the song isn't counted even if it was nearly at its half. (Task 2)
5. A private session survives a reload but not a new tab, and with storage unavailable still works for the visit. (Task 2)

---

### Task 1: Shortcuts

**Files:** create `src/ui/shortcuts.ts`, `src/ui/shortcuts.test.ts`, `src/ui/ShortcutsDialog.tsx`; modify `src/ui/App.tsx`, `src/ui/TransportBar.tsx`, `src/ui/styles.css`, `tests/e2e/local.spec.ts`, `CHANGELOG.md`, `CLAUDE.md`.

**Interfaces (produces):**

```ts
export type ShortcutAction = 'toggle' | 'back' | 'forward' | 'previous' | 'next' | 'volumeUp' | 'volumeDown' | 'mute' | 'favourite' | 'shuffle' | 'repeat' | 'fullScreen' | 'search' | 'help';
export const SHORTCUTS: { keys: string[]; does: string }[];
export function shortcutFor(event: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }): ShortcutAction | null;
```

- [ ] **Step 1: failing unit test** `shortcuts.test.ts`: each row of the spec's table maps to its action (letters in either case; `?` with Shift held, as keyboards send it); Ctrl, Cmd or Alt gives null; an unknown key gives null; plain Up/Down give null; `SHORTCUTS` has a row for every action.
- [ ] **Step 2: run, see it fail.** `npx vitest run src/ui/shortcuts.test.ts`
- [ ] **Step 3: implement `shortcuts.ts`.**
- [ ] **Step 4: failing browser test** in `local.spec.ts`, `the keyboard steers the player`: with two device songs, N goes to the second and P back; Shift+Right and Shift+Left the same; M mutes and unmutes (`aria-pressed` on the mute button); Shift+Down lowers `taikoStore.getSnapshot().volume` by 0.05 and Shift+Up raises it; S and R change the Shuffle and Repeat buttons; a held N (`keydown` with `repeat: true`) changes nothing; `?` shows a dialog "Keyboard shortcuts" listing "Next song", and Escape closes it; with the dialog open, N does nothing; typing `n` into a text field (the Apple Music search dialog's field, or the library search) types it and doesn't skip; Options has a "Keyboard shortcuts" button that opens the same dialog.
- [ ] **Step 5: implement** the handler in `App.tsx` (replacing the existing `if`s, keeping Space/F/Escape/arrow behaviour as it is), ignoring `event.repeat` for everything but seeking and volume; `ShortcutsDialog.tsx`; the Options button.
- [ ] **Step 6: run** `npx playwright test tests/e2e/local.spec.ts`, `npm test`, `npm run typecheck`.
- [ ] **Step 7: words and commit.** Changelog: `- **Keyboard shortcuts:** next and previous, volume, mute, favourite, shuffle, repeat and search from the keyboard; press ? for the list.` CLAUDE.md: a sentence on `shortcuts.ts`. Commit `Player: the keyboard steers more of it, and ? lists the keys`.

### Task 2: Private session

**Files:** modify `src/player/store.ts`, `src/player/persist.ts`, `src/player/persist.test.ts`, `src/ui/TransportBar.tsx`, `src/ui/SongsPanel.tsx`, `src/ui/styles.css`, `tests/e2e/state.spec.ts`, `CHANGELOG.md`, `CLAUDE.md`.

**Interfaces (produces):** `persist.ts`: `loadPrivateSession(): boolean`, `savePrivateSession(on: boolean): void` (key `taiko:private` in `sessionStorage`, defensive). Store: `Snapshot.privateSession: boolean`, `setPrivateSession(on: boolean): void`.

- [ ] **Step 1: failing unit test** in `persist.test.ts`: saved true reads back true; cleared reads false; garbage reads false; a throwing storage reads false and saving doesn't throw.
- [ ] **Step 2: failing browser test** in `state.spec.ts`, `a private session: what is played isn't counted until it is turned off`: paired as a fresh user; Options shows "Private session" unchecked; check it; the bar shows "Private"; play the five-second song to its end; history total stays 0 (wait 3 s after the song ends); reload: still checked; uncheck; play the song again; history total becomes 1. Also: with a private session on, "Let others listen along" in the Songs panel is disabled and a line says why; turning the session on while sharing stops the sharing (`taikoStore.getSnapshot().sharing` false).
- [ ] **Step 3: implement.** `noteHeard` returns early while private, after resetting `heard`/`heardFrom` so nothing heard in private counts later; `setPrivateSession(true)` also stops sharing; `shareListening(true)` refuses while private. Options checkbox (shown when `snap.pairing && snap.favourites`) with its note; the "Private" mark beside the quality; the Songs panel's disabled button and line.
- [ ] **Step 4: run** `npm test`, `npm run typecheck`, `npx playwright test tests/e2e/state.spec.ts tests/e2e/local.spec.ts`.
- [ ] **Step 5: words and commit.** Changelog: `- **Private session:** a switch in Options that keeps what you play out of your history, until you turn it off or close the tab.` CLAUDE.md, under Listening: a sentence. Commit `Player: a private session keeps what is played out of the history`.
