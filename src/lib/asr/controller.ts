import { APP_CONFIG } from '../../config';
import { getEngine, ASR_LANGS, type AsrEvent, type AsrLang } from './engine';
import { openMic, type Mic } from './mic';
import type { ByteProgress } from './modelStore';
import { wordsToText, type AsrWord } from './words';

export type VoiceMode = 'auto' | AsrLang;
export type VoiceStatus = 'idle' | 'loading' | 'listening' | 'finishing';
export type VoiceError = 'mic-denied' | 'mic-unavailable' | 'load' | 'engine';

export interface VoiceState {
  status: VoiceStatus;
  /** 0..1 while model files download; null when nothing is downloading. */
  progress: number | null;
  /** The language being recognized. */
  lang: AsrLang | null;
  /** Auto mode: tinylid confirmed `lang`. */
  detected: boolean;
}

const IDLE: VoiceState = { status: 'idle', progress: null, lang: null, detected: false };
const LAST_LANG_KEY = 'swantalk.voice.lastLang';
const RATE = 16000;
/** Auto mode: seconds of audio after which the language is checked (then it stays). */
const LID_AT = [2, 5, 10];

function readLastLang(): AsrLang | null {
  try {
    const v = localStorage.getItem(LAST_LANG_KEY);
    return ASR_LANGS.find((l) => l === v) ?? null;
  } catch {
    return null;
  }
}
function saveLastLang(lang: AsrLang) {
  try {
    localStorage.setItem(LAST_LANG_KEY, lang);
  } catch {
    // storage disabled
  }
}

function concat(chunks: Float32Array[], n: number): Float32Array {
  const x = new Float32Array(n);
  let k = 0;
  for (const c of chunks) {
    x.set(c, k);
    k += c.length;
  }
  return x;
}

/**
 * One voice-input recording at a time: microphone -> recognizer -> text.
 * Every recording is a "run"; anything asynchronous checks its run is still the current one.
 */
export class VoiceInputController {
  // onTranscript: the whole text of the current recording so far (each call replaces the previous one)
  private onTranscript: ((text: string) => void) | null = null;
  private onError: ((code: VoiceError) => void) | null = null;

  private state: VoiceState = IDLE;
  private listeners = new Set<() => void>();
  private engine = getEngine();
  private run = 0;
  private mic: Mic | null = null;
  private sid = 0;
  private live = false; // the session exists: audio goes to it (before: kept in `pre`)
  private pre: Float32Array[] = [];
  private committed: AsrWord[] = [];
  private partial: AsrWord[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private bytes = new Map<string, [number, number]>();
  // auto mode: the recording so far, until its language is settled
  private heard: Float32Array[] | null = null;
  private heardLen = 0;
  private lidReady = false;
  private lidStep = 0;
  private lidTask: Promise<void> | null = null;

  constructor() {
    this.engine.onEvents = this.handleEvents;
  }

  setHandlers(onTranscript: (text: string) => void, onError: (code: VoiceError) => void) {
    this.onTranscript = onTranscript;
    this.onError = onError;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  getState = () => this.state;

  private set(patch: Partial<VoiceState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  private progressFor(run: number): ByteProgress {
    return (name, loaded, total) => {
      if (run !== this.run) return;
      this.bytes.set(name, [loaded, total]);
      let l = 0;
      let t = 0;
      for (const [a, b] of this.bytes.values()) {
        l += a;
        t += b;
      }
      this.set({ progress: t > 0 ? Math.min(1, l / t) : null });
    };
  }

  /** Starts recording. `fallbackLang`: what auto mode begins with when it has no history. */
  async start(mode: VoiceMode, fallbackLang: AsrLang) {
    if (this.state.status !== 'idle') return;
    const run = ++this.run;
    const auto = mode === 'auto';
    const lang = auto ? (readLastLang() ?? fallbackLang) : mode;
    this.reset();
    this.heard = auto ? [] : null;
    this.set({ status: 'loading', progress: null, lang, detected: false });

    try {
      await this.engine.ensureModel(lang, this.progressFor(run));
    } catch (err) {
      console.error('[asr] load failed', err);
      if (run === this.run) this.fail('load');
      return;
    }
    if (run !== this.run) return;
    if (auto) {
      // In the background: recognition starts in `lang` right away, the check comes when this is in.
      this.engine.ensureLid().then(
        () => {
          if (run === this.run) this.lidReady = true;
        },
        (err) => console.warn('[asr] language detection unavailable', err)
      );
    }

    let mic: Mic;
    try {
      mic = await openMic((x) => this.handleChunk(run, x));
    } catch (err) {
      console.error('[asr] microphone', err);
      const name = (err as DOMException)?.name;
      if (run === this.run) this.fail(name === 'NotAllowedError' || name === 'SecurityError' ? 'mic-denied' : 'mic-unavailable');
      return;
    }
    if (run !== this.run) {
      mic.close();
      return;
    }
    this.mic = mic;

    try {
      this.sid = this.engine.newSid();
      await this.engine.start(this.sid, lang);
    } catch (err) {
      console.error('[asr] start failed', err);
      if (run === this.run) this.fail('engine');
      return;
    }
    if (run !== this.run) return;
    this.live = true;
    for (const x of this.pre) this.engine.audio(this.sid, x);
    this.pre = [];
    this.timer = setTimeout(() => void this.stop(), APP_CONFIG.asr.maxRecordingSec * 1000);
    this.set({ status: 'listening', progress: null });
  }

  private handleChunk(run: number, x: Float32Array) {
    if (run !== this.run || this.state.status === 'finishing') return;
    if (this.heard) {
      this.heard.push(x.slice());
      this.heardLen += x.length;
    }
    if (this.live) this.engine.audio(this.sid, x);
    else this.pre.push(x);
    if (this.heard) this.autoStep(run);
  }

  // Auto mode: one check at a time at LID_AT seconds; a sure answer other than the current language
  // switches (the recording so far is replayed into the other model), a sure same answer confirms.
  private autoStep(run: number) {
    if (!this.heard || !this.lidReady || this.lidTask || !this.live) return;
    if (this.lidStep >= LID_AT.length) {
      this.heard = null; // never sure: the language stays
      return;
    }
    if (this.heardLen < LID_AT[this.lidStep] * RATE) return;
    this.lidStep++;
    this.lidTask = this.check(run, APP_CONFIG.asr.lidMinConfidence).finally(() => {
      this.lidTask = null;
    });
  }

  private async check(run: number, minP: number) {
    if (!this.heard) return;
    try {
      const r = await this.engine.detect(concat(this.heard, this.heardLen));
      if (run !== this.run || !this.heard || !r || r.p < minP) return;
      if (r.lang !== this.state.lang) await this.switchTo(run, r.lang);
      if (run !== this.run) return;
      saveLastLang(r.lang);
      this.heard = null;
      this.set({ detected: true });
    } catch (err) {
      console.warn('[asr] language check failed', err);
    }
  }

  private async switchTo(run: number, lang: AsrLang) {
    this.bytes.clear();
    await this.engine.ensureModel(lang, this.progressFor(run));
    if (run !== this.run || !this.heard) return;
    const chunks = this.heard;
    this.heard = []; // what comes during the replay goes to the new session directly
    this.heardLen = 0;
    this.sid = this.engine.newSid();
    this.set({ lang, progress: null });
    await this.engine.replay(this.sid, lang, chunks);
  }

  private handleEvents = (sid: number, events: AsrEvent[], reset: boolean) => {
    if (sid !== this.sid || this.state.status === 'idle') return;
    if (reset) {
      this.committed = [];
      this.partial = [];
    }
    if (!events.length && !reset) return;
    for (const e of events) {
      if (e.type === 'commit') {
        this.committed.push(...e.words);
        this.partial = [];
      } else if (e.type === 'replace') {
        this.committed = [...e.words];
        this.partial = [];
      } else if (e.type === 'partial') {
        this.partial = [...e.open, ...e.tail];
      }
    }
    this.onTranscript?.(wordsToText([...this.committed, ...this.partial]));
  };

  /** Ends the recording; the final text arrives through onTranscript before this resolves. */
  stop = async () => {
    if (this.state.status === 'loading') return this.cancel();
    if (this.state.status !== 'listening') return;
    const run = this.run;
    this.set({ status: 'finishing' });
    this.mic?.close();
    this.mic = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;

    await this.lidTask;
    // A short recording whose language no check has settled: one more, on all of it.
    if (run === this.run && this.heard && this.lidReady && this.heardLen >= 0.5 * RATE) {
      await this.check(run, 0.6);
    }
    if (run !== this.run) return;
    try {
      await this.engine.stop(this.sid);
    } catch (err) {
      console.error('[asr] stop failed', err);
    }
    if (run !== this.run) return;
    this.reset();
    this.set(IDLE);
  };

  /** Drops the recording: nothing more reaches onTranscript. */
  cancel = () => {
    if (this.state.status === 'idle') return;
    this.run++;
    this.mic?.close();
    this.mic = null;
    this.engine.abort();
    this.reset();
    this.set(IDLE);
  };

  private fail(code: VoiceError) {
    this.cancel();
    this.onError?.(code);
  }

  private reset() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.sid = 0;
    this.live = false;
    this.pre = [];
    this.committed = [];
    this.partial = [];
    this.bytes.clear();
    this.heard = null;
    this.heardLen = 0;
    this.lidReady = false;
    this.lidStep = 0;
  }
}

/** Whether this browser and configuration can do voice input at all. */
export function voiceInputSupported(): boolean {
  return (
    !!APP_CONFIG.asr.modelBaseUrl &&
    typeof WebAssembly !== 'undefined' &&
    typeof Worker !== 'undefined' &&
    typeof AudioWorkletNode !== 'undefined' &&
    typeof DecompressionStream !== 'undefined' &&
    !!navigator.mediaDevices?.getUserMedia
  );
}
