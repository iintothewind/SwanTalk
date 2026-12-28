// Recognition worker: tinyasr + tinylid (one single-threaded WebAssembly instance).
// All recognition logic (streaming pass, re-decodes, VAD, end of turn) is in the library; this only
// moves bytes in and JSON out. Protocol: see WorkerRequest / WorkerMessage in ./protocol.ts.
import type { WorkerRequest, WorkerMessage } from './protocol';

type Fn = (...args: number[]) => number;
interface Exports {
  memory: WebAssembly.Memory;
  [name: string]: Fn | WebAssembly.Memory;
}

const BEAM = 1; // full-context passes: greedy (fastest in wasm)

let x: Exports | null = null;
let vad: Uint8Array | null = null;
let lid = 0; // TinylidModel*
const models = new Map<string, number>(); // file -> tinyasr_models*
let session = 0; // tinyasr_session*
let sessionId = 0;

const post = (m: WorkerMessage) => (self as unknown as Worker).postMessage(m);
const call = (name: string, ...args: number[]) => (x![name] as Fn)(...args);
const mem = () => new Uint8Array(x!.memory.buffer);

function str(p: number): string {
  if (!p) return '';
  const m = mem();
  let e = p;
  while (m[e]) e++;
  return new TextDecoder().decode(m.slice(p, e));
}
function put(b: Uint8Array): [number, number] {
  const p = call('tinyasr_alloc', b.length);
  mem().set(b, p);
  return [p, b.length];
}
const free = ([p, n]: [number, number]) => void call('tinyasr_dealloc', p, n);
const cstr = (s: string) => put(new TextEncoder().encode(s + '\0'));

function withPcm<T>(a: Float32Array, f: (p: number) => T): T {
  const p = call('tinyasr_alloc', a.length * 4);
  new Float32Array(x!.memory.buffer, p, a.length).set(a);
  try {
    return f(p);
  } finally {
    call('tinyasr_dealloc', p, a.length * 4);
  }
}

function loadModel(file: string, buf: ArrayBuffer) {
  if (models.has(file)) return;
  const a = put(new Uint8Array(buf));
  const v = put(vad!);
  const err = call('tinyasr_alloc', 256);
  mem()[err] = 0;
  const m = call('tinyasr_load', a[0], a[1], v[0], v[1], err, 256);
  free(a);
  free(v);
  const e = str(err);
  call('tinyasr_dealloc', err, 256);
  if (!m) throw new Error(e || `could not load ${file}`);
  models.set(file, m);
}

function loadLid(buf: ArrayBuffer) {
  if (lid) return;
  const b = put(new Uint8Array(buf));
  lid = call('tinylid_load', b[0], b[1]);
  free(b);
  if (!lid) throw new Error('could not load tinylid');
  const v = put(vad!);
  call('tinylid_set_vad', lid, v[0], v[1]); // hears only speech
  free(v);
}

function freeSession() {
  if (session) call('tinyasr_session_free', session);
  session = 0;
}

function newSession(id: number, file: string, lang: string) {
  freeSession();
  const m = models.get(file);
  if (!m) throw new Error(`model not loaded: ${file}`);
  const l = cstr(lang);
  const err = call('tinyasr_alloc', 512);
  mem()[err] = 0;
  const s = call('tinyasr_session_new', m, l[0], call('tinyasr_clock'), BEAM, 0, err, 512);
  const e = str(err);
  free(l);
  call('tinyasr_dealloc', err, 512);
  if (!s) throw new Error(e || 'could not start recognition');
  session = s;
  sessionId = id;
}

const push = (a: Float32Array) =>
  JSON.parse(str(withPcm(a, (p) => call('tinyasr_session_push', session, p, a.length))) || '[]');

function finish(): unknown[] {
  if (!session) return [];
  const ev = JSON.parse(str(call('tinyasr_session_finish', session)) || '[]');
  freeSession();
  return ev;
}

/** Which of `candidates` ("zh-Hans,en") is spoken; null when there is no speech. */
function detect(a: Float32Array, candidates: string): { lang: string; p: number } | null {
  if (!lid) return null;
  const c = cstr(candidates);
  const out = call('tinyasr_alloc', 32);
  const pOut = call('tinyasr_alloc', 4);
  try {
    const rc = withPcm(a, (p) => call('tinylid_detect', lid, p, a.length, c[0], out, 32, pOut));
    if (rc !== 1) return null;
    return { lang: str(out), p: new DataView(x!.memory.buffer).getFloat32(pOut, true) };
  } finally {
    free(c);
    call('tinyasr_dealloc', out, 32);
    call('tinyasr_dealloc', pOut, 4);
  }
}

function handle(m: WorkerRequest): unknown {
  switch (m.type) {
    case 'init': {
      const now = () => performance.now() / 1000;
      x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports as unknown as Exports;
      vad = new Uint8Array(m.vad);
      return null;
    }
    case 'model':
      loadModel(m.file, m.buf);
      return null;
    case 'lid':
      loadLid(m.buf);
      return null;
    case 'start':
      newSession(m.sid, m.file, m.lang);
      return null;
    case 'audio':
      if (session && m.sid === sessionId) post({ type: 'events', sid: m.sid, ev: push(m.x) });
      return undefined;
    case 'replay': {
      // The language changed: a new session hears the recording so far, its text replaces the old one's.
      newSession(m.sid, m.file, m.lang);
      const ev: unknown[] = [];
      for (const c of m.chunks) ev.push(...push(c));
      post({ type: 'events', sid: m.sid, reset: true, ev });
      return null;
    }
    case 'detect':
      return detect(m.x, m.candidates);
    case 'stop':
      if (session && m.sid === sessionId) post({ type: 'events', sid: m.sid, ev: finish() });
      return null;
    case 'abort':
      freeSession();
      return undefined;
  }
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const m = ev.data;
  try {
    const result = handle(m);
    if (m.rid !== undefined) post({ type: 'result', rid: m.rid, ok: true, result });
  } catch (err) {
    const text = String((err as Error)?.message || err);
    if (m.rid !== undefined) post({ type: 'result', rid: m.rid, ok: false, error: text });
    else post({ type: 'error', error: text });
  }
};
