#!/usr/bin/env python3
"""Generate a Caderno audio pack using macOS system voices or Google Cloud voices."""

import argparse
import base64
import csv
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen


COLUMNS = ["portuguese", "japanese", "group"]

GOOGLE_VOICES = {
    "pt-BR": "pt-BR-Chirp3-HD-Laomedeia",
    "ja-JP": "ja-JP-Chirp3-HD-Leda",
}


def read_entries(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        if next(reader, None) != COLUMNS:
            raise ValueError("CSV header must be portuguese,japanese,group")
        entries = []
        for row in reader:
            if not row or (len(row) == 1 and not row[0].strip()):
                continue
            if len(row) != len(COLUMNS) or not row[0].strip():
                raise ValueError(f"Invalid CSV row ending on line {reader.line_num}")
            entries.append(dict(zip(COLUMNS, (value.strip() for value in row))))
        if not entries:
            raise ValueError("The CSV contains no expressions")
        return entries


def encode_voice(text, voice, directory):
    source = directory / "phrase.txt"
    spoken = directory / "phrase.aiff"
    mp3 = directory / "phrase.mp3"
    source.write_text(text, encoding="utf-8")
    subprocess.run(
        ["say", "-v", voice, "-f", str(source), "-o", str(spoken)],
        check=True,
    )
    subprocess.run(
        ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(spoken),
         "-ac", "1", "-ar", "24000", "-c:a", "libmp3lame", "-b:a", "64k", str(mp3)],
        check=True,
    )
    return base64.b64encode(mp3.read_bytes()).decode("ascii")


def google_encoder(project, pt_voice, ja_voice):
    token = subprocess.run(
        ["gcloud", "auth", "application-default", "print-access-token"],
        check=True, capture_output=True, text=True,
    ).stdout.strip()
    if not token:
        raise ValueError("No Google Cloud access token. Run gcloud auth application-default login.")
    voices = {"pt-BR": pt_voice or GOOGLE_VOICES["pt-BR"], "ja-JP": ja_voice or GOOGLE_VOICES["ja-JP"]}
    for locale, voice in voices.items():
        if not voice.startswith(locale + "-"):
            raise ValueError(f"Expected a {locale} Google voice name, got {voice}")

    def encode(text, locale):
        body = {
            "input": {"text": text},
            "voice": {"languageCode": locale, "name": voices[locale]},
            "audioConfig": {"audioEncoding": "MP3"},
        }
        request = Request(
            "https://texttospeech.googleapis.com/v1/text:synthesize",
            data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
            headers={
                "Authorization": "Bearer " + token,
                "Content-Type": "application/json",
                "X-Goog-User-Project": project,
            },
        )
        try:
            with urlopen(request, timeout=30) as response:
                content = json.load(response).get("audioContent")
        except HTTPError as error:
            detail = json.load(error).get("error", {}).get("message") if error.headers.get_content_type() == "application/json" else None
            raise ValueError(f"Google Text-to-Speech HTTP {error.code}: {detail or error.reason}") from error
        if not isinstance(content, str) or not base64.b64decode(content, validate=True):
            raise ValueError("Google Text-to-Speech returned no MP3 audio.")
        return content

    return encode


def fill_audio(entries, encode):
    for entry in entries:
        entry["ptMp3"] = encode(entry["portuguese"], "pt-BR")
        if entry["japanese"]:
            entry["jaMp3"] = encode(entry["japanese"], "ja-JP")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--google-project", help="Use Google Text-to-Speech with this billing-enabled project")
    parser.add_argument("--pt-voice")
    parser.add_argument("--ja-voice")
    args = parser.parse_args()
    try:
        if args.output.exists():
            raise ValueError(f"Output already exists: {args.output}")
        entries = read_entries(args.csv)
        required = ("gcloud",) if args.google_project else ("say", "ffmpeg")
        for command in required:
            if not shutil.which(command):
                raise ValueError(f"Required command not found: {command}")
        if args.google_project:
            fill_audio(entries, google_encoder(args.google_project, args.pt_voice, args.ja_voice))
        else:
            voices = {"pt-BR": args.pt_voice or "Luciana", "ja-JP": args.ja_voice or "Kyoko"}
            with TemporaryDirectory(prefix="caderno-") as temporary:
                fill_audio(entries, lambda text, locale: encode_voice(text, voices[locale], Path(temporary)))
        pack = json.dumps({"format": "caderno-audio-v1", "entries": entries}, ensure_ascii=False)
        with args.output.open("x", encoding="utf-8") as stream:
            stream.write(pack + "\n")
    except subprocess.CalledProcessError as error:
        if error.cmd[0] == "gcloud":
            parser.exit(1, "Google Cloud authentication failed. Run gcloud auth application-default login.\n")
        parser.exit(1, f"{error}\n")
    except (OSError, ValueError, csv.Error) as error:
        parser.exit(1, f"{error}\n")
    print(f"Pack created: {args.output} ({len(entries)} expressions)")


if __name__ == "__main__":
    main()
