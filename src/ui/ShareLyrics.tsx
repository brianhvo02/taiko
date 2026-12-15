import { useEffect } from 'react';
import type { Snapshot } from '../player/store';
import { MAX_CHOSEN_LINES, store } from '../player/store';

/**
 * Sharing lines of the open song. While the listener chooses (the lines themselves are pressed in `LyricsView`),
 * a bar says how many are chosen and offers to make a picture of them.
 */
export function ShareLyrics({ snap }: { snap: Snapshot }) {
  const choosing = snap.choosingLines;
  const count = snap.chosenLines.length;

  // Escape leaves choosing. (App.tsx keeps the full-screen lyrics up for this one press.)
  useEffect(() => {
    if (!choosing) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') store.stopChoosingLines(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [choosing]);

  if (!choosing) return null;
  const said = count === 0 ? `Choose up to ${MAX_CHOSEN_LINES} lines`
    : count === MAX_CHOSEN_LINES ? `${count} lines chosen, the most a picture holds`
      : `${count} ${count === 1 ? 'line' : 'lines'} chosen`;
  return (
    <section className="share-bar" aria-label="Share lines">
      <p className="share-count" role="status">{said}</p>
      <button className="plain-button" type="button" disabled={count === 0}>Make picture</button>
      <button className="plain-button" type="button" onClick={() => store.stopChoosingLines()}>Cancel</button>
    </section>
  );
}
