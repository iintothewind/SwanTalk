import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { useTranslation } from 'react-i18next';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';
import { useChatContext } from '../contexts/ChatContext';
import { useTyping } from '../hooks/useTyping';
import { APP_CONFIG } from '../config';
import { notifyFirestoreError } from '../lib/notifications';
import { useVoiceInput } from '../hooks/useVoiceInput';
import { VoiceButton } from './VoiceButton';
import type { VoiceError, VoiceMode } from '../lib/asr/controller';

const VOICE_ERROR_KEYS: Record<VoiceError, string> = {
  'mic-denied': 'chat.voice.micDenied',
  'mic-unavailable': 'chat.voice.micUnavailable',
  load: 'chat.voice.loadError',
  engine: 'chat.voice.engineError',
};
const MAX = APP_CONFIG.maxMessageLength;
const VOICE_MODES: VoiceMode[] = ['auto', 'zh', 'en'];

export function MessageInput() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const { state, dispatch } = useChatContext();
  const { activeTopicId } = state;
  const { startTyping, stopTyping } = useTyping(activeTopicId);

  const [content, setContent] = useState('');
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Voice input writes between the text before and after the caret, as it was when recording began.
  const voiceBaseRef = useRef({ prefix: '', suffix: '' });

  const voice = useVoiceInput({
    fallbackLang: i18n.language?.startsWith('zh') ? 'zh' : 'en',
    onTranscript: (text) => {
      const { prefix, suffix } = voiceBaseRef.current;
      const sep = prefix && !/\s$/.test(prefix) && /^[A-Za-z0-9]/.test(text) ? ' ' : '';
      const room = MAX - prefix.length - suffix.length - sep.length;
      if (text.length > room) {
        // Voice never goes past the message limit: cut there and stop listening.
        text = text.slice(0, Math.max(0, room));
        setError(t('chat.voice.limitReached', { max: MAX }));
        void voice.stop();
      }
      setContent(prefix + sep + text + suffix);
      startTyping();
    },
    onError: (code) => setError(t(VOICE_ERROR_KEYS[code])),
  });
  const voiceBusy = voice.status !== 'idle';
  const cancelVoice = voice.cancel;

  // A recording belongs to the topic it was started in.
  useEffect(() => cancelVoice, [activeTopicId, cancelVoice]);

  // Fit the textarea to its text (typed or dictated).
  useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [content]);

  const toggleVoice = () => {
    if (voiceBusy) {
      void voice.stop();
      return;
    }
    const el = textareaRef.current;
    const start = el?.selectionStart ?? content.length;
    const end = el?.selectionEnd ?? content.length;
    if (content.length - (end - start) >= MAX) {
      setError(t('chat.voice.limitReached', { max: MAX }));
      return;
    }
    voiceBaseRef.current = { prefix: content.slice(0, start), suffix: content.slice(end) };
    setError('');
    void voice.start();
  };

  const charCount = content.length;
  const overLimit = charCount > MAX;

  const sendMessage = async () => {
    if (!user || !activeTopicId) return;
    voice.cancel(); // what was heard so far is sent; nothing more is written

    const trimmed = content.trim();
    if (!trimmed) return;

    if (trimmed.length > MAX) {
      setError(t('chat.charLimitExceeded', { max: MAX }));
      return;
    }

    setError('');
    setContent('');
    stopTyping();

    // Optimistic UI
    const tempId = `optimistic-${Date.now()}`;
    dispatch({
      type: 'APPEND_MESSAGE',
      message: {
        id: tempId,
        sender: user.uid,
        senderName: user.displayName,
        senderPhoto: user.photoURL,
        senderEmail: user.email,
        content: trimmed,
        time: null,
        isOptimistic: true,
      },
    });

    try {
      const docRef = await addDoc(
        collection(db, 'topics', activeTopicId, 'messages'),
        {
          sender: user.uid,
          senderName: user.displayName,
          senderPhoto: user.photoURL,
          senderEmail: user.email ?? null,
          content: trimmed,
          time: serverTimestamp(),
        }
      );

      // Replace optimistic with server-confirmed
      dispatch({
        type: 'REPLACE_OPTIMISTIC',
        tempId,
        message: {
          id: docRef.id,
          sender: user.uid,
          senderName: user.displayName,
          senderPhoto: user.photoURL,
          senderEmail: user.email,
          content: trimmed,
          time: null, // Will be updated by onSnapshot
        },
      });
    } catch (err) {
      notifyFirestoreError('send message', err);
      setError(t('chat.sendError'));
      // Remove the optimistic message on failure
      dispatch({
        type: 'SET_MESSAGES',
        messages: state.messages.filter((m) => m.id !== tempId),
      });
    }

    textareaRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    } else {
      startTyping();
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setContent(e.target.value);
    if (error) setError('');
    startTyping();
  };

  if (!activeTopicId) return null;

  return (
    <div className="border-t border-gray-200 bg-white p-3 flex flex-col gap-1 shrink-0">
      {error && (
        <p className="text-xs text-red-500 px-1">{error}</p>
      )}
      <div className="flex gap-2 items-end">
        {voice.supported && (
          <VoiceButton status={voice.status} progress={voice.progress} onClick={toggleVoice} />
        )}
        <textarea
          ref={textareaRef}
          value={content}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          placeholder={t('chat.placeholder')}
          rows={1}
          readOnly={voiceBusy}
          className={`flex-1 min-w-0 resize-none rounded-xl border px-3 py-2 text-sm focus:outline-none focus:ring-2 max-h-32 overflow-y-auto leading-relaxed ${
            voice.status === 'listening'
              ? 'border-red-400 ring-2 ring-red-200 focus:ring-red-300'
              : 'border-gray-300 focus:ring-indigo-400'
          }`}
          onBlur={() => {
            // When the virtual keyboard dismisses on mobile, some browsers leave
            // the window scrolled down. Reset after a brief delay so the browser
            // has time to resize the viewport before we correct the scroll.
            setTimeout(() => window.scrollTo(0, 0), 100);
          }}
        />
        <button
          onClick={sendMessage}
          disabled={!content.trim() || overLimit}
          className="bg-indigo-600 text-white px-4 py-2 rounded-xl text-sm font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
        >
          {t('chat.send')}
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="min-w-0 truncate text-gray-500">
          {voice.supported && (voiceBusy ? (
            <span className={voice.status === 'listening' ? 'text-red-500' : undefined}>
              {voice.progress !== null
                ? t('chat.voice.downloading', { percent: Math.round(voice.progress * 100) })
                : voice.status === 'loading'
                  ? t('chat.voice.loading')
                  : voice.status === 'finishing'
                    ? t('chat.voice.finishing')
                    : t(voice.detected ? 'chat.voice.listeningDetected' : 'chat.voice.listening', {
                        lang: voice.lang ? t(`chat.voice.${voice.lang}`) : '',
                      })}
            </span>
          ) : (
            <div className="inline-flex items-center gap-1.5" role="group" aria-label={t('chat.voice.language')}>
              <span>{t('chat.voice.language')}</span>
              <span className="inline-flex overflow-hidden rounded-md border border-gray-200">
                {VOICE_MODES.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => voice.setMode(m)}
                    aria-pressed={voice.mode === m}
                    className={`px-1.5 py-0.5 leading-4 transition-colors ${
                      voice.mode === m ? 'bg-indigo-50 text-indigo-600 font-medium' : 'text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {t(`chat.voice.${m}`)}
                  </button>
                ))}
              </span>
            </div>
          ))}
        </div>
        <div className={`shrink-0 ${overLimit ? 'text-red-500' : 'text-gray-400'}`}>
          {t('chat.charCount', { current: charCount, max: MAX })}
        </div>
      </div>
    </div>
  );
}
