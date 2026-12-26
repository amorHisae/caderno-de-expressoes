# Caderno de Expressões v2 実装計画

| 項目 | 内容 |
| --- | --- |
| 版 | 草案・2026年12月26日 |
| 前提 | `docs/requirements.md`、`docs/data-design.md`（いずれも確定） |
| リポジトリ | `amorHisae/caderno-de-expressoes`（既存）。v2 は `v2/` と `supabase/` に置く |
| 公開先 | `https://amorhisae.github.io/caderno-de-expressoes/v2/` |

---

## 1. 方針

- **v1 は記念として残す。** `/app/`、`/phase01/`、`tools/`、`docs/specification-v1.md` は変更しない。ただし `v1-final` タグを付け、README に「v1 は保存版、現行は v2」と書く。
- **v2 は少しずつ動かして確かめる。** 各段階の終わりに、実際に動かして確認する。
- **最初に動かすのはMacの登録画面。** 登録 → 音声生成 → 移行ができれば、iPhone側は本物のデータで作れる。

## 2. 技術構成

| 層 | 採用 | 補足 |
| --- | --- | --- |
| 画面 | Vite + React + TypeScript | `v2/` 以下に置く。PWA（manifest と Service Worker） |
| 端末保存 | IndexedDB（`idb` ライブラリ） | 表現・音声・未送信の評価を保存する |
| バックエンド | Supabase：Postgres、Auth（マジックリンク）、Storage、Edge Functions（Deno） | リージョンは東京（ap-northeast-1） |
| 音声 | Google Cloud Text-to-Speech（既存プロジェクト） | Text-to-Speech 専用に制限したAPIキーを使う |
| テスト | Vitest（ロジック）、Playwright（画面）、iPhone実機 | |
| 公開 | GitHub Actions で v2 をビルドし、v1 の静的ファイルと一緒に Pages へ配置する | 現在の Pages は「main ブランチ直下」から配信している。これを「GitHub Actions」からの配信に切り替える |

### フォルダ構成

```
caderno-de-expressoes/
├─ app/, phase01/, tools/, index.html …  v1（そのまま残す）
├─ docs/  specification-v1.md ＋ v2 の要件・設計・計画
├─ supabase/
│   ├─ migrations/     テーブル・RLS・Storage の定義（SQL）
│   └─ functions/generate-audio/
├─ v2/
│   └─ src/
│       ├─ lib/        supabase接続、音声キー、CSV、同期、再生キュー
│       ├─ player/     再生エンジン（v1 の player.js を移植）
│       ├─ cards/      単語カード画面
│       └─ editor/     登録・編集画面
└─ .github/workflows/  pages.yml（新規）、macos-audio.yml（v1、そのまま残す）
```

## 3. 進め方

| 段階 | 作るもの | 完了の確認 |
| --- | --- | --- |
| **M0 準備** | Supabase のプロジェクト作成、Auth の設定（一般登録を閉じる、本人を招待、リダイレクトURL）、Google のAPIキー作成、GitHub アカウントの切り替え、`v1-final` タグ | 本人のメールでログインできる |
| **M1 データベース** | `supabase/migrations`：3テーブル、RLS、トリガー、Storage バケットとポリシー | 自分の行だけが読める。別の利用者の行は読めない（テストで確認） |
| **M2 音声生成** | Edge Function `generate-audio`、音声キーの計算、シークレット設定 | 1件保存すると音声ができる。同じ文章でもう一度呼んでもGoogleに送らない |
| **M3 登録・編集画面（Mac）** | ログイン、一覧、検索・絞り込み、追加・編集・削除、練習チェック、音声の状態（🇧🇷🇯🇵）、手元のMP3の添付、CSVの読み込み・書き出し | モックアップどおりに操作できる |
| **M4 移行** | 「音声付きファイルを取り込む」機能（v1 形式に対応）。取り込み後、画面から整理する（下記） | 64件、2件のノート分け、Google生成は日本語音声2件だけ |
| **M5 単語カード画面（iPhone）** | 同期、音声の端末保存、手動モード、カードの向き、De novo／Aprendi（オフライン時は貯めて後で送る）、設定シート | 機内モードでも練習でき、通信が戻ると評価が送られる |
| **M6 自動モード** | v1 の再生エンジンを移植し、カードの表示と連動させる。考える時間、Media Session | iPhone の画面ロック中も最後まで再生できる |
| **M7 仕上げ** | ホーム画面アプリ化、音声付きバックアップ（v2 形式）、README、v1 からの案内リンク | 1週間ふだんどおり使い、問題がない |

### M4 移行の具体的な手順

1. 1208 → 1209 → 1211 の順に取り込む。3項目が同じ行は自動で1件にまとめる（67行 → 65件）。
2. 登録画面で `Como você está hoje?` の「今日はどんな調子？」の行を削除する（→ 64件）。
3. 2件の日本語訳から括弧の中を削り、ノート欄に移して保存する。保存すると、日本語の文章が変わったので日本語音声だけが自動で作り直される。

手順2と3は、M3 で作る編集機能をそのまま使う。移行専用の処理は作らない。

## 4. 費用の見込み

| 項目 | 見込み |
| --- | --- |
| Supabase | 無料プラン。データは1MB程度、音声は数MB程度で、上限に遠く及ばない |
| Google TTS | 移行時は日本語2件分だけ。以後は新しく登録した文章だけを生成する（1件平均23文字程度） |
| GitHub Pages | 無料 |

※ Google の料金と無料枠は、M0 の時点で公式ページを見て確認する。

## 5. 注意点

- **iPhone での保存領域：** Safari とホーム画面アプリでは保存領域が分かれることがある。ただし v2 は本体がクラウドにあるので、どちらで開いてもログインすれば同じデータになる。端末側は再生用のキャッシュにすぎない。
- **Supabase 無料プランの一時停止：** 使わない日が続くと停止する。停止した場合も、管理画面から再開すればデータは残っている。
- **画面ロック中の再生：** v1 で実機確認した方式（1つの audio 要素、無音の間隔、Media Session）を変えずに移植する。カードの表示は、再生キューの位置に合わせて更新するだけにする。
