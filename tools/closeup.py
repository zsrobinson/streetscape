"""Close readings (tools/truth.json) take the place of the automatic reading in the published files.

A vision model looked at each of these streets on its own, enlarged and with a ruler (tools/sheets.py), and wrote down
what it saw. That is slower and better than the automatic reader, but nobody has checked it on the ground.
CLOSEUP=0 leaves them out. tools/evaluate.py always does, so the scores are of the automatic reading alone.
"""
import functools, json, math, os
from shapely.geometry import Point, Polygon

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
    return [(e["x"], e["y"], truth[e["slug"]]["legs"]) for e in json.load(open(os.path.join(HERE, "eval_sites.json"))) if e["slug"] in truth]


def readings(J):
    """Close readings made at this intersection, or {}"""
    c = J.area.centroid
    s = min(_sites(), key=lambda s: math.dist(s[:2], (c.x, c.y))) if ON else None
    return s[2] if s and math.dist(s[:2], (c.x, c.y)) < 60 else {}


def real(J, legs):
    """Leave out streets that turned out not to be there, such as a viaduct passing overhead."""
    R = readings(J)
    keep = [l for l in legs if not (R and R.get(which(l, R), {}).get("gone"))]
    return keep if len(keep) > 2 else legs


def curbs(J, legs, road):
    """Move a street's curbs to where the photo shows them when the city's file is out of date -> the pavement, widened to match"""
    R = readings(J)
    for l in legs:
        g = R.get(which(l, R)) if R else None
        if not g or g.get("sure", 3) < 2 or l["open"] or l.get("half") or l.get("whole_road") or not g.get("strips") or not g.get("curb"):
            continue
        # both offsets are from the street's centreline, which may have been drawn a little differently when it was read
        off = (g["at"][0] - l["at"][0]) * l["dir"][1] - (g["at"][1] - l["at"][1]) * l["dir"][0]
        lo, hi = (g["lo"] + off + c for c in g["curb"])
        if abs(sum(s["w"] for s in g["strips"]) - (hi - lo)) > 2 or not 9 < hi - lo < 115 or max(abs(lo - l["lo"]), abs(hi - l["hi"])) < 2.5:
            continue
        for new, old, side in ((lo, l["lo"], -1), (hi, l["hi"], 1)):
            if 2.5 < (new - old) * side < 14:                      # further out than on file: there is pavement the file lacks
                a = l["piece"].parallel_offset(abs(new), "right" if new > 0 else "left"); b = l["piece"].parallel_offset(abs(old) - 1, "right" if old > 0 else "left")
                if a.geom_type == b.geom_type == "LineString" and new * old > 0:
                    A, B = list(a.coords), list(b.coords)
                    if math.dist(A[0], B[0]) > math.dist(A[0], B[-1]):
                        B = B[::-1]
                    band = Polygon(A + B[::-1]).buffer(0)
                    road = road.union(band)
        l.update(was=(l["lo"], l["hi"]), lo=lo, hi=hi, width=hi - lo)
    return road


def layout(l, g, fit):
    """Lanes as read, stretched to the curbs on file. None when the reading was unsure or saw the curbs somewhere else."""
    S = g.get("strips")
    if not S or g.get("sure", 3) < 2 or l.get("half") or l.get("whole_road") or l.get("open"):
        return None
    if abs(sum(s["w"] for s in S) - l["width"]) > 3 or not any(s["k"] in MOVE[:3] for s in S):
        return None
    flow = {"two": None}.get(g["flow"], g["flow"]); ways = {s.get("d") for s in S if s["k"] in MOVE[:3]}
    if flow and ways != {flow}:
        return None
    out = [{k: s[k] for k in ("k", "w", "d", "to") if s.get(k) and (k != "d" or s["k"] in MOVE)} for s in S]
    if any(s["k"] in MOVE and "d" not in s for s in out):
        return None
    out = fit(out, l["width"])
    return (out, flow) if min(s["w"] for s in out) >= 1.4 else None


def crossing(l, g, base, snap, road):
    """The crosswalk as read: its kind, and its line at the distance up the street that was measured."""
    if g.get("sure", 3) < 2:
        return None
    if g["xw"] == "none" or not g.get("xw_at"):
        return g["xw"], None
    a, b = base; n = l["dir"]; m = Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    now = (m.x - l["exit"][0]) * n[0] + (m.y - l["exit"][1]) * n[1]; v = sum(g["xw_at"]) / 2 - now
    p, q = snap(road, (a[0] + n[0] * v, a[1] + n[1] * v), (b[0] + n[0] * v, b[1] + n[1] * v)); L = math.dist(a, b)
    return g["xw"], [p, q] if 0.7 * L < math.dist(p, q) < 1.45 * L else [(a[0] + n[0] * v, a[1] + n[1] * v), (b[0] + n[0] * v, b[1] + n[1] * v)]


def apply(J, legs, corners, road, snap, fit, clash):
    """Put the readings of this intersection in place -> bump-outs to draw as already built"""
    R = readings(J); got = {}
    for i, l in enumerate(legs):
        g = R.get(which(l, R)) if R else None
        if not g:
            continue
        got[i] = g; easy = g.get("sure", 3) == 3
        lay = layout(l, g, fit)
        if lay:
            l["strips"], l["flow"] = lay; l["sure"] = 3 if easy else 2; l["read"] = True; l["why"] = ["Each lane was measured on the 2025 photo."] + ([] if easy else ["Some of it was hard to make out."])
        x = crossing(l, g, l["geo_cross"], snap, road)
        if x:
            mid = lambda c: ((c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2)
            near = math.dist((sum(p[0] for p in x[1]) / 2, sum(p[1] for p in x[1]) / 2), mid(l["geo_cross"])) < 140 if x[1] else False
            if near and (l["xw"] == "none" or math.dist(mid(l["cross"]), mid(x[1])) > 6) and not any(clash(x[1], m["cross"]) for m in legs if m is not l):
                l["cross"] = x[1]
            l["xw"] = x[0]; l["xw_sure"] = 3 if easy else 2
    return bumps(legs, corners, got)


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


def _bump(l, g, side):
    """[depth, reach] of a bump-out on one side, measured from the curb in use rather than the one on file"""
    v = (g.get("bump") or {}).get(side)
    if not v or "was" not in l:
        return v
    d = v[0] + (l["was"][0] - l["lo"] if side == "L" else l["hi"] - l["was"][1])
    return [d, v[1]] if d >= 2.5 else None


def bumps(legs, corners, got):
    """Curb extensions seen in the photo that the city's curb data lacks, as built bump-outs the app can draw. got: leg index -> reading"""
    out = []
    for i, c in enumerate(corners):
        A, B = (got.get(k, {}).get("bump") or {} for k in (c["legA"], c["legB"]))
        a, b = _bump(legs[c["legA"]], got.get(c["legA"], {}), "R"), _bump(legs[c["legB"]], got.get(c["legB"], {}), "L")
        if not c["ok"]:
            for l, side, v, made in ((legs[c["legA"]], "R", a, A.get("made")), (legs[c["legB"]], "L", b, B.get("made"))):
                if v and v[0] >= 2.5:
                    out.append({"kind": "area", "id": f"seen{i}{side}", "pts": _strip(l, side, v), "finish": "paint" if made == "paint" else "concrete", "color": 0, "built": True})
            continue
        if not (a or b):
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
