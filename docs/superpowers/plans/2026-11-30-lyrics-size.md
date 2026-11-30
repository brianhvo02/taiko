# Lyrics size: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a "Lyrics size" setting in Options that scales the lyrics everywhere they show, kept per device.

**Architecture:** `lyricScale` is a persisted setting. The store holds it, and `App.tsx` and `FloatingLyrics.tsx` set it as the CSS property `--lyric-scale`. The three `.lyrics` font sizes in `styles.css` multiply by it. The romanization, translation and furigana follow, because they're sized in `em`.

**Tech Stack:** React, TypeScript (strict), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-30-lyrics-size-design.md`

## Global Constraints

- The range is 0.7–2.0 in 0.1 steps, and the default is 1.
- Copy: "Lyrics size", "Smaller", "Larger", the percentage (for example "120%"), and the accessible name "Reset lyrics size" on the percentage button.
- Text buttons are rectangles (CLAUDE.md, look). No new colours.
- Settings are read defensively (`persist.ts`).

## Review Focus

1. **Steps add up.** 1.1 + 0.1 is not exactly 1.2 in floating point, so values are rounded to a tenth on every set. (Task 1 test: Larger pressed seven times from 1 reads exactly 1.7.)
2. **The ends of the range.** At 200% Larger is disabled and pressing it changes nothing; at 70% the same for Smaller. (Task 1 store test, and the e2e test checks the disabled state.)
3. **The floating window** gets the size too. (Task 2: `FloatingLyrics` sets `--lyric-scale` on its body; checked by eye, because the e2e test of the window runs only in Chromium.)
4. **Full-screen lyrics** scale. (Task 2 CSS: `.focus .lyrics`.)
5. **A bad saved value** (a string, NaN, 50) reads back as 1. (Task 1 persist test.)

---

### Task 1: The setting

**Files:** Modify `src/player/persist.ts`, `src/player/store.ts`. Test: `src/player/persist.test.ts`.

**Interfaces:**
- Produces:
  - `Settings.lyricScale: number`
  - `export function cleanLyricScale(value: unknown): number` in `persist.ts`. It returns 1 unless `value` is a finite number within [0.7, 2]; otherwise it returns the value rounded to a tenth.
  - `Snapshot.lyricScale`, and `PlayerStore.setLyricScale(scale: number): void`. That calls `cleanLyricScale` after clamping into [0.7, 2], so out-of-range values clamp rather than reset. It saves through `keepSettings`.

- [ ] **Step 1:** Add tests to `persist.test.ts`:
  - `it('keeps the lyrics size, 1 by default, a tenth at a time')` checks that `DEFAULT_SETTINGS.lyricScale` is 1, that a saved 1.3 reads back as 1.3, and that saved 5, 'big' and NaN read back as 1.
  - `it('adds steps of a tenth without drift')` checks that `cleanLyricScale(1 + 0.1 * 7)` is exactly 1.7.
- [ ] **Step 2:** Run `npx vitest run src/player/persist.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement as listed under Interfaces, adding `lyricScale` to `keepSettings`' destructure and save.
- [ ] **Step 4:** Run `npx vitest run src/player/persist.test.ts` and `npm run typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit with the message "Lyrics size: the setting".

### Task 2: Options row, and the lyrics scaling everywhere

**Files:** Modify `src/ui/TransportBar.tsx` (after the Furigana toggle, about line 98), `src/ui/App.tsx:146` (the inline style), `src/ui/FloatingLyrics.tsx:51` (the body style), and `src/ui/styles.css`: `.lyrics` about line 286, `.focus .lyrics` about line 488, `body.floating .lyrics` about line 509. Test: `tests/e2e/local.spec.ts`.

**Interfaces:**
- Consumes: `snap.lyricScale` and `store.setLyricScale` from Task 1.

- [ ] **Step 1:** Write the e2e test `test('the lyrics can be made larger and smaller, and the size is kept')`:
  - Pick `lanterns()` with `versions` and read the first `.lyrics .line .original` computed font size.
  - Open Options and press "Larger" twice. The size is within 1% of 1.2× the first, and the percentage reads "120%".
  - Reload and pick the files again. The size is still 1.2×.
  - Press "Reset lyrics size". The size is back to the first.
  - Press "Smaller" until it's disabled. The percentage reads "70%".
- [ ] **Step 2:** Run `npx playwright test tests/e2e/local.spec.ts -g "larger and smaller"`. Expected: FAIL.
- [ ] **Step 3:** Implement:
  - The Options row reads "Lyrics size", then a Smaller button, the percentage (a button named "Reset lyrics size"), then a Larger button. Smaller is disabled at 0.7 and Larger at 2.0.
  - Set `--lyric-scale` on `.app`, merged with the existing `--tint` style, and on the floating window's `body.style`.
  - Wrap each of the three `.lyrics` font sizes in `calc(... * var(--lyric-scale, 1))`.
- [ ] **Step 4:** Run the new test in both browsers, `npm test` and `npm run typecheck`. Then check by eye: a temporary chromium-only spec screenshots the page at 390×844 at 100% and at 150%. Delete it afterwards. Expected: PASS, and the larger lyrics wrap cleanly with the line being sung in view.
- [ ] **Step 5:** Commit with the message "Lyrics size: Smaller and Larger in Options, everywhere the lyrics show".
