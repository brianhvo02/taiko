import { useEffect, useState } from 'react';
import { fetchFolder, searchLibrary } from '../nas/client';
import { trackFromNas } from '../library/tracks';
import type { Track } from '../library/tracks';
import { folderOf } from '../player/route';
import type { Snapshot } from '../player/store';
import { store } from '../player/store';
import { pathOfTrackId } from '../shared/api';
import type { NasTrack } from '../shared/api';

/** Longest wait after a keystroke before the library is searched. */
const SEARCH_DELAY = 250;

/** Lets a song with no lyrics of its own take them from another song: one of its folder, or one found by name. */
export function LyricsFromDialog({ snap }: { snap: Snapshot }) {
  const track = snap.lyricsFromFor;
  const pairing = snap.pairing;
  const [siblings, setSiblings] = useState<NasTrack[] | null>(null);
  const [term, setTerm] = useState('');
  const [found, setFound] = useState<NasTrack[] | null>(null);
  const onClose = () => store.chooseLyricsFrom(null);
  const nasId = track?.nas?.id;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') store.chooseLyricsFrom(null); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const path = nasId ? pathOfTrackId(nasId) : null;
    let current = true;
    setSiblings(null);
    if (!pairing || path === null) return;
    fetchFolder(pairing, folderOf(path)).then(
      (listing) => { if (current) setSiblings(listing.tracks.filter((other) => other.id !== nasId)); },
      () => { if (current) setSiblings([]); },
    );
    return () => { current = false; };
  }, [pairing, nasId]);

  const wanted = term.trim();
  useEffect(() => {
    setFound(null);
    if (!pairing || [...wanted].length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      searchLibrary(pairing, wanted).then(
        (answer) => { if (current) setFound(answer.tracks.filter((other) => other.id !== nasId)); },
        () => { if (current) setFound([]); },
      );
    }, SEARCH_DELAY);
    return () => { current = false; clearTimeout(timer); };
  }, [pairing, wanted, nasId]);

  if (!track?.nas) return null;
  const pick = (nas: NasTrack) => {
    const from: Track = trackFromNas(nas);
    void store.setLyricsFrom(track, from);
    onClose();
  };
  const choice = (nas: NasTrack) => (
    <button type="button" className="menu-item lyrics-from-pick" key={nas.id} onClick={() => pick(nas)}>
      <span className="name">{nas.title}</span>
      <span className="detail">{[nas.artist, nas.album].filter(Boolean).join(', ')}</span>
    </button>
  );

  return (
    <div className="scrim">
      <div className="dialog lyrics-from" role="dialog" aria-modal="true" aria-labelledby="lyrics-from-title">
        <div>
          <h2 id="lyrics-from-title">Use lyrics from another song</h2>
          <p>{track.title}</p>
        </div>
        {track.nas.lyricsFrom && <p className="lyrics-from-now">Lyrics from <strong>{track.nas.lyricsFrom.title}</strong></p>}
        <div role="group" aria-labelledby="lyrics-from-folder">
          <div className="menu-heading" id="lyrics-from-folder">In this folder</div>
          {siblings === null && <p className="search-status">Loading</p>}
          {siblings?.length === 0 && <p className="search-status">No other songs here.</p>}
          {siblings?.map(choice)}
        </div>
        <div role="group" aria-labelledby="lyrics-from-search">
          <div className="menu-heading" id="lyrics-from-search">Search the library</div>
          <input type="search" value={term} onChange={(e) => setTerm(e.currentTarget.value)} placeholder="Song title or artist" aria-label="Search the library" autoComplete="off" />
          {found?.length === 0 && <p className="search-status">No songs match.</p>}
          {found?.map(choice)}
        </div>
        <div className="actions"><button className="plain-button" type="button" onClick={onClose}>Cancel</button></div>
      </div>
    </div>
  );
}
