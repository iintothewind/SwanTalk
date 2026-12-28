import { APP_CONFIG } from '../../config';

const CACHE_PREFIX = 'tinyasr-';
const CACHE_NAME = `${CACHE_PREFIX}${APP_CONFIG.asr.version}`;

export type ByteProgress = (name: string, loaded: number, total: number) => void;

async function openCache(): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null;
    return await caches.open(CACHE_NAME);
  } catch {
    return null; // private mode / storage disabled: download every time
  }
}

let cleaned = false;
async function dropOldVersions() {
  if (cleaned || typeof caches === 'undefined') return;
  cleaned = true;
  try {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME).map((k) => caches.delete(k))
    );
  } catch {
    // best effort
  }
}

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const head = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (head[0] !== 0x1f || head[1] !== 0x8b) return buf; // already unpacked
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

async function download(url: string, name: string, onProgress?: ByteProgress): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`${name}: HTTP ${res.status}`);
  const total = Number(res.headers.get('Content-Length')) || 0;
  const reader = res.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let loaded = 0;
  onProgress?.(name, 0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    loaded += value.length;
    onProgress?.(name, loaded, total);
  }
  return new Blob(parts, { type: 'application/gzip' });
}

/** Where a model asset can be downloaded from, in order: the configured host, then the official repository. */
function assetUrls(name: string): string[] {
  const { modelBaseUrl, officialModelBaseUrl, version } = APP_CONFIG.asr;
  return [`${modelBaseUrl}/${version}/${name}.gz`, `${officialModelBaseUrl}/${version}/models/${name}.gz`];
}

/**
 * A model asset (stored gzip-compressed), unpacked.
 * Downloaded once per device: later calls are served from Cache Storage. If the configured host
 * cannot deliver the file, it is downloaded from the official tinyasr repository instead.
 */
export async function fetchAsset(name: string, onProgress?: ByteProgress): Promise<ArrayBuffer> {
  const urls = assetUrls(name);
  void dropOldVersions();
  const cache = await openCache();
  for (const url of urls) {
    const hit = await cache?.match(url).catch(() => undefined);
    if (hit) return gunzip(await hit.arrayBuffer());
  }

  let lastError: unknown;
  for (const url of urls) {
    try {
      const blob = await download(url, name, onProgress);
      if (cache) {
        // Not awaited: a full disk must not fail the recognition that is about to start.
        cache.put(url, new Response(blob, { headers: { 'Content-Type': 'application/gzip' } })).catch(() => {});
      }
      return await gunzip(await blob.arrayBuffer());
    } catch (err) {
      lastError = err;
      console.warn(`[asr] could not get ${name} from ${new URL(url).host}`, err);
    }
  }
  throw lastError;
}

/** The recognizer itself (deployed with the app): relaxed-SIMD build where the browser has it. */
export async function fetchWasm(): Promise<ArrayBuffer> {
  const base = `${import.meta.env.BASE_URL}tinyasr/`;
  const v = `?v=${APP_CONFIG.asr.version}`;
  const get = async (file: string) => {
    const res = await fetch(base + file + v);
    if (!res.ok) throw new Error(`${file}: HTTP ${res.status}`);
    return res.arrayBuffer();
  };
  const relaxed = await get('tinyasr-relaxed.wasm').catch(() => null);
  if (relaxed && WebAssembly.validate(relaxed)) return relaxed;
  const plain = await get('tinyasr.wasm');
  if (!WebAssembly.validate(plain)) throw new Error('WebAssembly SIMD is not supported');
  return plain;
}
