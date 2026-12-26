// generate-audio: makes the missing voices of the given expressions.
//
// POST { "expression_ids": ["uuid", ...] }   (1 to 20 ids)
// Runs as the signed-in user, so row level security applies to every read and write.
// For each expression and language whose audio is not ready:
//   1. compute the cache key
//   2. reuse the user's clip with that key if there is one (nothing is sent to Google)
//   3. otherwise synthesize with Google, store the MP3, record the clip
//   4. link the clip, but only if the text has not changed meanwhile
// A failure marks that language "failed"; the editor can call this again to retry.

import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2.49.4";
import { cacheKey, type Lang, normalizeText, VOICES } from "../_shared/audio-key.ts";

const MAX_IDS = 20;
const ALLOWED_ORIGINS = [
  "https://amorhisae.github.io",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

type Expression = {
  id: string;
  portuguese: string;
  japanese: string;
  pt_audio_id: string | null;
  ja_audio_id: string | null;
};

type Outcome = "ready" | "reused" | "generated" | "failed" | "skipped";

const FIELDS: Record<Lang, { text: "portuguese" | "japanese"; id: string; status: string }> = {
  "pt-BR": { text: "portuguese", id: "pt_audio_id", status: "pt_audio_status" },
  "ja-JP": { text: "japanese", id: "ja_audio_id", status: "ja_audio_status" },
};

function cors(origin: string | null): Record<string, string> {
  const allow = origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

async function synthesize(text: string, lang: Lang): Promise<Uint8Array> {
  const key = Deno.env.get("GOOGLE_TTS_API_KEY");
  if (!key) throw new Error("GOOGLE_TTS_API_KEY is not set");
  const response = await fetch("https://texttospeech.googleapis.com/v1/text:synthesize", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key },
    body: JSON.stringify({
      input: { text },
      voice: { languageCode: lang, name: VOICES[lang] },
      audioConfig: { audioEncoding: "MP3" },
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Google TTS ${response.status}: ${body?.error?.message ?? response.statusText}`);
  if (typeof body.audioContent !== "string") throw new Error("Google TTS returned no audio");
  return Uint8Array.from(atob(body.audioContent), (c) => c.charCodeAt(0));
}

async function findClip(db: SupabaseClient, key: string): Promise<string | null> {
  const { data, error } = await db.from("audio_clips").select("id").eq("cache_key", key).maybeSingle();
  if (error) throw error;
  return data?.id ?? null;
}

async function makeClip(db: SupabaseClient, userId: string, lang: Lang, text: string, key: string): Promise<string> {
  const mp3 = await synthesize(text, lang);
  const id = crypto.randomUUID();
  const path = `${userId}/${id}.mp3`;
  const upload = await db.storage.from("audio").upload(path, mp3, { contentType: "audio/mpeg", upsert: false });
  if (upload.error) throw upload.error;

  const insert = await db.from("audio_clips").insert({
    id, lang, voice: VOICES[lang], text, cache_key: key, source: "tts", storage_path: path, bytes: mp3.byteLength,
  });
  if (insert.error) {
    // Another call stored the same text first: keep theirs, drop ours.
    await db.storage.from("audio").remove([path]);
    const existing = insert.error.code === "23505" ? await findClip(db, key) : null;
    if (!existing) throw insert.error;
    return existing;
  }
  return id;
}

async function fill(db: SupabaseClient, userId: string, row: Expression, lang: Lang): Promise<Outcome> {
  const f = FIELDS[lang];
  const raw = row[f.text];
  if (row[f.id as keyof Expression]) return "ready";
  const text = normalizeText(raw);
  if (!text) return "skipped";

  // Every update below only applies if the text is still what we read and nothing is linked yet.
  try {
    const key = await cacheKey(lang, VOICES[lang], text);
    let clip = await findClip(db, key);
    const outcome: Outcome = clip ? "reused" : "generated";
    clip ??= await makeClip(db, userId, lang, text, key);
    const { error } = await db.from("expressions")
      .update({ [f.id]: clip })
      .eq("id", row.id).eq(f.text, raw).is(f.id, null);
    if (error) throw error;
    return outcome;
  } catch (error) {
    console.error(`generate-audio ${row.id} ${lang}:`, error);
    await db.from("expressions")
      .update({ [f.status]: "failed" })
      .eq("id", row.id).eq(f.text, raw).is(f.id, null);
    return "failed";
  }
}

Deno.serve(async (req) => {
  const headers = cors(req.headers.get("Origin"));
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return reply(405, { error: "POST only" });

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
    auth: { persistSession: false },
  });
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) return reply(401, { error: "Sign in first" });

  const body = await req.json().catch(() => null);
  const ids = body?.expression_ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_IDS || !ids.every((x) => typeof x === "string")) {
    return reply(400, { error: `expression_ids must list 1 to ${MAX_IDS} ids` });
  }

  const { data: rows, error } = await db.from("expressions")
    .select("id, portuguese, japanese, pt_audio_id, ja_audio_id")
    .in("id", ids).is("deleted_at", null);
  if (error) return reply(500, { error: error.message });

  const results = [];
  for (const row of rows as Expression[]) {
    const pt = await fill(db, auth.user.id, row, "pt-BR");
    const ja = await fill(db, auth.user.id, row, "ja-JP");
    results.push({ id: row.id, pt, ja });
  }
  return reply(200, { results });
});
