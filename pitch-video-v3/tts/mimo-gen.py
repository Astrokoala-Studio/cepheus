import argparse
import base64
import json
import os
import urllib.request
import wave
from tempfile import NamedTemporaryFile
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "assets" / "voice"

STYLE = (
    "你是一个对自己的产品非常有信心的销售，也是资深创始人。"
    "不是喊麦，不是纪录片旁白，而是一个人在白板前把一件他真正相信的事讲清楚。"
    "笃定、干脆、有画面感，语速正常偏快，重音落在关键词，句尾落地，偶尔停顿。"
)

SCENES = ("s1", "s2", "s2b", "s3", "s4", "s5", "s6", "s7", "s8", "s10")


def spoken_text(text):
    # Keep the original spellings in subtitles while guiding the Mandarin voice.
    return (text.replace("Cepheus", "西菲厄斯")
                .replace("HTML", "H T M L")
                .replace("PR", "P R")
                .replace(" MD ", " M D ")
                .replace(".cepv", "视图模型文件")
                .replace("Codecks", "扣德克斯"))


def synthesize(text, path, key):
    body = {
        "model": "mimo-v2.5-tts",
        "messages": [
            {"role": "user", "content": STYLE},
            {"role": "assistant", "content": spoken_text(text)},
        ],
        "audio": {"format": "wav", "voice": "白桦"},
    }
    req = urllib.request.Request(
        "https://api.xiaomimimo.com/v1/chat/completions",
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={"api-key": key, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=300) as response:
        payload = json.load(response)
    audio = base64.b64decode(payload["choices"][0]["message"]["audio"]["data"])
    with open(path, "wb") as handle:
        handle.write(audio)
    with wave.open(str(path)) as wav:
        return wav.getnframes() / wav.getframerate()


def main():
    parser = argparse.ArgumentParser(description="Generate Cepheus narration with MiMo.")
    parser.add_argument("scenes", nargs="*", help="Scene IDs to render (default: all)")
    parser.add_argument("--out-dir", type=Path, default=OUT)
    args = parser.parse_args()
    scenes = args.scenes or list(SCENES)
    for scene in scenes:
        if scene not in SCENES:
            parser.error(f"Unknown scene: {scene}")
    key = os.environ["MIMO_API_KEY"]
    args.out_dir.mkdir(parents=True, exist_ok=True)
    for scene in scenes:
        text = (OUT / f"{scene}.txt").read_text(encoding="utf-8").strip()
        wav_path = args.out_dir / f"{scene}.wav"
        with NamedTemporaryFile(dir=args.out_dir, suffix=".wav", delete=False) as temp:
            temp_path = Path(temp.name)
        try:
            duration = synthesize(text, temp_path, key)
            temp_path.replace(wav_path)
        finally:
            temp_path.unlink(missing_ok=True)
        if args.out_dir.resolve() != OUT.resolve():
            wav_path.with_suffix(".txt").write_text(text + "\n", encoding="utf-8")
        print(f"{scene}: {len(text)} chars, {duration:.2f}s", flush=True)


if __name__ == "__main__":
    main()
