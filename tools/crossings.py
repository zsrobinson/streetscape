"""Find painted crosswalks in the aerial photo.

Around the mouth of each street the photo is resampled into a rectangle lined up with the likely
crossing direction (rows go up the street, columns run curb to curb). A ladder crosswalk is a band
of evenly spaced bars; a plain one is two lines right across. Both are measured at every position
and a few skews, and a small fitted classifier (tools/crossing_weights.json) turns the measurements
into the chance of each kind.
"""
import json, math, os
import numpy as np
from scipy import ndimage

D = 0.25
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "crossing_weights.json")
MARKED = {"marked", "zebra", "uncontrolled", "traffic_signals", "ladder", "lines"}


def _grid(photo, a, b, turn, back, ahead):
    """Photo resampled with columns from curb a to curb b (turned about the middle by `turn`) and rows going outward."""
    m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); L = math.dist(a, b)
    t = math.atan2(b[1] - a[1], b[0] - a[0]) + turn
    u = (math.cos(t), math.sin(t)); v = (-u[1], u[0])          # right-hand curb is b, so outward is u turned left
    U = np.arange(-L / 2 + 1.5, L / 2 - 1.5, D); V = np.arange(-back, ahead, D)
    X = m[0] + u[0] * U[None] + v[0] * V[:, None]; Y = m[1] + u[1] * U[None] + v[1] * V[:, None]
    return photo.sample(X, Y), U, V


def _norm(lum):
    base = ndimage.median_filter(lum[::4, ::4], size=(21, 21), mode="nearest")
    base = np.kron(base, np.ones((4, 4), np.float32))[:lum.shape[0], :lum.shape[1]]
    return (lum - base) / np.maximum(base, 45.0) * 110         # shade and sun alike


def _place(mid):
    """How usual it is for a crosswalk's middle to lie this far out from the corner-to-corner line."""
    return np.interp(mid, [-56, -36, -22, 0, 5, 14], [0.45, 0.8, 1.0, 1.0, 0.75, 0.4])


def _cover(M):
    """Share of the width covered per row: overall and in the weakest of three parts."""
    p = np.array_split(M, 3, axis=1)
    t = np.stack([q.mean(1) for q in p])
    return M.mean(1), np.sort(t, 0)[1]


def look(photo, l, cross, back=56.0, ahead=26.0):
    """Best ladder and best pair of lines near the mouth of street l -> measurements."""
    a, b = cross; L = math.dist(a, b); d = l["dir"]
    if L < 10:
        return None
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L); n = (d[1], -d[0])
    skew = math.asin(max(-1, min(1, u[0] * n[1] - u[1] * n[0])))          # turning by this squares the crossing to the street
    turns = sorted({0.0, round(skew, 3), round(skew / 2, 3), 0.07, -0.07, 0.15, -0.15})
    best = {"ladder": (0, None), "lines": (0, None)}; f = {}
    for t in turns:
        rgb, U, V = _grid(photo, a, b, t, back, ahead)
        lum = _norm(rgb @ np.array([0.3, 0.59, 0.11], np.float32))
        yel = (rgb[..., 0] + rgb[..., 1]) / 2 - rgb[..., 2]
        # bars: bright across less than 3.5 ft, unbroken for 3 ft up the street
        bar = ndimage.percentile_filter(lum - ndimage.grey_opening(lum, size=(1, 15)), 30, size=(13, 1))
        bm = np.clip((bar - 9) / 14, 0, 1)
        # lines: bright for less than 2 ft up the street, unbroken for 4 ft across
        lin = ndimage.percentile_filter(lum - ndimage.grey_opening(lum, size=(9, 1)), 30, size=(1, 17))
        lm = np.clip((lin - 7) / 14, 0, 1)
        lm = lm * (ndimage.uniform_filter(yel, 5) < 60)
        # vary across: a ladder alternates, so count how many separate bars there are per 100 ft
        c1, c2 = _cover(bm); l1, l2 = _cover(lm)
        edges = (np.diff((bm > 0.4).astype(np.int8), axis=1) == 1).sum(1) / L * 100
        cum = lambda x: np.concatenate([[0], np.cumsum(x)])
        C1, C2, E = cum(c1), cum(c2), cum(edges)
        for h in (7, 9, 11, 14):
            k = int(h / D)
            band = np.minimum((C1[k:] - C1[:-k]) / k, 1.3 * (C2[k:] - C2[:-k]) / k)
            side = 8                                                       # two feet either side should be bare
            out = np.zeros_like(band); 
            out[side:-side] = (C1[side * 2 + k:][:len(out) - 2 * side] - C1[side + k:][:len(out) - 2 * side] + C1[side:-side][:len(out) - 2 * side] - C1[:len(out) - 2 * side]) / (2 * side)
            sc = (band - 0.5 * out + 0.0008 * h) * _place(np.arange(len(band)) * D - back + h / 2)
            i = int(np.argmax(sc))
            if sc[i] > best["ladder"][0]:
                best["ladder"] = (float(sc[i]), (float(V[i]), float(V[min(i + k, len(V) - 1)]), t)); f["bars"] = float((E[i + k] - E[i]) / k); f["bar_cover"] = float(band[i]); f["bar_out"] = float(out[i])
        r = np.maximum(ndimage.maximum_filter1d(l1, 3), 0); r2 = ndimage.maximum_filter1d(l2, 3); r = np.minimum(r, 1.3 * r2)
        for h in np.arange(5.5, 17, 0.5):
            k = int(h / D)
            p = (np.minimum(r[:-k], r[k:]) + 0.35 * np.maximum(r[:-k], r[k:])) * _place(V[:-k] + h / 2)
            i = int(np.argmax(p))
            if p[i] > best["lines"][0]:
                best["lines"] = (float(p[i]), (float(V[i]), float(V[i + k]), t)); f["line_lo"] = float(min(r[i], r[i + k])); f["line_hi"] = float(max(r[i], r[i + k])); f["gap"] = h
                f["line_bars"] = float(c1[i:i + k].mean())
    if not f.get("bars") and "line_lo" not in f:
        return None
    f["ladder"], f["lines"] = best["ladder"][0], best["lines"][0]
    return dict(f=f, ladder=best["ladder"][1], lines=best["lines"][1])


def records(ctx, l):
    """What the map says about a crossing on this street: (1 marked / -1 unmarked / 0 nothing, kind or None, feet out from the mouth)."""
    best = (0, None, None); ex, d = l["exit"], l["dir"]
    for t, p in ctx.tags:
        if t.get("highway") != "crossing":
            continue
        s = (p.x - ex[0]) * d[0] + (p.y - ex[1]) * d[1]; o = (p.x - ex[0]) * d[1] - (p.y - ex[1]) * d[0]
        if not -45 < s < 40 or not l["lo"] - 3 < o < l["hi"] + 3:
            continue
        m = t.get("crossing:markings"); c = t.get("crossing")
        if m == "no" or (not m and c == "unmarked"):
            r = (-1, "none", s)
        elif m or c in MARKED:
            k = "lines" if m and (m.startswith("lines") or m == "surface") else "ladder" if m and any(x in m for x in ("zebra", "ladder", "longitudinal")) else None
            r = (1, k, s) if m or c != "traffic_signals" else (0, None, None)
        else:
            continue
        if abs(r[0]) > abs(best[0]) or (r[0] and best[0] and abs(s + 8) < abs(best[2] + 8)):
            best = r
    return best


NAMES = ["one", "ladder", "bars", "bar_cover", "bar_out", "lines", "line_lo", "line_hi", "line_bars", "marked", "unmarked", "signal", "stop", "big", "ladder2", "lines2", "both"]


def vector(o):
    f = o["f"]; g = lambda k: f.get(k, 0.0)
    return np.array([1, g("ladder") * 5, min(g("bars"), 30) / 15, g("bar_cover") * 5, g("bar_out") * 5, g("lines") * 3, g("line_lo") * 3, g("line_hi") * 3, g("line_bars") * 5,
                     o["rec"][0] == 1, o["rec"][0] == -1, o["control"] == "signal", o["control"] == "stop", o["big"], (g("ladder") * 5) ** 2 / 3, (g("lines") * 3) ** 2 / 3, g("ladder") * g("lines") * 10], float)


def chances(o, W=None):
    if W is None:
        W = np.array(json.load(open(FILE))["weights"])
    z = W @ vector(o); p = np.exp(z - z.max()); return p / p.sum()       # none, lines, ladder
