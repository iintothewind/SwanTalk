import { APP_CONFIG } from '../../config';
import { fetchAsset, fetchWasm, type ByteProgress } from './modelStore';
import type { WorkerMessage, WorkerRequest } from './protocol';
import type { AsrWord } from './words';

export type AsrLang = keyof typeof APP_CONFIG.asr.models;
export const ASR_LANGS = Object.keys(APP_CONFIG.asr.models) as AsrLang[];

export type AsrEvent =
  | { type: 'commit'; words: AsrWord[] }
  | { type: 'replace'; words: AsrWord[] }
  | { type: 'partial'; open: AsrWord[]; tail: AsrWord[] }
  | { type: 'eou'; at: number; p: number };

export type EventsListener = (sid: number, events: AsrEvent[], reset: boolean) => void;

// Distributive: keeps each request's own fields when `rid` is left out.
type Req = WorkerRequest extends infer R ? (R extends unknown ? Omit<R, 'rid'> : never) : never;

/**
 * The recognizer: a lazily started worker holding the WebAssembly module and the models loaded so
 * far. One per page (see getEngine): models stay in memory between recordings.
 */
class AsrEngine {
  private worker: Worker | null = null;
  private rid = 0;
  private sid = 0;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private ready: Promise<void> | null = null;
  private models = new Map<AsrLang, Promise<void>>();
  private lid: Promise<void> | null = null;
  onEvents: EventsListener | null = null;

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const w = new Worker(new URL('./asr.worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent<WorkerMessage>) => {
      const m = ev.data;
      if (m.type === 'result') {
        const p = this.pending.get(m.rid);
        this.pending.delete(m.rid);
        if (m.ok) p?.resolve(m.result);
        else p?.reject(new Error(m.error));
      } else if (m.type === 'events') {
        this.onEvents?.(m.sid, m.ev as AsrEvent[], !!m.reset);
      } else {
        console.error('[asr]', m.error);
      }
    };
    w.onerror = (ev) => {
      // The worker died (out of memory, failed to load): everything loaded in it is gone.
      console.error('[asr] worker error', ev.message);
      for (const p of this.pending.values()) p.reject(new Error(ev.message || 'worker error'));
      this.pending.clear();
      w.terminate();
      this.worker = null;
      this.ready = null;
      this.lid = null;
      this.models.clear();
    };
    this.worker = w;
    return w;
  }

  private request<T = null>(msg: Req, transfer: Transferable[] = []): Promise<T> {
    const rid = ++this.rid;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(rid, { resolve: resolve as (v: unknown) => void, reject });
      this.getWorker().postMessage({ ...msg, rid }, transfer);
    });
  }

  private send(msg: Req, transfer: Transferable[] = []) {
    this.worker?.postMessage(msg, transfer);
  }

  /** Retryable: a failed load is forgotten so the next call starts over. */
  private once(get: () => Promise<void> | null, set: (p: Promise<void> | null) => void, load: () => Promise<void>) {
    let p = get();
    if (!p) {
      p = load();
      set(p);
      p.catch(() => {
        if (get() === p) set(null);
      });
    }
    return p;
  }

  private ensureReady(onProgress?: ByteProgress): Promise<void> {
    return this.once(
      () => this.ready,
      (p) => (this.ready = p),
      async () => {
        const [wasm, vad] = await Promise.all([fetchWasm(), fetchAsset(APP_CONFIG.asr.vadFile, onProgress)]);
        await this.request({ type: 'init', wasm, vad }, [wasm, vad]);
      }
    );
  }

  /** Downloads (first use only) and loads the model of a language. */
  ensureModel(lang: AsrLang, onProgress?: ByteProgress): Promise<void> {
    return this.once(
      () => this.models.get(lang) ?? null,
      (p) => (p ? this.models.set(lang, p) : this.models.delete(lang)),
      async () => {
        const file = APP_CONFIG.asr.models[lang].file;
        const [buf] = await Promise.all([fetchAsset(file, onProgress), this.ensureReady(onProgress)]);
        await this.request({ type: 'model', file, buf }, [buf]);
      }
    );
  }

  /** Downloads (first use only) and loads the spoken language identifier. */
  ensureLid(onProgress?: ByteProgress): Promise<void> {
    return this.once(
      () => this.lid,
      (p) => (this.lid = p),
      async () => {
        const [buf] = await Promise.all([fetchAsset(APP_CONFIG.asr.lidFile, onProgress), this.ensureReady(onProgress)]);
        await this.request({ type: 'lid', buf }, [buf]);
      }
    );
  }

  /** An id for the next session: its events carry it (take it before start / replay). */
  newSid(): number {
    return ++this.sid;
  }

  /** Starts live session `sid` (the model of `lang` must be loaded). */
  start(sid: number, lang: AsrLang): Promise<null> {
    const { file, code } = APP_CONFIG.asr.models[lang];
    return this.request({ type: 'start', sid, file, lang: code });
  }

  /** 16 kHz mono audio for session `sid` (the buffer is transferred). */
  audio(sid: number, x: Float32Array) {
    this.send({ type: 'audio', sid, x }, [x.buffer]);
  }

  /** Replaces the running session by `sid` in another language, which hears `chunks` first. */
  replay(sid: number, lang: AsrLang, chunks: Float32Array[]): Promise<null> {
    const { file, code } = APP_CONFIG.asr.models[lang];
    return this.request({ type: 'replay', sid, file, lang: code, chunks }, chunks.map((c) => c.buffer));
  }

  /** The language spoken in `x`, among those we have models for; null: no speech / not loaded. */
  async detect(x: Float32Array): Promise<{ lang: AsrLang; p: number } | null> {
    const candidates = ASR_LANGS.map((l) => APP_CONFIG.asr.models[l].code).join(',');
    const r = await this.request<{ lang: string; p: number } | null>({ type: 'detect', x, candidates }, [x.buffer]);
    const lang = r && ASR_LANGS.find((l) => APP_CONFIG.asr.models[l].code === r.lang);
    return r && lang ? { lang, p: r.p } : null;
  }

  /** Ends session `sid`; its last events are delivered before this resolves. */
  stop(sid: number): Promise<null> {
    return this.request({ type: 'stop', sid });
  }

  /** Drops the running session without events. */
  abort() {
    this.send({ type: 'abort' });
  }
}

let engine: AsrEngine | null = null;
export function getEngine(): AsrEngine {
  return (engine ??= new AsrEngine());
}
export type { AsrEngine };
