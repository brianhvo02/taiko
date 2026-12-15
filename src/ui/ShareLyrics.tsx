import { useEffect, useRef, useState } from 'react';
import { routeUrl } from '../player/route';
import type { Snapshot } from '../player/store';
import { MAX_CHOSEN_LINES, store } from '../player/store';
import { pathOfTrackId } from '../shared/api';
import { nowPlaying } from './format';
import { CARD_FONTS, canvasMeasure, cardLines, drawCard, layoutCard } from './share-card';
import { coverTint } from './tint';

/** A picture a page may draw on a canvas, or null when it can't be had. */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** The canvas as a PNG, or null when the browser won't give it up (a cover the page may show but not read). */
function pngOf(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => {
    try {
      canvas.toBlob((blob) => resolve(blob), 'image/png');
    } catch {
      resolve(null);
    }
  });
}

/**
 * Sharing lines of the open song. While the listener chooses (the lines themselves are pressed in `LyricsView`),
 * a bar says how many are chosen and offers to make a picture of them; the picture then shows in a dialog, to
 * share, to save, and for a NAS song with a link that opens the song at the first chosen line.
 */
export function ShareLyrics({ snap }: { snap: Snapshot }) {
  const choosing = snap.choosingLines;
  const count = snap.chosenLines.length;
  const [making, setMaking] = useState(false);

  // Escape leaves choosing, or the picture when it is up. (App.tsx keeps the full-screen lyrics up for this press.)
  useEffect(() => {
    if (!choosing) return;
    const onKey = (event: KeyboardEvent) => {
      // An Escape that closes something else (the options, a menu, another dialog) is that thing's alone.
      if (event.key === 'Escape' && !document.querySelector('#extras, .menu, .scrim:not(.share-scrim)')) store.stopChoosingLines();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [choosing]);
  useEffect(() => { if (!choosing) setMaking(false); }, [choosing]);

  if (!choosing) return null;
  if (making && count > 0) return <ShareDialog snap={snap} />;
  const said = count === 0 ? `Choose up to ${MAX_CHOSEN_LINES} lines`
    : count === MAX_CHOSEN_LINES ? `${count} lines chosen, the most a picture holds`
      : `${count} ${count === 1 ? 'line' : 'lines'} chosen`;
  return (
    <section className="share-bar" aria-label="Share lines">
      <p className="share-count" role="status">{said}</p>
      <button className="plain-button primary-button" type="button" disabled={count === 0} onClick={() => setMaking(true)}>Make picture</button>
      <button className="plain-button" type="button" onClick={() => store.stopChoosingLines()}>Cancel</button>
    </section>
  );
}

function ShareDialog({ snap }: { snap: Snapshot }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  /** Counts the drawings begun, so one that was overtaken while it waited doesn't paint over a newer one. */
  const drawRun = useRef(0);
  const [withTranslation, setWithTranslation] = useState(false);
  const [canShare, setCanShare] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState('');
  const { song, chosenLines, currentTrack: track } = snap;
  const now = nowPlaying(snap);
  const title = now?.title ?? track?.title ?? '';
  const artist = now?.artist ?? track?.artist ?? '';
  // The album's own cover at its full size, else Apple's.
  const coverUrl = track?.cover ?? now?.art.replace('100x100', '600x600') ?? '';
  const fileName = `${title.replace(/[\\/:*?"<>|]/g, ' ').trim() || 'Song'} lyrics.png`;

  /** Draws the card, with the cover unless told to leave it off. */
  const draw = async (cover: boolean): Promise<void> => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context || !song) return;
    const run = ++drawRun.current;
    const lines = cardLines(song, chosenLines, withTranslation);
    const text = lines.map((line) => line.text + line.translation).join('') + title + artist + '太鼓';
    // The faces come in pieces, by script: the pieces this text needs are fetched before it is measured.
    await Promise.all(CARD_FONTS.map((font) => document.fonts.load(font, text).catch(() => [])));
    const [image, tint] = await Promise.all([cover && coverUrl ? loadImage(coverUrl) : null, coverUrl ? coverTint(coverUrl) : null]);
    if (run !== drawRun.current) return;
    drawCard(canvas, { rows: layoutCard(lines, canvasMeasure(context)), tint, cover: image, title, artist });
  };

  /** The file of the picture now drawn, made as soon as it is drawn: Safari only shares what is ready at the press. */
  const ready = useRef<File | null>(null);

  /** The picture as a file. A cover that taints the canvas is left off, and the picture made again without it. */
  const file = async (): Promise<File | null> => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    if (ready.current) return ready.current;
    let blob = await pngOf(canvas);
    if (!blob) {
      await draw(false);
      blob = await pngOf(canvas);
    }
    return blob ? new File([blob], fileName, { type: 'image/png' }) : null;
  };

  useEffect(() => {
    let current = true;
    const canvas = canvasRef.current;
    canvas?.removeAttribute('data-drawn');
    ready.current = null;
    void draw(true).then(() => file()).then((made) => {
      if (!current || !canvas) return;
      ready.current = made;
      canvas.dataset.drawn = 'true';
      canvas.dataset.translated = String(withTranslation);
    });
    return () => { current = false; };
    // The card is of these lines of this song, under the names it goes by (which the catalog may still be fetching).
  }, [song, chosenLines, withTranslation, coverUrl, title, artist]);

  // Whether this browser can hand a picture to other apps.
  useEffect(() => {
    try {
      setCanShare(typeof navigator.share === 'function' && (navigator.canShare?.({ files: [new File([], fileName, { type: 'image/png' })] }) ?? false));
    } catch {
      setCanShare(false);
    }
  }, [fileName]);

  if (!song) return null;
  const lines = song.parts.flatMap((part) => part.lines);
  const first = lines[chosenLines[0]];
  const path = track?.nas ? pathOfTrackId(track.nas.id) : null;
  const link = path === null || !first ? '' : location.origin + routeUrl({ kind: 'play', path, at: song.timed ? Math.max(0, Math.floor(first.begin + snap.offset)) : 0 });
  const close = () => store.stopChoosingLines();

  const share = async () => {
    setProblem('');
    const picture = ready.current ?? await file();
    if (!picture) return setProblem("The picture couldn't be made.");
    try {
      await navigator.share({ files: [picture], title, text: [title, artist].filter(Boolean).join(', ') });
    } catch (error) {
      // Thinking better of it is not a failure.
      if (!(error instanceof DOMException && error.name === 'AbortError')) setProblem("The picture couldn't be shared. Save it instead.");
    }
  };
  const save = async () => {
    setProblem('');
    const picture = await file();
    if (!picture) return setProblem("The picture couldn't be made.");
    const url = URL.createObjectURL(picture);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const copy = async () => {
    setProblem('');
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setProblem("The link couldn't be copied.");
    }
  };

  return (
    <div className="scrim share-scrim" onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="dialog share" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <h2 id="share-title">Share lines</h2>
        <canvas className="share-card" ref={canvasRef} aria-label={`A picture of ${chosenLines.length === 1 ? 'the chosen line' : `the ${chosenLines.length} chosen lines`} of ${title}`} role="img" />
        {song.hasTranslation && (
          <label className="toggle">
            <input type="checkbox" checked={withTranslation} onChange={(e) => setWithTranslation(e.currentTarget.checked)} /> With translation
          </label>
        )}
        {link && <p className="share-note">The link opens for people paired with your NAS.</p>}
        {problem && <p className="notice" role="status">{problem}</p>}
        <div className="actions">
          {canShare && <button className="plain-button" type="button" onClick={() => void share()}>Share</button>}
          <button className="plain-button" type="button" onClick={() => void save()}>Save picture</button>
          {link && <button className="plain-button" type="button" onClick={() => void copy()}>{copied ? 'Link copied' : 'Copy link'}</button>}
          <button className="plain-button" type="button" onClick={close}>Done</button>
        </div>
      </div>
    </div>
  );
}
