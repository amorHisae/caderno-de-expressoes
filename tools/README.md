# Macで音声付きファイルを作る

アプリから書き出したCSVを使います。列は `portuguese,japanese,group` の順です。

1. Macで `python3` と、MP3エンコーダー `libmp3lame` を含む `ffmpeg` を使えるようにします。
2. ターミナルで `say -v '?'` を実行し、ポルトガル語（ブラジル）と日本語の音声名を確認します。
3. リポジトリのフォルダで次のコマンドを実行します。

   ```sh
   python3 tools/generate_audio_pack.py expressions.csv expressions.caderno.json --pt-voice Luciana --ja-voice Kyoko
   ```

4. 生成したJSONをAirDropや「ファイル」アプリでiPhoneに移します。復習に使うブラウザまたはホーム画面アプリを開き、**音声付きデータ → 音声付きファイルを読み込み**で選びます。

音声名はMacで利用できるものに変更できます。CSVに日本語訳が空欄の行があれば、ポルトガル語のMP3だけ生成します。生成処理はMacの中で完結します。アプリではポルトガル語・日本語訳・グループがすべて同じ表現に音声を紐付け、未添付の音声だけ追加します。

公開ページの「朝の支度」サンプルは、取り込み確認用にLinuxで作成した仮音声です。ブラジルポルトガル語は[PiperのFaber](https://huggingface.co/rhasspy/piper-voices/tree/main/pt/pt_BR/faber/medium)、日本語は[Open JTalk](https://open-jtalk.sourceforge.net/)を使用しました。
