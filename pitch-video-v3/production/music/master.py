"""Master the Mandarin soundtrack from the audio clips in the HyperFrames timeline."""
import argparse
import json
from pathlib import Path
import subprocess
import tempfile

from score import RATE, ROOT, Timeline, collect, write_audio


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="Destination AAC master (.m4a)")
    output = parser.parse_args().output
    output.parent.mkdir(parents=True, exist_ok=True)

    timeline = Timeline((ROOT / "index.html").read_text())
    length = round(timeline.duration * RATE)
    mix = collect((c for c in timeline.clips if c["id"].startswith("voice-")), length)
    mix += collect((c for c in timeline.clips if c["id"] == "music"), length)
    mix += collect((c for c in timeline.clips
                    if not c["id"].startswith("voice-") and c["id"] != "music"), length)

    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        pcm = Path(temp) / "mix.wav"
        encoded = Path(temp) / "master.m4a"
        write_audio(pcm, mix, ["-c:a", "pcm_s24le"])
        command = ["ffmpeg", "-nostdin", "-hide_banner", "-i", str(pcm)]
        target = "loudnorm=I=-16:TP=-1.9:LRA=8"
        measured = subprocess.run(
            [*command, "-af", target + ":print_format=json", "-f", "null", "-"],
            stderr=subprocess.PIPE, text=True, check=True,
        )
        stats, _ = json.JSONDecoder().raw_decode(measured.stderr[measured.stderr.rindex("{"):])
        options = {
            "measured_I": stats["input_i"], "measured_TP": stats["input_tp"],
            "measured_LRA": stats["input_lra"], "measured_thresh": stats["input_thresh"],
            "offset": stats["target_offset"],
        }
        filter_args = target + ":" + ":".join(f"{key}={value}" for key, value in options.items())
        subprocess.run(
            [*command, "-loglevel", "error", "-af", filter_args, "-ar", str(RATE),
             "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", str(encoded)],
            check=True,
        )
        encoded.replace(output)


if __name__ == "__main__":
    main()
