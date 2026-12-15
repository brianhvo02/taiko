import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Snapshot } from '../player/store';
import { store } from '../player/store';
import { BuildLine } from './BuildLine';
import { canFloat } from './FloatingLyrics';
import { nowPlaying, pickFiles, qualityOf } from './format';
import { IconButton, PlayButton, SeekBar, VolumeControl } from './PlaybackControls';

/**
 * The player's bar: the song on the left, the transport over the seek bar in the middle, and on the right the
 * options, the Songs list and the volume. On a phone the three stack.
 */
interface TransportBarProps {
  snap: Snapshot;
  onFindSong: () => void;
  onShortcuts: () => void;
  /** Whether lyrics are on the screen, so there is something to put on the full screen. */
  lyricsShown: boolean;
  onFocus: () => void;
  /** Whether the lyrics are floating in a window of their own, and the way to float them or bring them back. */
  floating: boolean;
  onFloat: () => void;
}

export function TransportBar({ snap, onFindSong, onShortcuts, lyricsShown, onFocus, floating, onFloat }: TransportBarProps) {
  const optionsRef = useRef<HTMLDivElement>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const now = nowPlaying(snap);

  // The options close when the listener clicks elsewhere or presses Escape.
  useEffect(() => {
    if (!optionsOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !optionsRef.current?.contains(e.target as Node)) setOptionsOpen(false);
    };
    addEventListener('click', close);
    addEventListener('keydown', close);
    return () => {
      removeEventListener('click', close);
      removeEventListener('keydown', close);
    };
  }, [optionsOpen]);

  // The options open upward from the bar. On a short screen they would run past the top, so they get the room
  // between the bar and the top bar, and scroll inside it.
  const extrasRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!optionsOpen) return;
    const fit = () => {
      const panel = extrasRef.current;
      if (!panel) return;
      panel.style.maxHeight = '';
      const top = document.querySelector('.top')?.getBoundingClientRect().bottom ?? 0;
      panel.style.maxHeight = `${Math.max(120, panel.getBoundingClientRect().bottom - top - 8)}px`;
    };
    fit();
    addEventListener('resize', fit);
    return () => removeEventListener('resize', fit);
  }, [optionsOpen]);

  const writers = snap.song?.writers ?? [];
  const artist = now ? now.artist + (now.otherArtist ? ` (${now.otherArtist})` : '') : '';
  const by = writers.length ? `ritten by ${writers.join(', ')}` : '';
  const credit = artist ? [artist, by && `w${by}`].filter(Boolean).join(', ') : by && `W${by}`;
  const offsetText = snap.offset === 0 ? 'Lyrics in sync' : `${Math.abs(snap.offset).toFixed(2)} s ${snap.offset > 0 ? 'later' : 'earlier'}`;

  const volume = <VolumeControl snap={snap} />;

  const quality = snap.currentTrack ? qualityOf(snap.currentTrack) : '';
  const loved = snap.currentTrack?.nas ? (snap.favourites?.songs.some((song) => song.track.id === snap.currentTrack?.nas?.id) ?? false) : false;

  return (
    <footer className="bar">
      <div className="now-zone">
        {now?.art && <img className="art" src={now.art} alt="" />}
        <div className="now">
          <div className="now-title">
            {now?.link ? <a href={now.link} target="_blank" rel="noopener" title="Open in Apple Music">{now.title}</a> : now?.title}
            {now?.otherTitle && <span className="other-name"> ({now.otherTitle})</span>}
          </div>
          <div className="credit-line">
            <span className="credit">{credit}</span>
            {quality && !snap.casting && <span className="quality" title="How this song's audio is stored">{quality}</span>}
            {snap.casting && <span className="quality casting">on {snap.casting}</span>}
            {snap.privateSession && snap.favourites && <span className="quality private-mark" title="A private session: what you play isn't added to your history">Private</span>}
          </div>
        </div>
        {snap.favourites && snap.currentTrack?.nas && (
          <IconButton icon={loved ? 'heartOn' : 'heart'} label={loved ? 'Remove from favourites' : 'Add to favourites'} className="favourite" pressed={loved} onClick={() => void store.toggleFavouriteSong(snap.currentTrack!)} />
        )}
      </div>

      <div className="center-zone">
        <div className="transport">
          <IconButton icon="shuffle" label="Shuffle" pressed={snap.shuffle} onClick={() => store.toggleShuffle()} />
          <IconButton icon="previous" label="Previous" onClick={() => store.step(-1)} />
          <PlayButton snap={snap} />
          <IconButton icon="next" label="Next" onClick={() => store.step(1)} disabled={!store.canGoNext()} />
          <IconButton
            icon={snap.repeat === 'one' ? 'repeatOne' : 'repeat'}
            label={snap.repeat === 'one' ? 'Repeat: this song' : snap.repeat === 'all' ? 'Repeat: all songs' : 'Repeat: off'}
            pressed={snap.repeat !== 'off'}
            onClick={() => store.cycleRepeat()}
          />
        </div>
        <SeekBar snap={snap} win={window} />
      </div>

      <div className="side-zone">
        <div className="options" ref={optionsRef}>
          <IconButton icon="options" label="Options" expanded={optionsOpen} controls="extras" onClick={() => setOptionsOpen(!optionsOpen)} />
          {optionsOpen && (
            <div className="extras" id="extras" role="group" aria-label="Options" ref={extrasRef}>
              {snap.song?.hasRoman && (
                <label className="toggle"><input type="checkbox" checked={snap.showRoman} onChange={(e) => store.setShowRoman(e.currentTarget.checked)} /> Romanization</label>
              )}
              {snap.song?.hasRoman && (
                <label className="toggle"><input type="checkbox" checked={snap.showFurigana} onChange={(e) => store.setShowFurigana(e.currentTarget.checked)} /> Furigana</label>
              )}
              {snap.song?.hasTranslation && (
                <label className="toggle"><input type="checkbox" checked={snap.showTranslation} onChange={(e) => store.setShowTranslation(e.currentTarget.checked)} /> Translation</label>
              )}
              <div className="lyric-size" role="group" aria-label="Lyrics size">
                <span className="lyric-size-name">Lyrics size</span>
                <button type="button" className="plain-button" disabled={snap.lyricScale <= 0.7} onClick={() => store.setLyricScale(snap.lyricScale - 0.1)}>Smaller</button>
                <button type="button" className="plain-button lyric-size-now" aria-label="Reset lyrics size" title="Back to 100%" onClick={() => store.setLyricScale(1)}>{Math.round(snap.lyricScale * 100)}%</button>
                <button type="button" className="plain-button" disabled={snap.lyricScale >= 2} onClick={() => store.setLyricScale(snap.lyricScale + 0.1)}>Larger</button>
              </div>
              {snap.song && snap.song.timed && !snap.song.wordTimed && (
                <label className="toggle" title="These lyrics only say when each line is sung. Sweeping fills a line evenly over its length.">
                  <input type="checkbox" checked={snap.sweepLines} onChange={(e) => store.setSweepLines(e.currentTarget.checked)} /> Sweep across each line
                </label>
              )}
              {snap.canSetVolume && (
                <label className="toggle" title="Songs whose files say how loud they are play at about the same loudness. An album played in order keeps its own quiet and loud songs.">
                  <input type="checkbox" checked={snap.levelVolume} onChange={(e) => store.setLevelVolume(e.currentTarget.checked)} /> Level the volume between songs
                </label>
              )}
              {!snap.canSetVolume && snap.canMix && (
                <>
                  <label className="toggle">
                    <input type="checkbox" checked={snap.mixing} onChange={(e) => void store.setMixing(e.currentTarget.checked)} /> Level the volume between songs
                  </label>
                  <p className="toggle-note">Songs whose files say how loud they are play at about the same loudness. While this is on, AirPlay can't carry the sound.</p>
                </>
              )}
              {snap.canGapless && (snap.canSetVolume || snap.mixing) && (
                <label className="toggle" title="The songs of an album follow each other with no gap at all, as they were made. For FLAC songs.">
                  <input type="checkbox" checked={snap.gapless} onChange={(e) => store.setGapless(e.currentTarget.checked)} /> Join an album's songs without a gap
                </label>
              )}
              {(snap.canSetVolume || snap.mixing) && (
                <label className="choice" title="One song fades into the next over this long. Songs of an album played in order follow each other as they were made, without a fade.">
                  Crossfade
                  <select value={snap.crossfade} onChange={(e) => store.setCrossfade(Number(e.currentTarget.value))}>
                    <option value={0}>Off</option>
                    {[2, 4, 6, 8, 12].map((seconds) => <option key={seconds} value={seconds}>{seconds} seconds</option>)}
                  </select>
                </label>
              )}
              {snap.pairing && snap.favourites && (
                <>
                  <label className="toggle">
                    <input type="checkbox" checked={snap.privateSession} onChange={(e) => store.setPrivateSession(e.currentTarget.checked)} /> Private session
                  </label>
                  {snap.privateSession && <p className="toggle-note">Nothing you play is added to your history until you turn this off or close this tab.</p>}
                </>
              )}
              {snap.song?.timed && (
                <label className="toggle" title="When this is off, pressing a line does nothing, so a stray touch can't move the song.">
                  <input type="checkbox" checked={snap.seekOnLine} onChange={(e) => store.setSeekOnLine(e.currentTarget.checked)} /> Press a line to go to it
                </label>
              )}
              {snap.song?.timed && (
                <div className="timing" role="group" aria-label="Lyric timing">
                  <button className="plain-button" type="button" onClick={() => store.nudge(-0.05)}>Earlier</button>
                  <output>{offsetText}</output>
                  <button className="plain-button" type="button" onClick={() => store.nudge(0.05)}>Later</button>
                </div>
              )}
              {snap.lyricsNames.length > 1 && (
                <button className="plain-button" type="button" title="Save the combined lyrics as one file" onClick={() => store.downloadLyrics()}>Download lyrics</button>
              )}
              {snap.song && (
                <button className="plain-button" type="button" title="Choose lines of this song for a picture to save or share" onClick={() => { setOptionsOpen(false); store.startChoosingLines(); }}>Share lines</button>
              )}
              <button className="plain-button" type="button" onClick={async () => store.addFiles(await pickFiles())}>Add lyrics or music</button>
              <button className="plain-button" type="button" onClick={() => { setOptionsOpen(false); onFindSong(); }}>Find this song in Apple Music</button>
              <button className="plain-button keyboard-only" type="button" onClick={() => { setOptionsOpen(false); onShortcuts(); }}>Keyboard shortcuts</button>
              {snap.canCast && snap.pairing && (
                <button className="plain-button" type="button" onClick={() => { setOptionsOpen(false); void (snap.casting ? store.stopCast() : store.startCast()); }}>
                  {snap.casting ? `Stop casting to ${snap.casting}` : 'Cast to a speaker or TV'}
                </button>
              )}
              {lyricsShown && (
                <div className="extras-narrow">
                  <button className="plain-button" type="button" onClick={() => { setOptionsOpen(false); onFocus(); }}>Lyrics on the full screen</button>
                </div>
              )}
              {snap.canAirplay && !snap.mixing && (
                <div className="extras-airplay">
                  <button className="plain-button" type="button" onClick={() => { setOptionsOpen(false); store.chooseAirplay(); }}>Play on an AirPlay speaker</button>
                </div>
              )}
              {snap.canSetVolume && <div className="extras-volume">{volume}</div>}
              <BuildLine />
            </div>
          )}
        </div>
        {lyricsShown && <IconButton icon="expand" label="Lyrics on the full screen" className="wide-only" onClick={onFocus} />}
        {canFloat() && snap.song && <IconButton icon="float" label={floating ? 'Close the floating lyrics' : 'Float the lyrics in a window'} className="wide-only" pressed={floating} onClick={onFloat} />}
        {snap.canAirplay && !snap.mixing && <IconButton icon="airplay" label="AirPlay" className="airplay" onClick={() => store.chooseAirplay()} />}
        <IconButton icon="songs" label="Songs" pressed={snap.songsOpen} onClick={() => (snap.songsOpen ? store.closeSongs() : store.openSongs())} />
        {volume}
      </div>
    </footer>
  );
}
