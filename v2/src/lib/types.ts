export type Mastery = "new" | "again" | "learned";
export type AudioStatus = "none" | "pending" | "ready" | "failed";
export type Lang = "pt-BR" | "ja-JP";

export interface Expression {
  id: string;
  user_id: string;
  portuguese: string;
  japanese: string;
  note: string;
  group_name: string;
  selected: boolean;
  mastery: Mastery;
  last_reviewed_at: string | null;
  pt_audio_id: string | null;
  ja_audio_id: string | null;
  pt_audio_status: Exclude<AudioStatus, "none">;
  ja_audio_status: AudioStatus;
  sort_key: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Clip {
  id: string;
  lang: Lang;
  source: "tts" | "upload" | "migrated";
  storage_path: string;
}

/** The fields a person edits. */
export interface ExpressionInput {
  portuguese: string;
  japanese: string;
  note: string;
  group_name: string;
}

export const MASTERY_LABEL: Record<Mastery, string> = {
  new: "Nova",
  again: "Revisar",
  learned: "Aprendida",
};

export const AUDIO_FIELDS = {
  "pt-BR": { id: "pt_audio_id", status: "pt_audio_status", text: "portuguese", flag: "🇧🇷" },
  "ja-JP": { id: "ja_audio_id", status: "ja_audio_status", text: "japanese", flag: "🇯🇵" },
} as const;
