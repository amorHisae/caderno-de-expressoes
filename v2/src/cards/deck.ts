import type { CardSettings } from "../lib/settings";
import type { Expression } from "../lib/types";
import { silence, type QueueItem } from "../player/player";

export function inRange(e: Expression, s: CardSettings): boolean {
  return (!s.group || e.group_name === s.group) && (!s.checkedOnly || e.selected) && s.mastery.includes(e.mastery);
}

export function shuffle<T>(items: T[], random = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The cards to practise, in registration order or shuffled once per round. */
export function buildDeck(rows: Expression[], s: CardSettings, random = Math.random): string[] {
  const ids = rows.filter((e) => inRange(e, s)).sort((a, b) => a.sort_key.localeCompare(b.sort_key)).map((e) => e.id);
  return s.order === "random" ? shuffle(ids, random) : ids;
}

export function languages(s: CardSettings): ("pt" | "ja")[] {
  return s.lang === "pt" ? ["pt"] : s.lang === "pt-ja" ? ["pt", "ja"] : ["ja", "pt"];
}

/**
 * Audio for one card: the chosen languages, repeated, with a silent gap between items.
 * A language without audio is skipped (v1 behaviour).
 */
export function cardQueue(e: Expression, s: CardSettings, audio: { pt?: Blob; ja?: Blob }): QueueItem[] {
  const items: QueueItem[] = [];
  const gap = s.gap > 0 ? silence(s.gap) : null;
  for (let r = 0; r < s.repeat; r++) {
    for (const lang of languages(s)) {
      const source = audio[lang];
      if (!source) continue;
      if (gap && items.length) items.push({ expressionId: e.id, lang: "gap", source: gap, rate: 1, title: e.portuguese });
      items.push({ expressionId: e.id, lang, source, rate: s.speed, title: e.portuguese });
    }
  }
  return items;
}

/**
 * Automatic mode: the whole rest of the round as one queue, so it keeps playing with the phone locked.
 * Two languages: first language → time to think → second language (repeated, with the gap between repeats).
 * One language: repeated with the gap. Between cards: time to think (one language) or the gap (two).
 */
export function autoQueue(cards: Expression[], s: CardSettings, audio: Map<string, Blob>): QueueItem[] {
  const items: QueueItem[] = [];
  const langs = languages(s);
  const two = langs.length === 2;
  const gap = s.gap > 0 ? silence(s.gap) : null;
  const think = s.think > 0 ? silence(s.think) : null;
  const between = two ? gap : think;
  for (const e of cards) {
    const own: QueueItem[] = [];
    const src = { pt: e.pt_audio_id ? audio.get(e.pt_audio_id) : undefined, ja: e.ja_audio_id ? audio.get(e.ja_audio_id) : undefined };
    for (let r = 0; r < s.repeat; r++) {
      langs.forEach((lang, i) => {
        const source = src[lang];
        if (!source) return;
        const pause = i === 1 ? think : gap;
        if (pause && own.length) own.push({ expressionId: e.id, lang: i === 1 ? "think" : "gap", source: pause, rate: 1, title: e.portuguese });
        own.push({ expressionId: e.id, lang, source, rate: s.speed, title: e.portuguese });
      });
    }
    if (!own.length) continue;
    if (between && items.length) items.push({ expressionId: e.id, lang: two ? "gap" : "think", source: between, rate: 1, title: e.portuguese });
    items.push(...own);
  }
  return items;
}
