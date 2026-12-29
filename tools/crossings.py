"""Find painted crosswalks in the aerial photo.

Around the mouth of each street the photo is resampled into a rectangle lined up with the likely
crossing direction (rows go up the street, columns run curb to curb). Two readers look at it:

  look   plain image processing: a ladder crosswalk is a band of evenly spaced bars, a plain one
         is two lines right across; both are measured at every position and a few skews
  scan   texture features from the first layers of the same aerial-photo network tools/cars.py
         uses, with a small linear layer on top (crossing_net.npz) that says for each foot of
         street whether a crosswalk is there. That layer was fitted by tools/train_crossings.py
         to about 3,300 crossings OpenStreetMap volunteers have tagged by type.

A last small fit (crossing_weights.json), on streets read one at a time by a vision model, combines both with the records
into the chance of no crosswalk, a plain one or a ladder.
"""
import functools, json, math, os, zlib
import numpy as np
from scipy import ndimage
from paint import percentile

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
    base = ndimage.median_filter(lum[::6, ::6], size=(15, 15), mode="nearest")
    base = np.kron(base, np.ones((6, 6), np.float32))[:lum.shape[0], :lum.shape[1]]
    return (lum - base) / np.maximum(base, 45.0) * 110         # shade and sun alike


def _place(mid):
    """How usual it is for a crosswalk's middle to lie this far out from the corner-to-corner line."""
    return np.interp(mid, [-56, -36, -22, 0, 5, 14], [0.45, 0.8, 1.0, 1.0, 0.75, 0.4])


def _cover(M):
    """Share of the width covered per row: overall and in the weakest of three parts."""
    p = np.array_split(M, 3, axis=1)
    t = np.stack([q.mean(1) for q in p])
    return M.mean(1), np.sort(t, 0)[1]


def look(photo, l, cross, at):
    """Best ladder and best pair of lines within a crosswalk's depth of `at`, where scan() thinks one is -> measurements."""
    back, ahead = 17.0 - at, at + 17.0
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
        bar = percentile(lum - ndimage.grey_opening(lum, size=(1, 15)), 30, 13, 0)
        bm = np.clip((bar - 9) / 14, 0, 1)
        # lines: bright for less than 2 ft up the street, unbroken for 4 ft across
        lin = percentile(lum - ndimage.grey_opening(lum, size=(9, 1)), 30, 17, 1)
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


# ---------------------------------------------------------------- the learned reader

HERE = os.path.dirname(os.path.abspath(__file__))
NET = os.path.join(HERE, "crossing_net.npz")
BACK, AHEAD = 64.0, 32.0
FEET = np.arange(int(BACK + AHEAD)) + 0.5 - BACK               # position of each row of features, feet out from the corner line


@functools.lru_cache(maxsize=1)
def _backbone():
    import torch
    from ultralytics import YOLO
    torch.set_num_threads(1)
    return YOLO(os.path.join(HERE, ".cache", "models", "yolo11s-obb.pt")).model.eval().model[:7]


def features(photo, cross):
    """Texture of the street, one row per foot."""
    import torch
    rgb, _, _ = _grid(photo, cross[0], cross[1], 0.0, BACK, AHEAD)
    H, W = (int(np.ceil(n / 32) * 32) for n in rgb.shape[:2])
    x = np.full((H, W, 3), 114, np.float32); x[:rgb.shape[0], :rgb.shape[1]] = rgb
    t = torch.from_numpy(x / 255).permute(2, 0, 1)[None]
    n = rgb.shape[0] // 4; out = []
    with torch.no_grad():
        for i, layer in enumerate(_backbone()):
            t = layer(t)
            if i not in (2, 4, 6):
                continue
            step = {2: 4, 4: 8, 6: 16}[i]
            f = t[0].numpy()[:, :, :max(1, rgb.shape[1] // step)]
            mean = f.mean(2)
            weak = np.min([f[:, :, c].mean(2) if len(c) else mean for c in np.array_split(np.arange(f.shape[2]), 3)], 0)
            r = np.concatenate([mean, weak])                     # average across the street, and the weakest third of it
            at = np.clip((np.arange(n) + 0.5) * 4 / step - 0.5, 0, r.shape[1] - 1)
            i0 = np.floor(at).astype(int); i1 = np.minimum(i0 + 1, r.shape[1] - 1); k = at - i0
            out.append(r[:, i0] * (1 - k) + r[:, i1] * k)
    F = np.concatenate(out).T.astype(np.float32)
    return ndimage.uniform_filter1d(F, 9, axis=0, mode="nearest")   # a crosswalk is about nine feet deep


def candidates(l, legs, geo):
    """Lines a crosswalk over street l may follow: corner to corner, square across, or in line with the streets beside it."""
    n = (l["dir"][1], -l["dir"][0]); a, b = geo
    L = math.dist(a, b); m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    us = [((b[0] - a[0]) / L, (b[1] - a[1]) / L), n]
    for k in legs:
        if k is not l:
            c = k["dir"][0] * n[0] + k["dir"][1] * n[1]
            us.append((k["dir"][0] * (1 if c > 0 else -1), k["dir"][1] * (1 if c > 0 else -1)))
    across = L * abs(us[0][0] * n[0] + us[0][1] * n[1]); out = []; used = []
    for i, u in enumerate(us):
        c = u[0] * n[0] + u[1] * n[1]; t = math.asin(max(-1, min(1, u[0] * n[1] - u[1] * n[0])))
        if i and (c < 0.78 or any(abs(t - q) < 0.09 for q in used)):
            continue
        used.append(t); h = across / max(c, 0.6) / 2
        out.append(geo if i == 0 else [(m[0] - u[0] * h, m[1] - u[1] * h), (m[0] + u[0] * h, m[1] + u[1] * h)])
    return out[:4]


def seek(photo, l, legs, geo):
    """Try each line and keep the one that fits the paint best -> (line, its features, scan of it)"""
    got = [(c, F, scan(F)) for c in candidates(l, legs, geo) for F in [features(photo, c)]]
    top = max(got, key=lambda g: g[2][0])
    return top if top[2][0] > got[0][2][0] + 0.03 else got[0]


def scan(F, net=None):
    """-> (chance of a crosswalk at the best spot, chances of none/lines/ladder there, feet out from the corner line, those chances for every foot)"""
    mu, sd, W, b = net or _net()
    z = (F - mu) / sd @ W + b; z -= z.max(1, keepdims=True); p = np.exp(z)
    return best((p / p.sum(1, keepdims=True)).astype(np.float16))


def best(p, free=None):
    """Pick the likeliest spot from chances per foot, a little in favour of where crosswalks usually are."""
    q = p[:, 1].astype(float) + p[:, 2]
    q *= np.interp(FEET[:len(p)], [-64, -36, -22, 0, 5, 14, 30], [0.3, 0.8, 1, 1, 0.75, 0.3, 0.1])
    if free is not None:
        q *= free[:len(p)]
    j = int(q.argmax())
    return float(q[j]), p[max(0, j - 3):j + 4].astype(float).mean(0).tolist(), float(FEET[j]), p


@functools.lru_cache(maxsize=1)
def _net():
    d = np.load(NET)
    return d["mu"].astype(np.float32), d["sd"].astype(np.float32), d["W"].astype(np.float32), d["b"].astype(np.float32)


@functools.lru_cache(maxsize=1)
def stamp():
    """Which fit of the reader is in use, so saved readings can be told from out-of-date ones."""
    with open(NET, "rb") as f:
        return zlib.crc32(f.read())


# ---------------------------------------------------------------- putting it together

def _logit(p):
    return float(np.log(np.clip(p, 1e-3, 1) / np.clip(1 - p, 1e-3, 1)))


def vector(o):
    """Everything known about one street's crosswalk, as numbers. o: look, scan, rec, control, big, s0."""
    r = o["look"] or {"f": {}, "ladder": None, "lines": None}; f = r["f"]; g = lambda k: f.get(k, 0.0)
    a, p, v = o["scan"][:3]; rec, _, at = o["rec"]
    near = lambda q: q is not None and abs((q[0] + q[1]) / 2 - v) < 4
    return np.array([
        _logit(a), _logit(p[1]), _logit(p[2]), max(0, _logit(a)), near(r["lines"]) * g("lines") * 3, near(r["ladder"]) * g("ladder") * 5,
        rec == 1 and o["control"] == "signal", rec != 0 and at is not None and abs(at - o["s0"] - v) < 5,
        1, g("ladder") * 5, min(g("bars"), 30) / 15, g("bar_cover") * 5, g("bar_out") * 5, g("lines") * 3, g("line_lo") * 3, g("line_hi") * 3, g("line_bars") * 5,
        rec == 1, rec == -1, o["control"] == "signal", o["control"] == "stop", o["big"], (g("ladder") * 5) ** 2 / 3, (g("lines") * 3) ** 2 / 3, g("ladder") * g("lines") * 10], float)


@functools.lru_cache(maxsize=1)
def _weights():
    return np.array(json.load(open(FILE))["weights"])


def chances(o, W=None):
    """-> chances of none, lines, ladder"""
    z = (_weights() if W is None else W) @ vector(o); p = np.exp(z - z.max())
    return p / p.sum()
