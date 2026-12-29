"""Draw each street of an intersection as a straight strip of photo with a ruler, for reading lanes one street at a time.

Up is away from the intersection. The ruler counts feet from the left curb on file (0) to the right.
usage: python3 tools/sheets.py OUTDIR SLUG...   (needs tools/.cache/img)
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from shapely.geometry import LineString
import paint
from bake import DATUM
from city import ROOT
from pyproj import Transformer

T = Transformer.from_crs(4326, 2248, always_xy=True)
Z = 7            # pixels per foot
PAD = 8          # feet shown beyond each curb


def load(slug):
    s = json.load(open(os.path.join(ROOT, "public", "data", "s", slug + ".json")))
    x, y = T.transform(*s["at"]); x -= DATUM[0]; y -= DATUM[1]
    # the file rounds the origin to six decimals (4 inches); good enough for a ruler, not for paint
    return s, x, y


def panel(ph, s, l, x, y):
    F = ImageFont.load_default(15); f = ImageFont.load_default(12)
    piece = LineString([(x + p[0], y - p[1]) for p in l["line"]])
    lo, hi = l["lo"], l["hi"]
    st = np.arange(-34, l["run"], 1 / Z); o = np.arange(lo - PAD, hi + PAD, 1 / Z)
    im = Image.fromarray(paint.straighten(ph, piece, st, o)[::-1].clip(0, 255).astype("uint8"))
    W, H = im.size
    out = Image.new("RGB", (W + 34, H + 64), (18, 22, 20)); out.paste(im, (34, 40)); d = ImageDraw.Draw(out)
    flow = {"in": "ONE-WAY toward (down)", "out": "ONE-WAY away (up)", None: "two-way"}[l["flow"]]
    d.text((4, 2), f"leg {l['id']}: {l['name']}", fill=(255, 240, 120), font=F); d.text((4, 20), f"{l['width']:.0f} ft, on file: {flow}", fill=(200, 230, 210), font=f)
    for ft in range(0, int(hi - lo) + 1, 5):
        X = 34 + (PAD + ft) * Z
        for Y0, Y1 in ((36, 46), (40 + H - 10, 40 + H)):
            d.line([(X, Y0), (X, Y1)], fill=(255, 0, 255) if ft % 10 == 0 else (255, 150, 255), width=2)
        if ft % 10 == 0:
            d.text((X - 6, H + 44), str(ft), fill=(255, 160, 255), font=f)
    X = 34 + (PAD + hi - lo) * Z
    d.line([(X, 36), (X, 52)], fill=(0, 255, 255), width=2); d.line([(X, H + 30), (X, H + 40)], fill=(0, 255, 255), width=2)
    for v in range(-30, int(l["run"]), 10):
        Y = 40 + H - (v + 34) * Z
        d.line([(28, Y), (34, Y)], fill=(180, 200, 190)); d.text((2, Y - 7), str(v), fill=(180, 200, 190), font=f)
    return out


def main(out, slugs):
    os.makedirs(out, exist_ok=True)
    for slug in slugs:
        s, x, y = load(slug)
        ph = paint.Photo((x - s["half"], y - s["half"], x + s["half"], y + s["half"]))
        if not ph.ok:
            print("no photo", slug); continue
        ps = [panel(ph, s, l, x, y) for l in s["legs"]]
        k = 0
        while ps:
            row = [ps.pop(0)]
            while ps and len(row) < 3 and sum(p.width for p in row) + ps[0].width < 1500:
                row.append(ps.pop(0))
            im = Image.new("RGB", (sum(p.width + 12 for p in row), max(p.height for p in row)), (0, 0, 0)); X = 0
            for p in row:
                im.paste(p, (X, im.height - p.height)); X += p.width + 12
            im.save(f"{out}/{slug}--{k}.jpg", quality=88); k += 1
        # the whole place from above, north up, for context
        n = int(2 * 150 * 3); g = np.linspace(-150, 150, n)
        im = Image.fromarray(ph.sample(x + np.tile(g, (n, 1)), y - np.tile(g[:, None], (1, n))).clip(0, 255).astype("uint8")); d = ImageDraw.Draw(im)
        for l in s["legs"]:
            p = l["line"][0]; q = l["line"][-1]; e = [(p[0] + l["dir"][0] * 40 + 150) * 3, (p[1] + l["dir"][1] * 40 + 150) * 3]
            d.text(e, f"leg {l['id']}", fill=(255, 240, 0), font=ImageFont.load_default(18), stroke_width=2, stroke_fill=(0, 0, 0))
        im.save(f"{out}/{slug}--map.jpg", quality=85)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2:])
