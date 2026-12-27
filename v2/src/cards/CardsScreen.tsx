import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { local } from "../lib/local";
import { rate, sync, type SyncState } from "../lib/sync";
import { loadSettings, saveSettings, type CardSettings } from "../lib/settings";
import { MASTERY_LABEL, type Expression, type Mastery } from "../lib/types";
import { createPlayer, type PlayerState, type QueueItem } from "../player/player";
import { autoQueue, buildDeck, cardQueue } from "./deck";
import { SettingsSheet } from "./SettingsSheet";

const LANG_NAME = { pt: "Português", ja: "Japonês", gap: "Intervalo", think: "Tempo para pensar" } as const;
const ARTWORK = new URL(import.meta.env.BASE_URL + "icon.png", location.origin).href;

function rangeLines(s: CardSettings): [string, string] {
  const parts = [];
  if (s.checkedOnly) parts.push("Só marcadas");
  parts.push(s.mastery.length === 3 ? "Todos os níveis" : s.mastery.map((m) => MASTERY_LABEL[m]).join(", "));
  return [s.group || "Todos os grupos", parts.join(" · ")];
}

export function CardsScreen() {
  const [rows, setRows] = useState<Expression[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<CardSettings>(loadSettings);
  const [deck, setDeck] = useState<string[]>([]);
  const [idx, setIdx] = useState(0);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [syncState, setSyncState] = useState<SyncState>({ phase: "idle" });
  const [play, setPlay] = useState<{ state: PlayerState; item?: QueueItem; message?: string }>({ state: "idle" });
  const [note, setNote] = useState("");
  const started = useRef(false);
  const audioRef = useRef<HTMLAudioElement>(null);
  const player = useRef<ReturnType<typeof createPlayer> | null>(null);

  const byId = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const card = deck[idx] ? byId.get(deck[idx]) : undefined;
  const qLang = settings.dir === "ja-pt" ? "ja" : "pt";
  const aLang = qLang === "ja" ? "pt" : "ja";

  const newRound = useCallback((all: Expression[], s: CardSettings) => {
    player.current?.stop();
    setDeck(buildDeck(all, s));
    setIdx(0);
    setOpen(false);
    setNote("");
    started.current = false;
  }, []);

  const reload = useCallback(async (s: CardSettings) => {
    const all = await local.allExpressions();
    setRows(all);
    setLoaded(true);
    if (!started.current) newRound(all, s);
    else setDeck((d) => d.filter((id) => all.some((r) => r.id === id)));
  }, [newRound]);

  const deckRef = useRef(deck);
  deckRef.current = deck;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const runSync = useCallback(() => sync(setSyncState).then(() => reload(settingsRef.current)), [reload]);

  useEffect(() => {
    player.current = createPlayer(audioRef.current!, (state, item, _i, message) => {
      setPlay({ state, item, message });
      if (state === "finished" && settingsRef.current.mode === "auto") setNote("Fim da rodada.");
      if (!item) return;
      // Automatic mode: the screen follows the card being played (also while the phone was locked).
      const at = deckRef.current.indexOf(item.expressionId);
      if (at >= 0) setIdx((cur) => { if (cur !== at) setOpen(false); return at; });
      if (item.lang === (settingsRef.current.dir === "ja-pt" ? "pt" : "ja")) setOpen(true);
    }, ARTWORK);
    reload(settingsRef.current).then(runSync);
    const onVisible = () => document.visibilityState === "visible" && runSync();
    addEventListener("online", runSync);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      player.current?.stop();
      removeEventListener("online", runSync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [reload, runSync]);

  function change(next: CardSettings) {
    const roundChanged = ["group", "checkedOnly", "mastery", "order"].some((k) => JSON.stringify(next[k as keyof CardSettings]) !== JSON.stringify(settings[k as keyof CardSettings]));
    setSettings(next);
    saveSettings(next);
    if (roundChanged) newRound(rows, next);
    else { player.current?.stop(); setOpen(false); }
  }

  const auto = settings.mode === "auto";
  const active = play.state === "playing" || play.state === "loading" || play.state === "paused";

  function go(i: number) {
    if (auto && active && player.current) { player.current.skip(i > idx ? 1 : -1); return; }
    player.current?.stop();
    started.current = true;
    setIdx(Math.max(0, Math.min(i, deck.length - 1)));
    setOpen(false);
    setNote("");
  }

  async function grade(rating: Exclude<Mastery, "new">) {
    if (!card) return;
    started.current = true;
    const keepPlaying = auto && active;
    if (!keepPlaying) player.current?.stop();
    const review = { expression_id: card.id, rating, direction: settings.dir, reviewed_at: new Date().toISOString() } as const;
    // Move on at once; saving happens behind the scenes.
    setRows((all) => all.map((r) => (r.id === card.id ? { ...r, mastery: rating, last_reviewed_at: review.reviewed_at } : r)));
    if (keepPlaying) { /* the round goes on by itself */ }
    else if (idx < deck.length - 1) { setIdx(idx + 1); setOpen(false); setNote(""); }
    else { setOpen(false); setNote("Fim da rodada."); }
    rate(card, review).then(() => sync(setSyncState)).catch((e) => setNote("Não foi possível salvar: " + (e as Error).message));
  }

  async function togglePlay() {
    if (!card || !player.current) return;
    if (auto) {
      if (play.state === "playing" || play.state === "loading") { player.current.pause(); return; }
      if (play.state === "paused") { player.current.resume(); return; }
      started.current = true;
      setNote("");
      const cards = deck.slice(idx).map((id) => byId.get(id)!).filter(Boolean);
      const ids = [...new Set(cards.flatMap((c) => [c.pt_audio_id, c.ja_audio_id]).filter((x): x is string => !!x))];
      const blobs = await Promise.all(ids.map((id) => local.audio(id)));
      const audio = new Map<string, Blob>();
      ids.forEach((id, i) => { if (blobs[i]) audio.set(id, blobs[i]!); });
      setOpen(false);
      player.current.start(autoQueue(cards, settings, audio));
      return;
    }
    if (play.state === "playing" || play.state === "loading") { player.current.stop(); return; }
    const [pt, ja] = await Promise.all([
      card.pt_audio_id ? local.audio(card.pt_audio_id) : undefined,
      card.ja_audio_id ? local.audio(card.ja_audio_id) : undefined,
    ]);
    player.current.start(cardQueue(card, settings, { pt, ja }));
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sheet || (e.target as HTMLElement).closest("input, select, textarea")) return;
      if (e.key === "ArrowRight") go(idx + 1);
      if (e.key === "ArrowLeft") go(idx - 1);
      if (e.key === " ") { e.preventDefault(); setOpen((o) => !o); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const [r1, r2] = rangeLines(settings);
  const playing = play.state === "playing" || play.state === "loading";
  const text = (e: Expression, l: "pt" | "ja") => (l === "pt" ? e.portuguese : e.japanese);
  const status = playing && play.item ? `${LANG_NAME[play.item.lang]}${play.item.lang === "gap" || play.item.lang === "think" ? "" : ` · ${settings.speed}x`}`
    : play.state === "paused" ? "Pausado"
    : play.message ? play.message
    : note ? note
    : syncState.phase === "syncing" ? syncState.detail
    : syncState.phase === "offline" ? "Sem conexão: usando o que está salvo"
    : syncState.phase === "error" ? "Não foi possível sincronizar"
    : "Pronto";

  return (
    <main className="cards">
      <div className="phone">
        <div className="bar">
          <button className="chip" type="button" onClick={() => setSheet(true)} aria-label="Mudar o que praticar"><b>{r1}</b><span>{r2}</span></button>
          <button className="ib dir" type="button" aria-label="Inverter a direção do cartão"
            onClick={() => change({ ...settings, dir: settings.dir === "ja-pt" ? "pt-ja" : "ja-pt" })}>
            {settings.dir === "ja-pt" ? "JA→PT" : "PT→JA"}
          </button>
          <button className="ib" type="button" aria-label="Ajustes" onClick={() => setSheet(true)}>
            <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" /></svg>
          </button>
        </div>

        <div className="cardzone">
          {!loaded ? null : card ? (
            <button className="face" type="button" aria-expanded={open} onClick={() => { started.current = true; setOpen(!open); }}>
              <span className="tag"><span lang="ja">{card.group_name || "Sem grupo"}</span> <span className={"badge " + card.mastery}>{MASTERY_LABEL[card.mastery]}</span></span>
              <p className="q" lang={qLang === "ja" ? "ja" : undefined}>{text(card, qLang) || <span className="empty">(sem tradução)</span>}</p>
              {open && (
                <div className="ans">
                  <p className="a1" lang={aLang === "ja" ? "ja" : undefined}>{text(card, aLang) || <span className="empty">(sem tradução)</span>}</p>
                  {card.note && <p className="memo"><b>Nota</b><span lang="ja">{card.note}</span></p>}
                </div>
              )}
              <span className="hint">{open ? "Toque para esconder a resposta" : "Toque para ver a resposta"}</span>
            </button>
          ) : (
            <div className="empty-state">
              <p>{rows.length ? "Nenhuma expressão neste filtro. Amplie o filtro em Ajustes ou marque expressões no Cadastro." :
                syncState.phase === "syncing" ? "Baixando suas expressões…" : "Ainda não há expressões. Cadastre no Mac."}</p>
              {rows.length > 0 && <button className="btn" type="button" onClick={() => setSheet(true)}>Abrir ajustes</button>}
            </div>
          )}
        </div>

        <div className="dock">
          <div className={"status" + (playing ? " playing" : "")}>
            <span><span className="eq"><i /><i /><i /></span>{status}</span>
            <span>{deck.length ? `${idx + 1} / ${deck.length}` : "0 / 0"}</span>
          </div>
          <div className="ctrl">
            <button className="ib" type="button" aria-label="Cartão anterior" disabled={!card || (idx === 0 && !(auto && active))} onClick={() => go(idx - 1)}>
              <svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6" /></svg>
            </button>
            <button className="play" type="button" disabled={!card} onClick={togglePlay}>
              {playing ? <><svg viewBox="0 0 24 24">{auto ? <path d="M7 5h3v14H7zM14 5h3v14h-3z" fill="currentColor" /> : <path d="M7 7h10v10H7z" fill="currentColor" />}</svg>{auto ? "Pausar" : "Parar"}</> :
                <><svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="currentColor" /></svg>{!auto ? "Ouvir o áudio" : play.state === "paused" ? "Continuar" : "Reproduzir tudo"}</>}
            </button>
            <button className="ib" type="button" aria-label="Próximo cartão" disabled={!card || idx >= deck.length - 1} onClick={() => go(idx + 1)}>
              <svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6" /></svg>
            </button>
          </div>
          {note === "Fim da rodada." ? (
            <button className="btn pri" type="button" onClick={() => newRound(rows, settings)}>Começar de novo</button>
          ) : (
            <div className="rate">
              <button className="r-again" type="button" disabled={!card || !open} onClick={() => grade("again")}>De novo</button>
              <button className="r-ok" type="button" disabled={!card || !open} onClick={() => grade("learned")}>Aprendi</button>
            </div>
          )}
        </div>

        {sheet && (
          <SettingsSheet settings={settings} rows={rows} onChange={change} onClose={() => setSheet(false)} />
        )}
        <audio ref={audioRef} preload="none" />
      </div>
    </main>
  );
}
