<p align="center">
  <img src="public/favicon.svg" alt="SwanTalk logo" width="96" height="96" />
</p>

# SwanTalk

A real-time group chat for small teams of up to 10 people. Conversations are organized into topics, messages are written in Markdown, and everything syncs across devices in under a second. The interface is available in English and Chinese.

SwanTalk runs entirely on the Firebase free plan, so hosting it costs nothing.

---

## What you can do

- **Chat in topics** — create public topics everyone can see, or private topics for the members you pick (up to 10). The owner of a private topic can rename it and change its members at any time.
- **Write in Markdown** — bold, italic, links, images, tables, task lists, quotes, and code blocks with syntax highlighting. Each message has a copy button for its Markdown source.
- **Dictate instead of typing** — tap the microphone next to the message box and speak; the text appears as you talk. See [Voice input](#voice-input).
- **See what's happening** — typing indicators show who is writing, and unread badges show which topics have new messages.
- **Keep reading offline** — recent messages are cached on your device and load without a connection.
- **Use it on any screen** — a sidebar layout on desktop, a compact topic bar on phones.
- **Switch language** — English or Chinese, from the top bar. Your choice is remembered.

Sign in with Google or with an email and password. You stay signed in for 7 days after your last visit.

---

## Voice input

1. Open a topic and tap the **microphone** button to the left of the message box.
2. Allow microphone access when the browser asks.
3. Speak. The text is written into the message box as you talk.
4. Tap the button again to stop, edit the text if you like, and send it as usual.

Good to know:

- **It is private.** Speech is recognized on your own device. No audio is sent anywhere.
- **The first use takes a moment.** A speech model of about 40 MB is downloaded once and then kept on your device.
- **Languages.** Chinese and English. Leave the switch under the message box on **Auto** to have the language detected, or pick one yourself.
- **Length.** Dictation stops automatically when the message reaches the character limit.
- **Browser support.** Recent versions of Chrome, Edge, Firefox, and Safari (16.4 or later). The microphone button is hidden where voice input is not available.

---

## Host your own

You need Node.js 18 or later and a Firebase project with **Authentication** (Google and Email/Password providers), **Cloud Firestore**, and **App Check** enabled.

### 1. Install

```bash
git clone <repo-url>
cd SwanTalk
npm install
```

### 2. Configure

Copy `.env.local.example` to `.env.local` and fill it in:

| Variable | Where to find it |
|---|---|
| `VITE_FIREBASE_*` | Firebase console → Project settings → Your apps → SDK setup and configuration |
| `VITE_FIREBASE_APPCHECK_RECAPTCHA_SITE_KEY` | Google Cloud console → reCAPTCHA Enterprise |
| `VITE_ASR_MODEL_BASE_URL` | Optional. The address the voice input models are served from — see below |

**Voice input** is turned on by setting `VITE_ASR_MODEL_BASE_URL`. Leave it unset and the microphone button is hidden.

To set it up, copy these four files from the [`models/`](https://github.com/dkaraush/tinyasr/tree/39021c5/models) folder of tinyasr to any public file host, into a folder named `39021c5`:

```text
zh.tzf.gz    en-ru-uk.tzf.gz    silero_vad.onnx.gz    tinylid.bin.gz
```

Then point the variable at the parent of that folder. The host must allow cross-origin requests (CORS), and the files must be uploaded as they are, without a `Content-Encoding` header. If a file cannot be downloaded from your host, SwanTalk falls back to the official tinyasr repository.

### 3. Run locally

```bash
npm run dev
```

On the first run, the browser console prints an App Check debug token. Register it under **Firebase console → App Check → Apps → Manage debug tokens**, or your local requests will be rejected. To reuse one token across machines, set `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN` in `.env.local`. Keep debug tokens private.

### 4. Deploy

```bash
npx firebase login
npm run deploy
```

This builds the app and publishes it, together with the security rules in [`firestore.rules`](firestore.rules), to your Firebase project.

---

## Settings

Limits and defaults live in [`src/config.ts`](src/config.ts). The ones you are most likely to change:

| Setting | Default | What it does |
|---|---|---|
| `maxMessageLength` | `3000` | Longest message, in characters. Applies to typing and to voice input |
| `messagesPerPage` | `50` | Messages loaded at a time when opening a topic or scrolling back |
| `cacheExpirationDays` | `7` | How long messages are kept on the device for offline reading |
| `sessionDurationDays` | `7` | Days of inactivity before you are signed out |
| `defaultLocale` | `'en'` | Language shown before the user picks one (`'en'` or `'zh'`) |
| `topicMaxLength` | `20` | Longest topic name, in characters |

The security rules in `firestore.rules` accept messages of up to 9000 characters. If you raise `maxMessageLength` beyond that, raise the limit there too.

---

## Learn more

The [design document](SwanTalk-Design-Document.md) covers how SwanTalk is built: the tech stack, data model, security rules, component structure, and how each feature works.

---

## License

SwanTalk is licensed under the [GNU General Public License v3.0 or later](LICENSE).

Voice input is built on:

- [tinyasr](https://github.com/dkaraush/tinyasr) — speech recognition library and models, GPL-3.0-or-later. The files in `public/tinyasr/*.wasm` are unmodified builds from that repository.
- [Silero VAD](https://github.com/snakers4/silero-vad) — voice activity detection, MIT.
- [YODAS v3](https://huggingface.co/datasets/espnet/yodas3) — the dataset tinyasr's models were mainly trained on (ESPnet, CC BY 3.0).
