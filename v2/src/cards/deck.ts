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
