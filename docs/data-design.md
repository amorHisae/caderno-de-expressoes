# Caderno de Expressões v2 データ設計書

| 項目 | 内容 |
| --- | --- |
| 版 | 確定・2026年12月26日 |
| 前提 | `docs/requirements.md`（確定版） |
| 基盤 | Supabase（Postgres / Auth / Storage / Edge Functions） |

---

## 1. 全体像

```
auth.users ─┬─< expressions >──── audio_clips（pt_audio_id / ja_audio_id で参照）
            │        │
            │        └─< review_logs
            └─< audio_clips ── Storage: audio/{user_id}/{clip_id}.mp3
```

| テーブル | 役割 |
| --- | --- |
| `expressions` | 表現本体：文章・ノート・グループ・練習チェック・習得度・音声への参照 |
| `audio_clips` | 音声1件につき1行。同じ文章・同じ音声なら1つを使い回す |
| `review_logs` | 「De novo／Aprendi」を押した履歴。将来の間隔反復のために残しておく |

- グループは `expressions.group_name` の文字列で持つ。1つの表現に1グループなので、別テーブルは作らない。グループ名の変更は、該当する行の一括更新で行う。
- カードの設定（範囲、向き、速度など）は端末ごとに保存する（要件 4.1）。そのためDBには持たない。

## 2. テーブル定義

### 2.1 expressions

| 列 | 型 | 既定値 | 内容 |
| --- | --- | --- | --- |
| id | uuid PK | `gen_random_uuid()` | 文章を直しても変わらない固有ID |
| user_id | uuid FK→auth.users | `auth.uid()` | 持ち主 |
| portuguese | text NOT NULL | | 空文字は不可 |
| japanese | text NOT NULL | `''` | 日本語訳 |
| note | text NOT NULL | `''` | ノート（表示のみ） |
| group_name | text NOT NULL | `''` | グループ |
| selected | boolean NOT NULL | false | 練習チェック |
| mastery | text NOT NULL | `'new'` | `new`（Nova）／`again`（Revisar）／`learned`（Aprendida） |
| last_reviewed_at | timestamptz | null | 最後に評価した日時 |
| pt_audio_id | uuid FK→audio_clips | null | ポルトガル語音声 |
| ja_audio_id | uuid FK→audio_clips | null | 日本語音声 |
| pt_audio_status | text NOT NULL | `'pending'` | `pending`（生成待ち）／`ready`／`failed` |
| ja_audio_status | text NOT NULL | `'none'` | `none`（訳が空）／`pending`／`ready`／`failed` |
| sort_key | timestamptz NOT NULL | `now()` | 「登録順」の並び。移行時は元のファイルの順を再現する |
| created_at / updated_at | timestamptz | `now()` | updated_at はトリガーで自動更新する |
| deleted_at | timestamptz | null | 論理削除。iPhoneに削除を同期するために使う |

### 2.2 audio_clips

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | uuid PK | |
| user_id | uuid FK | 持ち主 |
| lang | text | `pt-BR`／`ja-JP` |
| voice | text | 例：`pt-BR-Chirp3-HD-Laomedeia`。手元のMP3を添付した場合は `upload` |
| text | text | 読み上げた文章（正規化後） |
| cache_key | text | `sha256(lang + "\n" + voice + "\n" + 正規化した文章)`。添付MP3では null |
| source | text | `tts`（自動生成）／`upload`（手元のMP3）／`migrated`（初版から移行） |
| storage_path | text | `{user_id}/{id}.mp3` |
| bytes | integer | ファイルサイズ |
| created_at | timestamptz | |

- 一意制約：`(user_id, cache_key)`。null は対象外。
- **音声は一度作ったら変更しない。** 文章を直すと新しいキーができ、新しい音声を作る。そのため、iPhone側のキャッシュは音声IDだけで管理でき、作り直しの確認も要らない。
- **使われなくなった音声もすぐには消さない。** 1件あたり約8KBで、1,000件でも約8MBにしかならない。文章を元に戻したときは、そのまま再利用できる。
- 文章の正規化：前後の空白を削り、連続する空白を1つにまとめ、Unicode NFC にそろえる。大文字・小文字と句読点は変えない（読み上げの抑揚に影響するため）。

### 2.3 review_logs

| 列 | 型 | 内容 |
| --- | --- | --- |
| id | bigint identity PK | |
| user_id | uuid FK | |
| expression_id | uuid FK→expressions | |
| rating | text | `again`／`learned` |
| direction | text | `ja-pt`／`pt-ja` |
| reviewed_at | timestamptz | 端末で押した時刻（オフライン中に押した分も正しく記録する） |

## 3. アクセス制御

- すべてのテーブルでRLS（行単位のアクセス制御）を有効にする。各操作の条件は `user_id = auth.uid()` とする。
- Storage は非公開バケット `audio` を使う。パスの最初のフォルダが `auth.uid()` と一致する場合だけ読み書きできる。
- Auth は**一般の新規登録を無効**にし、本人のメールアドレスだけを招待する。
- Google TTS のAPIキーは Edge Function のシークレットに置く。キーは Text-to-Speech API 専用に制限する。

## 4. 音声生成の流れ（Edge Function `generate-audio`）

```
Mac: 保存 ──> expressions を更新（文章が変わった言語は status = pending）
          └─> generate-audio を呼ぶ（expression_id の配列、最大20件）

generate-audio（ログイン中の利用者として実行する）
  対象の言語ごとに:
    1. cache_key を計算する
    2. audio_clips にあれば、それを参照するだけ ── Googleには送らない
    3. なければ Google TTS で生成 → Storage に保存 → audio_clips に追加
    4. expressions の *_audio_id と status を更新する（失敗時は failed）
```

- CSVで一括登録した場合は、20件ずつ順に呼び出す。画面には進み具合を表示する。
- `failed` になった行は、登録画面から再実行できる。
- 文章を直しても、手元のMP3を添付している言語は自動では作り直さない。要件どおり、添付MP3を優先する。

## 5. iPhone側の同期とオフライン

| 対象 | 方法 |
| --- | --- |
| 表現 | 前回の同期時刻より `updated_at` が新しい行を取得し、端末のIndexedDBへ反映する。`deleted_at` がある行は端末からも消す |
| 音声 | 練習範囲の音声IDのうち、未取得のものだけを署名付きURLで取得してIndexedDBに保存する。音声は変更されないため、一度取得すれば再取得しない |
| 評価 | オフライン中に押した評価は端末に貯めておき、通信できたときに送る。`review_logs` に追加し、`expressions.mastery` は押した時刻の新しい方を採用する |

## 6. 初版からの移行

### 手持ちのデータ（2026-12-26 時点で確認）

| ファイル | 件数 | 音声 |
| --- | --- | --- |
| `1208.json` | 21件 | 全件、葡・日あり |
| `1209.json` | 21件 | 全件、葡・日あり |
| `1211.json` | 25件 | 全件、葡・日あり |
| 合計 | 67行、重複を除くと65件 | MP3は合計約1.1MB |

- グループは `Conversação`、`Monólogo` の2つ。

### 移行の方法

- 登録画面に「音声付きファイルを取り込む」機能を作り、それで移行する。この機能は v2 のバックアップの取り込みにも使い回す。
- 取り込むMP3は `source = migrated`、`voice = Laomedeia／Leda` として `cache_key` を付ける。こうすれば、同じ文章の音声をGoogleに再生成させずに済む。
- 3項目（葡・日・グループ）が同じ行は1件にまとめる（2件が該当）。
- 並び順は 1208 → 1209 → 1211 のファイル順で、ファイル内の順番を保つ。

### 移行時のデータ整理（決定済み）

1. `Como você está hoje?` は訳「今日の調子はどう？」を残す。「今日はどんな調子？」の行は取り込まない。
2. 日本語訳の括弧内を `note` に移す。この2件は日本語音声を作り直し、ポルトガル語音声は移行したものを使う。

| ポルトガル語 | 日本語訳 | note |
| --- | --- | --- |
| Tá na hora de sair. | そろそろ出かける時間だ。 | Tá は Está の口語表現 |
| Pronto! Agora sim! | よし！これでOK！ | 身支度が整ったときなどに使える表現。 |

3. CSV（`caderno-expressoes-caderno-expressoes.csv`、67行）はJSONと完全に一致した。音声のない表現はないので、移行はJSONの3ファイルだけで行う。

**移行後の件数：64件**（67行 − 完全な重複2件 − 訳違いの1件）。音声は、上記2件の日本語音声を除いて、すべて移行したものを使う。

## 7. 書き出し形式

| 形式 | 内容 |
| --- | --- |
| CSV | `portuguese,japanese,note,group`。初版の3列形式も読み込める |
| 音声付きバックアップ | `format: "caderno-audio-v2"`。初版の項目に `note`・`selected`・`mastery` を加える。初版の `caderno-audio-v1` も読み込める |
