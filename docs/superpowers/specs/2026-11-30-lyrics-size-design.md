# Lyrics size

## Why

Lyrics are hard to read on the owner's iPhone. The owner wants a way to make them larger or smaller, applying everywhere lyrics show.

## Goals

- A "Lyrics size" setting in Options, with **Smaller** and **Larger** buttons and the current size between them.
- It applies on the lyrics page, in full-screen lyrics and in the floating window.
- The romanization, translation and furigana scale with the lyrics, because they're already sized in `em` relative to them.

## Non-goals

- No size per view.
- No syncing across devices. The setting is kept per device, like the other display settings (the controller's call: the iPhone can be larger and the Mac left alone).
- No change to the sizes of the rest of the interface.

## Approaches

- **A multiplier on the lyric sizes (chosen).** A setting `lyricScale` multiplies the three existing `clamp()` sizes of `.lyrics` (the page, `.focus .lyrics` and `body.floating .lyrics`) through a CSS custom property.
- **Browser zoom (rejected).** It enlarges the whole page, and the home-screen app on an iPhone barely allows it.
- **A separate size per view (rejected).** The owner wants one size everywhere.

## Design

- `persist.ts`: `Settings.lyricScale: number`, default `1`. It's read defensively: a finite number within 0.7–2, rounded to a 0.1 step, or else 1.
- Store: `Snapshot.lyricScale`, `setLyricScale(scale)` (clamped and rounded the same way), saved with `keepSettings`.
- CSS: `--lyric-scale` is set on `.app` (`App.tsx`, inline style) and on the floating window's `body` (`FloatingLyrics.tsx`). The three `.lyrics` font sizes become `calc(<existing clamp> * var(--lyric-scale, 1))`.
- Options (`TransportBar.tsx`, after the Romanization/Translation/Furigana toggles): a row labelled "Lyrics size", with a "Smaller" text button, the percentage as a button whose accessible name is "Reset lyrics size", and a "Larger" text button. The step is 10%, the range 70%–200%, and a button is disabled at its end of the range.
- Following the song and tapping a line already work at any size, because positions are read from the DOM.

## Tests

- `persist.test.ts`: default 1; a saved 1.3 reads back as 1.3; 5 or `'big'` reads back as 1.
- e2e (`local.spec.ts`): press Larger twice and the first line's computed font size grows by about 20%; the setting survives a reload; Reset brings it back to 100%.

## Left to the builder

The row's spacing and the exact button styling, within the look rules in `CLAUDE.md`.
