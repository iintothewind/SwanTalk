import { useEffect, useState } from 'react';
import {
  subscribeAppNotifications,
  type AppNotification,
} from '../lib/notifications';

const TOAST_TTL_MS = 6000;

export function NotificationToasts() {
  const [items, setItems] = useState<AppNotification[]>([]);

  useEffect(() => {
    return subscribeAppNotifications((notification) => {
      setItems((current) => [...current, notification].slice(-4));
      window.setTimeout(() => {
        setItems((current) =>
          current.filter((item) => item.id !== notification.id)
        );
      }, TOAST_TTL_MS);
    });
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="fixed right-3 top-3 z-50 flex w-[min(24rem,calc(100vw-1.5rem))] flex-col gap-2">
      {items.map((item) => (
        <div
          key={item.id}
          className={`rounded-lg border px-3 py-2 shadow-lg ${
            item.level === 'error'
              ? 'border-red-200 bg-red-50 text-red-900'
              : 'border-sky-200 bg-sky-50 text-sky-900'
          }`}
          role="status"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">{item.title}</p>
              <p className="mt-0.5 break-words text-xs opacity-90">
                {item.body}
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setItems((current) =>
                  current.filter((candidate) => candidate.id !== item.id)
                )
              }
              className="shrink-0 rounded px-1 text-sm leading-none opacity-60 hover:opacity-100"
              aria-label="Dismiss notification"
            >
              x
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
