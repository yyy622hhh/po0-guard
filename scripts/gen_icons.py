#!/usr/bin/env python3
"""Render icons/icon.svg to crisp transparent PNGs (16/32/48/128) via Chrome + sips."""

import os
import shutil
import subprocess
import tempfile

CHROME_CANDIDATES = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Chromium.app/Contents/MacOS/Chromium",
    shutil.which("google-chrome"),
    shutil.which("chromium"),
]


def find_chrome():
    for c in CHROME_CANDIDATES:
        if c and os.path.isfile(c) and os.access(c, os.X_OK):
            return c
    return None


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icons_dir = os.path.join(root, "icons")
    svg_path = os.path.join(icons_dir, "icon.svg")
    chrome = find_chrome()
    if not chrome:
        raise SystemExit("Chrome/Chromium binary not found; cannot render SVG icon.")

    with tempfile.TemporaryDirectory() as tmp:
        html_path = os.path.join(tmp, "icon.html")
        master_png = os.path.join(tmp, "icon-512.png")
        with open(svg_path, "r", encoding="utf-8") as f:
            svg_markup = f.read()

        html = f"""<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<style>
  html, body {{
    margin: 0;
    padding: 0;
    width: 512px;
    height: 512px;
    background: transparent;
    overflow: hidden;
  }}
  svg {{
    display: block;
    width: 512px;
    height: 512px;
  }}
</style>
</head>
<body>{svg_markup}</body>
</html>
"""
        with open(html_path, "w", encoding="utf-8") as f:
            f.write(html)

        cmd = [
            chrome,
            "--headless=new",
            "--disable-gpu",
            "--no-sandbox",
            "--hide-scrollbars",
            "--force-device-scale-factor=1",
            "--default-background-color=00000000",
            "--window-size=512,512",
            f"--screenshot={master_png}",
            f"file://{html_path}",
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

        if not os.path.isfile(master_png):
            raise SystemExit("Failed to generate master 512x512 PNG.")

        for size in (128, 48, 32, 16):
            out_png = os.path.join(icons_dir, f"icon-{size}.png")
            shutil.copyfile(master_png, out_png)
            subprocess.run(
                ["sips", "-z", str(size), str(size), out_png],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            print(f"Generated {out_png} ({os.path.getsize(out_png)} bytes)")


if __name__ == "__main__":
    main()
