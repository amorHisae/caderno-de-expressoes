// Card settings live on each device (requirements 4.1).
import type { Mastery } from "./types";

export type CardSettings = {
  group: string;
  checkedOnly: boolean;
  mastery: Mastery[];
  dir: "ja-pt" | "pt-ja";
  mode: "manual" | "auto";
  lang: "pt" | "pt-ja" | "ja-pt";
  order: "ordered" | "random";
  speed: number;
  repeat: number;
  gap: number;
  think: number;
};

export const DEFAULTS: CardSettings = {
  group: "", checkedOnly: false, mastery: ["new", "again"], dir: "ja-pt", mode: "manual",
  lang: "pt", order: "ordered", speed: 1, repeat: 1, gap: 1, think: 3,
};

const KEY = "caderno-v2-card-settings";

export function loadSettings(): CardSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return { ...DEFAULTS, ...saved };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(s: CardSettings) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* private mode: keep for this visit only */ }
}
