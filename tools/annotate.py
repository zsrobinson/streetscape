"""Photo with a local-feet grid, curb lines, legs and corners drawn on, for reading existing
conditions off the image by eye (or by a vision model). usage: annotate.py <slug> <out.png> [half_ft] [cx cy]"""
import json, sys, os
from PIL import Image, ImageDraw, ImageFont
slug, out = sys.argv[1], sys.argv[2]
half = float(sys.argv[3]) if len(sys.argv) > 3 else 100
ox, oy = (float(sys.argv[4]), float(sys.argv[5])) if len(sys.argv) > 5 else (0.0, 0.0)
root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
m = json.load(open(f"{root}/public/data/{slug}.json"))
photo = Image.open(f"{root}/public/photo/{slug}.jpg").convert("RGB")
H = m["half"]; ppf = photo.width / (2 * H)
box = [int((ox - half + H) * ppf), int((oy - half + H) * ppf), int((ox + half + H) * ppf), int((oy + half + H) * ppf)]
S = 1600; img = photo.crop(box).resize((S, S), Image.LANCZOS); k = S / (2 * half)
d = ImageDraw.Draw(img, "RGBA"); f = ImageFont.load_default(size=15); fb = ImageFont.load_default(size=20)
P = lambda p: ((p[0] - ox + half) * k, (p[1] - oy + half) * k)
g0x = int((ox - half) // 10 * 10); g0y = int((oy - half) // 10 * 10)
for v in range(g0x, int(ox + half) + 1, 10):
    x = P((v, 0))[0]; d.line([(x, 0), (x, S)], fill=(255, 255, 255, 70 if v % 20 else 130), width=1)
    if v % 20 == 0: d.text((x + 2, 2), str(v), font=f, fill=(255, 255, 0, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
for v in range(g0y, int(oy + half) + 1, 10):
    y = P((0, v))[1]; d.line([(0, y), (S, y)], fill=(255, 255, 255, 70 if v % 20 else 130), width=1)
    if v % 20 == 0: d.text((2, y + 2), str(v), font=f, fill=(255, 255, 0, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
for c in m["curbs"]:
    d.line([P(p) for p in c], fill=(0, 255, 255, 200), width=2)
for c in m["corners"]:
    if c.get("pi"):
        x, y = P(c["pi"]); d.ellipse([x - 5, y - 5, x + 5, y + 5], outline=(255, 0, 255, 255), width=2)
        d.text((x + 7, y - 8), f"C{c['id']}", font=fb, fill=(255, 0, 255, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
for l in m["legs"]:
    x, y = P(l["exit"]); e = P((l["exit"][0] + l["dir"][0] * 18, l["exit"][1] + l["dir"][1] * 18))
    d.line([(x, y), e], fill=(255, 140, 0, 255), width=4); d.ellipse([x - 5, y - 5, x + 5, y + 5], fill=(255, 140, 0, 255))
    d.text((e[0] + 4, e[1] - 8), f"L{l['id']} {l['name']}", font=fb, fill=(255, 170, 60, 255), stroke_width=2, stroke_fill=(0, 0, 0, 255))
img.save(out)
print(out, "x east, y south, feet; grid 10 ft")
