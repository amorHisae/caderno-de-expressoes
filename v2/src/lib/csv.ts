import type { ExpressionInput } from "./types";

const V2 = ["portuguese", "japanese", "note", "group"];
const V1 = ["portuguese", "japanese", "group"];

function parseRows(input: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let closed = false;

  const finishField = () => {
    row.push(field);
    field = "";
    closed = false;
  };

  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (input[i + 1] === '"') {
        field += '"';
        i++;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (c === ",") finishField();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && input[i + 1] === "\n") i++;
      finishField();
      rows.push(row);
      row = [];
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw new Error("Confira as aspas do CSV.");
    else field += c;
  }
  if (quoted) throw new Error("O CSV tem aspas que não foram fechadas.");
  if (row.length || field || closed) {
    finishField();
    rows.push(row);
  }
  return rows;
}

/** Reads v2 (portuguese,japanese,note,group) and v1 (portuguese,japanese,group) files. */
export function parseCSV(source: string): ExpressionInput[] {
  const [header, ...rows] = parseRows(source.replace(/^﻿/, ""));
  const same = (cols: string[]) => header?.length === cols.length && cols.every((c, i) => header[i].trim() === c);
  const columns = same(V2) ? V2 : same(V1) ? V1 : null;
  if (!columns) throw new Error("A primeira linha do CSV deve ser portuguese,japanese,note,group (ou portuguese,japanese,group).");

  return rows.flatMap((row, index) => {
    if (row.every((v) => !v.trim())) return [];
    if (row.length !== columns.length || !row[0].trim()) {
      throw new Error(`Linha ${index + 2} do CSV: confira o número de colunas e o português.`);
    }
    const get = (name: string) => (columns.includes(name) ? row[columns.indexOf(name)].trim() : "");
    return [{ portuguese: get("portuguese"), japanese: get("japanese"), note: get("note"), group_name: get("group") }];
  });
}

export function createCSV(rows: ExpressionInput[]): string {
  const quote = (v: string) => '"' + v.replaceAll('"', '""') + '"';
  const lines = [V2, ...rows.map((r) => [r.portuguese, r.japanese, r.note, r.group_name])];
  return "﻿" + lines.map((l) => l.map(quote).join(",")).join("\r\n") + "\r\n";
}
