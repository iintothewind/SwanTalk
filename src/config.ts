// src/config.ts

export const APP_CONFIG = {
  // --- Message Limits ---
  maxMessageLength: 3000,        // Max characters per message (enforced client-side + security rules)

  // --- Cache / Sync ---
  cacheExpirationDays: 7,        // Messages older than this in IndexedDB are eligible for eviction
  messagesPerPage: 50,           // Number of messages loaded per batch (initial + load-more)

  // --- Typing Indicator ---
  typingDebounceMs: 3000,        // How long after last keystroke before clearing typing status
  typingStalenessMs: 5000,       // Ignore typing docs older than this (stale cleanup)

  // --- UI ---
  topicBarMaxVisiblePills: 5,    // Hint for mobile TopicBar; beyond this it scrolls
  defaultLocale: 'en',           // 'en' | 'zh' — initial language before user overrides

  // --- Topics ---
  topicMaxLength: 20,            // Max characters for a topic name (a-z, A-Z, 0-9, _)

  // --- Time Display ---
  // Format for messages sent today. Uses Intl.DateTimeFormat option tokens.
  timeFormatToday: { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false } as Intl.DateTimeFormatOptions,
  // Format for messages sent on a previous day (date + time).
  timeFormatPastDay: { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false } as Intl.DateTimeFormatOptions,

  // --- Session ---
  sessionDurationDays: 7,        // Auto sign-out after this many days of inactivity

  // --- Voice input (tinyasr, on-device speech recognition in the composer) ---
  // Transcribed text is capped by maxMessageLength above, like typed text.
  asr: {
    // Where the model files are served from (VITE_ASR_MODEL_BASE_URL): <modelBaseUrl>/<version>/<file>.gz.
    // Empty / unset hides the microphone button.
    modelBaseUrl: ((import.meta.env.VITE_ASR_MODEL_BASE_URL as string | undefined) ?? '').trim().replace(/\/+$/, ''),
    // Fallback when a file cannot be downloaded from modelBaseUrl: the official tinyasr repository,
    // pinned to the same commit: <officialModelBaseUrl>/<version>/models/<file>.gz.
    officialModelBaseUrl: 'https://raw.githubusercontent.com/dkaraush/tinyasr',
    version: '39021c5',          // tinyasr commit the wasm (public/tinyasr) and the models come from
    maxRecordingSec: 300,        // Safety stop for a forgotten microphone
    vadFile: 'silero_vad.onnx',
    lidFile: 'tinylid.bin',      // Spoken language identification (auto mode only)
    lidMinConfidence: 0.7,       // Auto mode switches / confirms a language at this probability
    models: {
      zh: { file: 'zh.tzf', code: 'zh-Hans' },
      en: { file: 'en-ru-uk.tzf', code: 'en' },
    },
  },

  // --- Firebase ---
  firestorePersistence: true,    // Enable IndexedDB persistence (set false for debugging)
} as const;

export type AppConfig = typeof APP_CONFIG;
