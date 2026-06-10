import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MarkdownContent } from '../lib/markdown';
import { formatMessageTime, formatMessageTimeFull } from '../lib/time';
import type { Message as MessageType } from '../types';

function CopyIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" className="w-3 h-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

interface MessageProps {
  message: MessageType;
  currentUserId: string;
}

export const Message = memo(function Message({ message, currentUserId }: MessageProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const isOwn = message.sender === currentUserId;
  const isOptimistic = message.isOptimistic;

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (err) {
      console.error('Failed to copy message', err);
    }
  };

  const msgDate = message.time?.toDate
    ? message.time.toDate()
    : message.time
    ? new Date(message.time as unknown as string)
    : null;
  const timeStr = msgDate ? formatMessageTime(msgDate) : '';
  const timeFull = msgDate ? formatMessageTimeFull(msgDate) : '';

  return (
    <div className={`flex gap-2 px-4 py-1 ${isOwn ? 'flex-row-reverse' : 'flex-row'}`}>
      {/* Avatar */}
      {message.senderPhoto ? (
        <img
          src={message.senderPhoto}
          alt={message.senderName}
          className="w-8 h-8 rounded-full shrink-0 mt-1"
        />
      ) : (
        <div className="w-8 h-8 rounded-full bg-indigo-200 flex items-center justify-center text-indigo-700 font-bold text-sm shrink-0 mt-1">
          {message.senderName?.[0]?.toUpperCase() ?? '?'}
        </div>
      )}

      {/* Bubble */}
      <div className={`max-w-[75%] min-w-0 flex flex-col gap-0.5 ${isOwn ? 'items-end' : 'items-start'}`}>
        <div className="flex items-baseline gap-2">
          {!isOwn && (
            <span
              className="text-xs font-semibold text-gray-600 cursor-default"
              title={message.senderEmail}
            >
              {message.senderName}
            </span>
          )}
          <span
            className="text-xs text-gray-400 cursor-default"
            title={timeFull}
          >
            {timeStr}
          </span>
        </div>
        <div
          className={`group relative max-w-full min-w-0 pl-3 pr-6 py-2 rounded-2xl text-sm leading-relaxed ${
            isOwn
              ? `own-bubble rounded-tr-sm ${isOptimistic ? 'opacity-60' : ''}`
              : 'bg-gray-100 text-gray-800 rounded-tl-sm'
          }`}
        >
          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? t('chat.copied') : t('chat.copyMessage')}
            title={copied ? t('chat.copied') : t('chat.copyMessage')}
            className={`absolute top-1 right-1 z-[1] flex items-center justify-center w-5 h-5 rounded-md transition-opacity duration-150 touch-manipulation opacity-30 md:opacity-0 md:group-hover:opacity-60 md:group-focus-within:opacity-60 hover:opacity-90 active:opacity-100 ${
              isOwn ? 'text-slate-500 hover:text-slate-700' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {copied ? <CheckIcon /> : <CopyIcon />}
          </button>
          <div className="prose prose-sm max-w-none break-words">
            <MarkdownContent content={message.content} />
          </div>
        </div>
      </div>
    </div>
  );
});
