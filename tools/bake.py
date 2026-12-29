"""Bake every intersection in Baltimore into the small files the app loads.

For each junction (tools/junctions.py) this derives the model the editor starts from: a clean
curb line, the streets that leave it with their curb-to-curb width, corners with fitted tangent
lines, and what is painted between the curbs today (tools/lanes.py, tools/paint.py).

Output coordinates are local feet: x east of the intersection centre, y SOUTH of it (screen
orientation), so the app never has to flip an axis.

usage: python3 tools/bake.py                 every intersection (4 processes)
       python3 tools/bake.py SLUG [SLUG ...]  just these, printed as they go
"""
import collections, json, math, multiprocessing as mp, os, re, sys, time
import numpy as np
from pyproj import Transformer
from shapely import make_valid
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge, substring, unary_union
import bend, blocks, closeup, junctions, lanes, paint
from city import City, ROOT, title, unit

TO_LL = Transformer.from_crs(2248, 4326, always_xy=True)
TO_WM = Transformer.from_crs(2248, 3857, always_xy=True)
# The city's coordinates are on the North American datum and web maps are on the global one, which has drifted from it.
# pyproj treats the two as equal, so the gap is added by hand: feet east and north, measured by matching the state's photo
# in both systems at 30 places across the city (all within a quarter of a foot).
DATUM = (-0.6, 2.75)
OUT = os.environ.get("OUT") or os.path.join(ROOT, "public", "data")
NEW = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "new_streets.json")))
MORE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "more_streets.json")))
FIXES = os.path.join(ROOT, "tools", "intersections.json")
HALF = 210.0
CURB_YEAR = "2000 to 2008"


def fit_line(pts):
    """Total least squares line through pts -> (centroid, unit direction, rms)."""
    n = len(pts)
    mx = sum(p[0] for p in pts) / n; my = sum(p[1] for p in pts) / n
    sxx = sum((p[0] - mx) ** 2 for p in pts); syy = sum((p[1] - my) ** 2 for p in pts)
    sxy = sum((p[0] - mx) * (p[1] - my) for p in pts)
    ang = 0.5 * math.atan2(2 * sxy, sxx - syy)
    dx, dy = math.cos(ang), math.sin(ang)
    rms = math.sqrt(sum(((p[0] - mx) * -dy + (p[1] - my) * dx) ** 2 for p in pts) / n)
    return (mx, my), (dx, dy), rms


def parts(g, kind):
    return [x for x in (g.geoms if hasattr(g, "geoms") else [g]) if x.geom_type == kind and not x.is_empty]


def heading(line, s, reach=12.0):
    a = line.interpolate(max(s - reach, 0)); b = line.interpolate(min(s + reach, line.length))
    return unit(b.x - a.x, b.y - a.y)


def chord(road, p, d, reach=150.0):
    """The stretch of pavement across the street at p, square to direction d -> (left, right) offsets in feet."""
    n = (d[1], -d[0])                                     # right of travel, y pointing north
    line = LineString([(p[0] - n[0] * reach, p[1] - n[1] * reach), (p[0] + n[0] * reach, p[1] + n[1] * reach)])
    best = None
    for g in parts(line.intersection(road), "LineString"):
        o = sorted((c[0] - p[0]) * n[0] + (c[1] - p[1]) * n[1] for c in (g.coords[0], g.coords[-1]))
        gap = 0 if o[0] <= 2 and o[1] >= -2 else min(abs(o[0]), abs(o[1]))
        if gap < 20 and (best is None or gap < best[0]):
            best = (gap, o)
    return best[1] if best else None


def measure(road, leg):
    """Curb-to-curb frame of a street: offsets of both curbs from its centreline, away from the flare at its mouth."""
    piece, L = leg["piece"], leg["piece"].length
    lo_s, hi_s = (30.0, min(L - 8, 120.0)) if L > 60 else (L * 0.4, L * 0.75)
    got = []
    s = lo_s
    while s <= hi_s + 0.1:
        p = piece.interpolate(s)
        c = chord(road, (p.x, p.y), heading(piece, s))
        if c:
            got.append((s, c[0], c[1]))
        s += 6.0
    if not got:
        return None
    w = sorted(c[2] - c[1] for c in got)
    near = [c for c in got if c[2] - c[1] <= w[len(w) // 4] * 1.25 + 1.5]   # skip driveways and side-street mouths
    lo = sorted(c[1] for c in near)[len(near) // 2]; hi = sorted(c[2] for c in near)[len(near) // 2]
    return lo, hi, got


def other_half(road, leg, taken, rails):
    """The city draws some divided streets as a single line down one side. Find the roadway across the median, if there is one.
    -> (offset of its middle from leg's line, its half width) or None"""
    piece, L = leg["piece"], leg["piece"].length
    if L < 40:
        return None
    found = {1: [], -1: []}; split = {1: 0, -1: 0}; n = 0
    for s in np.arange(min(25.0, L * 0.4), min(L - 6, 110.0), 7.0):
        p = piece.interpolate(s); h = heading(piece, s); u = (h[1], -h[0]); n += 1
        cut = LineString([(p.x - u[0] * 110, p.y - u[1] * 110), (p.x + u[0] * 110, p.y + u[1] * 110)]).intersection(road)
        spans = sorted(sorted((c[0] - p.x) * u[0] + (c[1] - p.y) * u[1] for c in (g.coords[0], g.coords[-1])) for g in parts(cut, "LineString"))
        for side in (1, -1):
            # the median may start some way back from the corner: until then both halves are one stretch of pavement
            whole = [(a, b) for a, b in spans if a < 0 < b and (b > leg["hi"] + 12 if side > 0 else a < leg["lo"] - 12)]
            if whole:
                a, b = (leg["hi"] + 2, whole[0][1]) if side > 0 else (whole[0][0], leg["lo"] - 2)
                if 10 < b - a < 62:
                    found[side].append(((a + b) / 2, b - a))
                continue
            gaps = [(a - leg["hi"], a, b) if side > 0 else (leg["lo"] - b, a, b) for a, b in spans if (a > leg["hi"] - 1 if side > 0 else b < leg["lo"] + 1)]
            if gaps:
                g, a, b = min(gaps)
                if 1.5 < g < 34 and 10 < b - a < 62:
                    split[side] += 1
                    found[side].append(((a + b) / 2, b - a))
    for side, v in found.items():
        if len(v) < max(3, 0.65 * n) or split[side] < 3:
            continue
        mids = sorted(m for m, _ in v); mid = mids[len(mids) // 2]; w = sorted(w for _, w in v)[len(v) // 2]
        if sum(abs(m - mid) < 5 for m in mids) < 0.75 * len(mids) or w < 17 or sum(abs(x - w) < 7 for _, x in v) < 0.75 * len(v):
            continue                                                  # a sliver between two islands, or a shape too uneven to trust
        q = piece.interpolate(min(45.0, L * 0.55)); h = heading(piece, min(45.0, L * 0.55)); at = Point(q.x + h[1] * mid, q.y - h[0] * mid)
        if any(t.distance(at) < w / 2 + 3 for t in taken):         # that is some other street
            continue
        if any(r.distance(at) < w / 2 for r in rails):             # tracks, not a roadway
            continue
        return mid, w / 2
    return None


def fit_corner(road, l1, l2):
    """The curb between two neighbouring streets, with a straight line fitted to each side of its curve."""
    def side(l, right):
        n = (l["dir"][1], -l["dir"][0]); o = l["hi"] if right else l["lo"]
        return (l["at"][0] + n[0] * o, l["at"][1] + n[1] * o)
    p, q = side(l1, True), side(l2, False)                # streets run clockwise, so l1's right curb meets l2's left curb
    rings = [r for g in parts(road, "Polygon") for r in [g.exterior, *g.interiors]]
    ring = min(rings, key=lambda r: Point(p).distance(r) + Point(q).distance(r))
    if Point(p).distance(ring) > 4 or Point(q).distance(ring) > 4:
        return {"ok": False, "why": "This corner sits on an island."}
    sp, sq = ring.project(Point(p)), ring.project(Point(q))
    lo, hi = sorted((sp, sq))
    path = substring(ring, lo, hi)
    if path.length > ring.length / 2:
        joined = linemerge([g for g in (substring(ring, hi, ring.length), substring(ring, 0, lo)) if g.length > 0]) if lo > 0 or hi < ring.length else path
        path = joined
    if path.geom_type != "LineString" or path.length < 20 or path.length > 420:
        return {"ok": False, "why": "The curb here is not a simple corner."}
    n = int(path.length)
    P = [path.interpolate(float(s)) for s in range(n + 1)]
    P = [(pt.x, pt.y) for pt in P]
    if math.dist(P[0], p) > math.dist(P[-1], p):
        P.reverse()
    head = [math.atan2(P[min(k + 2, n)][1] - P[max(k - 2, 0)][1], P[min(k + 2, n)][0] - P[max(k - 2, 0)][0]) for k in range(n + 1)]
    dh = [((head[k + 1] - head[k] + math.pi) % (2 * math.pi)) - math.pi for k in range(n)]
    # the corner's curve: the run of steady turning with the largest total, allowing brief straight bits inside it
    best = (0.0, 0, 0); k = 0; tol = math.radians(0.8)
    while k < n:
        if abs(dh[k]) > tol:
            j = k; sign = dh[k] > 0; tot = 0.0; last = k; calm = 0
            while j < n and calm <= 4 and not (abs(dh[j]) > tol and (dh[j] > 0) != sign):
                if abs(dh[j]) > tol:
                    last = j; calm = 0
                else:
                    calm += 1
                tot += dh[j]; j += 1
            if abs(tot) > abs(best[0]):
                best = (tot, k, last + 1)
            k = last + 1
        else:
            k += 1
    tot, i0, i1 = best
    c = {"ok": False, "path": P}
    if abs(tot) < math.radians(30):
        return {**c, "why": "The curb here has no clear corner."}
    A = P[max(0, i0 - 45): max(0, i0 - 1)]; B = P[min(n, i1 + 2): min(n + 1, i1 + 46)]
    # too little straight curb: borrow the street's own direction through the curve's end
    def line(pts, end, away, leg):
        if len(pts) >= 8:
            (x, y), d, rms = fit_line(pts)
            if rms <= 2.0:
                return (x, y), d if (away[0] - end[0]) * d[0] + (away[1] - end[1]) * d[1] >= 0 else (-d[0], -d[1])
        return end, leg["dir"]
    (ax, ay), (adx, ady) = line(A, P[i0], P[0], l1)
    (bx, by), (bdx, bdy) = line(B, P[i1], P[-1], l2)
    den = adx * bdy - ady * bdx
    theta = math.degrees(math.acos(max(-1, min(1, adx * bdx + ady * bdy))))
    if abs(den) < 0.3 or not 35 <= theta <= 145:
        return {**c, "why": "The curbs here do not meet at a regular angle."}
    t = ((bx - ax) * bdy - (by - ay) * bdx) / den
    pi = (ax + adx * t, ay + ady * t)
    if math.dist(pi, P[(i0 + i1) // 2]) > 60:
        return {**c, "why": "The curbs here do not meet at a regular angle."}
    # the fitted lines must run along the curb they stand for, or a bump-out drawn from them would float
    path_ = LineString(P)
    ra = (P[0][0] - pi[0]) * adx + (P[0][1] - pi[1]) * ady; rb = (P[-1][0] - pi[0]) * bdx + (P[-1][1] - pi[1]) * bdy
    for r, d in ((ra, (adx, ady)), (rb, (bdx, bdy))):
        if r < 14 or Point(pi[0] + d[0] * r, pi[1] + d[1] * r).distance(path_) > 5:
            return {**c, "why": "There is too little straight curb next to this corner."}
    return {"ok": True, "path": P, "pi": pi, "a": (adx, ady), "b": (bdx, bdy), "angle": theta, "radius": max((i1 - i0) - 4, 0) / abs(tot)}


def one_each(legs):
    """Where a wide street without a median is drawn as two lines, both would claim its whole width. Keep one, for both directions."""
    out = []
    for l in sorted(legs, key=lambda l: (-l["width"], -l["run"])):
        for m in out:
            if m["key"] != l["key"] or m["dir"][0] * l["dir"][0] + m["dir"][1] * l["dir"][1] < 0.94:
                continue
            off = (l["at"][0] - m["at"][0]) * m["dir"][1] - (l["at"][1] - m["at"][1]) * m["dir"][0]
            shared = min(m["hi"], l["hi"] + off) - max(m["lo"], l["lo"] + off)
            if shared > 0.6 * min(m["width"], l["width"]):
                if m["flow"] != l["flow"]:
                    m["flow"], m["whole_road"] = None, True
                break
        else:
            out.append(l)
    return out


def no_overlap(legs):
    """Two streets cannot share the same pavement: keep the longer of them, and a street before a ramp."""
    out = []
    for l in sorted(legs, key=lambda l: (l["ramp"], -l["run"])):
        s = substring(l["piece"], min(12.0, l["run"] * 0.3), min(l["run"], 70.0)); mid = (l["lo"] + l["hi"]) / 2
        if s.length > 6 and abs(mid) > 0.5:
            s = s.parallel_offset(abs(mid), "right" if mid > 0 else "left")
        l["bed"] = s.buffer(l["width"] * 0.4, cap_style=2)
        if l["bed"].is_empty or not any(m["bed"].intersection(l["bed"]).area > 0.6 * min(m["bed"].area, l["bed"].area) for m in out):
            out.append(l)
    for l in out:
        l.pop("bed", None)
    return out


def plain(l):
    """No centre line painted. Fits 85% of the streets read up close on which the photo reader found no yellow"""
    if l["flow"]:
        return False
    if l.get("read") and "centre" in l:
        return not l["centre"]
    if any(m["k"] == "y" for m in l["marks"]):       # 98% of these had one
        return False
    lanes = sum(s["k"] in ("drive", "turn", "bus") for s in l["strips"])
    return lanes < 3 and l["width"] < 60 and (l["width"] < 36 or (l["aadt"] or {}).get("n", 0) <= 5000)


def far_half(city, l, J):
    """The other roadway of a divided street, where it runs past a T-junction without a node of its own there -> its line, starting level with this one"""
    key = l["key"]; a, b = Point(l["piece"].coords[0]), Point(l["piece"].coords[-1]); d = heading(l["piece"], min(45.0, l["run"] * 0.5), 25)
    side = 1 if l["flow"] == "in" else -1          # traffic keeps right, so coming in the other half is on the right looking away
    out = []
    for i in city.line_tree.query(l["piece"].buffer(110), predicate="intersects"):
        s = city.segs[i]; ow = (s["oneway"] or "").strip()
        if (s["feanme"] or "").strip() != key or ow not in ("FT", "TF") or i in {m["seg"] for m in J.legs}:
            continue
        L = city.lines[i]; q = L.interpolate(L.project(l["piece"].interpolate(0.5, normalized=True)))
        k = L.project(q); u = heading(LineString(L.coords if ow == "FT" else L.coords[::-1]), (k if ow == "FT" else L.length - k), 25)
        toward = u[0] * d[0] + u[1] * d[1]          # which way its traffic runs, against ours looking away
        if (toward < -0.9 if l["flow"] == "out" else toward > 0.9):
            out.append(L if ow == "FT" else LineString(L.coords[::-1]))
    if not out:
        return None
    m = linemerge(out) if len(out) > 1 else out[0]
    m = max(m.geoms, key=lambda g: g.intersection(l["piece"].buffer(110)).length) if hasattr(m, "geoms") else m
    s0, s1 = m.project(a), m.project(b)
    if abs(s1 - s0) < 40:
        return None
    p = substring(m, min(s0, s1), max(s0, s1)); p = p if s1 > s0 else LineString(p.coords[::-1])
    mid = p.interpolate(min(45.0, p.length * 0.5)); c = l["piece"].interpolate(min(45.0, l["run"] * 0.5))
    off = (mid.x - c.x) * d[1] - (mid.y - c.y) * d[0]
    return p if 18 < off * side < 100 else None


def geometry(city, J):
    """Pavement, streets and corners of one junction, in state plane feet."""
    ac = J.area.centroid
    cx, cy = ac.x, ac.y
    # streets and entrances the city has no line for at all, found on OpenStreetMap and measured on the photo
    for e in MORE:
        if math.dist(e["at"], (cx, cy)) < 5 and not any(l["seg"] == -1 and l["line"] == e["line"] for l in J.legs):
            line = LineString(e["line"])
            J.legs.append(dict(seg=-1, end=0, name=e["name"], key=next((l["key"] for l in J.legs if l["name"] == e["name"]), e["name"].upper()), speed=None, cls=None, flow=None if e["flow"] == "two" else e["flow"], drivable=None, ramp=False,
                               block=line.length, piece=line, whole=line, line=e["line"], curbs=e["curbs"], added=True))
    reach = max([HALF] + [min(330.0, math.hypot(l["piece"].coords[0][0] - cx, l["piece"].coords[0][1] - cy) + 150.0) for l in J.legs])
    bb = (cx - reach, cy - reach, cx + reach, cy + reach)
    near = city.pave.near(box(*bb), 40)
    road = unary_union([g for k, g in near if k in ("RDPVD", "RDINT", "RDUPD")])
    if road.is_empty:
        return None
    road = road.buffer(0.4, join_style="mitre").buffer(-0.4, join_style="mitre")
    # narrow streets are filed with the alleys
    lanes_ = [g for k, g in near if k == "ALYPVD"]
    for l in J.legs:
        p = l["piece"].interpolate(min(30.0, l["piece"].length * 0.5))
        if road.distance(p) > 0.5:
            road = unary_union([road.buffer(0)] + [make_valid(g).buffer(0.5) for g in lanes_ if g.distance(p) < 0.5])
    # paved streets the city's curb map lacks, measured on the photo: feet left and right of the centreline, looking up the street
    for l in J.legs:
        n = l if l["seg"] == -1 else next((n for n in NEW if n["name"] == l["name"] and l["piece"].distance(Point(n["at"])) < 3), None)
        if n:
            l["added"] = True
            c = list(l["piece"].coords); h = heading(l["piece"], 10)
            line = LineString([(c[0][0] - h[0] * 15, c[0][1] - h[1] * 15)] + c)
            road = unary_union([road] + [line.buffer(-v, single_sided=True) for v in n["curbs"]])
    polys = parts(road, "Polygon")
    main = min(polys, key=lambda p: p.distance(ac))
    if main.distance(ac) > 60:
        return None
    road_all = road
    # a seam in the pavement data must not cut a street off
    road = unary_union([main] + [p for p in polys if p is not main and any(l["piece"].intersection(p).length > min(20.0, l["piece"].length * 0.5) for l in J.legs)])
    if J.synthetic:
        # no intersection polygon on file: take the pavement where the streets' own widths overlap
        R = 14.0
        J.area = road.intersection(ac.buffer(R)).buffer(0.5) if road.intersects(ac.buffer(R)) else ac.buffer(R)
    legs = []
    for l in J.legs:
        m = measure(road, l)
        if not m or m[1] - m[0] < 8:
            continue
        lo, hi, prof = m
        l["open"] = hi - lo > 115
        if l["open"]:
            # under a highway or beside a yard the pavement has no curbs to find: assume an ordinary street down the centreline
            w = {"PART": 30.0, "MART": 24.0, "COLL": 20.0}.get((l["cls"] or "").strip(), 16.0)
            lo, hi = max(lo, -w), min(hi, w)
        s = min(45.0, l["piece"].length * 0.55)
        p = l["piece"].interpolate(s)
        l.update(lo=lo, hi=hi, prof=prof, width=hi - lo, dir=heading(l["piece"], s, 25), at=(p.x, p.y), exit=l["piece"].coords[0], run=l["piece"].length)
        legs.append(l)
    # the half of a divided street that has a line of its own but no link to this intersection
    for l in list(legs):
        if l["open"] or l["ramp"] or l["flow"] is None or any(m is not l and m["key"] == l["key"] and m["dir"][0] * l["dir"][0] + m["dir"][1] * l["dir"][1] > 0.8 for m in legs):
            continue
        p = far_half(city, l, J)
        m = p and measure(road_all, dict(l, piece=p))
        if not m or not 14 < m[1] - m[0] < 80:
            continue
        s = min(45.0, p.length * 0.55); q = p.interpolate(s)
        legs.append(dict(l, piece=p, lo=m[0], hi=m[1], prof=m[2], width=m[1] - m[0], dir=heading(p, s, 25), at=(q.x, q.y), exit=p.coords[0], run=p.length, flow="out" if l["flow"] == "in" else "in", far=True))
    if any(l.get("far") for l in legs):
        road = unary_union([road] + [g for g in polys if any(l.get("far") and l["piece"].intersection(g).length > 15 for l in legs)])
        # what led across the median is now inside the intersection
        links = [m for m in legs if any(l.get("far") and m["key"] != l["key"] and m["piece"].intersects(l["piece"]) for l in legs)]
        if len({m["key"] for m in legs if not any(m is x for x in links)}) > 1:
            legs = [m for m in legs if not any(m is x for x in links)]
    # one line for a divided street: add the half it leaves out
    for l in list(legs):
        if l["open"] or any(m is not l and m["key"] == l["key"] and m["dir"][0] * l["dir"][0] + m["dir"][1] * l["dir"][1] > 0.8 for m in legs):
            continue
        t = other_half(road, l, city.lines_near(l["piece"].buffer(90), l["piece"]), city.rails.near(l["piece"], 90))
        if t:
            mid, half = t
            # looking away from the intersection, traffic going away keeps to the right
            side = l["piece"].parallel_offset(abs(mid), "right" if mid > 0 else "left")
            if side.geom_type != "LineString" or side.length < 25:
                continue
            if Point(side.coords[0]).distance(Point(l["exit"])) > Point(side.coords[-1]).distance(Point(l["exit"])):
                side = LineString(list(side.coords)[::-1])
            s = min(45.0, side.length * 0.55); p = side.interpolate(s)
            legs.append(dict(l, piece=side, lo=-half, hi=half, width=2 * half, dir=heading(side, s, 25), at=(p.x, p.y), exit=side.coords[0], run=side.length,
                             flow="out" if mid > 0 else "in", half=True))
            l["flow"] = "in" if mid > 0 else "out"; l["half"] = True
    legs = closeup.real(J, legs)
    # two lines drawn over the same pavement are one street
    legs = one_each(legs)
    keep = []
    for l in sorted(legs, key=lambda l: -l["run"]):
        if not any(m["dir"][0] * l["dir"][0] + m["dir"][1] * l["dir"][1] > 0.94 and
                   abs((l["at"][0] - m["at"][0]) * m["dir"][1] - (l["at"][1] - m["at"][1]) * m["dir"][0]) < 9 and math.dist(l["exit"], m["exit"]) < 60 for m in keep):
            keep.append(l)
    legs = no_overlap(keep)
    legs = sorted(legs, key=lambda l: math.atan2(l["at"][0] - cx, l["at"][1] - cy))      # clockwise, starting from the south
    if len(legs) < 3 or len({l["key"] for l in legs}) < 2:
        return None
    late = [m["whole"] for m in J.legs if m["seg"] == -1]
    for l in legs:
        l["late"] = any(w.distance(Point(l["at"])) < 8 for w in late)
    names = place_names(legs)        # before any width is corrected, so links keep working
    road = closeup.curbs(J, legs, road)
    apart = no_overlap(legs)         # corrected widths can show that two lines were one street
    if len(apart) > 2:
        legs = [l for l in legs if any(l is m for m in apart)]
    for l in legs:
        l["median"] = None
        for m in legs:
            if m is l or m["key"] != l["key"] or l["dir"][0] * m["dir"][0] + l["dir"][1] * m["dir"][1] < 0.9:
                continue
            off = (m["at"][0] - l["at"][0]) * l["dir"][1] - (m["at"][1] - l["at"][1]) * l["dir"][0]
            if abs(off) > 12:
                l["median"] = "right" if off > 0 else "left"
    return dict(cx=cx, cy=cy, bb=bb, half=reach, near=near, road=road, legs=legs, names=names)


def corners_of(road, legs):
    # legs run clockwise, so the right-hand curb of each meets the left-hand curb of the next
    out = []
    n = len(legs)
    for i in range(n):
        a, b = i, (i + 1) % n
        l1, l2 = legs[a], legs[b]
        if l1["key"] == l2["key"] and l1["dir"][0] * l2["dir"][0] + l1["dir"][1] * l2["dir"][1] > 0.9:
            out.append({"legA": a, "legB": b, "ok": False, "why": "median"})
            continue
        c = fit_corner(road, l1, l2)
        out.append({"legA": a, "legB": b, **c})
    return out


def crossing_line(road, legs, corners, i):
    """Where people cross street i when no crosswalk is painted: corner to corner, just outside the curves."""
    l = legs[i]; d = l["dir"]; n = (d[1], -d[0]); ex = l["exit"]
    left = right = None
    for c in corners:
        if not c["ok"] or i not in (c["legA"], c["legB"]):
            continue
        v = c["a"] if c["legA"] == i else c["b"]
        st = c["radius"] / math.tan(math.radians(c["angle"]) / 2) + 4
        m = (c["pi"][0] + v[0] * st, c["pi"][1] + v[1] * st)
        if (m[0] - ex[0]) * n[0] + (m[1] - ex[1]) * n[1] < 0:
            left = m
        else:
            right = m
    along = lambda p: (p[0] - ex[0]) * d[0] + (p[1] - ex[1]) * d[1]
    if left and right and max(along(left), along(right)) < l["run"] * 0.7 + 10:
        L = math.dist(left, right); u = ((right[0] - left[0]) / L, (right[1] - left[1]) / L)
        inside = LineString([left, right]).intersection(road).length
        if abs(u[0] * n[0] + u[1] * n[1]) > 0.85 and L < l["width"] * 1.5 + 4 and inside > L - 4:
            return snap_cross(road, left, right)
    base = [along(p) for p in (left, right) if p]
    found = []
    for st in sorted({max(2.0, b) for b in base} or {4.0}) + [6.0, 12.0, 20.0, 30.0]:
        if st > l["run"] * 0.7:
            continue
        p = l["piece"].interpolate(st); h = heading(l["piece"], max(st, 14))
        c = chord(road, (p.x, p.y), h)
        if c and c[1] - c[0] <= l["width"] * 1.35 + 3:
            nn = (h[1], -h[0]); found.append((c[1] - c[0], [(p.x + nn[0] * c[0], p.y + nn[1] * c[0]), (p.x + nn[0] * c[1], p.y + nn[1] * c[1])]))
            if c[1] - c[0] > l["width"] * 0.6:
                return found[-1][1]
    if found and max(found)[0] > max(8, l["width"] * 0.35):      # the mouth really is narrower than the street
        return max(found)[1]
    p = l["at"]
    return [(p[0] + n[0] * l["lo"], p[1] + n[1] * l["lo"]), (p[0] + n[0] * l["hi"], p[1] + n[1] * l["hi"])]


def snap_cross(road, a, b):
    """Extend or trim a crossing so that both ends sit exactly on the curb."""
    L = math.dist(a, b) or 1.0
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L)
    m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
    line = LineString([(m[0] - u[0] * (L / 2 + 14), m[1] - u[1] * (L / 2 + 14)), (m[0] + u[0] * (L / 2 + 14), m[1] + u[1] * (L / 2 + 14))])
    best = None
    for g in parts(line.intersection(road), "LineString"):
        o = sorted((c[0] - m[0]) * u[0] + (c[1] - m[1]) * u[1] for c in (g.coords[0], g.coords[-1]))
        gap = 0 if o[0] <= 0 <= o[1] else min(abs(o[0]), abs(o[1]))
        if best is None or gap < best[0]:
            best = (gap, o)
    if not best or best[1][1] - best[1][0] < 6:
        return [a, b]
    o = best[1]
    return [(m[0] + u[0] * o[0], m[1] + u[1] * o[0]), (m[0] + u[0] * o[1], m[1] + u[1] * o[1])]


def slugify(names):
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", " ".join(names).lower().replace("'", ""))).strip("-")


def place_names(legs):
    """Street names, the busiest first, then in the order they are met."""
    rank = {"PART": 0, "MART": 1, "COLL": 2, "FWY": 0}
    by = collections.OrderedDict()
    for l in legs:
        k = l["name"]
        # a street we added must not rename the intersection: people already have its link
        r = (8.5 if l.get("late") else 8 if l["ramp"] or l.get("added") else rank.get((l["cls"] or "").strip(), 3), -l["width"])
        by[k] = min(by.get(k, (9, 0)), r)
    names = sorted(by, key=lambda k: by[k])
    # "E Biddle St" and "W Biddle St" at a dividing line read better as one name
    base = lambda n: re.sub(r"^[NSEW] ", "", n)
    out = []
    for n in names:
        if base(n) not in [base(o) for o in out]:
            out.append(n)
    return out


def seeds(fix, cx, cy):
    """Things already built that the city's data lacks. They are drawn relative to the entry's own "at" point."""
    if not fix or not fix.get("seed"):
        return []
    dx, dy = fix["at"][0] - cx, cy - fix["at"][1]
    return [dict(s, pts=[[round(p[0] + dx, 1), round(p[1] + dy, 1)] for p in s["pts"]]) if "pts" in s else s for s in fix["seed"]]


def bake(city, J, slug, name, fix=None, photo=True):
    g = J.geom
    cx, cy, bb, road, legs = g["cx"], g["cy"], g["bb"], g["road"], g["legs"]
    corners = corners_of(road, legs)
    img = paint.Photo(bb) if photo else None
    ctx = lanes.Context(city, J, legs, road, img)
    for i, l in enumerate(legs):
        l["geo_cross"] = crossing_line(road, legs, corners, i)
        if l["seg"] == -1:       # its line starts at its own mouth, so nobody crosses it on the other side of the junction
            a, b = l["geo_cross"]; (x, y), d = l["exit"], l["dir"]
            if (a[0] + b[0] - 2 * x) * d[0] + (a[1] + b[1] - 2 * y) * d[1] < -16:
                n = (d[1], -d[0]); l["geo_cross"] = snap_cross(road, *((x + d[0] * 4 + n[0] * o, y + d[1] * 4 + n[1] * o) for o in (l["lo"], l["hi"])))
    lanes.read(ctx, snap_cross)
    for l in legs:
        band = None if l["open"] else lanes.track_band(l, city.rails.near(l["piece"], 60))
        if band:
            lanes.put_tracks(l, band)
    built = closeup.apply(J, legs, corners, road, snap_cross, lanes.fit, lanes.clash, img)
    for l in legs:
        bend.split(l)
        l["stub"] = None if plain(l) else bend.stub(img, l)
        l["along"] = bend.line(img, l, road)
        l["unseen"] = bend.unseen(img, l)
    for l in legs:
        if l.get("paved"):
            road = bend.paved(l, road)

    L = lambda p: [round(p[0] - cx, 1), round(cy - p[1], 1)]
    V = lambda v: [round(v[0], 4), round(-v[1], 4)]
    clip = box(*bb)
    def rings(geom, tol=0.15, least=4):
        out = []
        for poly in parts(geom.intersection(clip), "Polygon"):
            if poly.area >= least:
                poly = poly.simplify(tol)
                out.append({"outer": [L(p) for p in poly.exterior.coords[:-1]], "holes": [[L(p) for p in r.coords[:-1]] for r in poly.interiors if Polygon(r).area > 4]})
        return out
    inner = box(bb[0] + 0.6, bb[1] + 0.6, bb[2] - 0.6, bb[3] - 0.6)
    curb = road.boundary.intersection(inner)
    curb = linemerge(curb) if curb.geom_type == "MultiLineString" else curb
    curbs = [[L(p) for p in c.simplify(0.12).coords] for c in parts(curb, "LineString") if c.length > 3]
    extras = []
    for kind, key in (("driveway", "DWPVD"), ("alley", "ALYPVD"), ("parking", "PRKNG"), ("median", "MEDPVD"), ("median", "MEDUPD")):
        for k, geom in g["near"]:
            if k == key:
                extras += [{"kind": kind, **r} for r in rings(geom, 0.4, 20)]
    others = [r for k, geom in g["near"] if k in ("RDPVD", "RDINT", "RDUPD") and geom.distance(road) > 1 for r in rings(geom, 0.4, 20)]
    extras += [{"kind": "road", **r} for r in others]
    buildings = [r["outer"] for b in city.buildings.near(clip) for r in rings(b, 0.6, 40)]
    gx, gy = cx + DATUM[0], cy + DATUM[1]
    lon, lat = TO_LL.transform(gx, gy)
    # the photo comes from a web-mercator tile cache; over a few hundred feet that is a plain affine map
    m0 = TO_WM.transform(gx, gy); mx = TO_WM.transform(gx + 100, gy); my = TO_WM.transform(gx, gy - 100)
    merc = [round(m0[0], 3), round(m0[1], 3), *(round(v, 7) for v in ((mx[0] - m0[0]) / 100, (mx[1] - m0[1]) / 100, (my[0] - m0[0]) / 100, (my[1] - m0[1]) / 100))]
    hood = next((a.get("Name") for a, _ in city.hoods.near(Point(cx, cy))), None) if city.hoods else None
    out = {
        "slug": slug, "name": name, "hood": hood, "note": (fix or {}).get("note"),
        "at": [round(lon, 6), round(lat, 6)], "merc": merc, "half": round(g["half"], 1),
        "control": ctx.control, "stops": ctx.stops(L), "seed": seeds(fix, cx, cy) or [dict(b, pts=[L(p) for p in b["pts"]]) if "pts" in b else b for b in built],
        "road": rings(road), "buildings": buildings, "curbs": curbs, "extras": extras, **({"walks": w} if (w := [dict(k, ends=[L(p) for p in k["ends"]]) for k in closeup.walks(J)]) else {}),
        "legs": [{
            "id": i, "name": l["name"], "speed": l["speed"] if (l["speed"] or 0) > 5 else None, "cls": (l["cls"] or "").strip() or None,
            "flow": l["flow"], "median": l["median"], "aadt": l["aadt"], "stop": l["stop"],
            "exit": L(l["exit"]), "at": L(l["at"]), "dir": V(l["dir"]), "width": round(l["width"], 1), "lo": round(l["lo"], 1), "hi": round(l["hi"], 1),
            "run": round(l["run"], 1), "line": [L(p) for p in l["along"].simplify(0.15).coords],
            "strips": l["strips"], **({"read": True} if l.get("read") else {}), **({"plain": True} if plain(l) else {}), **({"stub": l["stub"]} if l["stub"] else {}), **({"bare": b} if (b := sorted({*(closeup.unpainted(l) if l.get("bare") else ()), *l["unseen"]})) else {}), **({"park": [max(0, round(v or 0)) for v in l["park"]]} if any(l.get("park") or ()) else {}), "sure": 1 if l["open"] else l["sure"],
            "why": (["The city's curb data shows open pavement here, so this street's width is assumed."] if l["open"] else []) + l["why"],
            "xw": l["xw"], "xwSure": l["xw_sure"], "cross": [L(p) for p in l["cross"]], "paint": l["marks"],
        } for i, l in enumerate(legs)],
        "corners": [dict({"id": i, "legA": c["legA"], "legB": c["legB"], "ok": c["ok"], "why": c.get("why")},
                         **({"path": [L(p) for p in LineString(c["path"]).simplify(0.1).coords], "pi": L(c["pi"]), "a": V(c["a"]), "b": V(c["b"]),
                             "angle": round(c["angle"], 1), "radius": round(c["radius"], 1)} if c["ok"] else {})) for i, c in enumerate(corners)],
    }
    return out


# ---------------------------------------------------------------- the whole city

_city = _todo = None


def prepare(city):
    """All real intersections with their geometry worked out and a stable, readable slug each."""
    return junctions.real(city, junctions.find(city))


def _geom(k):
    try:
        g = geometry(_city, _todo[k])
    except Exception as e:                                # one odd corner must not stop the city
        return k, None, f"{type(e).__name__}: {e}"
    return k, g, None


def _bake(k):
    J, slug, name, fix = _todo[k]
    try:
        out = bake(_city, J, slug, name, fix)
    except Exception as e:
        import traceback
        return None, f"{slug}: {traceback.format_exc()[-600:]}"
    with open(os.path.join(OUT, "s", slug + ".json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    row = [slug, name, out["hood"], out["at"][0], out["at"][1], len(out["legs"]), {"signal": 2, "stop": 1}.get(out["control"], 0),
           max([(l["aadt"] or {}).get("n", 0) for l in out["legs"]] + [0])]
    return row, None


def name_all(Js):
    """Slugs from street names, made unique by neighbourhood and then by number."""
    out = []
    taken = {}
    fixes = json.load(open(FIXES)) if os.path.exists(FIXES) else []
    order = sorted(Js, key=lambda J: (round(J.geom["cx"]), round(J.geom["cy"])))
    for J in order:
        names = J.geom["names"][:2]
        name = " & ".join(names)
        s = slugify([re.sub(r"^[NSEW] ", "", n) for n in names])
        taken[s] = taken.get(s, 0) + 1
        slug = s if taken[s] == 1 else f"{s}-{taken[s]}"
        fix = next((f for f in fixes if math.dist(f["at"], (J.geom["cx"], J.geom["cy"])) < 60), None)
        out.append((J, slug, name, fix))
    return out


def main():
    global _city, _todo
    t0 = time.time()
    _city = City()
    Js = prepare(_city)
    print(f"{len(Js)} junctions, {time.time() - t0:.0f} s", flush=True)
    _todo = Js
    ctx = mp.get_context("fork")
    with ctx.Pool(os.cpu_count()) as pool:
        for k, g, err in pool.imap_unordered(_geom, range(len(Js)), chunksize=40):
            Js[k].geom = g
            if err:
                print("geometry", [l["name"] for l in Js[k].legs], err)
    Js = [j for j in Js if j.geom]
    _todo = name_all(Js)
    want = set(sys.argv[1:])
    if want:
        _todo = [t for t in _todo if t[1] in want]
    print(f"{len(_todo)} intersections, {time.time() - t0:.0f} s", flush=True)
    _todo.sort(key=lambda t: (t[0].geom["cx"] // 1000, t[0].geom["cy"] // 1000))      # neighbours together, so photo squares are read once
    os.makedirs(os.path.join(OUT, "s"), exist_ok=True)
    if not want:
        for f in os.listdir(os.path.join(OUT, "s")):
            os.remove(os.path.join(OUT, "s", f))
    rows = []; bad = 0
    with ctx.Pool(os.cpu_count()) as pool:
        for row, err in pool.imap_unordered(_bake, range(len(_todo)), chunksize=10):
            if err:
                bad += 1
                if bad < 12:
                    print(err, flush=True)
            else:
                rows.append(row)
                if len(rows) % 1000 == 0:
                    print(len(rows), f"{time.time() - t0:.0f} s", flush=True)
    print(f"{len(rows)} baked, {bad} failed, {time.time() - t0:.0f} s", flush=True)
    if not want:
        print("other end of the block: %d carried over, %d doubted" % blocks.settle(os.path.join(OUT, "s"), lambda *p: TO_LL.transform(*p, direction="INVERSE")), flush=True)
        rows.sort()
        hoods = sorted({r[2] for r in rows if r[2]})
        with open(os.path.join(OUT, "index.json"), "w") as f:
            json.dump({"hoods": hoods, "sites": [[r[0], r[1], hoods.index(r[2]) if r[2] else -1, *r[3:]] for r in rows]}, f, separators=(",", ":"), ensure_ascii=False)


if __name__ == "__main__":
    main()
