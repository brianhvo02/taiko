/**
 * Audio diagnostics, shown only when the address has `?audiodebug`. Once a second it measures each audio clock
 * the player runs, against the page's own clock:
 *
 * - each engine bus (one AudioContext per sample rate, engine.ts) and the mixer's context (mixer.ts)
 * - how fast that context's time moves, and how fast its speaker (the audio element its MediaStream plays through)
 *   moves
 * - the open song's deck
 *
 * Each rate should read 1.00. `lag` is how far a speaker has fallen behind its context since it was first seen. It
 * should stay still. It also logs every stall, pause and state change of those parts. "Copy the readings" puts all of
 * it on the clipboard, to send.
 */
import { useEffect, useRef, useState } from 'react';
import { NOW_PLAYING_WAY } from '../player/engine';
import { store } from '../player/store';

// Read once, as the page opens: the player rewrites the address as it goes (route.ts), which drops the query.
const ON = new URLSearchParams(location.search).has('audiodebug');
export const audioDebugOn = (): boolean => ON;

interface Clock {
  label: string;
  context: AudioContext;
  speaker: HTMLMediaElement | null;
  anchor?: HTMLAudioElement | null;
}

interface Last {
  wall: number;
  context: number;
  speaker: number;
  /** context time minus speaker time once the speaker had settled, in seconds */
  gap0: number | null;
  /** readings in a row with the speaker playing */
  steady: number;
}

const fixed = (value: number, digits = 3): string => (Number.isFinite(value) ? value.toFixed(digits) : '–');
const stamp = (): string => new Date().toISOString().slice(11, 23);

function clocks(): Clock[] {
  const { decks } = store.audioParts;
  const list: Clock[] = decks.engine.allBuses.map((bus) => ({ label: `bus ${bus.rate}${bus.direct ? ' direct' : ' stream'}${bus.anchor ? ` + file (${NOW_PLAYING_WAY})` : ''}`, context: bus.context, speaker: bus.speaker, anchor: bus.anchor }));
  if (decks.mixer) list.push({ label: `mixer ${decks.mixer.context.sampleRate}`, context: decks.mixer.context, speaker: decks.mixer.speaker });
  return list;
}

export function AudioDebug() {
  const [lines, setLines] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const log = useRef<string[]>([]);
  const history = useRef<string[]>([]);

  useEffect(() => {
    const last = new Map<AudioContext, Last>();
    const watched = new WeakSet<object>();
    const note = (text: string) => {
      log.current.push(`${stamp()} ${text}`);
      if (log.current.length > 200) log.current.shift();
    };
    const watch = (clock: Clock) => {
      if (!watched.has(clock.context)) {
        watched.add(clock.context);
        note(`${clock.label}: made, state ${clock.context.state}, base latency ${fixed(clock.context.baseLatency ?? NaN)}`);
        clock.context.addEventListener('statechange', () => note(`${clock.label}: context ${clock.context.state}`));
      }
      const anchor = clock.anchor;
      if (anchor && !watched.has(anchor)) {
        watched.add(anchor);
        for (const type of ['play', 'pause', 'stalled', 'error']) anchor.addEventListener(type, () => note(`${clock.label}: silent file ${type}`));
      }
      const speaker = clock.speaker;
      if (speaker && !watched.has(speaker)) {
        watched.add(speaker);
        for (const type of ['play', 'playing', 'pause', 'waiting', 'stalled', 'suspend', 'emptied', 'ratechange', 'error']) {
          speaker.addEventListener(type, () => note(`${clock.label}: speaker ${type}${type === 'ratechange' ? ` ${speaker.playbackRate}` : ''}`));
        }
      }
    };
    // The page going out of sight (the phone locked, another app opened), and what the engine's players did then.
    const onVisibility = () => note(`page ${document.visibilityState}`);
    const onPageHide = () => note('page hide');
    const onPageShow = () => note('page show');
    document.addEventListener('visibilitychange', onVisibility);
    addEventListener('pagehide', onPageHide);
    addEventListener('pageshow', onPageShow);
    // Every lock screen and Control Center button the phone passes on (the player claims them again on each play).
    const session = 'mediaSession' in navigator ? navigator.mediaSession : null;
    const claim = session?.setActionHandler.bind(session);
    if (session && claim) {
      session.setActionHandler = (action, handler) => claim(action, handler && ((details) => {
        note(`lock screen: ${action}${details.seekTime !== undefined ? ` to ${fixed(details.seekTime, 2)}` : ''}`);
        handler(details);
      }));
    }
    const engineHandlers: (() => void)[] = [];
    store.audioParts.decks.engines.forEach((player, index) => {
      for (const type of ['play', 'playing', 'pause', 'ended', 'error']) {
        const handler = () => note(`engine deck ${index + 2}: ${type}${type === 'error' ? ` (${player.failure})` : ''}`);
        player.addEventListener(type, handler);
        engineHandlers.push(() => player.removeEventListener(type, handler));
      }
    });
    let lastDeck = -1;
    let lastElement: { wall: number; time: number } | null = null;

    const tick = () => {
      const wall = performance.now() / 1000;
      const { active, decks } = store.audioParts;
      const snap = store.getSnapshot();
      const out: string[] = [];
      const track = snap.currentTrack;
      if (active !== lastDeck) {
        note(`deck ${lastDeck} -> ${active} (${active >= 2 ? 'engine' : active === 4 ? 'cast' : 'element'})${track?.sampleRate ? `, song ${track.sampleRate} Hz` : ''}`);
        lastDeck = active;
        lastElement = null;
      }
      out.push(`deck ${active} ${active >= 2 ? 'engine' : active === 4 ? 'cast' : 'element'} · song ${track?.sampleRate ?? '?'} Hz · position ${fixed(store.position(), 2)} · ${snap.playing ? 'playing' : 'paused'}`);
      out.push(`gapless ${snap.gapless ? 'on' : 'off'} · levelling ${snap.levelVolume ? 'on' : 'off'} · mixing ${snap.mixing ? 'on' : 'off'} · can set volume ${snap.canSetVolume ? 'yes' : 'no'}`);
      if (active < 2) {
        const element = decks.players[active] as HTMLAudioElement;
        const rate = lastElement ? (element.currentTime - lastElement.time) / (wall - lastElement.wall) : NaN;
        lastElement = { wall, time: element.currentTime };
        out.push(`element: rate ${fixed(rate)} · playbackRate ${element.playbackRate}`);
      }
      for (const clock of clocks()) {
        watch(clock);
        const { context, speaker } = clock;
        const before = last.get(context);
        const speakerTime = speaker ? speaker.currentTime : NaN;
        const gap = context.currentTime - speakerTime;
        const playing = Number.isFinite(gap) && speaker !== null && !speaker.paused && context.state === 'running';
        const steady = playing ? (before?.steady ?? 0) + 1 : 0;
        // The baseline is taken after three steady readings: a speaker that has just started is still filling up.
        const now: Last = { wall, context: context.currentTime, speaker: speakerTime, steady, gap0: before?.gap0 ?? (steady >= 3 ? gap : null) };
        const span = before ? wall - before.wall : NaN;
        const contextRate = before ? (now.context - before.context) / span : NaN;
        const speakerRate = before ? (now.speaker - before.speaker) / span : NaN;
        last.set(context, now);
        const lag = now.gap0 === null ? NaN : (gap - now.gap0) * 1000;
        out.push(
          `${clock.label} ${context.state}: context rate ${fixed(contextRate)} · speaker rate ${fixed(speakerRate)}${speaker?.paused ? ' (paused)' : ''}`
            + ` · lag ${fixed(lag, 0)} ms · out latency ${fixed((context as AudioContext & { outputLatency?: number }).outputLatency ?? NaN)}`,
        );
      }
      history.current.push(`${stamp()} | ${out.join(' | ')}`);
      if (history.current.length > 180) history.current.shift();
      setLines(out);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      removeEventListener('pagehide', onPageHide);
      removeEventListener('pageshow', onPageShow);
      for (const remove of engineHandlers) remove();
      if (session && claim) session.setActionHandler = claim;
    };
  }, []);

  const copy = async () => {
    const text = [`Taiko audio readings, ${new Date().toISOString()}`, navigator.userAgent, '', '# Events', ...log.current, '', '# Readings, once a second', ...history.current].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy the readings', text);
    }
  };

  return (
    <aside className="audio-debug" aria-label="Audio diagnostics">
      {lines.map((line, index) => <div key={index}>{line}</div>)}
      <div className="audio-debug-log">{log.current.slice(-6).map((line, index) => <div key={index}>{line}</div>)}</div>
      <button type="button" className="text-button" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy the readings'}</button>
    </aside>
  );
}
