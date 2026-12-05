# LinguaChat

A small multilingual 1-to-1 chat app. Users sign in with Google, pick a unique
username and a preferred language, find friends by username or email, and see
incoming messages and attachment captions translated into their own language.

## Architecture

- Static frontend: plain HTML/CSS/JavaScript
- Auth/database/realtime/file storage: Supabase
- Translation: Supabase Edge Function + Gemini 2.5 Flash-Lite
- Hosting: any static host. Render Static Site is used in the deployment guide below.

## Features

- Google OAuth login
- Unique, searchable `@username` for every user (auto-suggested at signup, like Instagram/Messenger handles) — you can also start a chat by email
- 1-to-1 conversations
- Realtime message delivery
- Original text + translated text stored separately, so each person always reads in their own language
- "Show original" for translated messages
- Bilingual view for reading both versions together and a sender-side view of the delivered translation
- Optional draft translation preview, reused when the wording and language pair still match
- Automatic translation of visible incoming messages after an outage or a change of reading language, with a retry button if needed
- Same-language conversations bypass translation
- Audio, photo, and video attachments with a preview before sending
- In-memory drafts, replies, read receipts, and send retry
- Mobile inbox, dark mode, and optional writing suggestions
- Supabase Row Level Security for conversations, messages, and storage uploads

## How the translation works

Every user sets one "preferred language" in their profile. When you send a
message (or a caption on a photo/video), the app translates it from your
language into your chat partner's language *before* saving it, and stores
both versions. If the service fails, the app sends the original. When a
translation is available for the recipient's current language, they can
expand “Original text” to see what was typed.

Example: you write in English, your friend's profile is set to Persian. You
type in English → they see it in Persian. They reply in Persian → you see it
in English.

## 1. Create Supabase project

Create a free project at https://database.new

The current Supabase Free plan includes Postgres, Auth, Realtime, Storage and
500 MB database storage, subject to its published limits. See:
https://supabase.com/pricing

## 2. Create database tables, policies, and the media bucket

In Supabase Dashboard -> SQL Editor, paste the full contents of:

`supabase/schema.sql`

Run the whole script. It creates or upgrades the tables, access policies,
Realtime publications, storage bucket rules, and the database functions used
for the inbox, direct chat creation, profile lookup, and read receipts.
Existing conversations and messages are retained.

For an existing deployment, coordinate the schema update, Edge Function
deployment, and frontend release in the same window. The updated frontend
requires the new database functions. Existing browser tabs should reload
after the frontend release.

## 3. Configure Google login

In Supabase Dashboard -> Authentication -> Providers -> Google, enable Google.

In Google Cloud Console / Google Auth Platform:

1. Create or select a project.
2. Configure the OAuth consent / branding screens.
3. Create an OAuth Client ID of type Web application.
4. Add your local frontend origin, e.g. `http://localhost:5500`, to Authorized JavaScript origins.
5. Add the Supabase callback URL shown in Supabase's Google provider settings to Authorized redirect URIs.
6. Paste the Google Client ID and Client Secret into Supabase's Google provider settings.

After the app is deployed, add the deployed site origin to the Google Authorized JavaScript origins and Supabase Auth redirect allow-list.

Supabase's official Google OAuth guide is here:
https://supabase.com/docs/guides/auth/social-login/auth-google

## 4. Create Gemini API key

Create a key in Google AI Studio: https://aistudio.google.com/app/apikey

The Edge Function expects the secret to be named:

`GEMINI_API_KEY`

Gemini 2.5 Flash-Lite currently has a free tier for text input/output, subject to Google's rate limits and eligibility rules. Check current quota status in Google AI Studio before treating it as unlimited.

## 5. Deploy the Edge Function

Install Supabase CLI if needed, then from this project folder:

```bash
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase secrets set GEMINI_API_KEY=YOUR_GEMINI_KEY
supabase functions deploy translate --use-api
```

The deployed function URL will be:

`https://YOUR_PROJECT_REF.supabase.co/functions/v1/translate`

Keep the Gemini key in Supabase secrets. The function validates every language request against Supabase Auth before it calls Gemini.

## 6. Configure the frontend

Open `app.js` and replace:

```js
const SUPABASE_URL = "YOUR_SUPABASE_URL";
const SUPABASE_ANON_KEY = "YOUR_SUPABASE_PUBLISHABLE_KEY";
```

with the values from Supabase Dashboard -> Project Settings -> API.

Use the publishable/anon browser key, never the service-role key.

## 7. Run locally

Because the frontend is static, a small local server is enough.

Python:

```bash
python -m http.server 5500
```

Then open:

`http://localhost:5500`

Do not open `index.html` directly as a `file://` URL.

## 8. Deploy the frontend for free

### Render Static Site

1. Push this folder to GitHub.
2. Create an account on Render.
3. New -> Static Site.
4. Connect the GitHub repository.
5. Set Root Directory to `linguachat`.
6. Leave Build Command blank and set Publish Directory to `.`.
7. Deploy.

Render currently documents free static sites and free web services. Free web services can sleep after inactivity, but a static site does not need that server-side behavior.

## 9. Production OAuth URLs

Once Render gives you a URL such as:

`https://linguachat-xxxx.onrender.com`

Add that exact origin in Google OAuth Authorized JavaScript origins.

In Supabase Dashboard -> Authentication -> URL Configuration, set the Site URL to the same origin and add the origin to the Redirect URLs.

## 10. Important security notes

- Keep the Gemini key only in Supabase secrets.
- Never commit a service-role key.
- Signed-in users can find a profile by an exact email or username. Profile lookup omits the email address from the result.
- Usernames are unique (case-insensitive) and limited to letters, numbers, and underscores, 3-20 characters, enforced both client-side and by a database constraint.
- Message rows are visible only to conversation members. Attachments use direct public URLs, so anyone with a file URL can open it. Deleting a chat message removes it from the conversation but does not erase its stored attachment.
- Translation (and any captions on shared media) is not end-to-end encrypted because the text is sent to the translation model. Do not market this as E2EE.
- The browser and storage buckets enforce a 25 MB limit for chat attachments and a 5 MB limit for profile photos. Profile photos accept images. Attachments accept images, video, or audio.

## Troubleshooting

### Google redirect error

Check that both Google and Supabase contain the correct production origin and Supabase callback URL.

### Translation error

Check Supabase -> Edge Functions -> translate -> Logs and verify `GEMINI_API_KEY` is set.

### Messages don't appear live

In Supabase, confirm `messages`, `conversations`, and `conversation_members` are included in the `supabase_realtime` publication and that the SQL setup ran successfully. `schema.sql` does this for you, but if it was already added it's a no-op.

### Photo/video upload fails

Confirm the `chat-media` bucket exists (Supabase Dashboard -> Storage) and that the storage policies from `schema.sql` ran without error. Also check the file is no larger than 25 MB and is an image, video, or audio type.

### Username taken / can't save profile

Usernames are globally unique and case-insensitive. If your suggested username is taken, edit the field — the app checks availability as you type.

### Free-tier limits

Supabase, Render, and Gemini publish usage limits that can change. Check their official pricing/limits pages before putting real users on the app.
