"""Bake the three studio shots to WebM. Run npm ci in this directory first."""
import argparse
import base64
import shutil
import subprocess
import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright

STAGE = Path(__file__).resolve().parent
ASSETS = STAGE.parents[1] / "assets" / "film"
SHOTS = ("wager", "reject", "accept")
SHOT_SECONDS = 9


def record(page, url, shot, target):
    page.goto(f"{url}/stage.html?mode={shot}")
    page.wait_for_function("window.ready === true")
    fps = 30 if shot == "wager" else 24
    quality = "18" if shot == "wager" else "23"
    command = [
        "ffmpeg", "-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", str(fps),
        "-i", "-", "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", quality,
        "-row-mt", "1", "-cpu-used", "5", "-pix_fmt", "yuv420p", str(target),
    ]
    with subprocess.Popen(command, stdin=subprocess.PIPE) as encoder:
        try:
            for frame in range(SHOT_SECONDS * fps):
                image = page.evaluate("time => window.drawFrame(time)", frame / fps)
                encoder.stdin.write(base64.b64decode(image))
        finally:
            encoder.stdin.close()
        if encoder.wait():
            raise RuntimeError(f"FFmpeg failed to encode {shot}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("shots", nargs="*", help="wager, reject, accept (default: all)")
    parser.add_argument("--chromium", default=shutil.which("chromium"))
    parser.add_argument("--out-dir", type=Path, default=ASSETS)
    args = parser.parse_args()
    shots = args.shots or SHOTS
    if any(shot not in SHOTS for shot in shots):
        parser.error("Unknown shot")
    if not (STAGE / "node_modules" / "three").is_dir():
        parser.error("Run npm ci in the stage directory before recording.")
    args.out_dir.mkdir(exist_ok=True, parents=True)
    handler = partial(SimpleHTTPRequestHandler, directory=STAGE)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server, sync_playwright() as driver:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{server.server_port}"
        try:
            for shot in shots:
                angle = "swiftshader" if shot == "wager" else "gl"
                browser_args = ["--use-gl=angle", f"--use-angle={angle}", "--enable-webgl"]
                if shot == "wager":
                    browser_args.append("--enable-unsafe-swiftshader")
                with driver.chromium.launch(executable_path=args.chromium, args=browser_args) as browser:
                    page = browser.new_page(viewport={"width": 1920 if shot == "wager" else 1440,
                                                       "height": 1080 if shot == "wager" else 810})
                    with tempfile.TemporaryDirectory(dir=args.out_dir) as work:
                        output = Path(work) / f"{shot}.webm"
                        record(page, url, shot, output)
                        poster_name = "wager-hold" if shot == "wager" else f"{shot}-entry"
                        poster = Path(work) / f"{poster_name}.webp"
                        still_at = "8.75" if shot == "wager" else "0.75"
                        subprocess.run([
                            "ffmpeg", "-nostdin", "-y", "-v", "error", "-ss", still_at,
                            "-i", str(output), "-frames:v", "1", "-c:v", "libwebp",
                            "-quality", "91", str(poster),
                        ], check=True)
                        output.replace(args.out_dir / output.name)
                        poster.replace(args.out_dir / poster.name)
        finally:
            server.shutdown()


if __name__ == "__main__":
    main()
