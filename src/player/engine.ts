/**
 * The engine: plays a FLAC stream by decoding it in short pieces and scheduling them back to back, to the sample.
 *
 * An audio element can't be told exactly when to start, so two songs played on two elements always join with a
 * gap or an overlap. Web Audio can: a decoded buffer starts on the sample frame it is told to. So the engine
 * fetches the stream, cuts it into pieces of whole frames (shared/flacstream.ts), has the browser decode each, and
 * schedules them one after another; and a second player can be told to begin on the very frame the first one
 * ends on. That is gapless playback. The owner's iPhone joined two songs this way without a seam (trial test 7).
 *
 * Two things make it exact. The audio context runs at the file's own sample rate, so nothing is resampled and a
 * decoded piece has exactly the samples its frames hold; there is one context ("bus") per sample rate. And times
 * are counted in whole frames from a base, never added up as seconds.
 *
 * Where a bus's sound leaves depends on the device. On an iPhone it leaves through an ordinary audio element fed by
 * a MediaStream, as the mixer's does (mixer.ts), because Safari stops Web Audio on a locked phone otherwise. On a
 * computer it goes straight to the context's own output. Through a MediaStream, Chrome buffered the sound and then
 * changed its speed to work the buffer off: the music slowed down, then sped up (measured with ?audiodebug). The
 * element still plays there, looping a silent file, so the browser's media keys and Now Playing see a song.
 *
 * An `EnginePlayer` looks enough like an audio element for the player's store to drive it the same way: `src`,
 * `play()`, `pause()`, `currentTime`, and the events `play`, `pause`, `playing`, `canplay`, `timeupdate`, `ended`
 * and `error`. It never seeks: the store already plays a new stream that begins at the frame (flac.ts), and the
 * engine plays streams from their start.
 */
import { FlacStreamParser } from '../shared/flacstream';

/** How much audio is scheduled ahead of what is sounding, in seconds. A locked phone slows a page's timers to about one a second. */
const AHEAD_SECONDS = 30;
/** How long before the first piece sounds, in seconds: room for the scheduling itself. */
const START_LEAD = 0.06;

export interface Bus {
  rate: number;
  context: AudioContext;
  /** Where the players' sound goes: the context's output, or the MediaStream the speaker plays. */
  out: AudioNode;
  /** True when the sound goes straight to the context's output, and the speaker plays a silent stream. */
  direct: boolean;
  speaker: HTMLMediaElement;
  /** The diagnostic's silent file beside a stream speaker (NOW_PLAYING_WAY), else null. */
  anchor: HTMLAudioElement | null;
  players: Set<EnginePlayer>;
}

type ContextClass = typeof AudioContext;
const contextClass = (): ContextClass | undefined => window.AudioContext ?? (window as unknown as { webkitAudioContext?: ContextClass }).webkitAudioContext;

/** Whether this browser has what the engine needs. */
export function enginePossible(): boolean {
  const Context = contextClass();
  return typeof Context === 'function' && typeof Context.prototype.createMediaStreamDestination === 'function' && typeof Context.prototype.decodeAudioData === 'function';
}

/**
 * Moves a volume along a curve over `seconds`, as a run of short straight ramps. (A browser's own curve can't
 * always be cut short once it has begun; ramps can, and at this many steps the ear can't tell.)
 */
export function rampAlong(param: AudioParam, curve: Float32Array, from: number, seconds: number): void {
  param.setValueAtTime(curve[0], from);
  for (let step = 1; step < curve.length; step++) param.linearRampToValueAtTime(curve[step], from + (seconds * step) / (curve.length - 1));
}

/**
 * Whether this is an iPhone or iPad, where Safari stops Web Audio as soon as the page is out of sight (locked, or
 * another app opened) unless the sound leaves through a media element. An iPad says it is a Mac, but has a touch
 * screen. (It used to be told by its ignoring a page's volume setting, but a later iOS lets the setting stick, and
 * the engine then went straight out and stopped when the phone locked: measured with ?audiodebug.)
 */
export function stopsHiddenAudio(userAgent: string, touchPoints: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1);
}

/** Whether the sound can go straight to the output: everywhere but an iPhone or iPad. */
function straightOut(): boolean {
  return !stopsHiddenAudio(navigator.userAgent, navigator.maxTouchPoints ?? 0);
}

/**
 * Ten seconds of silence as a WAV file (8 kHz, 8-bit mono, so 80 kB), which a computer's speaker loops while the
 * engine sounds. Chrome gives the media keys and Now Playing only to a page playing a file (a MediaStream doesn't
 * count), and only to media at least five seconds long.
 */
export function silentWav(seconds = 10, rate = 8000): Blob {
  const samples = seconds * rate;
  const bytes = new Uint8Array(44 + samples);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => { for (let i = 0; i < value.length; i++) bytes[at + i] = value.charCodeAt(i); };
  text(0, 'RIFF'); view.setUint32(4, 36 + samples, true); text(8, 'WAVE');
  text(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, rate, true); view.setUint32(28, rate, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, 'data'); view.setUint32(40, samples, true);
  bytes.fill(128, 44); // silence, for unsigned 8-bit samples
  return new Blob([bytes], { type: 'audio/wav' });
}

/**
 * A diagnostic (?audiodebug&nowplaying=…): where the sound leaves through a speaker playing a MediaStream (an
 * iPhone), a second element loops the silent file beside it, to tell whether the lock screen then lets its bar be
 * dragged. iOS takes a MediaStream for a live broadcast, which can't be sought; the question is which element it
 * gives the lock screen to. The ways tried:
 *
 * - `after` (the flag alone): the file starts just after the speaker
 * - `first`: the file starts just before the speaker
 * - `late`: the file starts again a second after the speaker, so it is plainly the most recent sound
 * - `video`: as `after`, but the speaker is a video element, which iOS may not give the lock screen to
 *
 * Read once as the page opens; '' when off.
 */
export type NowPlayingWay = '' | 'after' | 'first' | 'late' | 'video';
export const NOW_PLAYING_WAY: NowPlayingWay = typeof location === 'undefined' ? '' : (() => {
  const query = new URLSearchParams(location.search);
  if (!query.has('audiodebug') || !query.has('nowplaying')) return '';
  const way = query.get('nowplaying');
  return way === 'first' || way === 'late' || way === 'video' ? way : 'after';
})();

/** For the `video` way: a video element that plays a stream's sound inline, never shown. */
function quietVideo(): HTMLVideoElement {
  const video = document.createElement('video');
  video.playsInline = true;
  video.setAttribute('playsinline', '');
  return video;
}

/** The buses, one per sample rate, shared by the engine's players. */
export class Engine {
  private readonly buses = new Map<number, Bus>();

  /** The silent file's address, made the first time a bus needs it. */
  private silence: string | null = null;

  constructor(private readonly direct: boolean = straightOut()) {}

  /** The bus for a sample rate, made if need be. Throws where the browser won't run a context at that rate. */
  bus(rate: number): Bus {
    let bus = this.buses.get(rate);
    if (bus) return bus;
    const Context = contextClass()!;
    const context = new Context({ sampleRate: rate });
    if (context.sampleRate !== rate) {
      void context.close();
      throw new Error('rate');
    }
    // On an iPhone the sound leaves through the speaker; on a computer it goes straight out, and the speaker loops a
    // silent file (see the top of this file).
    const speaker: HTMLMediaElement = !this.direct && NOW_PLAYING_WAY === 'video' ? quietVideo() : new Audio();
    let out: AudioNode;
    if (this.direct) {
      out = context.destination;
      this.silence ??= URL.createObjectURL(silentWav());
      speaker.src = this.silence;
      speaker.loop = true;
    } else {
      const stream = context.createMediaStreamDestination();
      speaker.srcObject = stream.stream;
      out = stream;
    }
    let anchor: HTMLAudioElement | null = null;
    if (!this.direct && NOW_PLAYING_WAY) {
      this.silence ??= URL.createObjectURL(silentWav());
      anchor = new Audio(this.silence);
      anchor.loop = true;
    }
    bus = { rate, context, out, direct: this.direct, speaker, anchor, players: new Set() };
    const made = bus;
    // The phone pausing the speaker (a call, another app's sound) pauses the songs on it.
    speaker.addEventListener('pause', () => { for (const player of made.players) if (!player.paused && !made.resting) player.pause(); });
    this.buses.set(rate, bus);
    return bus;
  }

  /** For the audio diagnostics (ui/AudioDebug.tsx): every bus made so far. */
  get allBuses(): readonly Bus[] { return [...this.buses.values()]; }

  /** Makes the bus for a rate ready inside a tap, where a phone allows sound to be started. */
  prime(rate: number): void {
    try {
      const bus = this.bus(rate);
      if (bus.context.state !== 'running') void bus.context.resume().catch(() => {});
    } catch {
      // The song will say so when it is played.
    }
  }

  /** Gets the speakers of buses that have something to play going. */
  wake(): void {
    for (const bus of this.buses.values()) {
      if (![...bus.players].some((player) => !player.paused)) continue;
      (bus as Bus & { resting?: boolean }).resting = false;
      const anchor = bus.anchor;
      if (anchor?.paused && NOW_PLAYING_WAY === 'first') void anchor.play().catch(() => {});
      if (bus.speaker.paused) void bus.speaker.play().catch(() => {});
      if (anchor?.paused) void anchor.play().catch(() => {});
      if (anchor && NOW_PLAYING_WAY === 'late') {
        window.setTimeout(() => {
          if (bus.speaker.paused) return;
          anchor.pause();
          void anchor.play().catch(() => {});
        }, 1000);
      }
    }
  }

  /** Stops the speakers of buses where nothing is playing, so the phone knows. */
  rest(): void {
    for (const bus of this.buses.values()) {
      if ([...bus.players].some((player) => !player.paused)) continue;
      (bus as Bus & { resting?: boolean }).resting = true;
      bus.speaker.pause();
      bus.anchor?.pause();
    }
  }
}

export interface Bus {
  /** True while the engine itself has paused the speaker, so that pause isn't taken for the phone's. */
  resting?: boolean;
}

type Handler = (event: Event) => void;

export class EnginePlayer {
  paused = true;
  preload = '';
  crossOrigin: string | null = null;
  /** Kept for the store's sake; the engine's loudness is `setGain`. */
  volume = 1;
  readyState = 0;
  /** Why the last `error` happened: 'suspended' when the browser wouldn't start sound, else what went wrong. */
  failure = '';

  private url = '';
  private run = 0;
  private abort: AbortController | null = null;
  private bus: Bus | null = null;
  private fadeNode: GainNode | null = null;
  private levelNode: GainNode | null = null;
  private gain = 1;
  private fade = 1;
  private isMuted = false;
  private nodes: AudioBufferSourceNode[] = [];
  /** The context frame the stream's first sample sounds on; -1 until the first piece is scheduled. */
  private base = -1;
  private scheduled = 0;
  private total = 0;
  private finishedLoading = false;
  private ended = false;
  private after: EnginePlayer | null = null;
  private ticker = 0;
  private readonly handlers = new Map<string, Set<{ handler: Handler; once: boolean }>>();

  constructor(private readonly engine: Engine) {}

  /* ---------- What an audio element has ---------- */

  get src(): string { return this.url; }
  set src(url: string) {
    this.reset();
    this.url = url;
  }

  get muted(): boolean { return this.isMuted; }
  set muted(muted: boolean) {
    this.isMuted = muted;
    this.applyGain();
  }

  /** Seconds into the stream. Setting it does nothing: the store seeks by playing a new stream. */
  get currentTime(): number {
    if (!this.bus || this.base < 0) return 0;
    const frames = Math.round(this.bus.context.currentTime * this.bus.rate) - this.base;
    return Math.max(0, Math.min(frames, this.scheduled)) / this.bus.rate;
  }
  set currentTime(_seconds: number) { /* never sought */ }

  get duration(): number {
    return this.bus && this.total ? this.total / this.bus.rate : NaN;
  }

  getAttribute(name: string): string | null { return name === 'src' && this.url ? this.url : null; }
  setAttribute(): void { /* nothing an element's attributes do applies */ }
  removeAttribute(name: string): void { if (name === 'src') this.src = ''; }
  load(): void { /* a stream is loaded when it is played */ }

  addEventListener(type: string, handler: Handler, options?: { once?: boolean }): void {
    let set = this.handlers.get(type);
    if (!set) this.handlers.set(type, (set = new Set()));
    set.add({ handler, once: options?.once === true });
  }

  removeEventListener(type: string, handler: Handler): void {
    for (const entry of this.handlers.get(type) ?? []) if (entry.handler === handler) this.handlers.get(type)!.delete(entry);
  }

  private emit(type: string): void {
    for (const entry of [...(this.handlers.get(type) ?? [])]) {
      if (entry.once) this.handlers.get(type)!.delete(entry);
      entry.handler(new Event(type));
    }
  }

  async play(): Promise<void> {
    if (!this.url) throw new Error('no source');
    const wasPaused = this.paused;
    this.paused = false;
    if (wasPaused) this.emit('play');
    if (this.bus) {
      this.engine.wake();
      if (this.bus.context.state !== 'running') await this.bus.context.resume().catch(() => {});
    }
    if (this.base >= 0) {
      if (wasPaused) this.emit('playing');
    } else if (!this.abort) {
      void this.loadAndSchedule();
    }
    this.tick();
  }

  pause(): void {
    if (this.paused) return;
    this.paused = true;
    clearInterval(this.ticker);
    // The context stops, and everything scheduled on it with it: this song, and one waiting to follow it.
    const bus = this.bus;
    if (bus && ![...bus.players].some((player) => player !== this && !player.paused && player.after !== this)) {
      // Through a speaker, the speaker stops first: one left playing a stream whose context has stopped starves,
      // and an iPhone fills the gap with a buzzing stutter of what it last had.
      if (!bus.direct) {
        bus.resting = true;
        bus.speaker.pause();
        bus.anchor?.pause();
      }
      void bus.context.suspend().catch(() => {});
    }
    this.emit('pause');
  }

  /* ---------- What only the engine has ---------- */

  /** How loud the song comes out, before its fade: the listener's volume times the song's level. */
  setGain(gain: number): void {
    this.gain = gain;
    this.applyGain();
  }

  private applyGain(): void {
    if (!this.levelNode || !this.bus) return;
    const now = this.bus.context.currentTime;
    this.levelNode.gain.cancelScheduledValues(now);
    this.levelNode.gain.setTargetAtTime(this.isMuted ? 0 : this.gain, now, 0.015);
  }

  /** Sets the fade at once (0 silent, 1 full), or over `seconds` along `curve` when one is given. */
  setFade(value: number, seconds = 0, curve?: Float32Array<ArrayBuffer>): void {
    this.fade = value;
    if (!this.fadeNode || !this.bus) return;
    const now = this.bus.context.currentTime;
    // Everything set for it goes, a fade under way included: some browsers refuse a new value in the middle of one
    // unless it is cancelled from its start.
    this.fadeNode.gain.cancelScheduledValues(0);
    if (seconds > 0.05 && curve) rampAlong(this.fadeNode.gain, curve, now, seconds);
    else this.fadeNode.gain.setValueAtTime(value, now);
  }

  /**
   * Tells this player to begin on the very frame `other` ends on, and starts loading. If the two streams aren't at
   * the same sample rate, or the other's end isn't known in time, it simply starts when played.
   */
  follow(other: EnginePlayer): void {
    this.after = other;
    this.paused = false;
    if (!this.abort && this.url) void this.loadAndSchedule();
  }

  /** Whether the stream has played to its end (or was never started). */
  get over(): boolean { return this.ended; }

  /** Whether this player is set to begin exactly where another ends, and its first piece is already in place. */
  get joined(): boolean { return this.after !== null && this.base >= 0 && this.exactJoin; }
  private exactJoin = false;

  /** The context frame this stream ends on, once that is certain: every piece scheduled, or the length known. */
  private endFrame(): number {
    if (this.base < 0) return -1;
    if (this.finishedLoading) return this.base + this.scheduled;
    return this.total ? this.base + this.total : -1;
  }

  /** For tests: where this stream begins and ends on its bus, in frames, and the bus's rate. */
  get timeline(): { rate: number; base: number; end: number; scheduled: number } | null {
    return this.bus ? { rate: this.bus.rate, base: this.base, end: this.endFrame(), scheduled: this.scheduled } : null;
  }

  private tick(): void {
    clearInterval(this.ticker);
    this.ticker = window.setInterval(() => { if (!this.paused && this.base >= 0) this.emit('timeupdate'); }, 250);
  }

  private reset(): void {
    this.run++;
    this.abort?.abort();
    this.abort = null;
    clearInterval(this.ticker);
    for (const node of this.nodes) {
      node.onended = null;
      try { node.stop(); } catch { /* not started */ }
      node.disconnect();
    }
    this.nodes = [];
    this.fadeNode?.disconnect();
    this.levelNode?.disconnect();
    this.fadeNode = null;
    this.levelNode = null;
    this.bus?.players.delete(this);
    this.bus = null;
    this.base = -1;
    this.scheduled = 0;
    this.total = 0;
    this.finishedLoading = false;
    this.ended = false;
    this.after = null;
    this.exactJoin = false;
    this.paused = true;
    this.readyState = 0;
    this.failure = '';
    this.url = '';
  }

  private fail(run: number, why: string): void {
    if (run !== this.run) return;
    this.failure = why;
    this.abort?.abort();
    this.abort = null;
    this.paused = true;
    clearInterval(this.ticker);
    this.emit('error');
  }

  /** Fetches the stream, and decodes and schedules it piece by piece, keeping a little ahead of what is sounding. */
  private async loadAndSchedule(): Promise<void> {
    const run = this.run;
    const abort = new AbortController();
    this.abort = abort;
    const parser = new FlacStreamParser(2);
    try {
      const response = await fetch(this.url, { signal: abort.signal });
      if (!response.ok || !response.body) throw new Error('fetch');
      const reader = response.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (run !== this.run) return;
        const pieces = done ? parser.end() : parser.push(value);
        for (const piece of pieces) {
          if (!this.bus) this.attach(parser.info!.sampleRate, parser.info!.totalSamples);
          const bus = this.bus!;
          const buffer = await bus.context.decodeAudioData(piece.bytes.buffer);
          if (run !== this.run) return;
          if (this.base < 0) await this.begin(run);
          if (run !== this.run) return;
          this.schedule(buffer);
          // Enough is in hand: wait, without filling the phone's memory with a whole album.
          while (run === this.run && (this.scheduled - this.playedFrames()) / bus.rate > AHEAD_SECONDS) {
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          if (run !== this.run) return;
        }
        if (done) break;
      }
      if (this.base < 0) throw new Error('empty');
      this.finishedLoading = true;
      // A stream so short that it had finished sounding before its end was known.
      if (this.nodes.length === 0 && !this.ended) {
        this.ended = true;
        this.paused = true;
        clearInterval(this.ticker);
        this.emit('ended');
      }
    } catch (error) {
      if (run !== this.run || abort.signal.aborted) return;
      this.fail(run, error instanceof Error ? error.message : 'failed');
    }
  }

  private playedFrames(): number {
    if (!this.bus || this.base < 0) return 0;
    return Math.max(0, Math.round(this.bus.context.currentTime * this.bus.rate) - this.base);
  }

  /** Joins the bus for the stream's sample rate and sets up this player's volume controls on it. */
  private attach(rate: number, total: number): void {
    const bus = this.engine.bus(rate);
    this.bus = bus;
    this.total = total;
    bus.players.add(this);
    this.fadeNode = bus.context.createGain();
    this.levelNode = bus.context.createGain();
    this.fadeNode.gain.value = this.fade;
    this.levelNode.gain.value = this.isMuted ? 0 : this.gain;
    this.fadeNode.connect(this.levelNode).connect(bus.out);
  }

  /** Decides the frame the stream begins on: where the song before ends, when that can be exact, else just ahead. */
  private async begin(run: number): Promise<void> {
    const bus = this.bus!;
    const before = this.after;
    const soon = (): number => Math.ceil((bus.context.currentTime + START_LEAD) * bus.rate);
    if (before && before.bus === bus && before.endFrame() >= soon()) {
      this.base = before.endFrame();
      this.exactJoin = true;
    } else {
      // It can't be joined to the song before (another sample rate, or its end isn't known): wait for that song to
      // end, then start as any song does. It is already decoded, so the wait after is short.
      while (before && run === this.run && !before.over && before.url) await new Promise((resolve) => setTimeout(resolve, 40));
      if (run !== this.run) return;
      // Sound has to be allowed to start: a browser may hold a context that wasn't started in a tap. It is asked,
      // the song is scheduled regardless (some browsers only start a context once something is set to play on it),
      // and if nothing has moved a moment later the player is told, and plays the song the ordinary way.
      this.engine.wake();
      if (bus.context.state !== 'running') void bus.context.resume().catch(() => {});
      this.base = soon();
      window.setTimeout(() => {
        if (run === this.run && !this.paused && bus.context.state !== 'running') this.fail(run, 'suspended');
      }, 1500);
    }
    this.readyState = 4;
    this.engine.wake();
    this.emit('canplay');
    if (!this.paused) this.emit('playing');
  }

  private schedule(buffer: AudioBuffer): void {
    const bus = this.bus!;
    // A stream that fell behind (a stalled network) carries on from now; what is sounding never overlaps.
    const now = Math.ceil((bus.context.currentTime + 0.02) * bus.rate);
    if (this.base + this.scheduled < now && !this.exactJoin) this.base = now - this.scheduled;
    const node = bus.context.createBufferSource();
    node.buffer = buffer;
    node.connect(this.fadeNode!);
    node.start((this.base + this.scheduled) / bus.rate);
    this.scheduled += buffer.length;
    this.nodes.push(node);
    node.onended = () => {
      this.nodes = this.nodes.filter((other) => other !== node);
      node.disconnect();
      if (this.finishedLoading && this.nodes.length === 0 && !this.ended) {
        this.ended = true;
        this.paused = true;
        clearInterval(this.ticker);
        this.emit('ended');
      }
    };
  }
}
