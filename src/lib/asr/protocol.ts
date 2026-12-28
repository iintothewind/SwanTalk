// Messages between the page (engine.ts) and the recognition worker (asr.worker.ts).
// A request with `rid` gets exactly one `result` back; `audio` / `abort` are fire-and-forget.

export type WorkerRequest = { rid?: number } & (
  | { type: 'init'; wasm: ArrayBuffer; vad: ArrayBuffer }
  | { type: 'model'; file: string; buf: ArrayBuffer }
  | { type: 'lid'; buf: ArrayBuffer }
  | { type: 'start'; sid: number; file: string; lang: string }
  | { type: 'audio'; sid: number; x: Float32Array }
  | { type: 'replay'; sid: number; file: string; lang: string; chunks: Float32Array[] }
  | { type: 'detect'; x: Float32Array; candidates: string }
  | { type: 'stop'; sid: number }
  | { type: 'abort' }
);

export type WorkerMessage =
  | { type: 'result'; rid: number; ok: true; result: unknown }
  | { type: 'result'; rid: number; ok: false; error: string }
  /** Recognition events of session `sid`; `reset`: they replace everything the run produced so far. */
  | { type: 'events'; sid: number; reset?: boolean; ev: unknown[] }
  | { type: 'error'; error: string };
