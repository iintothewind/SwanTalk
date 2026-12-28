import { useTranslation } from 'react-i18next';
import type { VoiceStatus } from '../lib/asr/controller';

interface Props {
  status: VoiceStatus;
  /** 0..1 while the model downloads, else null. */
  progress: number | null;
  onClick: () => void;
}

const R = 9;
const CIRCUMFERENCE = 2 * Math.PI * R;

/** Composer microphone: idle -> loading (ring: download progress, click cancels) -> listening (click stops). */
export function VoiceButton({ status, progress, onClick }: Props) {
  const { t } = useTranslation();
  const label =
    status === 'idle' ? t('chat.voice.start') : status === 'loading' ? t('chat.voice.cancel') : t('chat.voice.stop');
  const listening = status === 'listening';
  const spinning = status === 'finishing' || (status === 'loading' && progress === null);

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={status === 'finishing'}
      title={label}
      aria-label={label}
      aria-pressed={listening}
      className={`relative h-9 w-9 shrink-0 rounded-xl flex items-center justify-center transition-colors disabled:cursor-not-allowed ${
        listening
          ? 'bg-red-500 text-white hover:bg-red-600'
          : 'border border-gray-300 text-gray-500 hover:bg-gray-50 hover:text-indigo-600'
      }`}
    >
      {listening && <span className="absolute inset-0 rounded-xl bg-red-400 opacity-60 animate-ping pointer-events-none" />}
      {status === 'idle' && (
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
        </svg>
      )}
      {listening && (
        <svg viewBox="0 0 24 24" className="relative h-4 w-4" fill="currentColor" aria-hidden="true">
          <rect x="5" y="5" width="14" height="14" rx="2.5" />
        </svg>
      )}
      {(status === 'loading' || status === 'finishing') && (
        <svg viewBox="0 0 24 24" className={`h-5 w-5 text-indigo-500 ${spinning ? 'animate-spin' : '-rotate-90'}`} fill="none" strokeWidth="2.5" aria-hidden="true">
          <circle cx="12" cy="12" r={R} className="stroke-gray-200" />
          <circle
            cx="12"
            cy="12"
            r={R}
            stroke="currentColor"
            strokeLinecap="round"
            strokeDasharray={CIRCUMFERENCE}
            strokeDashoffset={CIRCUMFERENCE * (1 - (spinning ? 0.25 : (progress ?? 0)))}
          />
        </svg>
      )}
    </button>
  );
}
