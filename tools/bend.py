"""Make the lanes follow the street. Lanes are measured at one place, some 45 feet up the street, and drawn along the
city's centreline, which can run a few degrees off the painted lines or cut a curve. Here the whole set of lines is
slid sideways, foot by foot: first to stay between the curbs, then to where the photo shows the most paint under it."""
import numpy as np
from scipy import ndimage
from shapely.geometry import LineString
from shapely.ops import substring
from shapely.prepared import prep
import lanes, paint

STEP = 16                                    # samples per station: 4 feet
SH = np.arange(-6, 6.01, paint.DO)           # feet sideways that are tried
READ_AT = 45.0


def follow(st, edges, near=4.0, far=130.0):
    """-> (stations, feet sideways at each, paint under the lines as drawn, how much more there is after sliding), or None"""
    W, Y = paint.responses(st)
    R = ndimage.maximum_filter1d(np.maximum(W, Y), 3, axis=1)
    rows = np.where(st.rows(near, min(far, st.run - 2)))[0]; n = len(rows) // STEP
    if n < 10:
        return None
    rows = rows[:n * STEP]; M = np.zeros((n, len(SH)))
    for e in edges:
        for j, d in enumerate(SH):
            c = int(round((e + d - st.o[0]) / paint.DO))
            if 0 <= c < R.shape[1]:
                M[:, j] += R[rows, c].reshape(n, STEP).mean(1)
    M -= 0.02 * np.abs(SH)                   # stay put unless the paint says otherwise
    A = M[0].copy(); B = np.zeros(M.shape, int)
    for r in range(1, n):
        best = np.full(len(SH), -1e9)
        for k in (-2, -1, 0, 1, 2):          # an inch and a half in a foot at most
            P = np.roll(A, k) - abs(k) * 0.06
            if k:
                P[slice(0, k) if k > 0 else slice(k, None)] = -1e9
            m = P > best; best[m] = P[m]; B[r][m] = k
        A = best + M[r]
    j = int(A.argmax()); path = [j]
    for r in range(n - 1, 0, -1):
        j -= B[r][j]; path.append(j)
    path = path[::-1]; zero = len(SH) // 2
    return st.s[rows[::STEP]] + 2, SH[path], float(M[:, zero].mean()), float((M[range(n), path] - M[:, zero]).mean())


def slide(P, s, d):
    """Line P moved d feet to its right at stations s"""
    at = np.unique(np.concatenate([[0], s, np.arange(s[-1] + 8, P.length, 8), [P.length]])); at = at[at <= P.length]
    C, N = paint.frame(P, np.maximum(at, 1e-6)); v = np.interp(at, s, d)
    return LineString(C + N * v[:, None]).simplify(0.12)


def between(road, l, far=170.0):
    """The street's line, bent to keep the same distance to both curbs as where the lanes were measured, or the line as it is"""
    P = l["piece"]; W = l["width"]; mid = (l["lo"] + l["hi"]) / 2
    if l["open"] or P.length < 40:
        return P
    here = prep(road)
    for _ in range(3):                       # the first pass measures across the old line, the next across the new one
        s0 = min(READ_AT, P.length * 0.55); s = np.arange(4.0, min(far, P.length - 1), 4.0); C, N = paint.frame(P, s)
        got = np.full(len(s), np.nan); order = np.argsort(abs(s - s0)); near = {}
        for i in order:                      # walk out from where the lanes were measured, so that a neighbouring road is not picked up
            side = 1 if s[i] >= s0 else -1; last = near.get(side, near.get(0, 0.0))
            a, b = (C[i] + N[i] * (mid + last + k * (W / 2 + 12)) for k in (-1, 1)); cut = LineString([a, b]).intersection(road) if here.intersects(LineString([a, b])) else None
            best = None
            for g in getattr(cut, "geoms", [cut]) if cut is not None else ():
                if g.geom_type != "LineString" or g.length < 6:
                    continue
                u, v = sorted(float(np.dot(np.array(q) - C[i], N[i])) for q in (g.coords[0], g.coords[-1])); m = (u + v) / 2 - mid
                if abs(v - u - W) < max(2.5, 0.09 * W) and abs(m - last) < 3 and (best is None or abs(m - last) < abs(best - last)):
                    best = m
            if best is not None:
                got[i] = best; near[side] = best
                near.setdefault(0, best)
        ok = ~np.isnan(got)
        if ok.sum() < 8 or not ok[abs(s - s0) < 13].any():
            return P
        # where the street opens into the intersection there are no curbs: it carries on as the last ones left it
        d = np.interp(s, s[ok], got[ok]); d = d - np.interp(s0, s[ok], got[ok])
        d = ndimage.gaussian_filter1d(ndimage.median_filter(d, 5, mode="nearest"), 1.5, mode="nearest"); d -= np.interp(s0, s, d)
        if abs(d).max() < 0.5:
            break
        P = slide(P, s, d)
    return P


def unkinked(P):
    """The city's lines often turn towards the middle of the intersection where the lanes run straight on: P with its far part carried back"""
    C = np.array(P.coords); s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(C, axis=0).T))]); out = []
    for i in range(1, len(C) - 1):
        a, b = C[i] - C[i - 1], C[i + 1] - C[i]; a, b = a / np.hypot(*a), b / np.hypot(*b); turn = abs(np.degrees(np.arctan2(a[0] * b[1] - a[1] * b[0], a @ b)))
        if 12 < s[i] < 110 and s[i + 1] - s[i] > 25 and 3 < turn < 25:
            out.append(LineString([C[i] - b * s[i], *C[i + 1:]]))
    return out


def line(img, l, road):
    """The street's line as the curbs and the paint run"""
    S = l["strips"]; old = l["piece"]; new = between(road, l)
    if not img or not img.ok or l["open"] or len(S) < 3 or old.length < 50 or not (l.get("read") or l["sure"] >= 2 and len(l.get("marks") or ()) >= 2):
        return new
    edges = list(l["lo"] + np.cumsum([s["w"] for s in S])[:-1]); best = None
    for P in (old,) if new is old else (new, old):
        f = follow(paint.Strip(img, P, l["lo"], l["hi"], min(135.0, P.length)), edges)
        # clear paint right under the city's line outranks the curbs, which flare at bays and corners
        if f and (best is None or f[2] > best[1][2] + 0.1):
            best = P, f
    if not best:
        return new
    if l.get("read"):
        for P in unkinked(old):
            f = follow(paint.Strip(img, P, l["lo"], l["hi"], min(135.0, P.length)), edges)
            if f and f[2] > 0.3 and f[2] > best[1][2] + 0.1:
                best = P, f
    P, (s, d, base, gain) = best
    # the lanes were measured near READ_AT, so sliding far there means these are other lines
    if gain < 0.12 or base + gain < 0.3 or abs(d[np.abs(s - min(READ_AT, P.length / 2)) < 9]).min() > 1.0 or abs(d).max() < 0.75:
        return P
    return slide(P, s, ndimage.gaussian_filter1d(d, 2.0, mode="nearest"))


def centre(l):
    """Feet from the centreline to the line between the two directions; the middle of a lane both share"""
    if l["flow"]:
        return None
    o = l["lo"]; S = l["strips"]; at = []
    ways = [s for s in S if s["k"] in ("drive", "turn", "bus")]
    if len(ways) == 1 and ways[0]["k"] == "drive":
        return (l["lo"] + l["hi"]) / 2
    for a, b in zip(S, S[1:]):
        o += a["w"]
        if a in ways and b in ways and a.get("d") == "in" and b.get("d") == "out":
            at.append(o)
    return at[0] if len(at) == 1 else None


def split(l):
    """A lane read as shared by both directions, with yellow paint down the middle of the street, is two lanes"""
    S = l["strips"]; way = [s for s in S if s["k"] == "drive"]; m = centre(l)
    if l.get("read") or m is None or len(way) != 1 or not 20 <= l["width"] <= 48 or any(s["k"] not in ("drive", "parking") for s in S):
        return
    y = [q for q in l["raw"] if q["k"] == "y" and abs(q["o"] - m) < 4 and q["str"] > 0.45 and min(a for a, _ in q["runs"]) < 25]
    if not y:
        return
    i = S.index(way[0]); w = way[0]["w"]
    for s in S:                              # parked cars take 7 feet here and leave the rest to the lanes
        if s["k"] == "parking" and s["w"] > 7:
            w += s["w"] - 7; s["w"] = 7.0
    if w >= 14:
        l["strips"] = lanes.fit(S[:i] + [{"k": "drive", "w": round(w / 2, 1), "d": "in"}, {"k": "drive", "w": round(w - round(w / 2, 1), 1), "d": "out"}] + S[i + 1:], l["width"])


def stub(img, l, look=45.0):
    """How many feet up the street the centre line stops, where it is only a short piece at the stop bar; else None.
    Many small streets in Baltimore have some 25 feet of it and nothing beyond."""
    m = centre(l)
    if m is None or not img or not img.ok or (l["cls"] or "").strip() in ("PART", "MART", "FWY"):
        return None
    y = [q for q in l["raw"] if q["k"] == "y" and abs(q["o"] - m) < 4]
    if not y:
        return None
    q = max(y, key=lambda q: q["str"] * sum(b - a for a, b in q["runs"])); a, b = q["runs"][0][0], q["runs"][-1][1]
    if a > 16 or not 15 <= b <= 62 or sum(v - u for u, v in q["runs"]) < 0.8 * (b - a) or l["piece"].length < b + look:
        return None
    st = paint.Strip(img, l["piece"], l["lo"], l["hi"], b + look)
    near, past = st.rows(a + 2, b - 2), st.rows(b + 8, b + look)
    def tint(rows):                          # how much yellower the line is than the road beside it, wherever it wanders
        side = np.median(st.yel[rows][:, st.cols(q["o"] - 6, q["o"] - 3) | st.cols(q["o"] + 3, q["o"] + 6)], 1)
        v = np.median(st.yel[rows][:, st.cols(q["o"] - 2.5, q["o"] + 2.5)] - side[:, None], 0)
        return float(ndimage.uniform_filter1d(v, 3).max())
    road = [float(np.median(st.lum[r][:, st.cols(q["o"] - 5, q["o"] + 5)])) for r in (near, past)]
    if tint(near) < 6 or tint(past) > 0.2 * tint(near) or road[1] < 0.65 * road[0]:
        return None
    return round(b)


def unseen(img, l):
    """Lines between lanes of one direction that a close reading drew, though the photo shows no paint anywhere along them -> strip indexes"""
    P = l["along"]
    if not img or not img.ok or not l.get("read") or l["open"] or P.length < 60:
        return []
    st = paint.Strip(img, P, l["lo"], l["hi"], min(140.0, P.length)); rows = np.where(st.rows(15, min(135, st.run - 2)))[0]
    if len(rows) < 80:
        return []
    near = int(5 / paint.DO) | 1; W = ndimage.maximum_filter1d(paint.responses(st)[0], near, axis=1)[rows]; o = l["lo"]; out = []
    dots = ndimage.maximum_filter1d(np.clip(paint._tophat(ndimage.gaussian_filter1d(st.lum, 2.0, axis=0), 6)[rows] - 5, 0, 25).mean(0), near)      # a dotted line is too broken up for W
    for i, (a, b) in enumerate(zip(l["strips"], l["strips"][1:])):
        o += a["w"]; c = int(round((o - st.o[0]) / paint.DO))
        if a["k"] in ("drive", "turn") and b["k"] in ("drive", "turn") and a.get("d") == b.get("d") in ("in", "out") and 0 <= c < W.shape[1]:
            v = np.sort(W[:, c]); lit = np.percentile(st.lum[rows][:, max(0, c - 20):c + 20].mean(1), 25)
            if v[-len(v) // 5:].mean() < 0.01 and dots[c] < 1 and lit > 60:            # in deep shade a line can be there unseen
                out.append(i)
    return out


def paved(l, road):
    """The pavement with this street added, where the photo shows the street and the city's curb map is older than it"""
    P = l["along"]; a, b = (np.array(P.interpolate(v).coords[0]) for v in (0, 8))
    P = LineString([a - (b - a) * 1.5, *substring(P, 0, min(P.length, 220)).coords]); m = (l["lo"] + l["hi"]) / 2; Q = P.offset_curve(-m)
    if Q.geom_type != "LineString" or Q.is_empty:
        return road
    band = Q.buffer(l["width"] / 2, cap_style="flat").buffer(0)
    road = road.union(band)
    return road.union(road.buffer(1.5).buffer(-1.5).intersection(band.buffer(4)))      # no slivers where it meets the pavement on file
