# Macで音声付きファイルを作る

アプリから書き出したCSVを使います。列は `portuguese,japanese,group` の順です。

## Caderno Audioで音声を作る

[Mac版Caderno Audio](https://github.com/amorHisae/caderno-de-expressoes/releases/tag/caderno-audio-macos-v1.0.0)を展開して開きます。対応はmacOS 12以降のAppleシリコン・Intel Macです。前回使ったGoogle Cloud CLIとPython、および同じMacでのGoogle Cloud認証を使います。

1. **CSVを選ぶ…** で、音声を作りたい表現のCSVを選びます。
2. **音声を作成** を押して保存先を確認します。既定の保存先は「ダウンロード」です。
3. **共有…** でAirDropを選ぶか、**Finderで表示** でファイルを探します。iPhone側で **音声付きファイルを読み込み** を選びます。

Googleの認証が必要な場合は **Googleにログイン…** を押します。音声生成には、画面に表示されるGoogle Cloudプロジェクトを使います。

## ターミナルでMacの標準音声を使う

1. Macで `python3` と、MP3エンコーダー `libmp3lame` を含む `ffmpeg` を使えるようにします。
2. ターミナルで `say -v '?'` を実行し、ポルトガル語（ブラジル）と日本語の音声名を確認します。
3. リポジトリのフォルダで次のコマンドを実行します。

   ```sh
   python3 tools/generate_audio_pack.py expressions.csv expressions.caderno.json --pt-voice Luciana --ja-voice Kyoko
   ```

4. 生成したJSONをAirDropや「ファイル」アプリでiPhoneに移します。復習に使うブラウザまたはホーム画面アプリを開き、**音声付きデータ → 音声付きファイルを読み込み**で選びます。

音声名はMacで利用できるものに変更できます。CSVに日本語訳が空欄の行があれば、ポルトガル語のMP3だけ生成します。生成処理はMacの中で完結します。アプリではポルトガル語・日本語訳・グループがすべて同じ表現に音声を紐付け、未添付の音声だけ追加します。

公開ページの「朝の支度」サンプルは、取り込み確認用にLinuxで作成した仮音声です。ブラジルポルトガル語は[PiperのFaber](https://huggingface.co/rhasspy/piper-voices/tree/main/pt/pt_BR/faber/medium)、日本語は[Open JTalk](https://open-jtalk.sourceforge.net/)を使用しました。

## GoogleのLedaとLaomedeiaで比較する

[Google Cloud CLI](https://cloud.google.com/sdk/docs/install)をMacで使います。請求先を紐付け、Cloud Text-to-Speech APIを有効にしたプロジェクトと、そのプロジェクトを利用できるGoogleアカウントが必要です。試す前に[料金と無料枠](https://cloud.google.com/text-to-speech/pricing?hl=ja)を確認してください。

1. Macで `gcloud auth application-default login` を実行してログインします。
2. リポジトリのフォルダで、`YOUR_PROJECT_ID` をプロジェクトIDに置き換えて実行します。

   ```sh
   python3 tools/generate_audio_pack.py tools/morning-google.csv morning-google.caderno.json --google-project YOUR_PROJECT_ID
   ```

指定した3件の日葡テキストをGoogle Cloudに送り、6本のMP3を1つのJSONにまとめます。ポルトガル語は `pt-BR-Chirp3-HD-Laomedeia`、日本語は `ja-JP-Chirp3-HD-Leda` を使います。認証情報はMac側に残ります。

JSONをiPhoneで取り込むと、**朝の支度（Google）** が追加されます。元の **朝の支度** と交互に選ぶと、同じ文で聞き比べできます。
