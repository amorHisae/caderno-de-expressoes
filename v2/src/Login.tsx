import { useState } from "react";
import { supabase } from "./lib/supabase";

export function Login() {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { shouldCreateUser: false, emailRedirectTo: location.origin + import.meta.env.BASE_URL },
    });
    setBusy(false);
    if (error) {
      setMsg(/rate limit/i.test(error.message)
        ? "Muitos e-mails enviados na última hora. Espere cerca de 1 hora e tente de novo (aperte o botão só uma vez)."
        : "Não foi possível enviar: " + error.message);
    } else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg("");
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setMsg("Código inválido ou vencido. Peça um novo e-mail.");
  }

  return (
    <main className="login">
      <h1>Caderno de Expressões</h1>
      {!sent ? (
        <form onSubmit={send}>
          <label>
            E-mail
            <input id="login-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <button className="btn pri" disabled={busy}>Enviar link de acesso</button>
        </form>
      ) : (
        <form onSubmit={verify}>
          <p>Enviamos um e-mail para <b>{email}</b>. Abra o link do e-mail neste navegador, ou digite o código do e-mail abaixo.</p>
          <label>
            Código
            <input id="login-code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          <button className="btn pri" disabled={busy || !code.trim()}>Entrar</button>
          <button type="button" className="btn" onClick={() => { setSent(false); setCode(""); }}>Usar outro e-mail</button>
        </form>
      )}
      <p className="msg" role="status">{msg}</p>
    </main>
  );
}
