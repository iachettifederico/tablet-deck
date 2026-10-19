"""Generate dependency-free PNG launcher artwork matching public/icon.svg."""
from pathlib import Path
import math
import struct
import zlib

ROOT = Path(__file__).resolve().parents[1] / "public"


def rounded(x, y, left, top, width, height, radius):
    dx = max(left + radius - x, 0, x - (left + width - radius))
    dy = max(top + radius - y, 0, y - (top + height - radius))
    return math.hypot(dx, dy) <= radius


def polygon(x, y, points):
    inside = False
    previous = points[-1]
    for current in points:
        ax, ay = previous
        bx, by = current
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
        previous = current
    return inside


def color_at(x, y):
    if not rounded(x, y, 0, 0, 512, 512, 112):
        return (0, 0, 0, 0)
    shade = max(0, min(1, (x + y) / 1024))
    color = tuple(int(a * (1 - shade) + b * shade) for a, b in zip((38, 62, 64), (16, 23, 25)))
    if rounded(x, y, 33, 33, 446, 446, 84) and not rounded(x, y, 36, 36, 440, 440, 81):
        color = (55, 85, 78)
    for row in range(3):
        for col in range(3):
            left, top = 82 + col * 125, 92 + row * 125
            active = row == 0 and col == 2
            if active:
                top -= 14
            if rounded(x, y, left, top, 98, 98, 23):
                border = not rounded(x, y, left + 2, top + 2, 94, 94, 21)
                if active:
                    color = (255, 229, 175) if border else (250, int(211 - (y - top) * .37), 132)
                else:
                    color = (106, 156, 142) if border else (int(66 - (y - top) * .2), int(100 - (y - top) * .25), int(95 - (y - top) * .2))
                    if left + 34 <= x <= left + 64 and top + 79 <= y <= top + 85:
                        color = (112, 231, 198)
    if polygon(x, y, [(388, 96), (358, 131), (380, 131), (372, 157), (404, 119), (381, 119)]):
        color = (73, 58, 41)
    return (*color, 255)


def chunk(kind, data):
    return struct.pack('!I', len(data)) + kind + data + struct.pack('!I', zlib.crc32(kind + data))


for size in (192, 512):
    raw = bytearray()
    for y in range(size):
        raw.append(0)
        for x in range(size):
            raw.extend(color_at((x + .5) * 512 / size, (y + .5) * 512 / size))
    header = struct.pack('!2I5B', size, size, 8, 6, 0, 0, 0)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', header) + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b'')
    (ROOT / f'icon-{size}.png').write_bytes(png)
    print(f'Generated public/icon-{size}.png')
