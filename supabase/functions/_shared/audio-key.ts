// Shared by the Edge Function and the web app: the same text must always give the same key,
// so that a clip made once (or migrated from v1) is found again instead of regenerated.

export type Lang = "pt-BR" | "ja-JP";

export const VOICES: Record<Lang, string> = {
  "pt-BR": "pt-BR-Chirp3-HD-Laomedeia",
  "ja-JP": "ja-JP-Chirp3-HD-Leda",
};

/** Trim, collapse runs of whitespace, Unicode NFC. Case and punctuation are kept: they change the reading. */
export function normalizeText(text: string): string {
  return text.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** sha256(lang + "\n" + voice + "\n" + normalized text), lowercase hex. */
export async function cacheKey(lang: Lang, voice: string, text: string): Promise<string> {
  const data = new TextEncoder().encode(`${lang}\n${voice}\n${normalizeText(text)}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
