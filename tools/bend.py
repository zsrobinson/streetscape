"""Make the lanes follow the paint. Lanes are measured at one place, some 45 feet up the street, and drawn along the
city's centreline, which can run a few degrees off the painted lines or cut a curve. Here the whole set of lines is
slid sideways, foot by foot, to where the photo shows the most paint under it."""
import numpy as np
from scipy import ndimage
from shapely.geometry import LineString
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


def line(img, l):
    """The street's line as the paint runs, or None to leave it as it is"""
    S = l["strips"]; P = l["piece"]
    if not img or not img.ok or l["open"] or len(S) < 3 or P.length < 50 or not (l.get("read") or l["sure"] >= 2 and len(l.get("marks") or ()) >= 2):
        return None
    edges = list(l["lo"] + np.cumsum([s["w"] for s in S])[:-1])
    f = follow(paint.Strip(img, P, l["lo"], l["hi"], min(135.0, P.length)), edges)
    if not f:
        return None
    s, d, base, gain = f
    # the lanes were measured near READ_AT, so sliding far there means these are other lines
    if gain < 0.12 or base + gain < 0.3 or abs(d[np.abs(s - min(READ_AT, P.length / 2)) < 9]).min() > 1.0 or abs(d).max() < 0.75:
        return None
    d = ndimage.gaussian_filter1d(d, 2.0, mode="nearest")
    at = np.unique(np.concatenate([[0], s, np.arange(s[-1] + 8, P.length, 8), [P.length]])); at = at[at <= P.length]
    C, N = paint.frame(P, np.maximum(at, 1e-6)); v = np.interp(at, s, d)
    return LineString(C + N * v[:, None]).simplify(0.12)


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
