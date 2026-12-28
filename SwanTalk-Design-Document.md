# SwanTalk — Design Document

This document explains why SwanTalk is built the way it is: the constraints, the main design decisions, and the things that are easy to get wrong. It deliberately leaves out file layouts, schemas and code samples. Those change often and are best read from the source.

For setup and usage, see the [README](README.md).

---

## 1. What SwanTalk is

A real-time chat for a small team of up to about 10 people. Messages live in topics, are written in Markdown, and reach every connected client in under a second. The UI is in English and Chinese.

### Constraints that shape everything

- **Zero running cost.** The app must fit in the Firebase Spark (free) plan. This rules out Cloud Functions, Firebase Storage, and any server of our own.
- **No backend code.** Everything is a static web app talking directly to Firebase. Anything that must be enforced is enforced in Firestore Security Rules, because the client cannot be trusted.
- **Small scale.** About 10 users and modest history. Many decisions below are right only because of this, and should be revisited if the scale changes.

### Out of scope

File and image upload, end-to-end encryption, reactions and threads, message editing and deletion, roles and admin tools, and server-side push notifications.

---

## 2. Architecture in one paragraph

A React single-page app reads and writes Cloud Firestore directly. Real-time updates come from Firestore listeners, and Firestore's own IndexedDB persistence gives offline reading and instant startup. Firebase Auth handles sign-in, App Check keeps other clients away from the backend, and Firebase Hosting serves the static files. App state is a React context with a reducer; at this size nothing heavier is needed.

---

## 3. Data model

There are users, topics, and under each topic its messages and its typing indicators.

**Sender details are copied onto every message.** Name, photo and email are stored on the message itself, so rendering a message never needs a second read. The cost is that old messages keep a sender's old name or photo after they change it. For 10 users this is acceptable.

**Typing indicators are one document per user, not one shared document.** Each user writes only their own document, so there is no write contention and the rule is simple: you may write only your own.

**A private topic's ID is its owner's user ID.** This is how "one private topic per user" is enforced. A second private topic would have the same ID, and the security rules reject any private topic whose ID is not the creator's. The limit therefore cannot be bypassed from a modified client.

**Public topics use their name as the ID.** This keeps names unique and makes the database easy to read when debugging.

**Topics are loaded with two queries, not one.** One query fetches public topics; another fetches private topics whose member list contains the user. A single query on the member list would require adding every user to every public topic and keeping that in sync as users join.

**Messages are immutable.** There is no edit or delete, in the client or in the rules.

---

## 4. Security

The security rules are the only real enforcement. Client-side checks exist for user experience, not for safety. Any limit that matters must be in the rules too.

What the rules guarantee:

- Only signed-in users can read anything.
- A private topic, its messages and its typing indicators are readable only by its members.
- A message's sender must be the signed-in user, and its timestamp must be the server's time. Clients cannot forge authorship or backdate messages.
- Only the owner of a private topic can rename it or change its members, and only those two fields can change.
- Topic names and member counts are validated on the server.
- Messages and topics cannot be deleted. Messages cannot be edited.

Things to keep in mind:

- **Message length has two limits on purpose.** The client enforces the configured maximum in characters. The rules enforce a larger ceiling as a backstop against clients that skip the check. If the client limit is raised above the ceiling, the rules must be raised too.
- **Reading a message costs an extra read of its topic**, because access depends on the topic's member list. This is fine at this scale and would be a cost concern at a larger one.
- **App Check** is enabled with reCAPTCHA Enterprise. In development the app uses a debug token that must be registered in the Firebase console, or local requests are rejected.

---

## 5. Authentication and sessions

Sign-in is with Google or with email and password. On each sign-in the user's profile is written to the database so that others can pick them as topic members.

Firebase keeps users signed in indefinitely. SwanTalk adds its own inactivity timeout on top: the time of the last visit is stored locally, and a user returning after the configured number of days is signed out. If that timestamp is missing, the session is treated as new rather than expired, because some privacy tools clear it during the sign-in redirect and would otherwise lock the user out.

---

## 6. Messaging

### Loading and syncing

Opening a topic attaches a live listener to its most recent messages. Firestore answers first from its local cache, so the topic appears at once, and then reconciles with the server. Older messages are loaded on demand in pages.

Points that are easy to break:

- **The live listener is authoritative only for its own window** of recent messages. When a new snapshot arrives, the list is rebuilt from it, but older messages the user has paged in and messages still being sent must be kept.
- **The paging cursor belongs to the oldest message loaded.** Later live snapshots must not reset it once the user has paged back.
- **The first snapshot after a long absence may come from a stale cache.** The list must be refreshed when the server answers, and notifications must not fire for the backlog that arrives at that moment.

### Sending

A sent message is shown immediately as an optimistic entry and replaced when the server confirms it. On failure it is removed and an error is shown. Because the live listener also delivers the confirmed message, care is needed not to show it twice.

### Typing indicators

Typing writes the user's indicator document once, and a short timer deletes it when they stop. Readers ignore indicators older than a few seconds. That matters because a closed tab or a lost connection never deletes its indicator, and without the staleness check it would be shown forever.

### Unread counts

Unread state is kept on the device, as the time each topic was last opened. It is not synced between a user's devices. This is a deliberate trade to avoid extra writes.

### Notifications

There is no server push. Browser notifications are raised by the page itself while it is open in the background, and can be muted. Errors from Firestore are surfaced as in-app toasts as well as in the console, since a failed listener is otherwise invisible to the user.

---

## 7. Offline cache

Firestore's persistence stores every document the client has read. This is what makes startup instant and reading possible offline. It is set up to be shared between tabs, and can be switched to memory-only in the configuration for debugging.

Things to keep in mind:

- **The cache is not the source of truth.** What it holds may be old. Anything that depends on being current, such as notifications, must wait for an answer from the server.
- **Nothing is ever deleted from it by the app.** Firestore manages the cache's size itself. A startup pass exists for messages older than the configured age, running at most once a day over the topics the user has visited, but today it only inspects the cache and removes nothing. Real eviction is still to be built, if the cache size ever becomes a problem. At this scale it has not.

---

## 8. Markdown

Message content is stored as raw Markdown and rendered on display with GitHub-flavored extensions and code highlighting.

- Rendering does not allow raw HTML. This is the protection against script injection and must stay that way.
- Links open in a new tab without access to the opener.
- Images are shown inline by URL, since there is no upload. They load late and change the height of the list, so anything that scrolls to a position, such as the jump-to-top and jump-to-bottom buttons, must re-apply its target after images load.

---

## 9. Layout

One breakpoint separates two layouts. On wide screens a fixed sidebar lists topics beside the chat. On phones the sidebar becomes a horizontally scrolling bar of topic pills at the top. A drawer would cost an extra tap for the most common action.

Mobile details that have caused trouble:

- The page height follows the dynamic viewport, so the on-screen keyboard does not hide the composer.
- Text fields use a font size of at least 16 px on phones. Smaller sizes make iOS zoom the page on focus. This also means native form controls render large there, which is why small controls in the composer are built from buttons.
- After the keyboard closes, some browsers leave the page scrolled. The composer resets the scroll position.

---

## 10. Voice input

A microphone button in the composer turns speech into text in the message box while the user talks. Recognition runs on the device with [tinyasr](https://github.com/dkaraush/tinyasr) compiled to WebAssembly. There is no backend and no audio leaves the browser, which fits the zero-cost and no-server constraints.

### How it works

The microphone is captured and resampled to 16 kHz in an audio worklet. The audio goes to a Web Worker that holds the recognizer and the loaded models. The worker sends back two kinds of results: words that are final, and words that may still change. The composer shows both and rewrites the unconfirmed part as it is refined.

### Decisions

- **Single-threaded WebAssembly.** The multi-threaded build needs cross-origin isolation headers, which break the Google sign-in popup and cross-origin avatar images. One thread is already much faster than real time for chat-length speech.
- **Nothing loads until first use.** The recognizer, the worker and the models are fetched when the microphone is first pressed, so the feature costs nothing at startup. Once loaded they stay for the life of the page.
- **One model per language.** A recognition session takes exactly one language. There is a Chinese model, which also writes English words spoken within Chinese, and an English model. Each is a download of roughly 31–37 MB and about 45 MB in memory.
- **Models are hosted separately from the app.** They are large enough to strain the free hosting plan's transfer allowance, so they come from a configurable public host and are stored in the browser's Cache Storage: one download per device. If the configured host fails, the app falls back to the official tinyasr repository. If no host is configured, the feature is hidden.
- **The recognizer and the models are pinned to one tinyasr commit.** They share a file format and must be upgraded together. The cache is keyed by that version, so an upgrade discards old files.
- **Language detection is optional and corrective.** In automatic mode, recognition starts at once in the last language used, so the user sees text immediately. A separate small model then identifies the spoken language from the first seconds of audio. If it confidently disagrees, the other model is loaded and the recording so far is replayed into it, replacing the text. In manual mode none of this runs.
- **Dictated text is inserted at the caret.** The text before and after the caret is captured when recording starts and the transcript is written between them. The message box is read-only while recording, so typing and dictation cannot conflict.
- **The message length limit applies to dictation too.** When the limit is reached, the text is cut there and recording stops. A separate time limit exists only as a safeguard against a forgotten microphone.

### Things to watch

- **A recording must always be cancellable.** Sending, switching topic, or leaving the page stops it and releases the microphone. Every asynchronous step checks that its recording is still the current one, because downloads and detection can finish after the user has moved on.
- **The microphone needs a secure context**: HTTPS, or localhost in development. Over plain HTTP on another address the feature is unavailable.
- **Browser capabilities vary.** The button is not shown where the needed audio, decompression or WebAssembly features are missing.
- **Recognition quality is the model's.** Punctuation, numbers and occasional repeated words come from the library, not from this app.
- **Licensing.** tinyasr and its models are GPL-3.0-or-later. Shipping them is why SwanTalk itself is GPL-3.0-or-later.

---

## 11. Configuration and languages

Limits and timeouts live in one configuration file rather than in components, so behavior can be tuned in one place. Settings that have a server-side counterpart, such as message length, need the security rules kept in step.

All interface text goes through the translation system, in English and Chinese. The language comes from the user's saved choice, then the browser, then the configured default. Message content is never translated. Adding a language means adding one more set of strings.

---

## 12. Future work

### Message search

Firestore cannot search text on the server. Search is expected to be rare for a team of this size, so its upkeep should be small. Until it is built, the workaround is to load earlier messages and use the browser's find-in-page.

Two approaches have been considered:

- **Local search (preferred).** On the first search in a topic, load its whole history, then match on the device. It needs no new service and stays on the free plan, and reads are spent only when someone actually searches. The first search in a long topic is slow and needs a progress display, and searching across all topics would be expensive.
- **An external search index** such as Algolia. Fast, ranked, and good across topics. It adds an account, a sync pipeline and record size limits, and topic visibility would have to be enforced a second time in the index.

The plan is local search within the current topic, moving to an external index only if search becomes frequent or needs to span topics. Either way, search runs over the raw Markdown, and jumping from a result to its message needs a scroll-to-message feature that does not exist yet.

### Other ideas

- **Editing and deleting messages** would require new security rules that allow it only for the sender.
- **Image upload** would need Firebase Storage, which is outside the current plan constraints.
- **Server push notifications** need Cloud Messaging and a service worker, and probably Cloud Functions, which conflicts with zero cost.
- **Online presence** is done well only with the Realtime Database, which would mean a second database.
