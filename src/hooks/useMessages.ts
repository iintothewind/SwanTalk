import { useEffect, useRef } from 'react';
import {
  collection,
  query,
  orderBy,
  limit,
  onSnapshot,
  getDocs,
  startAfter,
  type QueryDocumentSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { db } from '../firebase';
import { useChatContext } from '../contexts/ChatContext';
import { useAuth } from '../contexts/AuthContext';
import { markTopicVisited } from '../lib/cacheEviction';
import { fireNotification, notifyFirestoreError } from '../lib/notifications';
import { APP_CONFIG } from '../config';
import type { Message } from '../types';

function docToMessage(doc: QueryDocumentSnapshot<DocumentData>): Message {
  const data = doc.data();
  return {
    id: doc.id,
    sender: data.sender,
    senderName: data.senderName,
    senderPhoto: data.senderPhoto,
    senderEmail: data.senderEmail ?? undefined,
    content: data.content,
    time: data.time,
  };
}

export function useMessages(topicId: string | null) {
  const { dispatch, state } = useChatContext();
  const { user } = useAuth();
  const unsubscribeRef = useRef<(() => void) | null>(null);
  const oldestDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  // Skip notifications until after the first server snapshot for this subscription
  // (avoids spam when a stale cache is reconciled after a long absence).
  const isInitialSnapshot = useRef(true);
  const hasSyncedServer = useRef(false);
  // Refs so the snapshot callback always sees latest values without re-subscribing.
  const topicsRef = useRef(state.topics);
  useEffect(() => { topicsRef.current = state.topics; }, [state.topics]);
  const messagesRef = useRef(state.messages);
  useEffect(() => { messagesRef.current = state.messages; }, [state.messages]);
  const userIdRef = useRef(user?.uid);
  useEffect(() => { userIdRef.current = user?.uid; }, [user?.uid]);

  useEffect(() => {
    if (!topicId) return;

    // Clean up previous listener
    if (unsubscribeRef.current) {
      unsubscribeRef.current();
      unsubscribeRef.current = null;
    }

    isInitialSnapshot.current = true;
    hasSyncedServer.current = false;
    oldestDocRef.current = null;
    markTopicVisited(topicId);

    const messagesColl = collection(db, 'topics', topicId, 'messages');
    const q = query(
      messagesColl,
      orderBy('time', 'desc'),
      limit(APP_CONFIG.messagesPerPage)
    );

    const unsubscribe = onSnapshot(
      q,
      (snapshot) => {
        const docs = [...snapshot.docs].reverse();
        // Only seed / fill the load-more cursor from the live window. After the
        // user paginates older, do not reset it on later live snapshots.
        if (isInitialSnapshot.current || !oldestDocRef.current) {
          oldestDocRef.current = docs[0] ?? null;
        }
        const liveMessages = docs.map(docToMessage);
        const liveIds = new Set(liveMessages.map((m) => m.id));
        const oldestLiveMs = liveMessages[0]?.time?.toMillis() ?? 0;

        // snapshot.docs is authoritative for the live query window. Keep:
        // - load-more history older than that window
        // - optimistic sends not yet present in the snapshot
        const preserved = messagesRef.current.filter((m) => {
          if (liveIds.has(m.id)) return false;
          if (m.isOptimistic) return true;
          return !!(oldestLiveMs && m.time && m.time.toMillis() < oldestLiveMs);
        });
        const older = preserved.filter((m) => !m.isOptimistic);
        const optimistic = preserved.filter((m) => m.isOptimistic);

        dispatch({
          type: 'SET_MESSAGES',
          messages: [...older, ...liveMessages, ...optimistic],
        });

        // Notifications only for live server adds after the first server sync
        if (!isInitialSnapshot.current && hasSyncedServer.current && !snapshot.metadata.fromCache) {
          snapshot.docChanges().forEach((change) => {
            if (change.type !== 'added' || change.doc.metadata.hasPendingWrites) return;
            const message = docToMessage(change.doc);
            if (message.sender === userIdRef.current) return;
            const topic = topicsRef.current.find((t) => t.id === topicId);
            const topicLabel = topic ? `#${topic.name}` : 'SwanTalk';
            fireNotification(
              `${message.senderName} · ${topicLabel}`,
              message.content,
              message.senderPhoto || undefined,
            );
          });
        }

        if (!snapshot.metadata.fromCache) {
          hasSyncedServer.current = true;
        }
        isInitialSnapshot.current = false;
      },
      (err) => {
        notifyFirestoreError(`listen messages for ${topicId}`, err);
      }
    );

    unsubscribeRef.current = unsubscribe;
    return () => {
      unsubscribe();
      unsubscribeRef.current = null;
    };
  }, [topicId, dispatch]);

  const loadMore = async () => {
    if (!topicId || !oldestDocRef.current) return;

    const messagesColl = collection(db, 'topics', topicId, 'messages');
    const q = query(
      messagesColl,
      orderBy('time', 'desc'),
      startAfter(oldestDocRef.current),
      limit(APP_CONFIG.messagesPerPage)
    );

    try {
      const snapshot = await getDocs(q);
      if (snapshot.empty) return;

      const docs = [...snapshot.docs].reverse();
      oldestDocRef.current = docs[0];
      const older = docs.map(docToMessage);
      dispatch({ type: 'PREPEND_MESSAGES', messages: older });
    } catch (err) {
      notifyFirestoreError(`load older messages for ${topicId}`, err);
    }
  };

  const hasMore = state.messages.length >= APP_CONFIG.messagesPerPage;

  return { loadMore, hasMore };
}
