"""Fit the supplied Vibe arrangement to the film and duck it from the actual dialogue."""
import argparse
from functools import lru_cache
from html.parser import HTMLParser
from pathlib import Path
import subprocess
import tempfile

import numpy as np
from scipy.ndimage import maximum_filter1d

ROOT = Path(__file__).resolve().parents[2]
RATE = 48000
HOP = 2400


class Timeline(HTMLParser):
    def __init__(self, source):
        super().__init__()
        self.clips = []
        self.duration = 0.0
        self.feed(source)

    def handle_starttag(self, tag, attrs):
        data = dict(attrs)
        if data.get("data-composition-id") == "main":
            self.duration = float(data["data-duration"])
        if tag == "audio":
            self.clips.append(data)


@lru_cache(maxsize=24)
def decode(path, audio_filter=None):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-i", str(path)]
    if audio_filter:
        cmd.extend(["-af", audio_filter])
    cmd.extend(["-vn", "-ar", str(RATE), "-ac", "2", "-f", "f32le", "-"])
    return np.frombuffer(subprocess.check_output(cmd), dtype="<f4").reshape(-1, 2)


def write_audio(path, samples, options):
    cmd = ["ffmpeg", "-nostdin", "-v", "error", "-y", "-f", "f32le",
           "-ar", str(RATE), "-ac", "2", "-i", "-", *options, str(path)]
    subprocess.run(cmd, input=samples.astype("<f4", copy=False).tobytes(), check=True)


def collect(clips, samples):
    result = np.zeros((samples, 2), dtype=np.float32)
    for clip in clips:
        audio = decode(ROOT / clip["src"])
        start = round(float(clip["data-start"]) * RATE)
        end = min(len(audio), round(float(clip["data-duration"]) * RATE), samples - start)
        result[start:start + end] += audio[:end] * float(clip.get("data-volume", 1))
    return result


def repeat_phrase(samples, first_second, interval, half_fade):
    first = round(first_second * RATE)
    repeat = round(interval * RATE)
    join = first + repeat
    half = round(half_fade * RATE)
    if first < half or join + half > len(samples):
        raise ValueError("The supplied recording does not cover this arrangement.")
    phase = (np.arange(2 * half, dtype=np.float32) / (2 * half))[:, None]
    outgoing = np.cos(np.pi * phase / 2) ** 2
    overlap = (samples[join - half:join + half] * outgoing +
               samples[first - half:first + half] * (1 - outgoing))
    return np.concatenate((samples[:join - half], overlap, samples[first + half:]))


def fit_music(path, length):
    original = decode(path, "highpass=f=48,equalizer=f=2100:t=o:w=1.55:g=-3")
    # A 68-bar return between matching passages provides the basic long arrangement.
    bed = repeat_phrase(original, 19.1964, 144.6912, 1.064)
    if length > len(bed):
        # The upstream review scene uses another eight bars of the same groove.
        bed = repeat_phrase(bed, 57.4993, 17.0169161, .532)
    if length > len(bed):
        # Repeat four bars during the ViewModel demonstration, leaving the earlier cues in place.
        bed = repeat_phrase(bed, 253.241248, 8.508458, .45)
    if length > len(bed):
        raise ValueError("The film is longer than the arranged score.")
    return bed[:length]


def apply_duck(bed, voice):
    # A short look-ahead catches syllable onsets. A slower release lets the music
    # breathe in the gaps without following every consonant.
    padded = np.pad(voice, ((0, (-len(voice)) % HOP), (0, 0)))
    frames = padded.reshape(-1, HOP, 2)
    rms = np.sqrt(np.mean(frames ** 2, axis=(1, 2)))
    db = 20 * np.log10(np.maximum(rms, 1e-6))
    activity = maximum_filter1d(np.clip((db + 52) / 18, 0, 1), size=19, mode="nearest")
    state = 0.0
    gains = []
    for target in activity:
        rate = .72 if target > state else .055
        state += rate * (target - state)
        gains.append(10 ** ((-22.0 - 10.0 * state) / 20))
    # Interpolate gain between analysis windows for sample-continuous fades.
    positions = (np.arange(len(gains)) + .5) * HOP
    for start in range(0, len(bed), RATE):
        end = min(start + RATE, len(bed))
        gain = np.interp(np.arange(start, end), positions, gains).astype(np.float32)
        bed[start:end] *= gain[:, None]
    intro, outro = min(len(bed), round(.39 * RATE)), min(len(bed), round(3.4 * RATE))
    bed[:intro] *= np.linspace(0, 1, intro)[:, None]
    bed[-outro:] *= np.linspace(1, 0, outro)[:, None]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("recording", type=Path)
    parser.add_argument("--stems", type=Path, help="Write lossless review stems and the print mix.")
    args = parser.parse_args()
    timeline = Timeline((ROOT / "index.html").read_text())
    total = round(timeline.duration * RATE)
    voice = collect((c for c in timeline.clips if c["id"].startswith("voice-")), total)
    bed = fit_music(args.recording, total)
    apply_duck(bed, voice)
    output = ROOT / "assets/bgm-v3.mp3"
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".mp3", delete=False) as f:
        temp = Path(f.name)
    try:
        write_audio(temp, bed, ["-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", "224k"])
        temp.chmod(output.stat().st_mode & 0o777 if output.exists() else 0o644)
        temp.replace(output)
    finally:
        temp.unlink(missing_ok=True)
    if args.stems:
        args.stems.mkdir(parents=True, exist_ok=True)
        effects = collect((c for c in timeline.clips if not c["id"].startswith("voice-")
                           and c["id"] != "music"), total)
        encoded_bed = decode(output)[:total]
        if len(encoded_bed) != total:
            raise ValueError("The delivered bed has a different length from the timeline.")
        pcm = ["-c:a", "pcm_s24le"]
        write_audio(args.stems / "music.wav", encoded_bed, pcm)
        write_audio(args.stems / "voice.wav", voice, pcm)
        write_audio(args.stems / "mix.wav", voice + encoded_bed + effects, pcm)


if __name__ == "__main__":
    main()
