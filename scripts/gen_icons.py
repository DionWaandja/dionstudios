#!/usr/bin/env python3
"""Generates the DionStudios app icons (PNG) with no image library.

Gold "D" monogram with a gold ring on the dark DionStudios background.
"""
import math
import os
import struct
import sys
import zlib

GOLD = (240, 181, 82)
GOLD_LIGHT = (255, 212, 138)
BG = (11, 10, 9)


def rounded_rect_sdf(x, y, half, radius):
    qx = abs(x) - half + radius
    qy = abs(y) - half + radius
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - radius


def glyph_alpha(u, v, scale):
    """Alpha of the gold D mark at unit coordinates u,v in [-0.5, 0.5], scale shrinks the art."""
    u = u / scale
    v = v / scale
    # ring
    r = math.hypot(u, v)
    ring = 1.0 - abs(r - 0.365) / 0.017
    ring = max(0.0, min(1.0, ring))
    # gap marks on the ring at N, S, E, W
    for (gx, gy) in ((0.0, 1.0), (0.0, -1.0), (1.0, 0.0), (-1.0, 0.0)):
        dx, dy = u - gx * 0.365, v - gy * 0.365
        along = dx * gx + dy * gy
        across = abs(dx * -gy + dy * gx)
        if -0.02 < along < 0.055 and across < 0.016:
            ring *= 0.0
    # stem
    stem = 1.0 if (-0.20 < u < -0.125 and -0.19 < v < 0.19) else 0.0
    # bowl: outer ellipse minus inner ellipse, right of the stem
    def ell(cx, rx, ry):
        return ((u - cx) / rx) ** 2 + (v / ry) ** 2
    outer = ell(-0.08, 0.27, 0.19) <= 1.0 and u >= -0.16
    inner = ell(-0.08, 0.185, 0.112) <= 1.0 and u >= -0.16
    bowl = 1.0 if (outer and not inner) else 0.0
    a = max(ring, stem, bowl)
    return a


def render(size, maskable):
    rows = []
    ss = 3
    half = 0.5
    radius = 0.0 if maskable else 0.225
    art = 0.8 if maskable else 0.92
    for py in range(size):
        row = bytearray()
        for px in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    u = (px + (sx + 0.5) / ss) / size - 0.5
                    v = (py + (sy + 0.5) / ss) / size - 0.5
                    inside = 1.0 if maskable else max(0.0, min(1.0, 0.5 - rounded_rect_sdf(u, v, half, radius) * size))
                    ga = glyph_alpha(u, v, art)
                    # soft gold light: lighter towards the top-left
                    t = max(0.0, min(1.0, 0.5 - (u + v) * 0.8))
                    gr = GOLD[0] + (GOLD_LIGHT[0] - GOLD[0]) * t
                    gg = GOLD[1] + (GOLD_LIGHT[1] - GOLD[1]) * t
                    gb = GOLD[2] + (GOLD_LIGHT[2] - GOLD[2]) * t
                    r_acc += (BG[0] * (1.0 - ga) + gr * ga) * inside
                    g_acc += (BG[1] * (1.0 - ga) + gg * ga) * inside
                    b_acc += (BG[2] * (1.0 - ga) + gb * ga) * inside
                    a_acc += inside
            n = ss * ss
            a = a_acc / n
            if a <= 0.001:
                row += bytes((0, 0, 0, 0))
            else:
                row += bytes((
                    int(max(0, min(255, r_acc / a_acc))),
                    int(max(0, min(255, g_acc / a_acc))),
                    int(max(0, min(255, b_acc / a_acc))),
                    int(max(0, min(255, a * 255))),
                ))
        rows.append(bytes(row))
    return rows


def write_png(path, size, rows):
    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = b''.join(b'\x00' + r for r in rows)
    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', size, size, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    icons = os.path.join(root, 'public', 'icons')
    os.makedirs(icons, exist_ok=True)
    # Render the master art once at 512 and downsample for smaller sizes.
    master = render(512, False)
    master_rows = [bytes(r) for r in master]
    write_png(os.path.join(icons, 'icon-512.png'), 512, master_rows)
    write_png(os.path.join(icons, 'icon-maskable-512.png'), 512, render(512, True))

    def down(src, size, out):
        factor = 512 // size
        rows = []
        for y in range(size):
            row = bytearray()
            for x in range(size):
                r = g = b = a = 0
                for dy in range(factor):
                    s = src[y * factor + dy]
                    for dx in range(factor):
                        i = (x * factor + dx) * 4
                        r += s[i]; g += s[i + 1]; b += s[i + 2]; a += s[i + 3]
                n = factor * factor
                if a == 0:
                    row += bytes((0, 0, 0, 0))
                else:
                    row += bytes((r // n, g // n, b // n, a // n))
            rows.append(bytes(row))
        write_png(out, size, rows)

    down(master_rows, 192, os.path.join(icons, 'icon-192.png'))
    for density, size in (('mdpi', 48), ('hdpi', 72), ('xhdpi', 96), ('xxhdpi', 144), ('xxxhdpi', 192)):
        d = os.path.join(root, 'android', 'res', f'mipmap-{density}')
        os.makedirs(d, exist_ok=True)
        down(master_rows, size, os.path.join(d, 'ic_launcher.png'))
    print('icons written')


if __name__ == '__main__':
    main()
