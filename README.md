# LinguaChat

**A one-to-one chat app that translates incoming messages into the recipient’s preferred language.**

Sign in with Google, choose a language, and find your chat partner by username or email. You can share photos, video and audio, and switch translated text back to the original wording.

[Live demo](https://linguachat-08g0.onrender.com) · [Message flow](#message-flow) · [Set up a local copy](#run-locally) · [Deployment guide](linguachat/README.md)

| Sender writes | Recipient with Spanish selected sees |
| --- | --- |
| “Are you free tomorrow?” | “¿Estás libre mañana?” |

*Illustrative message pair.*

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
        Edge-->>S: Return translated text
    end
    S->>DB: Save original and translated text
    DB-->>R: Notify via Supabase Realtime
    R->>DB: Fetch updated messages
    DB-->>R: Return original and translated text
```

Same-language sends skip the translation call. When sharing a file, the browser uploads it to Supabase Storage and saves its URL in the message. The translation step processes the caption text.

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

## Privacy and access

Supabase Row Level Security controls conversation and message access. Shared media lives in a public bucket and can be opened by anyone with its URL. Translation sends message or caption text to Gemini. The Gemini key belongs in the Edge Function secrets.

[Setup and troubleshooting](linguachat/README.md) · [License](linguachat/LICENSE)
