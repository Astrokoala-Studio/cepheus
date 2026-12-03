"""Build six transparent 24-cel character atlases from their key poses."""
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT.parents[1] / "assets" / "film"
# Head center, eye centers and radii, mouse wrist, and the size of the nod.
POSES = {
    "read": ((174, 125), [(139, 165, 8), (177, 160, 13)], (72, 427), .50),
    "tired": ((186, 117), [(151, 134, 10), (188, 121, 13)], (62, 427), 1.10),
    "press": ((159, 125), [(142, 165, 8), (181, 155, 13)], (92, 429), .72),
    "shock": ((281, 125), [(250, 121, 10), (289, 113, 15)], (128, 335), 1.20),
    "point": ((209, 135), [(167, 166, 8), (207, 151, 13)], (83, 276), .80),
    "relief": ((225, 125), [(187, 142, 10), (226, 121, 14)], (75, 481), .75),
}


def bake(name, head, eyes, wrist, amplitude):
    source = np.asarray(Image.open(ROOT / "poses" / f"{name}.webp").convert("RGBA")).astype(np.float32) / 255
    height, width = source.shape[:2]
    y, x = np.mgrid[:height, :width].astype(np.float32)
    source[:, :, :3] *= source[:, :, 3:4]

    def influence(cx, cy, rx, ry):
        return np.exp(-((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2)

    face = influence(*head, 167, 189)
    shoulder = influence(290, 306, 190, 123)
    hand = influence(*wrist, 80, 58)
    atlas = Image.new("RGBA", (width * 6, height * 4))
    for index in range(24):
        phase = math.tau * index / 24
        breath = math.sin(phase)
        nod = breath * amplitude
        finger = math.sin(phase * 2)
        dx = face * (nod * 2.7 + (y - head[1]) * .017 * nod) + shoulder * breath * .9 + hand * finger * 2.8
        dy = face * (-nod * 3.8 - (x - head[0]) * .022 * nod) + shoulder * breath * 2.4 + hand * finger * 3.2
        blink = {14: .30, 15: .88, 16: .62, 17: .12}.get(index, 0) if name != "shock" else 0
        for ex, ey, radius in eyes:
            dx += influence(ex, ey, radius, 4.5) * math.sin(phase * 2 + .25) * 1.2
            dy -= blink * (y - ey) * 3.6 * influence(ex, ey, radius + 1, 8.5)
        frame = cv2.remap(source, x - dx, y - dy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT)
        # Reverse premultiplication only after resampling to avoid dark outlines.
        alpha = np.clip(frame[:, :, 3:4], 0, 1)
        rgb = np.clip(frame[:, :, :3] / np.maximum(alpha, 1e-5), 0, 1)
        cell = Image.fromarray(np.uint8(np.concatenate((rgb, alpha), axis=2) * 255 + .5))
        atlas.paste(cell, (index % 6 * width, index // 6 * height))
    atlas.save(ASSETS / f"{name}-cels.webp", quality=91, method=3)


if __name__ == "__main__":
    for pose, settings in POSES.items():
        bake(pose, *settings)
