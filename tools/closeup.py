"""Close readings (tools/truth.json) take the place of the automatic reading in the published files.

A vision model looked at each of these streets on its own, enlarged and with a ruler (tools/sheets.py), and wrote down
what it saw. That is slower and better than the automatic reader, but nobody has checked it on the ground.
CLOSEUP=0 leaves them out. tools/evaluate.py always does, so the scores are of the automatic reading alone.
"""
import functools, json, math, os
import numpy as np
from scipy import ndimage
from shapely.geometry import Point, Polygon
import paint

HERE = os.path.dirname(os.path.abspath(__file__))
ON = os.environ.get("CLOSEUP") != "0"
MOVE = ("drive", "turn", "bus", "bike")


def which(l, readings):
    """The reading that belongs to street l: same place on the ground, same direction."""
    best = None
    for i, g in readings.items():
        dx, dy = g["at"][0] - l["at"][0], g["at"][1] - l["at"][1]
        if g["dir"][0] * l["dir"][0] + g["dir"][1] * l["dir"][1] > 0.95:
            off = abs(dx * l["dir"][1] - dy * l["dir"][0])
            if off < 6 and math.hypot(dx, dy) < 40 and (best is None or off < best[0]):
                best = (off, i)
    return best and best[1]


@functools.lru_cache(maxsize=1)
def _sites():
    truth = json.load(open(os.path.join(HERE, "truth.json")))
    return [(e["x"], e["y"], truth[e["slug"]]["legs"], truth[e["slug"]].get("walks") or []) for e in json.load(open(os.path.join(HERE, "eval_sites.json"))) if e["slug"] in truth]


def readings(J):
    """Close readings made at this intersection, or {}"""
    c = J.area.centroid
    s = min(_sites(), key=lambda s: math.dist(s[:2], (c.x, c.y))) if ON else None
    return s[2] if s and math.dist(s[:2], (c.x, c.y)) < 60 else {}


def walks(J):
    """Painted crosswalks seen here that belong to none of the streets, such as across a slip lane"""
    c = J.area.centroid
    s = min(_sites(), key=lambda s: math.dist(s[:2], (c.x, c.y))) if ON else None
    return s[3] if s and math.dist(s[:2], (c.x, c.y)) < 60 else []


def real(J, legs):
    """Leave out streets that turned out not to be there, such as a viaduct passing overhead."""
    R = readings(J)
    return [l for l in legs if not (R and R.get(which(l, R), {}).get("gone"))]


def curbs(J, legs, road):
    """Move a street's curbs to where the photo shows them when the city's file is out of date -> the pavement, widened to match"""
    R = readings(J)
    for l in legs:
        g = R.get(which(l, R)) if R else None
        if not g or not g.get("strips") or not g.get("curb") or l["open"] and g.get("sure", 3) < 2:
            continue
        # both offsets are from the street's centreline, which may have been drawn a little differently when it was read
        off = (g["at"][0] - l["at"][0]) * l["dir"][1] - (g["at"][1] - l["at"][1]) * l["dir"][0]
        lo, hi = (g["lo"] + off + c for c in g["curb"])
        if abs(sum(s["w"] for s in g["strips"]) - (hi - lo)) > 2 or not 9 < hi - lo < 115 or max(abs(lo - l["lo"]), abs(hi - l["hi"])) < 2.5 and abs(hi - lo - l["width"]) < 2.5:
            continue
        for new, old, side in ((lo, l["lo"], -1), (hi, l["hi"], 1)):
            if 2.5 < (new - old) * side < 21:                      # further out than on file: there is pavement the file lacks
                a = l["piece"].parallel_offset(abs(new), "right" if new > 0 else "left"); b = l["piece"].parallel_offset(abs(old) - 1, "right" if old > 0 else "left")
                if a.geom_type == b.geom_type == "LineString" and new * old > 0:
                    A, B = list(a.coords), list(b.coords)
                    if math.dist(A[0], B[0]) > math.dist(A[0], B[-1]):
                        B = B[::-1]
                    band = Polygon(A + B[::-1]).buffer(0)
                    road = road.union(band)
                    road = road.union(road.buffer(1.5).buffer(-1.5).intersection(band.buffer(3)))      # no slivers where it meets the pavement on file
        l.update(was=(l["lo"], l["hi"]), lo=lo, hi=hi, width=hi - lo)
    return road


def layout(l, g, fit):
    """Lanes as read, stretched to the curbs on file. None when the reading was unsure or saw the curbs somewhere else."""
    S = g.get("strips")
    if not S:
        return None
    if abs(sum(s["w"] for s in S) - l["width"]) > 3 or not any(s["k"] in MOVE[:3] for s in S):
        return None
    flow = {"two": None}.get(g["flow"], g["flow"]); ways = {s.get("d") for s in S if s["k"] in MOVE[:3] and not (s["k"] == "turn" and s.get("d") == "both")}
    if flow and ways != {flow}:
        return None
    out = [{k: s[k] for k in ("k", "w", "d", "to", "also") if s.get(k) and (k != "d" or s["k"] in MOVE) and (k != "also" or s.get("d") == "in" and s["k"] in ("drive", "bus"))} for s in S]
    if any(s["k"] in MOVE and "d" not in s for s in out):
        return None
    ins = [q for q in out if q["k"] in MOVE[:3] and q.get("d") == "in"]
    if len(ins) > 1:                 # no arrow in sight: the outermost lane turns to its own side, as 99% of those with an arrow do
        for q, to in ((ins[0], "right"), (ins[-1], "left")):
            if q["k"] == "turn" and not q.get("to"):
                q["to"] = to
    out = fit(out, l["width"])
    if min(s["w"] for s in out) < 1 or any(not 6.9 <= s["w"] <= 24 for s in out if s["k"] in MOVE[:3]):
        return None                                  # stretching it to these curbs gave a lane nobody would paint
    return out, flow


def slant(img, l, g):
    """How the crosswalk runs across the street. The reading says how far up it is at the middle and how deep;
    this turns and nudges it until the paint lines up best -> (feet up the street at the middle, slope), or None"""
    near, far = sorted(g["xw_at"]); d = max(4.0, far - near); v = (near + far) / 2
    lo, hi = l["lo"], l["hi"]; mid = (lo + hi) / 2; half = (hi - lo) / 2
    if not img or not img.ok or not 5 < half < 60:
        return None
    ds = 0.25; reach = 1.3 * half + d / 2 + 12
    s = np.arange(v - reach, v + reach, ds); o = np.arange(lo + 1, hi - 1, 0.5)
    lum = paint.straighten(img, l["piece"], s, o) @ np.array([0.3, 0.59, 0.11], np.float32)
    # paint is brighter than the road around it, in sun and in shade
    road = ndimage.percentile_filter(lum[::4, ::2], 35, size=(15, 15)); road = np.kron(road, np.ones((4, 2)))[:lum.shape[0], :lum.shape[1]]
    P = np.clip(lum / np.maximum(road, 12) - 1.12, 0, 0.6)
    t = np.arange(-d / 2 - 5, d / 2 + 5, ds); inside = np.abs(t) < d / 2 - 0.5; outside = np.abs(t) > d / 2 + 1; cols = np.arange(len(o))
    edge = [np.abs(t - k * d / 2) < 1.6 for k in (-1, 1)]
    line = lambda c: list(zip(*(((p[0] - l["exit"][0]) * n[0] + (p[1] - l["exit"][1]) * n[1], (p[0] - l["exit"][0]) * n[1] - (p[1] - l["exit"][1]) * n[0]) for n in (l["dir"],) for p in c)))
    S, O = line(l["geo_cross"]); usual = max(-1.2, min(1.2, (S[1] - S[0]) / (O[1] - O[0]))) if abs(O[1] - O[0]) > 5 else 0.0
    def score(dv, m):
        r = np.round((v + dv + m * (o - mid) + t[:, None] - s[0]) / ds).astype(int).clip(0, len(s) - 1)
        prof = P[r, cols].mean(1)
        fits = prof[inside].mean() - prof[outside].mean() if g["xw"] == "ladder" else sum(np.sort(prof[e])[-3:].mean() for e in edge) / 2 - np.median(prof)
        # most crosswalks run square to the street or from corner to corner; anything else needs clearer paint
        return fits * (1 - 0.35 * min(abs(m), abs(m - usual), 1)) - 0.004 * abs(dv), v + dv, m
    top = max(score(dv, m) for m in np.linspace(-1.2, 1.2, 61) for dv in np.arange(-4, 4.1, 0.5))
    if top[0] <= 0.05:
        return None
    if l["xw"] != "none":
        # the automatic reader looked at more than brightness: where its line fits about as well, it stays
        S, O = line(l["cross"])
        m0 = (S[1] - S[0]) / (O[1] - O[0]) if abs(O[1] - O[0]) > 5 else 9; at = S[0] + m0 * (mid - O[0]) - v
        stay = max(score(at + k, m0)[0] for k in (-1.5, -1, -0.5, 0, 0.5, 1, 1.5)) + 0.006 * abs(at) if abs(at) < 6 and abs(m0) < 1.2 else 0
        # a small tilt at a square corner is more often a stop bar or a car than a crooked crosswalk
        square = abs(m0) < 0.14 and abs(usual) < 0.14 and abs(top[2]) < 0.5
        if stay > (0.35 if square else 0.72) * top[0]:
            return "keep"
    return top[1], top[2]


def unpainted(l):
    """Which lines between lanes of one direction are not painted: the reader said so, and where there are several, none was detected there. 0 is the line right of the first strip."""
    S = l["strips"]; x = 0; out = []
    for i, (a, b) in enumerate(zip(S, S[1:])):
        x += a["w"]
        if a["k"] in MOVE[:3] and b["k"] in MOVE[:3] and a.get("d") == b.get("d") in ("in", "out") and (l["bare"] == 1 or not any(abs(m["o"] - l["lo"] - x) < 2.5 for m in l["marks"])):
            out.append(i)
    return out


_mid = lambda c: ((c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2)


def _place(l, at, snap, road):
    """A crossing from its distance up the street at the middle and its slope"""
    s, m = at; mid = (l["lo"] + l["hi"]) / 2; C, N = paint.frame(l["piece"], [s + m * (o - mid) for o in (l["lo"], l["hi"])])
    p, q = (tuple(c + k * o) for c, k, o in zip(C, N, (l["lo"], l["hi"])))
    P, Q = snap(road, p, q); L = math.dist(p, q)
    return [P, Q] if 0.75 * L < math.dist(P, Q) < 1.4 * L else [p, q]


def settle(l, g):
    """Distances up the street were counted from where it met the intersection when it was read. Where that point has moved since, count from the new one."""
    m = g.get("mouth") or l["exit"]; by = (m[0] - l["exit"][0]) * l["dir"][0] + (m[1] - l["exit"][1]) * l["dir"][1]
    if abs(by) < 2:
        return g
    add = lambda v: [e + by if isinstance(e, (int, float)) else e for e in v] if v else v
    return dict(g, xw_at=add(g.get("xw_at")), xw_ends=add(g.get("xw_ends")), bump={k: [v[0], v[1] + by] if isinstance(v, list) else v for k, v in g["bump"].items()} if g.get("bump") else g.get("bump"))


def crossing(l, g, base, snap, road, img=None):
    """The crosswalk as read: its kind, and its line at the distance up the street that was measured."""
    if g.get("sure", 3) < 2 and not (g.get("xw_line") or g.get("xw_seen")):
        return None
    if g["xw"] == "none" or not (g.get("xw_at") or g.get("xw_line")):
        return g["xw"], None, False
    if g.get("xw_line"):
        # both painted ends were marked on the photo; they only move the last bit to the curb on file
        n = l["dir"]; p, q = sorted((tuple(e) for e in g["xw_line"]), key=lambda e: (e[0] - l["exit"][0]) * n[1] - (e[1] - l["exit"][1]) * n[0])
        P, Q = snap(road, p, q)
        return g["xw"], [P if math.dist(P, p) < 4 else p, Q if math.dist(Q, q) < 4 else q], True
    a, b = base; n = l["dir"]; m = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    now = (m.x - l["exit"][0]) * n[0] + (m.y - l["exit"][1]) * n[1]; v = sum(g["xw_at"]) / 2 - now
    ends = g.get("xw_ends")
    if ends and all(isinstance(e, (int, float)) for e in ends) and abs(ends[1] - ends[0]) < 1.9 * l["width"]:
        # read at both curbs: the paint fit only has to agree or stay out of it
        lo, hi = l.get("was", (l["lo"], l["hi"])); mid = (lo + hi) / 2; m = (ends[1] - ends[0]) / (hi - lo); v = sum(ends) / 2
        fit = slant(img, dict(l, xw="none"), dict(g, xw_at=[v - 5, v + 5] if abs(v - sum(g["xw_at"]) / 2) > 8 else g["xw_at"]))
        near = isinstance(fit, tuple) and abs(fit[0] - v) + abs(fit[1] - m) * (hi - lo) / 2 < 4.5      # at either curb
        return g["xw"], _place(l, fit if near else (v, m), snap, road), True
    fit = slant(img, l, g)
    if fit == "keep":
        return g["xw"], None, False
    if fit:
        return g["xw"], _place(l, fit, snap, road), True
    p, q = snap(road, (a[0] + n[0] * v, a[1] + n[1] * v), (b[0] + n[0] * v, b[1] + n[1] * v)); L = math.dist(a, b)
    return g["xw"], [p, q] if 0.7 * L < math.dist(p, q) < 1.45 * L else [(a[0] + n[0] * v, a[1] + n[1] * v), (b[0] + n[0] * v, b[1] + n[1] * v)], False


def apply(J, legs, corners, road, snap, fit, clash, img=None):
    """Put the readings of this intersection in place -> bump-outs to draw as already built"""
    R = readings(J); got = {}; moves = []
    for i, l in enumerate(legs):
        g = R.get(which(l, R)) if R else None
        if not g:
            continue
        g = settle(l, g); got[i] = g; easy = g.get("sure", 3) == 3
        lay = layout(l, g, fit) if g.get("sure", 3) > 1 or l["sure"] == 1 else None
        if lay and g.get("sure", 3) == 1:
            l["strips"], l["flow"] = lay; l["why"] = ["This street was measured on the 2025 photo, but shade or a bridge hides much of it."]
        elif lay:
            l["strips"], l["flow"] = lay; l["sure"] = 3 if easy else 2; l["read"] = True; l["paved"] = g.get("paved"); l["centre"] = g.get("centre") is not None; l["bare"] = g.get("bare", 0); l["park"] = g.get("park"); l["open"] = False; l["why"] = ["Each lane was measured on the 2025 photo."] + ([] if easy else ["Some of it was hard to make out."])
        x = crossing(l, g, l["geo_cross"], snap, road, img)
        if x:
            if g.get("xw_line") and x[1]:
                l["cross"] = x[1]; l["marked"] = True
            elif x[1] and math.dist(_mid(x[1]), _mid(l["geo_cross"])) < 220 and (x[2] or l["xw"] == "none" or math.dist(_mid(l["cross"]), _mid(x[1])) > 6):
                moves.append((l, x[1]))
            elif x[0] == "none" and l["seg"] == -1:
                l["cross"] = l["geo_cross"]
            l["xw"] = x[0]; l["xw_sure"] = 3 if easy or g.get("xw_line") or g.get("xw_seen") else 2
    # crosswalks the automatic reader found: same place, but turned to follow the paint
    for i, l in enumerate(legs):
        if l["xw"] != "none" and not l.get("marked") and (i not in got or got[i].get("sure", 3) < 2):
            if any(m.get("marked") and clash(l["cross"], m["cross"]) for m in legs):
                l["xw"], l["cross"] = "none", l["geo_cross"]      # already counted for the street it belongs to
                continue
            at = [((p[0] - l["exit"][0]) * l["dir"][0] + (p[1] - l["exit"][1]) * l["dir"][1]) for p in l["cross"]]
            turned = slant(img, l, {"xw": l["xw"], "xw_at": [sum(at) / 2 - 5, sum(at) / 2 + 5]})
            if turned and turned != "keep":
                c = _place(l, turned, snap, road)
                if math.dist(*c) > 0.85 * math.dist(*l["cross"]):
                    moves.append((l, c))
    # a neighbour may have to move out of the way first; one with no paint does not hold up one that has it
    for last in (False, True):
        for l, c in moves[:]:
            if not any(clash(c, m["cross"]) for m in legs if m is not l and (m["xw"] != "none" or not last)):
                l["cross"] = c; moves.remove((l, c))
    return bumps(legs, corners, got, road)


def _strip(l, side, v):
    """A bump-out along one curb as plain outline points, for corners too irregular to round off"""
    d = max(0.0, min(12.0, float(v[0]))); far = max(6.0, min(l["run"] - 2, float(v[1]))); near = min(0.0, far - 10)
    n = l["dir"]; o, k = (l["lo"], 1) if side == "L" else (l["hi"], -1)
    # offsets count to the right of someone looking away from the intersection
    P = lambda s, w: (l["at"][0] + n[0] * (s - _s(l)) + n[1] * w, l["at"][1] + n[1] * (s - _s(l)) - n[0] * w)
    back = o - k * 4      # tucked under the curb, which may be a little off
    return [P(near, back), P(near, o + k * d), P(max(near + 1, far - d), o + k * d), P(far, o), P(far, back)]


def _s(l):
    """How far up the street its `at` point lies, counted from the mouth"""
    return (l["at"][0] - l["exit"][0]) * l["dir"][0] + (l["at"][1] - l["exit"][1]) * l["dir"][1]


def _built(l, side, v, road):
    """Does the curb on file already step in where the bump-out was seen? Then it needs no second one."""
    n = l["dir"]; o, k = (l["lo"], 1) if side == "L" else (l["hi"], -1); a = max(2.0, v[1] * 0.3); z = max(a + 4, v[1] - v[0])
    P = lambda s, w: (l["at"][0] + n[0] * (s - _s(l)) + n[1] * w, l["at"][1] + n[1] * (s - _s(l)) - n[0] * w)
    q = Polygon([P(a, o + k), P(z, o + k), P(z, o + k * (v[0] - 0.5)), P(a, o + k * (v[0] - 0.5))])
    return q.intersection(road).area < 0.4 * q.area


def _bump(l, g, side, road):
    """[depth, reach] of a bump-out on one side, measured from the curb in use rather than the one on file"""
    v = (g.get("bump") or {}).get(side)
    if not v:
        return None
    d = v[0]
    if "was" in l:
        d += l["was"][0] - l["lo"] if side == "L" else l["hi"] - l["was"][1]
    # it takes the space beside the curb, never a lane people drive or ride in
    room = 0.0
    for s in l["strips"] if side == "L" else l["strips"][::-1]:
        if s["k"] in MOVE or s["k"] == "rail":
            break
        room += s["w"]
    d = min(d, room + 0.3)
    return [d, v[1]] if d >= 2.5 and not _built(l, side, [d, v[1]], road) else None


def bumps(legs, corners, got, road):
    """Curb extensions seen in the photo that the city's curb data lacks, as built bump-outs the app can draw. got: leg index -> reading"""
    out = []
    def straight(i, a, b, A, B, c):
        return [{"kind": "area", "id": f"seen{i}{side}", "pts": _strip(l, side, v), "finish": "paint" if made == "paint" else "concrete", "color": 0, "built": True}
                for l, side, v, made in ((legs[c["legA"]], "R", a, A.get("made")), (legs[c["legB"]], "L", b, B.get("made"))) if v and v[0] >= 2.5]
    for i, c in enumerate(corners):
        A, B = (got.get(k, {}).get("bump") or {} for k in (c["legA"], c["legB"]))
        a, b = _bump(legs[c["legA"]], got.get(c["legA"], {}), "R", road), _bump(legs[c["legB"]], got.get(c["legB"], {}), "L", road)
        if not c["ok"]:
            out += straight(i, a, b, A, B, c)
            continue
        if not (a or b):
            continue
        # where the mouth on file sits far back from the corner, a rounded shape from the corner would be far too long
        far = max(((legs[k]["exit"][0] - c["pi"][0]) * legs[k]["dir"][0] + (legs[k]["exit"][1] - c["pi"][1]) * legs[k]["dir"][1] for k, v in ((c["legA"], a), (c["legB"], b)) if v), default=0)
        if far > 35:
            out += straight(i, a, b, A, B, c)
            continue
        d = lambda v: max(0.0, min(12.0, float(v[0]))) if v else 0.0
        # lengths run from the point where the two curb lines would meet
        def ext(v, l):
            if not v:
                return 10.0
            back = (l["exit"][0] - c["pi"][0]) * l["dir"][0] + (l["exit"][1] - c["pi"][1]) * l["dir"][1]
            return round(max(8.0, min(80.0, back + v[1])), 1)
        dA, dB = d(a), d(b)
        if max(dA, dB) < 2.5:
            continue
        made = (A.get("made") if a else B.get("made")) or "concrete"
        out.append({"kind": "bump", "id": f"seen{i}", "corner": i, "dA": round(dA, 1), "dB": round(dB, 1), "lA": ext(a, legs[c["legA"]]), "lB": ext(b, legs[c["legB"]]),
                    "r": 8, "finish": "paint" if made == "paint" else "concrete", "color": 0, "built": True})
    return out
