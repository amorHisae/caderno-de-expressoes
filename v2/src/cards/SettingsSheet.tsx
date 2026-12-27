import { useEffect, useRef, useState } from "react";
import type { CardSettings } from "../lib/settings";
import { MASTERY_LABEL, type Expression, type Mastery } from "../lib/types";
import { inRange } from "./deck";

type Props = { settings: CardSettings; rows: Expression[]; onChange: (s: CardSettings) => void; onClose: () => void };

function Seg<K extends keyof CardSettings>({ name, value, options, onPick }: {
  name: K; value: CardSettings[K]; options: [CardSettings[K], string, boolean?][]; onPick: (v: CardSettings[K]) => void;
}) {
  return (
    <div className="seg">
      {options.map(([v, label, disabled]) => (
        <label key={String(v)}>
          <input type="radio" name={name} checked={value === v} disabled={disabled} onChange={() => onPick(v)} />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

// Typing is free; the value is checked and saved when leaving the field or pressing Enter.
function NumField(p: { id: string; min: number; max: number; step?: number; value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(p.value));
  useEffect(() => setText(String(p.value)), [p.value]);
  const commit = () => { const t = text.trim().replace(",", "."); const v = t === "" || !Number.isFinite(Number(t)) ? p.value : clamp(t, p.min, p.max); setText(String(v)); if (v !== p.value) p.onCommit(v); };
  return <input id={p.id} type="text" inputMode="decimal" value={text}
    onChange={(e) => setText(e.target.value)} onBlur={commit}
    onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}

function clamp(v: string, min: number, max: number) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
}

export function SettingsSheet({ settings: s, rows, onChange, onClose }: Props) {
  const done = useRef<HTMLButtonElement>(null);
  const groups = [...new Set(rows.map((r) => r.group_name).filter(Boolean))].sort();
  const set = <K extends keyof CardSettings>(k: K, v: CardSettings[K]) => onChange({ ...s, [k]: v });

  useEffect(() => {
    done.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [onClose]);

  function toggleMastery(m: Mastery, on: boolean) {
    const next = on ? [...new Set([...s.mastery, m])] : s.mastery.filter((x) => x !== m);
    if (next.length) set("mastery", next);
  }

  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="panel">
        <div className="grab" />
        <div className="ph"><h2 id="sheet-title">Ajustes</h2><button ref={done} className="done" type="button" onClick={onClose}>OK</button></div>

        <fieldset><legend>O que praticar</legend>
          <div className="row2">
            <label className="fld">Grupo
              <select id="s-group" value={s.group} onChange={(e) => set("group", e.target.value)}>
                <option value="">Todos os grupos</option>
                {groups.map((g) => <option key={g}>{g}</option>)}
              </select>
            </label>
            <label className="fld">Marcação
              <select id="s-check" value={s.checkedOnly ? "sel" : "all"} onChange={(e) => set("checkedOnly", e.target.value === "sel")}>
                <option value="all">Todas</option>
                <option value="sel">Só marcadas</option>
              </select>
            </label>
          </div>
        </fieldset>

        <fieldset><legend>Nível (escolha um ou mais)</legend>
          <div className="seg">
            {(Object.keys(MASTERY_LABEL) as Mastery[]).map((m) => (
              <label key={m}>
                <input type="checkbox" checked={s.mastery.includes(m)} onChange={(e) => toggleMastery(m, e.target.checked)} />
                <span>{MASTERY_LABEL[m]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset><legend>Direção do cartão</legend>
          <Seg name="dir" value={s.dir} options={[["ja-pt", "JA→PT"], ["pt-ja", "PT→JA"]]} onPick={(v) => set("dir", v)} />
        </fieldset>
        <fieldset><legend>Avanço</legend>
          <Seg name="mode" value={s.mode} options={[["manual", "Manual"], ["auto", "Automático (em breve)", true]]} onPick={(v) => set("mode", v)} />
        </fieldset>
        <fieldset><legend>Idioma do áudio</legend>
          <Seg name="lang" value={s.lang} options={[["pt", "Só português"], ["pt-ja", "PT→JA"], ["ja-pt", "JA→PT"]]} onPick={(v) => set("lang", v)} />
        </fieldset>
        <fieldset><legend>Ordem</legend>
          <Seg name="order" value={s.order} options={[["ordered", "Ordem de cadastro"], ["random", "Aleatória"]]} onPick={(v) => set("order", v)} />
        </fieldset>

        <fieldset><legend>Áudio</legend>
          <div className="row2">
            <label className="fld">Velocidade
              <select id="s-speed" value={s.speed} onChange={(e) => set("speed", Number(e.target.value))}>
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => <option key={v} value={v}>{v.toFixed(v % 1 ? 2 : 1).replace(/0$/, "")}x</option>)}
              </select>
            </label>
            <label className="fld">Repetições
              <NumField id="s-rep" min={1} max={20} value={s.repeat} onCommit={(v) => set("repeat", v)} />
            </label>
            <label className="fld">Intervalo (s)
              <NumField id="s-gap" min={0} max={10} step={0.5} value={s.gap} onCommit={(v) => set("gap", v)} />
            </label>
            <label className="fld">Tempo para pensar (s)
              <NumField id="s-think" min={0} max={10} step={0.5} value={s.think} onCommit={(v) => set("think", v)} />
            </label>
          </div>
        </fieldset>
        <p className="count">Expressões neste filtro: {rows.filter((r) => inRange(r, s)).length}</p>
      </div>
    </div>
  );
}
