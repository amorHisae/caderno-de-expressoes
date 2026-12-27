import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as api from "../lib/api";
import { createCSV, parseCSV } from "../lib/csv";
import { AUDIO_FIELDS, MASTERY_LABEL, type Clip, type Expression, type ExpressionInput, type Lang, type Mastery } from "../lib/types";

const EMPTY: ExpressionInput = { portuguese: "", japanese: "", note: "", group_name: "" };
const LANGS: Lang[] = ["pt-BR", "ja-JP"];

function needsAudio(e: Expression) {
  return e.pt_audio_status !== "ready" || e.ja_audio_status === "pending" || e.ja_audio_status === "failed";
}

export function EditorScreen() {
  const [rows, setRows] = useState<Expression[]>([]);
  const [clips, setClips] = useState<Map<string, Clip>>(new Map());
  const [loaded, setLoaded] = useState(false);
  const [q, setQ] = useState("");
  const [fGroup, setFGroup] = useState("");
  const [fMastery, setFMastery] = useState<"" | Mastery>("");
  const [curId, setCurId] = useState<string | null>(null);
  const [form, setForm] = useState<ExpressionInput>(EMPTY);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [bulkGroup, setBulkGroup] = useState("");
  const csvInput = useRef<HTMLInputElement>(null);
  const packInput = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    const [r, c] = await Promise.all([api.listExpressions(), api.listClips()]);
    setRows(r);
    setClips(c);
    setLoaded(true);
    return r;
  }, []);

  useEffect(() => { refresh().catch((e) => setMsg(e.message)); }, [refresh]);

  const groups = useMemo(() => [...new Set(rows.map((r) => r.group_name).filter(Boolean))].sort(), [rows]);
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return rows.filter((r) =>
      (!fGroup || r.group_name === fGroup) &&
      (!fMastery || r.mastery === fMastery) &&
      (!needle || [r.portuguese, r.japanese, r.note].join(" ").toLowerCase().includes(needle)));
  }, [rows, q, fGroup, fMastery]);
  const current = rows.find((r) => r.id === curId) ?? null;
  const waiting = rows.filter(needsAudio);

  function pick(r: Expression | null) {
    setCurId(r?.id ?? null);
    setForm(r ? { portuguese: r.portuguese, japanese: r.japanese, note: r.note, group_name: r.group_name } : EMPTY);
    setConfirmDelete(false);
    setMsg("");
  }

  const working = useRef(false);
  async function run(task: () => Promise<void>) {
    if (working.current) return; // one change at a time: a second click or event must not repeat an import
    working.current = true;
    setBusy(true);
    try { await task(); } catch (e) { setMsg((e as Error).message); } finally { working.current = false; setBusy(false); }
  }

  async function generate(ids: string[]) {
    if (!ids.length) return;
    setMsg(`Gerando áudio… 0/${ids.length}`);
    const results = await api.generateAudio(ids, (done, total) => setMsg(`Gerando áudio… ${done}/${total}`));
    await refresh();
    const failed = results.filter((r) => r.pt === "failed" || r.ja === "failed").length;
    const made = results.filter((r) => r.pt === "generated" || r.ja === "generated").length;
    setMsg(failed ? `${failed} expressão(ões) com falha no áudio. Tente “Gerar áudios pendentes”.` :
      made ? "Áudio pronto." : "Áudio pronto (reaproveitado, sem gerar de novo).");
  }

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const input = { portuguese: form.portuguese.trim(), japanese: form.japanese.trim(), note: form.note.trim(), group_name: form.group_name.trim() };
    if (!input.portuguese) { setMsg("Digite a expressão em português."); return; }
    run(async () => {
      const saved = current ? await api.updateExpression(current.id, input) : await api.createExpression(input);
      pick(saved);
      await refresh();
      if (needsAudio(saved)) await generate([saved.id]);
      else setMsg("Salvo. O texto não mudou, o áudio continua o mesmo.");
    });
  };

  const remove = () => run(async () => {
    if (!current) return;
    await api.deleteExpression(current.id);
    pick(null);
    await refresh();
    setMsg("Excluída.");
  });

  const toggle = (r: Expression, selected: boolean) => {
    setRows((all) => all.map((x) => (x.id === r.id ? { ...x, selected } : x)));
    api.updateExpression(r.id, { selected }).catch((e) => { setMsg(e.message); refresh(); });
  };

  const bulk = (input: Partial<Expression>, done: string) => run(async () => {
    await api.updateMany(shown.map((r) => r.id), input);
    await refresh();
    setMsg(done);
  });

  const importCSV = (file: File) => run(async () => {
    const parsed = parseCSV(await file.text());
    if (!parsed.length) { setMsg("O CSV não tem expressões."); return; }
    const added = await api.importRows(parsed);
    await refresh();
    setMsg(`${added.length} expressões adicionadas.`);
    await generate(added.filter(needsAudio).map((r) => r.id));
  });

  const importPacks = (list: File[]) => list.length > 0 && run(async () => {
    const files = [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const r = await api.importAudioPacks(files, setMsg);
    await refresh();
    setMsg(`${r.added} expressões importadas de ${r.files} arquivo(s) (${r.lines} linhas, ${r.duplicates} já existentes ou repetidas ignoradas). ` +
      `Áudios: ${r.uploaded} guardados, ${r.reused} reaproveitados. Nada foi gerado de novo.`);
  });

  const backup = () => run(async () => {
    const blob = await api.exportBackup(setMsg);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `caderno-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setMsg(`Backup salvo: ${rows.length} expressões com áudio. Para restaurar, use “Importar arquivo de áudio”.`);
  });

  const exportCSV = () => {
    const blob = new Blob([createCSV(rows)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "caderno-expressoes.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const play = (id: string | null) => {
    const clip = id ? clips.get(id) : undefined;
    if (clip) api.clipUrl(clip).then((u) => new Audio(u).play()).catch((e) => setMsg(e.message));
  };

  const attach = (lang: Lang, file: File | undefined) => current && file && run(async () => {
    const saved = await api.attachMp3(current, lang, file);
    await refresh();
    pick(saved);
    setMsg("MP3 anexado.");
  });

  const detach = (lang: Lang) => current && run(async () => {
    const saved = await api.detachAudio(current, lang);
    pick(saved);
    await generate([saved.id]);
  });

  function flag(r: Expression, lang: Lang) {
    const f = AUDIO_FIELDS[lang];
    const status = r[f.status];
    if (status === "ready") return <button className="flag" type="button" title="Ouvir" onClick={(e) => { e.stopPropagation(); play(r[f.id]); }}>{f.flag}</button>;
    if (status === "pending") return <span className="gen">{f.flag} gerando…</span>;
    if (status === "failed") return <span className="fail" title="Falhou. Use “Gerar áudios pendentes”.">{f.flag} falhou</span>;
    return null;
  }

  return (
    <main className="editor">
      <div className="win">
        <div className="tool">
          <input id="q" type="search" placeholder="Buscar (português, tradução, nota)" aria-label="Buscar" value={q} onChange={(e) => setQ(e.target.value)} />
          <select id="f-group" aria-label="Filtrar por grupo" value={fGroup} onChange={(e) => setFGroup(e.target.value)}>
            <option value="">Todos os grupos</option>
            {groups.map((g) => <option key={g}>{g}</option>)}
          </select>
          <select id="f-m" aria-label="Filtrar por nível" value={fMastery} onChange={(e) => setFMastery(e.target.value as "" | Mastery)}>
            <option value="">Todos os níveis</option>
            {Object.entries(MASTERY_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn pri" type="button" onClick={() => pick(null)}>Nova expressão</button>
          <button className="btn" type="button" disabled={busy} onClick={() => csvInput.current?.click()}>Importar CSV</button>
          <button className="btn" type="button" disabled={!rows.length} onClick={exportCSV}>Exportar CSV</button>
          <button className="btn" type="button" disabled={busy || !rows.length} onClick={backup}>Fazer backup</button>
          <button className="btn" type="button" disabled={busy} onClick={() => packInput.current?.click()}>Importar arquivo de áudio</button>
          <input ref={packInput} type="file" accept=".json,application/json" multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; importPacks(f); }} />
          <input ref={csvInput} type="file" accept=".csv,text/csv" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) importCSV(f); }} />
        </div>

        <div className="bulk">
          <span>Exibindo {shown.length} · Marcadas para praticar: {rows.filter((r) => r.selected).length}</span>
          <button className="btn" type="button" disabled={busy || !shown.length} onClick={() => bulk({ selected: true }, "Exibidas marcadas.")}>Marcar as exibidas</button>
          <button className="btn" type="button" disabled={busy || !shown.length} onClick={() => bulk({ selected: false }, "Exibidas desmarcadas.")}>Desmarcar as exibidas</button>
          <button className="btn" type="button" disabled={busy || !shown.length} onClick={() => bulk({ mastery: "new" }, "Nível das exibidas voltou para Nova.")}>Voltar exibidas para Nova</button>
          <span className="grp">
            <input id="bulk-group" list="glist" placeholder="Grupo" aria-label="Novo grupo para as exibidas" value={bulkGroup} onChange={(e) => setBulkGroup(e.target.value)} />
            <button className="btn" type="button" disabled={busy || !shown.length} onClick={() => bulk({ group_name: bulkGroup.trim() }, "Grupo das exibidas alterado.")}>Mover exibidas</button>
          </span>
          {waiting.length > 0 && (
            <button className="btn warn" type="button" disabled={busy} onClick={() => run(() => generate(waiting.map((r) => r.id)))}>
              Gerar áudios pendentes ({waiting.length})
            </button>
          )}
        </div>

        <div className="wbody">
          <div className="list">
            <table className="stack">
              <thead><tr><th>Praticar</th><th>Português</th><th>Japonês</th><th>Nota</th><th>Grupo</th><th>Nível</th><th>Áudio</th></tr></thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className={r.id === curId ? "cur" : undefined} onClick={() => pick(r)}>
                    <td data-l="Praticar" onClick={(e) => e.stopPropagation()}>
                      <input className="ck" type="checkbox" aria-label="Praticar" checked={r.selected} onChange={(e) => toggle(r, e.target.checked)} />
                    </td>
                    <td className="pt" data-l="Português">{r.portuguese}</td>
                    <td data-l="Japonês" lang="ja">{r.japanese}</td>
                    <td className="nt" data-l="Nota" lang="ja">{r.note}</td>
                    <td className="nw" data-l="Grupo" lang="ja">{r.group_name}</td>
                    <td className="nw" data-l="Nível"><span className={"badge " + r.mastery}>{MASTERY_LABEL[r.mastery]}</span></td>
                    <td className="au" data-l="Áudio">{flag(r, "pt-BR")} {flag(r, "ja-JP")}</td>
                  </tr>
                ))}
                {loaded && !shown.length && (
                  <tr><td colSpan={7} className="empty">{rows.length ? "Nenhuma expressão encontrada." : "Ainda não há expressões. Adicione uma ou importe um CSV."}</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <form className="edit" onSubmit={save}>
            <h2>{current ? "Editar expressão" : "Nova expressão"}</h2>
            <label>Português<textarea id="e-pt" rows={2} required value={form.portuguese} onChange={(e) => setForm({ ...form, portuguese: e.target.value })} /></label>
            <label>Tradução em japonês<textarea id="e-ja" rows={2} lang="ja" value={form.japanese} onChange={(e) => setForm({ ...form, japanese: e.target.value })} /></label>
            <label>Nota (só texto, sem áudio)<textarea id="e-note" rows={2} lang="ja" placeholder="Ex.: Tá は Está の口語表現" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            <label>Grupo<input id="e-g" type="text" list="glist" value={form.group_name} onChange={(e) => setForm({ ...form, group_name: e.target.value })} /></label>
            <datalist id="glist">{groups.map((g) => <option key={g} value={g} />)}</datalist>

            <div className="files">
              {current ? LANGS.map((lang) => {
                const f = AUDIO_FIELDS[lang];
                const clip = current[f.id] ? clips.get(current[f.id]!) : undefined;
                return (
                  <div className="fileRow" key={lang}>
                    <span>{flag(current, lang) ?? `${f.flag} —`}{clip?.source === "upload" && <small> MP3 próprio</small>}</span>
                    {clip?.source === "upload" ? (
                      <button className="btn small" type="button" disabled={busy} onClick={() => detach(lang)}>Remover MP3 próprio</button>
                    ) : (
                      <label className="btn small">Anexar MP3 próprio
                        <input type="file" accept=".mp3,audio/mpeg" hidden disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ""; attach(lang, file); }} />
                      </label>
                    )}
                  </div>
                );
              }) : <p>Ao salvar, o áudio em português e da tradução é gerado automaticamente.</p>}
            </div>

            <p className="msg" role="status">{msg}</p>
            <div className="acts">
              {current && (confirmDelete
                ? <button className="btn del" type="button" disabled={busy} onClick={remove}>Confirmar exclusão</button>
                : <button className="btn del" type="button" disabled={busy} onClick={() => setConfirmDelete(true)}>Excluir</button>)}
              <button className="btn pri" type="submit" disabled={busy}>Salvar e gerar áudio</button>
            </div>
          </form>
        </div>
      </div>
    </main>
  );
}
