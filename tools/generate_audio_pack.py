#!/usr/bin/env python3
"""Generate a Caderno audio pack on macOS using local system voices."""

import argparse
import base64
import csv
import json
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory


COLUMNS = ["portuguese", "japanese", "group"]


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


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--pt-voice", default="Luciana")
    parser.add_argument("--ja-voice", default="Kyoko")
    args = parser.parse_args()
    try:
        for command in ("say", "ffmpeg"):
            if not shutil.which(command):
                raise ValueError(f"Required command not found: {command}")
        if args.output.exists():
            raise ValueError(f"Output already exists: {args.output}")
        entries = read_entries(args.csv)
        with TemporaryDirectory(prefix="caderno-") as temporary:
            for entry in entries:
                entry["ptMp3"] = encode_voice(entry["portuguese"], args.pt_voice, Path(temporary))
                if entry["japanese"]:
                    entry["jaMp3"] = encode_voice(entry["japanese"], args.ja_voice, Path(temporary))
        pack = json.dumps({"format": "caderno-audio-v1", "entries": entries}, ensure_ascii=False)
        with args.output.open("x", encoding="utf-8") as stream:
            stream.write(pack + "\n")
    except (OSError, ValueError, csv.Error, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Pack created: {args.output} ({len(entries)} expressions)")


if __name__ == "__main__":
    main()
