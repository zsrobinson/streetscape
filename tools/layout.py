"""Choose the lane layout that best explains one street.

Every plausible layout for the street's width is tried: some number of lanes each way, with or
without parking, bike lanes, buffers and a centre turn lane. For each, dynamic programming finds
the boundaries that agree best with what was seen: painted lines, where vehicles stand, and usual
widths. Records (OpenStreetMap, parking meters, one-way signs) shift the odds.

The score is a weighted sum of simple measurements, so tools/train.py can fit the weights to
streets read one at a time by a vision model, and the scores of all layouts together give the chance each one is right.
The fitted weights are in tools/weights.json.
"""
import json, os
import numpy as np
from numba import njit

STEP = 0.5                                                   # boundary positions tried, feet
P, B, F, D, T, M, X, A = range(8)                            # parking, bike, buffer, drive, two-way turn, painted median, shared single lane, angled parking
NAMES = ["parking", "bike", "buffer", "drive", "turn", "median", "drive", "parking"]
#            min   max   usual  spread below / above (feet)
WIDTHS = {P: (6.5, 12.0, 7.8, 0.8, 1.2), B: (3.5, 8.5, 5.0, 0.8, 1.2), F: (1.5, 9.0, 3.0, 1.2, 3.0), D: (8.0, 24.0, 10.8, 1.1, 2.6),
          T: (8.5, 16.0, 11.0, 1.2, 1.6), M: (2.0, 16.0, 7.0, 3.0, 5.0), X: (8.0, 24.0, 13.0, 3.0, 3.0), A: (13.0, 21.0, 17.0, 1.8, 2.0)}
SIGMA = {P: 1.1, B: 1.0, F: 1.0, D: 1.9, T: 2.0, M: 1.0, X: 3.0, A: 3.0}      # how far from a strip's middle a vehicle may sit
LANE, CENTRE, PARK, BIKE, BUF, TURN, MED = range(7)          # kinds of boundary

START = {                                                    # first guesses, before fitting
    "lane_hit": 3.2, "lane_miss_big": -1.6, "lane_miss_small": -0.7, "lane_miss_seen": -0.3, "lane_yellow": -3.0,
    "centre_hit": 4.0, "centre_miss_big": -1.2, "centre_miss_small": -0.5, "centre_miss_seen": -0.2, "centre_white": -2.0,
    "park_hit": 1.6, "park_miss": -0.2, "park_miss_big": 0.0, "bike_hit": 2.6, "bike_miss": -2.4, "side_yellow": -1.5,
    "buf_hit": 2.2, "buf_miss": -1.8, "turn_hit": 3.0, "turn_miss": -2.2, "med_hit": 2.6, "med_miss": -1.8,
    **{f"thin_{n}": -0.45 for n in "PBFDTMXA"}, **{f"wide_{n}": -0.45 for n in "PBFDTMXA"}, "wide_D_big": 0.0, "wide_D2": 0.0,
    "car_P": 1.3, "car_B": -1.2, "car_F": -1.2, "car_D": 0.7, "car_T": 0.3, "car_M": -1.2, "car_X": 0.35, "car_A": 0.2,
    "in_white": -2.2, "in_yellow": -3.0,
    "park": -1.5, "park_big": -1.2, "park_rate": 7.0, "park_none": -0.3, "park_tag": 2.2, "park_meter": 3.7, "park_median": -3.7, "park_other": 0.0, "park_oneway": 0.0, "park_through": 0.0, "park_both": 0.0, "park_both_two": 0.0, "park_look": 0.5,
    "bike": -2.2, "bike_tag": 5.0, "bike_both": 0.0, "bike_only_one": 0.0, "bike_out": 0.0,
    "buffer": -1.5, "buffer_median": 0.0, "buffer_big": 0.0, "angled": -5.0, "angled_rate": 8.0,
    "lanes": -0.35, "lanes_big": 0.0, "osm_lanes": -1.4, "osm_lanes_far": 0.0, "osm_side": -0.6, "state_lanes": 0.0, "uneven_in": 0.0, "uneven_out": -0.5, "uneven_two": -1.0,
    "twltl": -1.5, "twltl_tag": 2.5, "median": -2.5, "shared": 0.3, "shared_big": -3.0, "shared_mapped": 0.0,
}
KEYS = list(START); IX = {k: i for i, k in enumerate(KEYS)}
FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "weights.json")


def weights():
    w = dict(START)
    if os.path.exists(FILE):
        w.update({k: v for k, v in json.load(open(FILE))["weights"].items() if k in w})
    return np.array([w[k] for k in KEYS], float)


KT = np.array([[*WIDTHS[k], SIGMA[k]] for k in range(8)], float)
KT_IX = np.array([[IX[f"thin_{n}"], IX[f"wide_{n}"], IX[f"car_{n}"]] for n in "PBFDTMXA"], np.int64)
IN_W, IN_Y, WD_BIG, WD2 = IX["in_white"], IX["in_yellow"], IX["wide_D_big"], IX["wide_D2"]
KM = int(KT[:, 1].max() / STEP) + 1


@njit(cache=True)
def _strip(k, i, j, KT, cars, cw, cy):
    """Measurements of one strip starting at grid i, j cells wide: too thin, too wide, vehicle fit, lines left unexplained."""
    w = j * 0.5; best = KT[k, 2]
    thin = ((best - w) / KT[k, 3]) ** 2 if w < best else 0.0
    wide = (w - best) / KT[k, 4] if w > best else 0.0
    a, b = i * 0.5, (i + j) * 0.5; m0 = (a + b) / 2; sig = KT[k, 5]
    car = 0.0
    for c in range(cars.shape[0]):
        o = cars[c, 0]
        if a < o <= b:
            m = abs(o - m0)
            car += cars[c, 1] * (1.0 if m < sig else max(-1.5, 1.0 - (m - sig) / sig))
    lo, hi = i + 3, i + j - 2
    iw = cw[hi] - cw[lo] if hi > lo else 0.0
    iy = cy[hi] - cy[lo] if hi > lo else 0.0
    return thin, wide, car, iw, iy


@njit(cache=True)
def _segments(G, KM, KT, KTI, th, cars, cw, cy, big, inw, iny, wdbig, wd2):
    segs = np.full((8, G, KM), -1e9)
    for k in range(8):
        for j in range(int(np.ceil(KT[k, 0] / 0.5)), int(KT[k, 1] / 0.5) + 1):
            for i in range(G - j):
                thin, wide, car, iw, iy = _strip(k, i, j, KT, cars, cw, cy)
                s = th[KTI[k, 0]] * thin + th[KTI[k, 1]] * wide + th[KTI[k, 2]] * car + th[inw] * iw + th[iny] * iy
                if k == 3:
                    s += th[wdbig] * wide * big + th[wd2] * wide * wide
                segs[k, i, j] = s
    return segs


@njit(cache=True)
def _fit(G, seq, n, bt, segs, Bc, js):
    """Best boundary positions for one layout; js receives the widths in cells."""
    K = segs.shape[2]
    best = np.full((n + 1, G), -1e9); back = np.zeros((n, G), np.int32)
    best[0, 0] = 0.0
    for s in range(n):
        for e in range(1, G):
            top = -1e9; arg = 0
            for j in range(3, min(K, e + 1)):
                p = best[s, e - j]
                if p > -1e8:
                    v = p + segs[seq[s], e - j, j]
                    if v > top:
                        top = v; arg = j
            if top > -1e8:
                best[s + 1, e] = top + (Bc[bt[s], e] if s < n - 1 else 0.0)
                back[s, e] = arg
    if best[n, G - 1] < -1e8:
        return -1e9
    e = G - 1
    for s in range(n - 1, -1, -1):
        js[s] = back[s, e]; e -= js[s]
    return best[n, G - 1]


@njit(cache=True)
def _fit_all(G, seqs, ns, bts, segs, Bc):
    v = np.empty(len(ns)); J = np.zeros(seqs.shape, np.int32)
    for t in range(len(ns)):
        v[t] = _fit(G, seqs[t], ns[t], bts[t], segs, Bc, J[t])
    return v, J


@njit(cache=True)
def _measure(seq, n, bt, js, KT, KTI, cars, cw, cy, big, BF, inw, iny, wdbig, wd2, out):
    i = 0
    for s in range(n):
        k = seq[s]
        thin, wide, car, iw, iy = _strip(k, i, js[s], KT, cars, cw, cy)
        out[KTI[k, 0]] += thin; out[KTI[k, 1]] += wide; out[KTI[k, 2]] += car; out[inw] += iw; out[iny] += iy
        if k == 3:
            out[wdbig] += wide * big; out[wd2] += wide * wide
        i += js[s]
        if s < n - 1:
            for q in range(BF.shape[2]):
                out[q] += BF[bt[s], i, q]


def boundary(a, b):
    """Kind of line expected between two neighbouring strips; a strip is (kind, direction)."""
    ks = {a[0], b[0]}
    if M in ks: return MED
    if T in ks: return TURN
    if F in ks: return BUF
    if B in ks: return BIKE
    if P in ks or A in ks: return PARK
    return CENTRE if a[1] != b[1] else LANE


class Seen:
    """What was observed across one street, in feet from the left curb."""
    def __init__(self, width, lines=(), cars=(), flow=None):
        self.w = width; self.flow = flow
        self.lines = lines                                   # [{k, o, q (0..1), solid}]
        self.cars = cars                                     # [(offset, weight)] aligned with the street
        self.osm_n = self.osm_in = self.osm_out = self.state_n = None
        self.bike = (0.0, 0.0); self.park_tag = (0.0, 0.0); self.park_rate = (None, None); self.meters = (0, 0); self.angled = (0.0, 0.0)
        self.look = (0.0, 0.0)                              # how much the curb looks like parking, log odds (tools/curbs.py)
        self.through = (None, None)                         # parking rate on the same curb of the same street beyond the intersection
        self.twltl = False; self.median = None; self.big = 0.0; self.shared = False


SIDES = [(), (P,), (B,), (P, B), (B, P), (B, F), (B, F, P), (P, F, B), (F,), (P, F), (F, P), (A,)]
ROOM = {s: sum(WIDTHS[k][0] for k in s) for s in SIDES}


def _side(o, i, s):
    """Measurements for one side of the street having the strips s."""
    f = {}
    hasp, hasb, hasf = P in s or A in s, B in s, F in s
    if hasp:
        r = o.park_rate[i]; q = o.park_rate[1 - i]
        f["park"] = 1; f["park_big"] = o.big; f["park_tag"] = o.park_tag[i]; f["park_meter"] = float(o.meters[i] > 0)
        f["park_rate"] = min(r, 0.6) if r is not None else 0.15
        f["park_none"] = float(r is not None and r < 0.03)
        f["park_other"] = min(q, 0.6) if q is not None else 0.15
        f["park_median"] = float(o.median == ("left", "right")[i])
        f["park_oneway"] = float(o.flow is not None)
        f["park_look"] = o.look[i]
        f["park_through"] = min(o.through[i], 0.6) if o.through[i] is not None else 0.1
    if A in s:
        f["angled"] = 1; f["angled_rate"] = o.angled[i]
    if hasb:
        f["bike"] = 1; f["bike_tag"] = o.bike[i]; f["bike_out"] = float(len(s) > 1 and s[0] == B)
    if hasf:
        f["buffer"] = 1; f["buffer_median"] = float(o.median == ("left", "right")[i]); f["buffer_big"] = o.big
    return f


def _middles(o):
    out = []
    if o.flow:
        for n in range(1, 7):
            out.append(([(D, o.flow)] * n, n * 8.0, n * 24.0))
    else:
        out.append(([(X, "both")], 8.0, 24.0))
        for a in range(1, 6):
            for b in range(1, 6):
                if a + b <= 8 and abs(a - b) <= 2:
                    i, u = [(D, "in")] * a, [(D, "out")] * b; w = (a + b) * 8.0; z = (a + b) * 24.0
                    out.append((i + u, w, z)); out.append((i + [(T, "both")] + u, w + 8.5, z + 16))
                    if o.w > 30:
                        out.append((i + [(M, None)] + u, w + 2, z + 16))
    return out


def _middle(o, mid):
    f = {}
    a = sum(1 for k, d in mid if k == D and d == "in"); b = sum(1 for k, d in mid if k == D and d == "out")
    tw = any(k == T for k, _ in mid); shared = mid[0][0] == X
    n = a + b + tw + (2 if shared else 0)
    f["lanes"] = n - 1; f["lanes_big"] = (n - 1) * o.big
    if o.osm_n:
        f["osm_lanes"] = min(1, abs(n - o.osm_n)); f["osm_lanes_far"] = max(0, min(3, abs(n - o.osm_n)) - 1)
    if o.state_n:
        f["state_lanes"] = min(2, abs(n - o.state_n))
    if o.osm_in is not None and not shared:
        f["osm_side"] = min(2, abs(a + tw * 0.5 - o.osm_in)) + min(2, abs(b + tw * 0.5 - o.osm_out))
    if not o.flow and not shared:
        f["uneven_in"] = float(a > b); f["uneven_out"] = float(b > a); f["uneven_two"] = float(abs(a - b) == 2)
    if tw:
        f["twltl"] = 1; f["twltl_tag"] = float(o.twltl)
    if any(k == M for k, _ in mid):
        f["median"] = 1
    if shared:
        f["shared"] = 1; f["shared_big"] = o.big; f["shared_mapped"] = float(o.shared)
    return f


def _vec(f):
    v = np.zeros(len(KEYS))
    for k, x in f.items():
        v[IX[k]] = x
    return v


def templates(o):
    """Every layout that could fit: its strips and the measurements that do not depend on where the boundaries fall."""
    ang = max(o.angled) > 0.25
    sides = [s for s in SIDES if (A not in s or ang) and (F not in s or o.w >= 24)]
    LV = {s: _vec(_side(o, 0, s)) for s in sides}; RV = {s: _vec(_side(o, 1, s)) for s in sides}
    mids = [(m, lo, hi, _vec(_middle(o, m))) for m, lo, hi in _middles(o)]
    out, pri = [], []
    for L in sides:
        for R in sides:
            room = o.w - ROOM[L] - ROOM[R]
            if room < 8:
                continue
            big = sum(WIDTHS[k][1] for k in L + R)
            both = B in L and B in R; one = (B in L) != (B in R)
            for m, lo, hi, mv in mids:
                if lo > room + 0.01 or hi + big < o.w or len(L) + len(m) + len(R) > 11:
                    continue
                left = [(k, (o.flow or "in") if k == B else None) for k in L]
                right = [(k, (o.flow or "out") if k == B else None) for k in reversed(R)]
                v = LV[L] + RV[R] + mv
                if (P in L or A in L) and (P in R or A in R):
                    v[IX["park_both"]] = 1; v[IX["park_both_two"]] = float(o.flow is None)
                v[IX["bike_both"]] = float(both and o.flow is not None); v[IX["bike_only_one"]] = float(one and o.flow is None)
                out.append(left + m + right); pri.append(v)
    return out, np.array(pri).reshape(-1, len(KEYS))


def _evidence(o):
    G = int(round(o.w / STEP)) + 1
    grid = np.arange(G) * STEP
    white = np.zeros(G); yellow = np.zeros(G); iw = np.zeros(G + 1); iy = np.zeros(G + 1)
    for l in o.lines:
        t = np.clip(1.25 - np.abs(grid - l["o"]) / 0.9, 0, 1) * l["q"]
        at = min(G - 1, max(0, int(round(l["o"] / STEP))))
        if l["k"] == "y":
            yellow = np.maximum(yellow, t); iy[at + 1] = max(iy[at + 1], l["q"])
        else:
            white = np.maximum(white, t); iw[at + 1] = max(iw[at + 1], l["q"])
    any_ = np.maximum(white, yellow); seen = min(1.0, max([l["q"] for l in o.lines], default=0.0))
    BF = np.zeros((7, G, max(IX[k] for k in ("med_miss",)) + 1))
    def put(kind, **f):
        for k, v in f.items():
            BF[kind, :, IX[k]] = v
    put(LANE, lane_hit=white, lane_miss_big=(1 - white) * o.big, lane_miss_small=(1 - white) * (1 - o.big), lane_miss_seen=(1 - white) * seen, lane_yellow=yellow)
    put(CENTRE, centre_hit=yellow, centre_miss_big=(1 - yellow) * o.big, centre_miss_small=(1 - yellow) * (1 - o.big), centre_miss_seen=(1 - yellow) * seen, centre_white=white * (1 - yellow))
    put(PARK, park_hit=white, park_miss=1 - white, park_miss_big=(1 - white) * o.big, side_yellow=yellow)
    put(BIKE, bike_hit=white, bike_miss=1 - white, side_yellow=yellow)
    put(BUF, buf_hit=any_, buf_miss=1 - any_)
    put(TURN, turn_hit=yellow, turn_miss=1 - yellow)
    put(MED, med_hit=yellow, med_miss=1 - yellow)
    return G, BF, np.cumsum(iw), np.cumsum(iy), np.array(o.cars, float).reshape(-1, 2)


def choose(o, th=None, top=3, measure=False):
    """-> [(chance, [(kind, dir, width)])] best first; with measure, also the measurements behind each."""
    th = weights() if th is None else th
    S, pri = templates(o)
    if not S:
        return []
    G, BF, cw, cy, cars = _evidence(o)
    segs = _segments(G, KM, KT, KT_IX, th, cars, cw, cy, o.big, IN_W, IN_Y, WD_BIG, WD2)
    ns = np.array([len(s) for s in S], np.int64)
    seqs = np.zeros((len(S), 11), np.int64); bts = np.zeros((len(S), 11), np.int64)
    for t, s in enumerate(S):
        seqs[t, :len(s)] = [k for k, _ in s]
        bts[t, :len(s) - 1] = [boundary(a, b) for a, b in zip(s, s[1:])]
    v, J = _fit_all(G, seqs, ns, bts, segs, BF @ th[:BF.shape[2]])
    v = v + pri @ th
    ok = v > -1e7
    if not ok.any():
        return []
    p = np.where(ok, np.exp(np.clip(v - v[ok].max(), -700, 0)), 0); p /= p.sum()
    out = []
    for t in np.argsort(-v)[:top]:
        if not ok[t]:
            break
        r = (float(p[t]), [(k, d, float(j) * STEP) for (k, d), j in zip(S[t], J[t])])
        if measure:
            f = pri[t].copy()
            _measure(seqs[t], ns[t], bts[t], J[t], KT, KT_IX, cars, cw, cy, o.big, BF, IN_W, IN_Y, WD_BIG, WD2, f)
            r += (f, float(v[t]))
        out.append(r)
    return out
