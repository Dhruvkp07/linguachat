const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi",
  es: "Spanish",
  fr: "French",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
  bn: "Bengali",
  gu: "Gujarati",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  kn: "Kannada",
  ml: "Malayalam",
  pa: "Punjabi",
  ur: "Urdu",
  ar: "Arabic",
  fa: "Persian",
  ja: "Japanese",
  ko: "Korean",
  zh: "Chinese",
  ru: "Russian",
  tr: "Turkish",
  nl: "Dutch",
  pl: "Polish",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      "Content-Type": "application/json",
    },
  });
}

const MODEL_URL = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent";

async function verifyUser(request: Request): Promise<number> {
  const authorization = request.headers.get("Authorization");
  if (!authorization || !/^Bearer [^\s]+$/i.test(authorization)) return 401;

  const url = Deno.env.get("SUPABASE_URL");
  try {
    const publishableKeys = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
    const key = (publishableKeys && JSON.parse(publishableKeys).default) || Deno.env.get("SUPABASE_ANON_KEY");
    if (!url || !key) return 503;
    const response = await fetch(`${url}/auth/v1/user`, {
      headers: { Authorization: authorization, apikey: key },
      signal: AbortSignal.timeout(3500),
    });
    if (response.status === 401 || response.status === 403) return 401;
    if (!response.ok) return 503;
    const user = await response.json();
    return user?.id && user.role === "authenticated" ? 200 : 401;
  } catch {
    return 503;
  }
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (request.method !== "POST") return json({ error: "Method not allowed." }, 405);

  const auth = await verifyUser(request);
  if (auth !== 200) {
    return json({ error: auth === 401 ? "Sign in to continue." : "Authentication is temporarily unavailable." }, auth);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Use a JSON request body." }, 400);
  }
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  const source = typeof body?.sourceLanguage === "string" ? body.sourceLanguage.toLowerCase() : "";
  const target = typeof body?.targetLanguage === "string" ? body.targetLanguage.toLowerCase() : "";
  const mode = body?.mode ?? "translate";

  if (!text || text.length > 3000) return json({ error: "Use 1 to 3,000 characters." }, 400);
  if (mode !== "translate" && mode !== "correct") return json({ error: "Unsupported request mode." }, 400);
  if (!Object.hasOwn(LANGUAGE_NAMES, source) || (mode === "translate" && !Object.hasOwn(LANGUAGE_NAMES, target))) {
    return json({ error: "Unsupported language." }, 400);
  }
  if (mode === "translate" && source === target) return json({ translation: text });

  const apiKey = Deno.env.get("GEMINI_API_KEY");
  if (!apiKey) return json({ error: "Language service is not configured." }, 503);

  const instruction = mode === "correct"
    ? `Proofread the message in ${LANGUAGE_NAMES[source]}. Fix grammar, spelling, and punctuation. Preserve meaning, tone, names, formatting, and emojis. Return only the corrected text. If it is already correct, return it unchanged.`
    : `Translate the message into ${LANGUAGE_NAMES[target]}. The sender's preferred language is ${LANGUAGE_NAMES[source]}. Preserve meaning, tone, names, formatting, and emojis. Return only the translated text.`;

  try {
    const response = await fetch(MODEL_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instruction }] },
        contents: [{ role: "user", parts: [{ text }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 4000 },
      }),
    });
    if (!response.ok) {
      console.error("Language service response status", response.status);
      return json({ error: "Language service is temporarily unavailable." }, 502);
    }
    const result = await response.json();
    const candidate = result?.candidates?.[0];
    const output = candidate?.content?.parts?.filter((part: { thought?: boolean }) => !part.thought)
      .map((part: { text?: string }) => part.text ?? "").join("").trim();
    if (!output || candidate.finishReason !== "STOP") {
      return json({ error: "Language service returned an incomplete response." }, 502);
    }
    return mode === "correct"
      ? json({ corrected: output, changed: output !== text })
      : json({ translation: output });
  } catch {
    return json({ error: "Language service timed out or could not be reached." }, 502);
  }
});
