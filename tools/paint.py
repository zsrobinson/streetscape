"""Read paint off the aerial photo with plain image processing (no learned model).

Each street is "straightened": the photo is resampled into a rectangle whose rows are
stations along the centreline and whose columns are offsets across it. Lane lines then
run straight down the rectangle and crosswalk bars straight across it, so both show up
as peaks in simple row and column sums, and parked cars and shadows mostly average out.
"""
import math
import numpy as np

DS, DO = 0.5, 0.25           # sampling step along and across the street, feet


def _frame(piece, s_list):
    """Centre point and right-hand normal at each station (negative stations run back into the intersection)."""
    p0 = piece.interpolate(0.0); p1 = piece.interpolate(min(8.0, piece.length))
    d0 = np.array([p1.x - p0.x, p1.y - p0.y]); d0 /= (np.hypot(*d0) or 1)
    C, N = [], []
    for s in s_list:
        if s <= 0:
            c = np.array([p0.x, p0.y]) + d0 * s; d = d0
        else:
            a = piece.interpolate(max(s - 3, 0)); b = piece.interpolate(min(s + 3, piece.length)); m = piece.interpolate(min(s, piece.length))
            d = np.array([b.x - a.x, b.y - a.y]); d /= (np.hypot(*d) or 1); c = np.array([m.x, m.y])
        C.append(c); N.append(np.array([d[1], -d[0]]))     # right of travel, with y pointing north
    return np.array(C), np.array(N)


def straighten(img, bb, piece, s_list, o_list):
    """img: HxWx3 float array; bb: (xmin, ymin, xmax, ymax) the photo covers. -> [stations, offsets, 3]"""
    H, W = img.shape[:2]
    fx = W / (bb[2] - bb[0]); fy = H / (bb[3] - bb[1])
    C, N = _frame(piece, s_list)
    o = np.asarray(o_list)
    X = C[:, None, 0] + N[:, None, 0] * o[None, :]
    Y = C[:, None, 1] + N[:, None, 1] * o[None, :]
    px = np.clip(((X - bb[0]) * fx).astype(int), 0, W - 1)
    py = np.clip(((bb[3] - Y) * fy).astype(int), 0, H - 1)
    inside = (X > bb[0]) & (X < bb[2]) & (Y > bb[1]) & (Y < bb[3])
    out = img[py, px]
    out[~inside] = np.nan
    return out


def _ridge(a, k):
    """How much each column stands above both neighbours k samples away (a narrow bright line, not a step)."""
    left = np.roll(a, k, axis=1); right = np.roll(a, -k, axis=1)
    r = a - np.maximum(left, right)
    r[:, :k] = 0; r[:, -k:] = 0
    return r


def lane_lines(img, bb, piece, lo, hi, run):
    """Painted lines running along the street -> [(offset_ft, 'y'|'w', share_of_length)], plus per-column median colour."""
    s0 = 40.0 if run > 70 else 22.0
    s1 = min(run - 4, 150.0)
    if s1 - s0 < 15:
        return [], None, None
    s_list = np.arange(s0, s1, DS); o_list = np.arange(lo - 3, hi + 3 + 1e-6, DO)
    st = straighten(img, bb, piece, s_list, o_list)
    ok = ~np.isnan(st[..., 0])
    st = np.nan_to_num(st)
    # statistics down the street, per offset column: the median hides parked cars and keeps solid
    # lines; the 85th percentile also keeps dashed ones (painted a quarter of the way)
    st_ = np.where(ok[..., None], st, np.nan)
    med = np.nan_to_num(np.nanmedian(st_, axis=0))
    lum_all = 0.3 * st_[..., 0] + 0.59 * st_[..., 1] + 0.11 * st_[..., 2]
    p85 = np.nan_to_num(np.nanpercentile(lum_all, 85, axis=0))
    lum_m = 0.3 * med[:, 0] + 0.59 * med[:, 1] + 0.11 * med[:, 2]
    yel_m = (med[:, 0] + med[:, 1]) / 2 - med[:, 2]
    k = int(round(1.25 / DO))
    def ridge1(a):
        r = a - np.maximum(np.roll(a, k), np.roll(a, -k)); r[:k] = 0; r[-k:] = 0
        return r
    white = yellow = None
    out = []
    base = float(np.median(yel_m))
    for r, kind, floor, gate in ((ridge1(yel_m), "y", 6.0, yel_m - base >= 9), (ridge1(lum_m), "w", 10.0, yel_m - base < 9), (ridge1(p85), "w", 16.0, yel_m - base < 9)):
        idx = [i for i in range(1, len(r) - 1) if r[i] >= floor and gate[i] and r[i] >= r[i - 1] and r[i] >= r[i + 1]]
        groups = []
        for i in idx:
            if groups and (o_list[i] - o_list[groups[-1][-1]]) < 1.9:
                groups[-1].append(i)
            else:
                groups.append([i])
        for g in groups:
            w = np.array([r[i] for i in g])
            o = float(np.average(o_list[g], weights=w))
            if all(abs(o - x[0]) > 2.2 for x in out):
                out.append((o, kind, float(w.max())))
    out = sorted(l for l in out if lo + 3 < l[0] < hi - 3)
    col = np.median(st, axis=0)                      # median down the street hides parked cars
    return out, (o_list, col), (s_list, o_list, st, white, yellow)


def crosswalk(img, bb, piece, lo, hi, asphalt):
    """Paint running across the street near its mouth -> (kind, near_station) or None."""
    s_list = np.arange(-28.0, 58.0, DS); o_list = np.arange(lo + 2, hi - 2 + 1e-6, DO)
    if len(o_list) < 20:
        return None, None
    st = straighten(img, bb, piece, s_list, o_list)
    ok = ~np.isnan(st[..., 0]); st = np.nan_to_num(st)
    lum = 0.3 * st[..., 0] + 0.59 * st[..., 1] + 0.11 * st[..., 2]
    sat = st.max(axis=2) - st.min(axis=2)
    white = (lum > asphalt + 28) & (sat < 48) & ok
    f = white.sum(axis=1) / np.maximum(ok.sum(axis=1), 1)
    fs = np.convolve(f, np.ones(3) / 3, mode="same")
    runs = []; i = 0
    while i < len(fs):
        if fs[i] >= 0.18:
            j = i
            while j < len(fs) and fs[j] >= 0.18:
                j += 1
            runs.append((s_list[i], s_list[j - 1] + DS, float(fs[i:j].mean()), float(fs[i:j].max())))
            i = j
        else:
            i += 1
    prof = (s_list, f)
    runs = [r for r in runs if -27 <= r[0] <= 8]      # a crosswalk sits at the mouth of the street, not up the block
    ladders = [r for r in runs if 5.5 <= r[1] - r[0] <= 16 and 0.22 <= r[2] <= 0.8]
    if ladders:
        r = min(ladders, key=lambda r: abs(r[0]))
        return ("ladder", float(r[0])), prof
    thin = [r for r in runs if r[1] - r[0] <= 3.0 and r[3] >= 0.45]
    for a in thin:
        for b in thin:
            if 5 <= b[0] - a[0] <= 14:
                return ("lines", float(a[0])), prof
    return None, prof


def strips_from_lines(lo, hi, lines, flow, colour):
    """Turn detected lines into a lane layout, or None when the paint does not make sense as one."""
    if not lines:
        return None
    ys = [l[0] for l in lines if l[1] == "y"]
    if flow is None and not ys:
        return None                                  # two-way with no centre line found: cannot tell the directions apart
    turn = None
    if len(ys) >= 2 and 8.5 <= ys[-1] - ys[0] <= 15:
        turn = (ys[0], ys[-1])
    centre = (ys[0] + ys[-1]) / 2 if ys else None
    b = [lo] + [l[0] for l in lines] + [hi]
    if turn:
        b = [x for x in b if not (turn[0] < x < turn[1])]
    o_list, col = colour
    def tint(a, c):
        m = col[(o_list > a + 0.75) & (o_list < c - 0.75)]
        if not len(m):
            return None
        r, g, bl = m.mean(axis=0)
        if g - max(r, bl) > 10:
            return "green"
        if r - max(g, bl) > 22:
            return "red"
        return None
    out = []
    n = len(b) - 1
    for i in range(n):
        a, c = b[i], b[i + 1]; w = c - a; edge = i == 0 or i == n - 1; mid = (a + c) / 2
        d = flow or (("in" if mid < centre else "out") if centre is not None else None)
        t = tint(a, c)
        if turn and abs(a - turn[0]) < 0.01 and abs(c - turn[1]) < 0.01:
            out.append({"k": "turn", "w": w, "d": "both"})
        elif t == "green" and w <= 13:
            out.append({"k": "bike", "w": w, "d": "both" if w >= 8.5 else d})
        elif t == "red" and 9 <= w <= 14:
            out.append({"k": "bus", "w": w, "d": d})
        elif w < 4:
            out.append({"k": "buffer", "w": w})
        elif edge and 6.5 <= w <= 9.5 and n > 1:
            out.append({"k": "parking", "w": w})
        elif w < 7:
            out.append({"k": "bike", "w": w, "d": d})
        elif w <= 16.5:
            out.append({"k": "drive", "w": w, "d": d})
        elif edge and w <= 25:
            lane = {"k": "drive", "w": w - 8, "d": d}; park = {"k": "parking", "w": 8.0}
            out += [park, lane] if i == 0 else [lane, park]
        else:
            m = max(2, round(w / 11))
            out += [{"k": "drive", "w": w / m, "d": d} for _ in range(m)]
    drives = [s for s in out if s["k"] in ("drive", "turn", "bus")]
    thin = [s for s in out if s["k"] in ("buffer", "bike")]
    if not drives or any(s["w"] < 9 or s["w"] > 16.5 for s in drives) or any(s["w"] < 2 for s in out) or len(thin) > 2:
        return None
    for s in out:
        s["w"] = round(s["w"] * 2) / 2
        if s.get("d") is None:
            s.pop("d", None)
    return out
