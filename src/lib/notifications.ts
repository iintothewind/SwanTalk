const MUTE_KEY = 'swan-talk-notifications-muted';
const APP_NOTIFICATION_EVENT = 'swan-talk-app-notification';
const pendingAppNotifications: AppNotification[] = [];
const firestoreNotificationTimes = new Map<string, number>();
let appNotificationListenerCount = 0;

export type AppNotificationLevel = 'error' | 'info';

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  level: AppNotificationLevel;
}

export type AppNotificationListener = (notification: AppNotification) => void;

interface FirestoreErrorNotificationOptions {
  throttleKey?: string;
  throttleMs?: number;
}

export function isNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function isNotificationMuted(): boolean {
  return localStorage.getItem(MUTE_KEY) === 'true';
}

export function setNotificationMuted(muted: boolean): void {
  localStorage.setItem(MUTE_KEY, String(muted));
}

/** Requests browser permission. Safe to call multiple times — no-ops if already granted/denied. */
export async function requestNotificationPermission(): Promise<void> {
  if (!isNotificationSupported()) return;
  if (Notification.permission === 'default') {
    await Notification.requestPermission();
  }
}

export function fireNotification(
  title: string,
  body: string,
  icon?: string,
): void {
  if (!isNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;
  if (isNotificationMuted()) return;
  if (document.visibilityState === 'visible') return; // tab is focused — no need

  new Notification(title, {
    body,
    icon: icon || '/favicon.svg',
    badge: '/favicon.svg',
  });
}

export function subscribeAppNotifications(
  listener: AppNotificationListener,
): () => void {
  const handler = (event: Event) => {
    listener((event as CustomEvent<AppNotification>).detail);
  };
  window.addEventListener(APP_NOTIFICATION_EVENT, handler);
  appNotificationListenerCount += 1;
  pendingAppNotifications.splice(0).forEach(listener);
  return () => {
    appNotificationListenerCount = Math.max(0, appNotificationListenerCount - 1);
    window.removeEventListener(APP_NOTIFICATION_EVENT, handler);
  };
}

export function showAppNotification(
  title: string,
  body: string,
  level: AppNotificationLevel = 'info',
): void {
  if (typeof window === 'undefined') return;

  const notification: AppNotification = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    title,
    body,
    level,
  };
  if (appNotificationListenerCount === 0) {
    pendingAppNotifications.push(notification);
  }

  window.dispatchEvent(
    new CustomEvent<AppNotification>(APP_NOTIFICATION_EVENT, {
      detail: notification,
    })
  );
}

function getFirestoreErrorSummary(err: unknown): string {
  if (err instanceof Error) {
    const code = 'code' in err ? String((err as { code?: unknown }).code) : '';
    return code ? `${code}: ${err.message}` : err.message;
  }
  return String(err);
}

function shouldShowFirestoreNotification(
  options?: FirestoreErrorNotificationOptions,
): boolean {
  if (!options?.throttleKey || !options.throttleMs) return true;

  const now = Date.now();
  const lastShown = firestoreNotificationTimes.get(options.throttleKey) ?? 0;
  if (now - lastShown < options.throttleMs) return false;

  firestoreNotificationTimes.set(options.throttleKey, now);
  return true;
}

export function notifyFirestoreError(
  context: string,
  err: unknown,
  options?: FirestoreErrorNotificationOptions,
): void {
  const body = getFirestoreErrorSummary(err);
  console.error(`Firestore error: ${context}`, err);
  if (!shouldShowFirestoreNotification(options)) return;

  showAppNotification(`Firestore error: ${context}`, body, 'error');
  fireNotification(`Firestore error: ${context}`, body);
}
