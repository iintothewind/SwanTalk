import { useEffect, useState, useSyncExternalStore } from 'react';
import { ASR_LANGS, type AsrLang } from '../lib/asr/engine';
import {
  VoiceInputController,
  voiceInputSupported,
  type VoiceError,
  type VoiceMode,
} from '../lib/asr/controller';

const MODE_KEY = 'swantalk.voice.mode';

function readMode(): VoiceMode {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return ASR_LANGS.find((l) => l === v) ?? 'auto';
  } catch {
    return 'auto';
  }
}

interface Options {
  /** The whole text of the current recording so far (each call replaces the previous one). */
  onTranscript: (text: string) => void;
  onError: (code: VoiceError) => void;
  /** Auto mode starts in this language until it has detected one. */
  fallbackLang: AsrLang;
}

/** On-device voice input (tinyasr): microphone -> live text. */
export function useVoiceInput({ onTranscript, onError, fallbackLang }: Options) {
  const [supported] = useState(voiceInputSupported);
  const [controller] = useState(() => new VoiceInputController());
  const [mode, setModeState] = useState<VoiceMode>(readMode);
  const state = useSyncExternalStore(controller.subscribe, controller.getState);

  useEffect(() => {
    controller.setHandlers(onTranscript, onError);
  });
  useEffect(() => controller.cancel, [controller]);

  const setMode = (m: VoiceMode) => {
    setModeState(m);
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {
      // storage disabled
    }
  };

  return {
    supported,
    mode,
    setMode,
    ...state,
    start: () => controller.start(mode, fallbackLang),
    stop: controller.stop,
    cancel: controller.cancel, // stable identity: safe as an effect dependency
  };
}
