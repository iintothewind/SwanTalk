import { APP_CONFIG } from '../../config';

export interface Mic {
  close(): void;
}

interface Opened {
  stream: MediaStream;
  ctx: AudioContext;
}

async function open(raw: boolean, onChunk: (x: Float32Array) => void): Promise<Opened> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false } : true,
  });
  try {
    // The device's own rate (a 16 kHz AudioContext on a 48 kHz input is silent on some setups);
    // the worklet resamples to 16 kHz.
    const ctx = new AudioContext();
    await ctx.audioWorklet.addModule(
      `${import.meta.env.BASE_URL}tinyasr/resampler.worklet.js?v=${APP_CONFIG.asr.version}`
    );
    const node = new AudioWorkletNode(ctx, 'resampler');
    node.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
    ctx.createMediaStreamSource(stream).connect(node);
    if (ctx.state === 'suspended') await ctx.resume();
    return { stream, ctx };
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }
}

function shut(o: Opened) {
  o.stream.getTracks().forEach((t) => t.stop());
  void o.ctx.close().catch(() => {});
}

/**
 * Opens the microphone and delivers 16 kHz mono chunks (~40 ms each).
 * Starts without the browser's echo cancellation / noise suppression / gain control (the model was
 * trained on raw audio); if that gives 2 s of digital silence, reopens with the browser defaults.
 */
export async function openMic(onChunk: (x: Float32Array) => void): Promise<Mic> {
  let closed = false;
  let raw = true;
  let heard = 0;
  let peak = 0;
  let current: Opened;

  const handle = (x: Float32Array) => {
    if (closed) return;
    if (raw && heard < 2 * 16000) {
      for (const v of x) peak = Math.max(peak, Math.abs(v));
      heard += x.length;
      if (heard >= 2 * 16000 && peak < 0.001) {
        raw = false;
        shut(current);
        open(false, handle)
          .then((o) => {
            if (closed) shut(o);
            else current = o;
          })
          .catch(() => {});
        return;
      }
    }
    onChunk(x);
  };

  current = await open(true, handle);
  return {
    close() {
      if (closed) return;
      closed = true;
      shut(current);
    },
  };
}
