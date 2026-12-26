import { describe, expect, it } from "vitest";
import { createCSV, parseCSV } from "./csv";
import { cacheKey, normalizeText } from "../../../supabase/functions/_shared/audio-key.ts";

describe("csv", () => {
  it("reads v2 files with notes", () => {
    const rows = parseCSV('﻿portuguese,japanese,note,group\r\n"Tá na hora de sair.",そろそろ出かける時間だ。,"Tá は Está の口語表現",Monólogo\r\n');
    expect(rows).toEqual([{ portuguese: "Tá na hora de sair.", japanese: "そろそろ出かける時間だ。", note: "Tá は Está の口語表現", group_name: "Monólogo" }]);
  });

  it("reads v1 files without notes", () => {
    const rows = parseCSV('portuguese,japanese,group\n"Um café, por favor.",コーヒーを一杯お願いします。,カフェ\n\n');
    expect(rows).toEqual([{ portuguese: "Um café, por favor.", japanese: "コーヒーを一杯お願いします。", note: "", group_name: "カフェ" }]);
  });

  it("round-trips quotes, commas and line breaks", () => {
    const row = { portuguese: 'Ele disse "oi", e saiu.', japanese: "一行目\n二行目", note: "", group_name: "x" };
    expect(parseCSV(createCSV([row]))).toEqual([row]);
  });

  it("rejects a wrong header or a blank Portuguese cell", () => {
    expect(() => parseCSV("pt,ja\nx,y\n")).toThrow(/primeira linha/);
    expect(() => parseCSV("portuguese,japanese,group\n ,y,z\n")).toThrow(/Linha 2/);
  });
});

describe("audio key", () => {
  it("normalizes spacing and Unicode form, but keeps case and punctuation", () => {
    expect(normalizeText("  Bom \t dia! ")).toBe("Bom dia!");
    expect(normalizeText("Tá")).toBe("Tá");
    expect(normalizeText("bom dia")).not.toBe(normalizeText("Bom dia!"));
  });

  it("gives the same key for the same reading", async () => {
    const a = await cacheKey("pt-BR", "v", "Bom  dia!");
    expect(a).toBe(await cacheKey("pt-BR", "v", " Bom dia! "));
    expect(a).not.toBe(await cacheKey("ja-JP", "v", "Bom dia!"));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });
});
