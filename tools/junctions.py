"""Turn the citywide street graph into a list of intersections and the streets that leave each one.

An intersection is a group of the city's own "intersection pavement" polygons that belong
together: the two halves of a divided street, or a pair of offset T-junctions a few feet
apart, are one place to the people crossing there.
"""
import collections, math
from shapely.geometry import LineString, Point
from shapely.ops import substring, unary_union
from shapely.strtree import STRtree
from city import street_name, unit

JOIN = 62.0        # two junctions whose pavement is closer than this along a street are one place
NEAR = 30.0        # the same when the city drew no intersection pavement for one of them, but it has signals
HALVES = 110.0     # the same when they are the two halves of a divided street
SPAN = 260.0       # but never let one place grow wider than this
RUN = 170.0        # how far up each street the model goes
NOT_STREETS = ("PARKING", "GARAGE", "PLAZA LOT")


def is_street(s):
    n = (s["feanme"] or "").strip()
    return bool(n) and not any(w in n for w in NOT_STREETS) and (s["checked"] or (s["speed"] or 25) > 5)


class Junction:
    __slots__ = ("nodes", "area", "legs", "names", "synthetic", "geom")


def signal(city, n, within):
    return any("traffic_signals" in (t.get("highway"), t.get("crossing")) for t, _ in city.points.near(Point(n[0], n[1]), within))


def halves(city, a, b):
    """Does one half of a divided street pass each of these two nodes, in opposite directions?"""
    def runs(n):
        out = []
        for i, e in city.nodes[n]:
            s = city.segs[i]; ow = (s["oneway"] or "").strip()
            if ow in ("FT", "TF"):
                p = s["pts"][0]; q = s["pts"][-1]; k = 1 if ow == "FT" else -1
                out.append((s["feanme"], unit((q[0] - p[0]) * k, (q[1] - p[1]) * k)))
        return out
    A, B = runs(a), runs(b)
    return any(n == m and d[0] * e[0] + d[1] * e[1] < -0.85 and sum(x[0] == n for x in A) > 1 and sum(x[0] == n for x in B) > 1 for n, d in A for m, e in B)


def find(city):
    """-> list of Junction (without legs)"""
    segs, nodes = city.segs, city.nodes
    deg3 = {}
    for n, v in nodes.items():
        live = [(i, e) for i, e in v if is_street(segs[i]) and segs[i]["sha_class"] not in ("INT",)]
        if len(live) < 3:
            continue
        # a ramp only makes an intersection where there are signals; elsewhere it is a merge
        if sum(not segs[i]["ramp"] for i, _ in live) < 3 and not (
                any(not segs[i]["ramp"] for i, _ in live) and signal(city, n, 80)):
            continue
        deg3[n] = live
    ints = [g for k, g in city.d["pave"].items() if k == "RDINT" for g in g]
    tree = STRtree(ints)
    keys = list(deg3)
    poly_of = {}
    qi, qj = tree.query([Point(k[0], k[1]).buffer(8) for k in keys], predicate="intersects")
    for i, j in zip(qi, qj):
        k = keys[i]
        d = ints[j].distance(Point(k[0], k[1]))
        if k not in poly_of or d < poly_of[k][0]:
            poly_of[k] = (d, int(j))
    # group nodes: same polygon, touching polygons, or joined by a very short piece of street
    par = {k: k for k in keys}
    def root(k):
        while par[k] != k:
            par[k] = par[par[k]]; k = par[k]
        return k
    members = {k: [k] for k in keys}
    def width(ks):
        xs = [k[0] for k in ks]; ys = [k[1] for k in ks]
        return max(max(xs) - min(xs), max(ys) - min(ys))
    def join(a, b):
        a, b = root(a), root(b)
        if a == b or width(members[a] + members[b]) > SPAN - 60:
            return
        par[b] = a; members[a] += members.pop(b)
    byp = collections.defaultdict(list)
    for k, (_, j) in poly_of.items():
        byp[j].append(k)
    for ks in byp.values():
        for k in ks[1:]:
            join(ks[0], k)
    short = []
    for i, s in enumerate(segs):
        a, b = city.node_of(i, 0), city.node_of(i, 1)
        if a == b or a not in deg3 or b not in deg3:
            continue
        L = city.lines[i].length
        if L < 190:
            pa, pb = [ints[poly_of[k][1]] if k in poly_of else Point(k[0], k[1]).buffer(16) for k in (a, b)]
            gap = city.lines[i].difference(unary_union([pa, pb])).length
            known = (a in poly_of) + (b in poly_of)
            bare = a if a not in poly_of else b
            if gap < (JOIN if known == 2 else NEAR if known and signal(city, bare, 45) else 0) or known and gap < HALVES and halves(city, a, b):
                short.append((gap, a, b))
    for _, a, b in sorted(short):
        join(a, b)
    out = []
    for r, ks in members.items():
        J = Junction()
        J.nodes = set(ks)
        polys = [ints[j] for j in {poly_of[k][1] for k in ks if k in poly_of}]
        J.synthetic = not polys
        if polys:
            J.area = (unary_union(polys).convex_hull if len(polys) > 1 else polys[0]).buffer(0.5)
        else:
            J.area = None
        J.legs = []
        J.names = []
        out.append(J)
    # the end of a ramp or a half of a divided street can meet the others at a point of its own, inside the same pavement
    owned = {n for J in out for n in J.nodes}
    for J in out:
        if J.area is None:
            continue
        todo = list(J.nodes)
        while todo:
            n = todo.pop()
            for seg, end in city.nodes[n]:
                far = city.node_of(seg, 1 - end)
                if far not in owned and is_street(segs[seg]) and len(nodes[far]) > 1 and city.lines[seg].difference(J.area).length < (45 if any(segs[i]["ramp"] for i, _ in nodes[far]) else 12):
                    owned.add(far); J.nodes.add(far); todo.append(far)
    # or pass through that pavement with no link to the rest at all
    free = [n for n, v in nodes.items() if n not in owned and any(is_street(segs[i]) for i, _ in v)]
    areas = [(J, J.area) for J in out if J.area is not None]
    for i, j in zip(*STRtree([Point(n[0], n[1]) for n in free]).query([a for _, a in areas], predicate="intersects")):
        J, n = areas[i][0], free[j]
        if n not in owned and any(n[2] == m[2] for m in J.nodes):
            owned.add(n); J.nodes.add(n)
    return out


def real(city, Js):
    """Give every junction its legs and keep the ones that are real. A place that is not real must not cut its neighbours' streets short."""
    while True:
        owner = {n: j for j in Js for n in j.nodes}
        keep = [j for j in Js if legs_of(city, j, owner)]
        if len(keep) == len(Js):
            return keep
        Js = keep


def walk(city, seg, end, stop):
    """Follow a street away from one end of a segment, through places where nothing crosses it -> list of points, hit another junction?"""
    pts = list(city.segs[seg]["pts"])
    if end == 1:
        pts.reverse()
    first = city.segs[seg]
    far = city.node_of(seg, 1 - end)
    used = {seg}
    segments = [(seg, end)]
    while True:
        if far in stop:
            return pts, segments, True
        L = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
        if L > RUN + 160:
            return pts, segments, False
        nxt = None
        d0 = unit(pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1])
        for i, e in city.nodes[far]:
            if i in used or city.segs[i]["feanme"] != first["feanme"]:
                continue
            q = city.segs[i]["pts"]; q = q[::-1] if e == 1 else q
            d1 = unit(q[1][0] - q[0][0], q[1][1] - q[0][1])
            c = d0[0] * d1[0] + d0[1] * d1[1]
            if c > 0.7 and (nxt is None or c > nxt[0]):
                nxt = (c, i, e, q)
        if nxt is None:
            return pts, segments, False
        _, i, e, q = nxt
        used.add(i); segments.append((i, e)); pts += q[1:]
        far = city.node_of(i, 1 - e)


def legs_of(city, J, owner):
    """The streets leaving a junction, each as a line starting at its edge. Fills J.legs; returns False when it is not a real intersection."""
    others = {n for n, j in owner.items() if j is not J}
    if J.area is None:
        n = next(iter(J.nodes))
        J.area = Point(n[0], n[1]).buffer(16)
    out = []
    seen = set()
    for n in J.nodes:
        for seg, end in city.nodes[n]:
            s = city.segs[seg]
            if not is_street(s) or (seg, end) in seen:
                continue
            far = city.node_of(seg, 1 - end)
            line = city.lines[seg]
            if far in J.nodes and line.difference(J.area).length < 120:
                continue                                     # a link inside the intersection
            seen.add((seg, end))
            pts, segments, hit = walk(city, seg, end, others | J.nodes)
            whole = LineString(pts)
            rest = whole.difference(J.area)
            pieces = [g for g in (rest.geoms if hasattr(rest, "geoms") else [rest]) if g.geom_type == "LineString" and g.length > 1]
            if not pieces:
                continue
            piece = min(pieces, key=lambda g: whole.project(Point(g.coords[0])))
            if whole.project(Point(piece.coords[0])) > whole.project(Point(piece.coords[-1])):
                piece = LineString(list(piece.coords)[::-1])
            start = whole.project(Point(piece.coords[0]))
            piece = substring(whole, start, whole.length)
            block = piece.length
            if hit:                                          # stop where the next intersection begins
                far = city.node_of(segments[-1][0], 1 - segments[-1][1])
                nj = owner.get(far)
                if nj is not None and nj.area is not None:
                    cut = piece.intersection(nj.area)
                    ps = [c for g in (cut.geoms if hasattr(cut, "geoms") else [cut]) if not g.is_empty for c in g.coords]
                    if ps:
                        block = min(block, max(0.0, min(piece.project(Point(c)) for c in ps)))
            if block < 22:
                continue
            ow = (s["oneway"] or "").strip()
            flow = None if ow not in ("FT", "TF") else ("out" if (ow == "FT") == (end == 0) else "in")
            out.append(dict(seg=seg, end=end, name=street_name(s), key=(s["feanme"] or "").strip(), speed=s["speed"], cls=s["sha_class"], flow=flow,
                            drivable=s["drivable"], ramp=s["ramp"], block=block, piece=substring(piece, 0, min(block, RUN)), whole=substring(piece, 0, block)))
    # two lines that leave together and meet again, or a stub that runs into another leg, are one street
    for l in sorted(out, key=lambda l: l["block"]):
        q = Point(l["whole"].coords[-1])
        if l["block"] < 110 and any(m is not l and m["block"] > l["block"] + 15 and 3 < m["whole"].project(q) and m["whole"].distance(q) < 6 for m in out):
            out.remove(l)
    J.legs = out
    if len(out) < 3 or sum(not l["ramp"] for l in out) < 2:
        return False
    return True
