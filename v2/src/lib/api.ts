import { supabase } from "./supabase";
import { normalizeText } from "../../../supabase/functions/_shared/audio-key.ts";
import { AUDIO_FIELDS, type Clip, type Expression, type ExpressionInput, type Lang } from "./types";

const BATCH = 20;
const MAX_MP3 = 5 * 1024 * 1024;

function check<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) throw new Error(result.error.message);
  return result.data;
}

export async function listExpressions(): Promise<Expression[]> {
  return check(await supabase.from("expressions").select("*").is("deleted_at", null).order("sort_key")) as Expression[];
}

export async function listClips(): Promise<Map<string, Clip>> {
  const rows = check(await supabase.from("audio_clips").select("id, lang, source, storage_path")) as Clip[];
  return new Map(rows.map((c) => [c.id, c]));
}

export async function createExpression(input: ExpressionInput): Promise<Expression> {
  return check(await supabase.from("expressions").insert({ ...input, selected: true }).select().single()) as Expression;
}

export async function updateExpression(id: string, input: Partial<Expression>): Promise<Expression> {
  return check(await supabase.from("expressions").update(input).eq("id", id).select().single()) as Expression;
}

/** Soft delete, so that phones learn about it on their next sync. */
export async function deleteExpression(id: string): Promise<void> {
  check(await supabase.from("expressions").update({ deleted_at: new Date().toISOString() }).eq("id", id));
}

export async function updateMany(ids: string[], input: Partial<Expression>): Promise<void> {
  for (let i = 0; i < ids.length; i += 200) {
    check(await supabase.from("expressions").update(input).in("id", ids.slice(i, i + 200)));
  }
}

/** Adds rows in file order, then returns them. */
export async function importRows(rows: ExpressionInput[]): Promise<Expression[]> {
  const start = Date.now();
  const payload = rows.map((r, i) => ({ ...r, selected: true, sort_key: new Date(start + i).toISOString() }));
  const out: Expression[] = [];
  for (let i = 0; i < payload.length; i += 200) {
    out.push(...(check(await supabase.from("expressions").insert(payload.slice(i, i + 200)).select()) as Expression[]));
  }
  return out;
}

export type GenerateResult = { id: string; pt: string; ja: string };

/** Asks the Edge Function for missing voices, 20 expressions per call. */
export async function generateAudio(ids: string[], onProgress?: (done: number, total: number) => void): Promise<GenerateResult[]> {
  const results: GenerateResult[] = [];
  for (let i = 0; i < ids.length; i += BATCH) {
    const { data, error } = await supabase.functions.invoke("generate-audio", { body: { expression_ids: ids.slice(i, i + BATCH) } });
    if (error) throw new Error("Não foi possível gerar o áudio: " + error.message);
    results.push(...(data.results as GenerateResult[]));
    onProgress?.(Math.min(i + BATCH, ids.length), ids.length);
  }
  return results;
}

async function looksLikeMp3(file: File): Promise<boolean> {
  const b = new Uint8Array(await file.slice(0, 3).arrayBuffer());
  return (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
}

/** Stores the person's own MP3 and links it. It wins over generated audio and survives text edits. */
export async function attachMp3(expression: Expression, lang: Lang, file: File): Promise<Expression> {
  if (file.size > MAX_MP3) throw new Error("O MP3 deve ter no máximo 5 MB.");
  if (!(await looksLikeMp3(file))) throw new Error("Escolha um arquivo MP3.");
  const id = crypto.randomUUID();
  const path = `${expression.user_id}/${id}.mp3`;
  check(await supabase.storage.from("audio").upload(path, file, { contentType: "audio/mpeg", upsert: false }));
  const f = AUDIO_FIELDS[lang];
  check(await supabase.from("audio_clips").insert({
    id, lang, voice: "upload", text: normalizeText(expression[f.text]), cache_key: null, source: "upload",
    storage_path: path, bytes: file.size,
  }));
  return updateExpression(expression.id, { [f.id]: id });
}

/** Unlinks the current voice; the next generate call makes (or reuses) the synthesized one. */
export async function detachAudio(expression: Expression, lang: Lang): Promise<Expression> {
  return updateExpression(expression.id, { [AUDIO_FIELDS[lang].id]: null });
}

export async function clipUrl(clip: Clip): Promise<string> {
  const data = check(await supabase.storage.from("audio").createSignedUrl(clip.storage_path, 300));
  return data!.signedUrl;
}
