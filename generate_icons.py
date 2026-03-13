#!/usr/bin/env python3
"""
generate_icons.py
Generates the three PNG icons required by the Chrome extension.
No third-party libraries needed — uses only Python stdlib (struct, zlib).

Usage:
    python3 generate_icons.py
"""

import os
import struct
import zlib

# Icon color palette
BG_COLOR  = (26,  26,  46)   # dark navy  (#1a1a2e)
FG_COLOR  = (124, 92, 191)   # purple     (#7c5cbf)
LK_COLOR  = (200, 180, 248)  # light lilac (#c8b4f8)


def make_png(width: int, height: int, pixels) -> bytes:
    """
    Build a minimal valid PNG from a list of (R,G,B) tuples.
    pixels must have exactly width*height entries, row-major.
    """
    def chunk(ctype: bytes, data: bytes) -> bytes:
        c = ctype + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xFFFFFFFF)

    # IHDR
    ihdr_data = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)

    # IDAT: build raw scanlines (filter byte 0x00 = None per row)
    raw = b''
    for row in range(height):
        raw += b'\x00'  # filter type = None
        for col in range(width):
            r, g, b = pixels[row * width + col]
            raw += bytes([r, g, b])

    signature = b'\x89PNG\r\n\x1a\n'
    ihdr = chunk(b'IHDR', ihdr_data)
    idat = chunk(b'IDAT', zlib.compress(raw, 9))
    iend = chunk(b'IEND', b'')
    return signature + ihdr + idat + iend


def draw_icon(size: int) -> list:
    """
    Draw a simple lock icon on a dark background.
    Returns a flat list of (R,G,B) tuples.
    """
    pixels = [BG_COLOR] * (size * size)

    def px(x, y, color):
        if 0 <= x < size and 0 <= y < size:
            pixels[y * size + x] = color

    def filled_rect(x0, y0, x1, y1, color):
        for yy in range(y0, y1 + 1):
            for xx in range(x0, x1 + 1):
                px(xx, yy, color)

    def circle_arc(cx, cy, r, y0, y1, color, filled=False):
        """Draw a circular arc (or ring) between y0 and y1."""
        for yy in range(y0, y1 + 1):
            dy = yy - cy
            if abs(dy) > r:
                continue
            dx = int((r**2 - dy**2) ** 0.5 + 0.5)
            if filled:
                for xx in range(cx - dx, cx + dx + 1):
                    px(xx, yy, color)
            else:
                px(cx - dx, yy, color)
                px(cx + dx, yy, color)

    s = size

    # Scale factors relative to a 48px reference
    def sc(v):
        return max(1, round(v * s / 48))

    # Lock shackle (arc on top)
    cx   = s // 2
    shackle_cy = sc(18)
    r_outer    = sc(10)
    r_inner    = sc(6)
    top_y      = shackle_cy - r_outer
    mid_y      = shackle_cy + sc(1)

    # Draw thick arc (outer – inner)
    for r in range(r_inner, r_outer + 1):
        circle_arc(cx, shackle_cy, r, top_y, mid_y, FG_COLOR)

    # Lock body (rectangle)
    bx0 = cx - sc(12)
    bx1 = cx + sc(12)
    by0 = shackle_cy + sc(2)
    by1 = by0 + sc(18)
    filled_rect(bx0, by0, bx1, by1, FG_COLOR)

    # Keyhole circle
    kcy = by0 + sc(7)
    for r in range(0, sc(3) + 1):
        circle_arc(cx, kcy, r, kcy - sc(3), kcy + sc(3), LK_COLOR, filled=True)

    # Keyhole slot
    slot_x0 = cx - sc(2)
    slot_x1 = cx + sc(2)
    slot_y0 = kcy + sc(2)
    slot_y1 = kcy + sc(6)
    filled_rect(slot_x0, slot_y0, slot_x1, slot_y1, LK_COLOR)

    return pixels


def main():
    os.makedirs('icons', exist_ok=True)
    for size in (16, 48, 128):
        pixels = draw_icon(size)
        data   = make_png(size, size, pixels)
        path   = os.path.join('icons', f'icon{size}.png')
        with open(path, 'wb') as f:
            f.write(data)
        print(f'  created {path}  ({size}x{size}, {len(data)} bytes)')


if __name__ == '__main__':
    main()
