import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./lib/supabase";
import { Login } from "./Login";
import { EditorScreen } from "./editor/EditorScreen";
import { CardsScreen } from "./cards/CardsScreen";
import { local } from "./lib/local";

type View = "cards" | "edit";

function viewFromHash(): View {
  if (location.hash === "#cards") return "cards";
  if (location.hash === "#edit") return "edit";
  return matchMedia("(min-width: 900px)").matches ? "edit" : "cards";
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [view, setView] = useState<View>(viewFromHash);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    const onHash = () => setView(viewFromHash());
    addEventListener("hashchange", onHash);
    return () => { data.subscription.unsubscribe(); removeEventListener("hashchange", onHash); };
  }, []);

  if (session === undefined) return null;
  if (!session) return <Login />;

  return (
    <>
      <header className="top">
        <h1>Caderno de Expressões</h1>
        <nav className="tabs" aria-label="Telas">
          <a href="#cards" aria-current={view === "cards" ? "page" : undefined}>Cartões</a>
          <a href="#edit" aria-current={view === "edit" ? "page" : undefined}>Cadastro</a>
        </nav>
        <button className="link" type="button" onClick={async () => { await local.clear(); await supabase.auth.signOut(); }}>Sair</button>
      </header>
      {view === "edit" ? <EditorScreen /> : <CardsScreen />}
    </>
  );
}
