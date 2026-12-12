#!/usr/bin/env python3
"""Render an asciinema v2 cast to mp4 with a terminal look.

The cast records real run events; this re-times them so a human can read the
output (typing 6ms/char, 45ms/line) instead of watching a 3-second blur.

  python3 ai-docs/render-cast.py ai-docs/evidence/session.cast ai-docs/evidence/session.mp4
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 1280, 800
FPS = 25
MARGIN = 28
HEADER = 46
FOOTER = 30
LINE_H = 22
FONT_SIZE = 15
BG = (11, 13, 16)
BAR = (20, 24, 29)
INK = (201, 212, 223)
DIM = (139, 151, 164)
ACCENT = (122, 208, 162)
WARN = (224, 176, 96)

MONO = "/System/Library/Fonts/Menlo.ttc"
CJK = "/Library/Fonts/Arial Unicode.ttf"


def load(path, size):
    return ImageFont.truetype(path, size)


def advance(font):
    return font.getlength("M")


def wrap(text, cols):
    if not text:
        return [""]
    out = []
    while len(text) > cols:
        out.append(text[:cols])
        text = text[cols:]
    out.append(text)
    return out


def build_timeline(events):
    timeline = []
    t = 0.0
    for _, _, text in events:
        for raw in text.replace("\r", "").split("\n"):
            if raw.startswith("$ "):
                t += 0.25
                timeline.append((t, "prompt", ""))
                for ch in raw[2:]:
                    timeline.append((t, "char", ch))
                    t += 0.006
                timeline.append((t, "commit", ""))
                t += 0.18
            elif raw == "":
                timeline.append((t, "blank", ""))
                t += 0.02
            else:
                for piece in wrap(raw, 132):
                    timeline.append((t, "line", piece))
                    t += 0.045
        t += 0.25
    return timeline


def main(cast_path, out_path):
    lines = Path(cast_path).read_text().splitlines()
    header = json.loads(lines[0])
    events = [json.loads(line) for line in lines[1:]]
    timeline = build_timeline(events)

    mono = load(MONO, FONT_SIZE)
    cjk = load(CJK, FONT_SIZE)
    small = load(MONO, 12)
    cols = int((W - 2 * MARGIN) / advance(mono))
    capacity = (H - HEADER - FOOTER - 2 * MARGIN) // LINE_H

    duration = timeline[-1][0] + 1.8
    frames = int(duration * FPS)
    proc = subprocess.Popen(
        ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
         "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
         "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p",
         "-movflags", "+faststart", str(out_path)],
        stdin=subprocess.PIPE,
    )

    index = 0
    printed = []
    typing = ""
    poster_at = 0.55 * duration
    poster_saved = False

    for frame in range(frames):
        now = frame / FPS
        while index < len(timeline) and timeline[index][0] <= now:
            _, kind, payload = timeline[index]
            if kind == "prompt":
                typing = "$ "
            elif kind == "char":
                typing += payload
            elif kind == "commit":
                printed.extend(wrap(typing, cols))
                typing = ""
            elif kind == "blank":
                printed.append("")
            else:
                printed.extend(wrap(payload, cols))
            index += 1

        visible = printed[-capacity:]
        if len(printed) < capacity and typing:
            visible = printed + [typing]
        image = Image.new("RGB", (W, H), BG)
        draw = ImageDraw.Draw(image)
        draw.rectangle([0, 0, W, HEADER], fill=BAR)
        draw.text((MARGIN, 15), "plan-s  ·  ai-docs evidence run", font=small, fill=INK)
        label = "asciinema cast · re-timed for reading"
        draw.text((W - MARGIN - small.getlength(label), 15), label, font=small, fill=DIM)
        draw.line([0, HEADER, W, HEADER], fill=(38, 45, 53))

        y = HEADER + MARGIN
        for row in visible:
            if row.startswith("$ "):
                draw.text((MARGIN, y), "$ ", font=mono, fill=ACCENT)
                draw.text((MARGIN + advance(mono) * 2, y), row[2:], font=mono, fill=INK)
            elif row.startswith("ok "):
                draw.text((MARGIN, y), "ok", font=mono, fill=ACCENT)
                draw.text((MARGIN + advance(mono) * 2, y), row[2:], font=mono, fill=INK)
            elif row.startswith("FAIL"):
                draw.text((MARGIN, y), row, font=mono, fill=(224, 122, 122))
            elif "baseline=" in row:
                draw.text((MARGIN, y), row, font=mono, fill=INK)
            elif row.startswith("        "):
                draw.text((MARGIN + advance(mono) * 8, y), row.strip(), font=mono, fill=DIM)
            else:
                font = cjk if any(ord(ch) > 127 for ch in row) else mono
                draw.text((MARGIN, y), row, font=font, fill=INK if row.startswith("ok") else DIM)
            y += LINE_H

        if index < len(timeline) and typing:
            cursor_x = MARGIN + advance(mono) * len(typing)
            cursor_y = HEADER + MARGIN + (len(visible) - 1) * LINE_H
            if int(now * 2) % 2 == 0:
                draw.rectangle([cursor_x, cursor_y + 2, cursor_x + advance(mono), cursor_y + FONT_SIZE + 5], fill=ACCENT)
        draw.line([0, H - FOOTER, W, H - FOOTER], fill=(38, 45, 53))
        draw.text((MARGIN, H - FOOTER + 8), "ai-docs/cli.ts check · probe · inventory · node --test", font=small, fill=DIM)
        draw.text((W - MARGIN - small.getlength("2560x1600 → 1280x800"), H - FOOTER + 8), f"{W}x{H}", font=small, fill=DIM)

        if not poster_saved and now >= poster_at:
            image.save(str(Path(out_path).with_name("session-poster.png")))
            poster_saved = True

        proc.stdin.write(image.tobytes())

    proc.stdin.close()
    proc.wait()
    print(f"{out_path}: {frames} frames, {duration:.1f}s, {cols} cols x {capacity} rows")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
