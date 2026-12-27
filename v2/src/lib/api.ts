import { supabase } from "./supabase";
import { cacheKey, normalizeText, VOICES } from "../../../supabase/functions/_shared/audio-key.ts";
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

// ---------------------------------------------------------------------------
// Audio packs: v1 "caderno-audio-v1" files and v2 backups ("caderno-audio-v2", same shape plus note/selected/mastery)

type PackEntry = {
  portuguese: string; japanese: string; group: string; note?: string;
  selected?: boolean; mastery?: Expression["mastery"];
  ptMp3?: string; jaMp3?: string;
};

function decodeMp3(b64: string): Uint8Array {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const ok = bytes.length > 10 && ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
  if (!ok) throw new Error("Um dos áudios do arquivo não é MP3.");
  return bytes;
}

export function parseAudioPack(source: string, name: string): PackEntry[] {
  let pack: { format?: string; entries?: unknown };
  try { pack = JSON.parse(source.replace(/^﻿/, "")); } catch { throw new Error(`${name}: não é um arquivo JSON.`); }
  if (!["caderno-audio-v1", "caderno-audio-v2"].includes(pack?.format ?? "") || !Array.isArray(pack.entries)) {
    throw new Error(`${name}: não é um arquivo de áudio do Caderno.`);
  }
  return pack.entries.map((e: Record<string, unknown>, i: number) => {
    const str = (k: string) => (typeof e[k] === "string" ? (e[k] as string).trim() : "");
    if (!str("portuguese") || (pack.format === "caderno-audio-v1" && typeof e.ptMp3 !== "string")) throw new Error(`${name}: item ${i + 1} sem português ou sem áudio.`);
    return {
      portuguese: str("portuguese"), japanese: str("japanese"), group: str("group"), note: str("note"),
      selected: typeof e.selected === "boolean" ? e.selected : true,
      mastery: (["new", "again", "learned"].includes(e.mastery as string) ? e.mastery : "new") as Expression["mastery"],
      ptMp3: typeof e.ptMp3 === "string" ? e.ptMp3 : undefined, jaMp3: typeof e.jaMp3 === "string" ? e.jaMp3 : undefined,
    };
  });
}

export type PackSummary = { files: number; lines: number; duplicates: number; added: number; uploaded: number; reused: number };

/**
 * Imports packs in the given order. Identical lines (Portuguese, Japanese, group) across the packs
 * become one expression. Each MP3 is stored once under its cache key, so Google never remakes it.
 */
export async function importAudioPacks(files: File[], onProgress: (text: string) => void): Promise<PackSummary> {
  const { data } = await supabase.auth.getSession();
  const userId = data.session!.user.id;
  const entries: PackEntry[] = [];
  for (const f of files) entries.push(...parseAudioPack(await f.text(), f.name));

  // Lines already in the notebook are skipped, so restoring a backup twice adds nothing.
  const seen = new Set<string>();
  for (const r of await listExpressions()) seen.add(JSON.stringify([r.portuguese, r.japanese, r.group_name]));
  const unique = entries.filter((e) => {
    const k = JSON.stringify([e.portuguese, e.japanese, e.group]);
    return seen.has(k) ? false : (seen.add(k), true);
  });

  const summary: PackSummary = { files: files.length, lines: entries.length, duplicates: entries.length - unique.length, added: 0, uploaded: 0, reused: 0 };
  const clipByKey = new Map<string, string>();

  async function clipFor(lang: Lang, text: string, b64: string): Promise<string> {
    const key = await cacheKey(lang, VOICES[lang], text);
    let id = clipByKey.get(key);
    if (!id) {
      const found = check(await supabase.from("audio_clips").select("id").eq("cache_key", key).maybeSingle()) as { id: string } | null;
      if (found) { id = found.id; summary.reused++; }
      else {
        const mp3 = decodeMp3(b64);
        id = crypto.randomUUID();
        const path = `${userId}/${id}.mp3`;
        check(await supabase.storage.from("audio").upload(path, new Blob([mp3], { type: "audio/mpeg" }), { contentType: "audio/mpeg", upsert: false }));
        const inserted = await supabase.from("audio_clips").insert({
          id, lang, voice: VOICES[lang], text: normalizeText(text), cache_key: key, source: "migrated", storage_path: path, bytes: mp3.byteLength,
        });
        if (inserted.error?.code === "23505") {
          // Stored meanwhile by another import: use that one, drop our copy.
          await supabase.storage.from("audio").remove([path]);
          id = (check(await supabase.from("audio_clips").select("id").eq("cache_key", key).single()) as { id: string }).id;
          summary.reused++;
        } else {
          check(inserted);
          summary.uploaded++;
        }
      }
      clipByKey.set(key, id);
    }
    return id;
  }

  const start = Date.now();
  for (const [i, e] of unique.entries()) {
    onProgress(`Importando… ${i + 1}/${unique.length}`);
    const pt = e.ptMp3 ? await clipFor("pt-BR", e.portuguese, e.ptMp3) : null;
    const ja = e.japanese && e.jaMp3 ? await clipFor("ja-JP", e.japanese, e.jaMp3) : null;
    check(await supabase.from("expressions").insert({
      portuguese: e.portuguese, japanese: e.japanese, note: e.note ?? "", group_name: e.group,
      selected: e.selected, mastery: e.mastery, pt_audio_id: pt, ja_audio_id: ja,
      sort_key: new Date(start + i).toISOString(),
    }));
    summary.added++;
  }
  return summary;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Everything in one file: texts, notes, levels and the MP3s. "Importar arquivo de áudio" restores it. */
export async function exportBackup(onProgress: (text: string) => void): Promise<Blob> {
  const [rows, clips] = await Promise.all([listExpressions(), listClips()]);
  const mp3 = new Map<string, string>();
  const needed = [...new Set(rows.flatMap((r) => [r.pt_audio_id, r.ja_audio_id]).filter((x): x is string => !!x))];
  for (const [i, id] of needed.entries()) {
    onProgress(`Preparando o backup… ${i + 1}/${needed.length}`);
    const clip = clips.get(id);
    if (!clip) continue;
    const blob = check(await supabase.storage.from("audio").download(clip.storage_path)) as Blob;
    mp3.set(id, toBase64(new Uint8Array(await blob.arrayBuffer())));
  }
  const entries = rows.map((r) => ({
    portuguese: r.portuguese, japanese: r.japanese, group: r.group_name, note: r.note,
    selected: r.selected, mastery: r.mastery,
    ...(r.pt_audio_id && mp3.has(r.pt_audio_id) ? { ptMp3: mp3.get(r.pt_audio_id) } : {}),
    ...(r.ja_audio_id && mp3.has(r.ja_audio_id) ? { jaMp3: mp3.get(r.ja_audio_id) } : {}),
  }));
  return new Blob([JSON.stringify({ format: "caderno-audio-v2", exportedAt: new Date().toISOString(), entries })], { type: "application/json" });
}
