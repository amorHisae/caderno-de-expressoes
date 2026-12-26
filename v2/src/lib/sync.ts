// Brings the phone up to date: sends pending ratings, pulls changed expressions, downloads missing MP3s.
import { supabase } from "./supabase";
import { local, type PendingReview } from "./local";
import type { Expression } from "./types";

const CURSOR = "syncedUntil";
const OVERLAP_MS = 5 * 60 * 1000; // re-read a little, in case a slow write landed late

export type SyncState = { phase: "idle" | "syncing" | "offline" | "error"; detail?: string };

let running: Promise<void> | null = null;

/** Applies a rating on the phone now and queues it for the server. */
export async function rate(e: Expression, review: PendingReview): Promise<Expression> {
  const updated = { ...e, mastery: review.rating, last_reviewed_at: review.reviewed_at };
  await local.putExpressions([updated]);
  await local.queue(review);
  return updated;
}

async function flushOutbox() {
  for (const r of await local.outbox()) {
    const log = await supabase.from("review_logs").insert({
      expression_id: r.expression_id, rating: r.rating, direction: r.direction, reviewed_at: r.reviewed_at,
    });
    // 23503: the expression was removed for good; nothing left to record.
    if (log.error && log.error.code !== "23503") throw new Error(log.error.message);
    // The newest rating wins, even if an older one arrives later from another device.
    const upd = await supabase.from("expressions")
      .update({ mastery: r.rating, last_reviewed_at: r.reviewed_at })
      .eq("id", r.expression_id)
      .or(`last_reviewed_at.is.null,last_reviewed_at.lt.${r.reviewed_at}`);
    if (upd.error) throw new Error(upd.error.message);
    await local.dequeue(r.seq!);
  }
}

async function pullExpressions() {
  const since = await local.get<string>(CURSOR);
  let query = supabase.from("expressions").select("*").order("updated_at");
  if (since) query = query.gte("updated_at", new Date(Date.parse(since) - OVERLAP_MS).toISOString());
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = data as Expression[];
  // A rating still waiting in the outbox is newer than what the server has.
  const pending = new Map((await local.outbox()).map((r) => [r.expression_id, r]));
  const keep = rows.filter((r) => !r.deleted_at).map((r) => {
    const p = pending.get(r.id);
    return p ? { ...r, mastery: p.rating, last_reviewed_at: p.reviewed_at } : r;
  });
  await local.putExpressions(keep);
  await local.deleteExpressions(rows.filter((r) => r.deleted_at).map((r) => r.id));
  if (rows.length) await local.set(CURSOR, rows[rows.length - 1].updated_at);
}

async function pullAudio(onProgress: (text: string) => void) {
  const rows = await local.allExpressions();
  const wanted = new Set(rows.flatMap((r) => [r.pt_audio_id, r.ja_audio_id]).filter((x): x is string => !!x));
  const have = new Set(await local.audioKeys());
  await local.deleteAudio([...have].filter((id) => !wanted.has(id)));
  const missing = [...wanted].filter((id) => !have.has(id));
  if (!missing.length) return;

  const paths = new Map<string, string>();
  for (let i = 0; i < missing.length; i += 100) {
    const { data, error } = await supabase.from("audio_clips").select("id, storage_path").in("id", missing.slice(i, i + 100));
    if (error) throw new Error(error.message);
    for (const c of data) paths.set(c.id, c.storage_path);
  }
  let done = 0;
  for (const id of missing) {
    onProgress(`Baixando áudios ${++done}/${missing.length}`);
    const path = paths.get(id);
    if (!path) continue;
    const { data, error } = await supabase.storage.from("audio").download(path);
    if (error) throw new Error(error.message);
    await local.putAudio(id, data);
  }
}

let again = false;

export function sync(onState: (s: SyncState) => void): Promise<void> {
  if (!navigator.onLine) { onState({ phase: "offline" }); return Promise.resolve(); }
  if (running) {
    // Something new (a rating) arrived while a sync was under way: run once more afterwards.
    again = true;
    return running;
  }
  running = (async () => {
    try {
      onState({ phase: "syncing", detail: "Sincronizando…" });
      await flushOutbox();
      await pullExpressions();
      await pullAudio((detail) => onState({ phase: "syncing", detail }));
      await local.set("lastSync", new Date().toISOString());
      onState({ phase: "idle" });
    } catch (e) {
      onState(navigator.onLine ? { phase: "error", detail: (e as Error).message } : { phase: "offline" });
    } finally {
      running = null;
      if (again) { again = false; void sync(onState); }
    }
  })();
  return running;
}
