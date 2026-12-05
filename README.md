# LinguaChat

**A one-to-one chat app that translates incoming messages into the recipient’s preferred language.**

Sign in with Google, choose your reading language, and find a friend by username or email. Write a message or photo caption and LinguaChat translates it for your friend. Tap **Preview translation** to check the wording before sending, or turn on **Bilingual view** to read both versions together.

[Live demo](https://linguachat-08g0.onrender.com) · [Message flow](#message-flow) · [Set up a local copy](#run-locally) · [Deployment guide](linguachat/README.md)

| Sender writes | Recipient with Spanish selected sees |
| --- | --- |
| “Are you free tomorrow?” | “¿Estás libre mañana?” |

*Illustrative message pair.*

In bilingual view, tap **Listen** beside a phrase to hear how your friend wrote it, or how your outgoing message sounds in their language. The control appears when your browser offers a matching on-device voice.

## Message flow

```mermaid
sequenceDiagram
    participant S as Sender
    participant Edge as Supabase Edge Function
    participant AI as Gemini
    participant DB as Supabase Postgres
    participant R as Recipient
    S->>S: Compare preferred languages
    opt Text or caption in a different language
        S->>Edge: Request translation
        Edge->>AI: Translate text
        AI-->>Edge: Return translation
        Edge-->>S: Return translation or error
    end
    S->>DB: Save original and any translation
    DB-->>R: Deliver message via Supabase Realtime
```

Same-language sends skip the translation call. If translation is unavailable, the message still goes through in its original language. The recipient’s browser automatically requests a translation when that message is visible. It does the same for visible messages after a reading-language change. If the service is still unavailable, the recipient can retry from the bubble. Attachments and their optional caption are sent together. Only the caption is translated.

| Component | Role |
| --- | --- |
| [Static frontend](linguachat/) | HTML, CSS and JavaScript for sign-in, profile setup and chat |
| [Supabase schema](linguachat/supabase/schema.sql) | Conversation membership, message rows, Realtime publication and storage policies |
| [Translation function](linguachat/supabase/functions/translate/index.ts) | Calls Gemini from the Edge Function using a backend secret |
| Supabase Auth | Google OAuth and authenticated browser sessions |

## Run locally

Clone the repository and enter the app directory.

```bash
git clone https://github.com/Dhruvkp07/linguachat.git
cd linguachat/linguachat
```

1. Create a Supabase project and apply [the database schema](linguachat/supabase/schema.sql) in its SQL Editor.
2. Configure Google OAuth in Supabase Auth. Add `http://localhost:5500` to the app’s allowed origins and redirects where applicable.
3. Follow the [deployment guide](linguachat/README.md#5-deploy-the-edge-function) to set `GEMINI_API_KEY` in Supabase secrets and deploy the `translate` function.
4. Set the project URL and browser publishable key in [`app.js`](linguachat/app.js), then start the static server from the app directory.

```bash
python -m http.server 5500
```

Open [localhost:5500](http://localhost:5500). To try translations, use two Google accounts with different preferred languages.

## Checks

Run the database regression checks from the repository root.

```bash
npm --prefix tests ci
npm --prefix tests test
LINGUACHAT_LEGACY_REF=77c5993 npm --prefix tests test
```

Run the browser regression checks from the repository root. The test starts a local static server and uses the real Supabase browser SDK with fixture responses for Auth, Realtime, Storage, and translation.

```bash
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

## Privacy and access

Supabase Row Level Security controls conversation and message access. Shared media lives in a public bucket and can be opened by anyone with its URL. Translation sends message or caption text to Gemini. Previewing sends the current draft to the same service. An unchanged preview is reused when sending. Automatic writing suggestions are off by default. Recovered translations stay in memory for the signed-in session. The Gemini key belongs in the Edge Function secrets.

[Setup and troubleshooting](linguachat/README.md) · [License](linguachat/LICENSE)
