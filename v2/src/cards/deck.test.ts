import { describe, expect, it } from "vitest";
import { autoQueue, buildDeck, cardQueue, inRange } from "./deck";
import { DEFAULTS } from "../lib/settings";
import type { Expression } from "../lib/types";

const row = (id: string, over: Partial<Expression> = {}): Expression => ({
  id, user_id: "u", portuguese: "pt " + id, japanese: "ja " + id, note: "", group_name: "A", selected: true,
  mastery: "new", last_reviewed_at: null, pt_audio_id: "p", ja_audio_id: "j", pt_audio_status: "ready",
  ja_audio_status: "ready", sort_key: "2026-01-01T00:00:0" + id + "Z", created_at: "", updated_at: "", deleted_at: null, ...over,
});

describe("deck", () => {
  const rows = [row("3"), row("1", { group_name: "B" }), row("2", { selected: false }), row("4", { mastery: "learned" })];

  it("keeps registration order and the default levels (Nova, Revisar)", () => {
    expect(buildDeck(rows, DEFAULTS)).toEqual(["1", "2", "3"]);
  });

  it("combines group, check and level filters", () => {
    expect(buildDeck(rows, { ...DEFAULTS, group: "A", checkedOnly: true })).toEqual(["3"]);
    expect(inRange(rows[3], { ...DEFAULTS, mastery: ["learned"] })).toBe(true);
  });

  it("shuffles each card exactly once", () => {
    const deck = buildDeck(rows, { ...DEFAULTS, order: "random" }, () => 0);
    expect([...deck].sort()).toEqual(["1", "2", "3"]);
    expect(deck).not.toEqual(["1", "2", "3"]);
  });
});

describe("card queue", () => {
  const pt = new Blob(["p"]), ja = new Blob(["j"]);

  it("repeats the chosen languages with gaps between them", () => {
    const q = cardQueue(row("1"), { ...DEFAULTS, lang: "pt-ja", repeat: 2, gap: 1, speed: 1.5 }, { pt, ja });
    expect(q.map((i) => i.lang)).toEqual(["pt", "gap", "ja", "gap", "pt", "gap", "ja"]);
    expect(q.filter((i) => i.lang !== "gap").every((i) => i.rate === 1.5)).toBe(true);
  });

  it("skips a missing Japanese voice and adds no gaps when the gap is 0", () => {
    const q = cardQueue(row("1"), { ...DEFAULTS, lang: "ja-pt", repeat: 3, gap: 0 }, { pt });
    expect(q.map((i) => i.lang)).toEqual(["pt", "pt", "pt"]);
  });
});


it("auto queue: question → think → answer, gap between cards, missing audio skipped", () => {
  const mk = (id: string, pt?: string, ja?: string) => ({ id, portuguese: id, pt_audio_id: pt ?? null, ja_audio_id: ja ?? null } as unknown as Expression);
  const b = new Blob(["x"]);
  const audio = new Map([["p1", b], ["j1", b], ["p2", b]]);
  const q = autoQueue([mk("a", "p1", "j1"), mk("b", "p2"), mk("c")], { ...DEFAULTS, lang: "ja-pt", think: 3, gap: 1 }, audio);
  expect(q.map((i) => i.expressionId + ":" + i.lang)).toEqual(["a:ja", "a:think", "a:pt", "b:gap", "b:pt"]);
  const one = autoQueue([mk("a", "p1"), mk("b", "p2")], { ...DEFAULTS, lang: "pt", repeat: 2 }, audio);
  expect(one.map((i) => i.expressionId + ":" + i.lang)).toEqual(["a:pt", "a:gap", "a:pt", "b:think", "b:pt", "b:gap", "b:pt"]);
});
