"""Work out what is painted between the curbs of each street today.

No single source knows. OpenStreetMap has lane counts and bike lanes where someone mapped them,
the city lists parking meters and one-way directions, the state counts vehicles, and the aerial
photo shows the paint itself. Each is evidence; this module weighs them and says how sure it is.

A layout is a list of strips from the left curb to the right curb, looking away from the
intersection: {"k": kind, "w": feet, "d": "in" | "out" | "both"}.
"""
import functools, math, os, pickle
import numpy as np
from shapely.geometry import LineString, Point
import crossings, curbs, layout, paint, turns
from city import unit

ALIGN = 0.85
HERE = os.path.dirname(os.path.abspath(__file__))


def _dir_at(geom, q, r=6):
    s = geom.project(q)
    a = geom.interpolate(max(s - r, 0)); b = geom.interpolate(min(s + r, geom.length))
    return unit(b.x - a.x, b.y - a.y)


def _num(v):
    try:
        return int(float(str(v).split(";")[0]))
    except (TypeError, ValueError):
        return None


class Context:
    def __init__(self, city, J, legs, road, img):
        self.city, self.J, self.legs, self.road, self.img = city, J, legs, road, img
        A = J.area
        c = A.centroid
        self.tags = [(t, Point(p)) for t, p in city.points.near(A, 130)]
        signal = any((t.get("highway") == "traffic_signals" or t.get("crossing") == "traffic_signals" or t.get("crossing:signals") == "yes") and p.distance(A) < 30 for t, p in self.tags)
        for l in legs:
            self._osm(l); self._count(l); self._stop(l)
        self.control = "signal" if signal else ("stop" if any(l["stop"] for l in legs) else None)
        self._stops = [(a, p) for a, p in city.stops.near(c, 260)]

    def stops(self, L):
        out = []
        for a, p in self._stops:
            out.append({"name": (a.get("stop_name") or "").strip() or None, "routes": (a.get("Routes_Ser") or "").strip() or None, "at": L(p)})
        return out

    def _osm(self, l):
        """The mapped road that runs along this street, and which way it is drawn."""
        best = None
        L = l["piece"].length
        for s in ([min(35.0, L * 0.5), min(80.0, L * 0.8)] if L > 60 else [L * 0.5]):
            q = l["piece"].interpolate(s)
            h = _dir_at(l["piece"], q, 12)
            for wid, tags, geom in self.city.ways.near(q, 26):
                hw = tags.get("highway")
                if hw in ("cycleway", "service") and not (hw == "service" and tags.get("name")):
                    continue
                g = _dir_at(geom, q)
                al = g[0] * h[0] + g[1] * h[1]
                if abs(al) < ALIGN:
                    continue
                d = geom.distance(q)
                same = _same_name(tags.get("name"), l["key"])
                score = d - (12 if same else 0) + (6 if hw.endswith("_link") else 0)
                if best is None or score < best[0]:
                    best = (score, tags, 1 if al > 0 else -1, d)
            if best:
                break
        l["osm"], l["fwd"] = (best[1], best[2]) if best else ({}, 1)
        o = l["osm"]
        l["osm_flow"] = None
        if l.get("whole_road"):                                             # OpenStreetMap maps each direction on its own here
            l["osm"] = o = {k: v for k, v in o.items() if k in ("highway", "name", "maxspeed")}
            l["flow_src"] = "both"
        elif o.get("oneway") in ("yes", "-1", "1", "true"):
            l["osm_flow"] = "out" if (o["oneway"] != "-1") == (l["fwd"] > 0) else "in"
            l["flow_src"] = "osm" if l["osm_flow"] != l["flow"] else "both"
            l["flow"] = l["osm_flow"]
        elif o:
            half = {"left": "out", "right": "in"}.get(l["median"])         # one side of a divided road carries one direction
            l["flow_src"] = "median" if half else "osm" if l["flow"] else "both"
            l["flow"] = half
        else:
            l["flow_src"] = "city"

    def _count(self, l):
        q = l["piece"].interpolate(min(40.0, l["piece"].length * 0.5))
        best = None
        for a, geom in self.city.counts.near(q, 60):
            if not a.get("AADT"):
                continue
            g = _dir_at(geom, q, 12)
            if abs(g[0] * l["dir"][0] + g[1] * l["dir"][1]) < 0.8:
                continue
            d = geom.distance(q)
            if not _same_name(a.get("ROADNAME"), l["key"]):
                # a highway or ramp alongside is not this street; another name for the same street is fine when the line runs right down it
                if d > 30 or "Ramp" in (a.get("ROADNAME") or "") or any(w in (a.get("F_SYSTEM_DESC") or "") for w in ("Interstate", "Freeways")):
                    continue
                d += 20
            if best is None or d < best[0]:
                best = (d, a)
        l["aadt"] = {"n": int(best[1]["AADT"]), "cls": best[1].get("F_SYSTEM_DESC")} if best else None
        l["state_lanes"] = _num(best[1].get("NUM_LANES")) if best else None

    def _stop(self, l):
        mouth = Point(l["exit"])
        l["stop"] = False
        for t, p in self.tags:
            if t.get("highway") == "stop" and p.distance(l["piece"]) < 14 and p.distance(mouth) < 70 and l["flow"] != "out":
                l["stop"] = True


def _same_name(a, key):
    if not a or not key:
        return False
    a = a.upper().replace("SAINT", "ST").replace("DOCTOR", "DR").replace("'", "")
    return key.replace("SAINT", "ST").replace("'", "") in a


# ---------------------------------------------------------------- layouts

def total(s):
    return sum(x["w"] for x in s)


def r1(v):
    return round(v * 10) / 10


def fit(strips, width):
    """Share whatever width is left over (or missing) among the travel lanes so the layout spans curb to curb."""
    mv = [s for s in strips if s["k"] in ("drive", "turn", "bus")]
    if not strips:
        return strips
    if not mv:
        k = width / total(strips)
        return [dict(s, w=r1(s["w"] * k)) for s in strips]
    left = width - (total(strips) - total(mv))
    k = left / total(mv)
    out = [dict(s, w=r1(s["w"] * k)) if s in mv else dict(s) for s in strips]
    last = max(i for i, s in enumerate(out) if s["k"] in ("drive", "turn", "bus"))
    out[last]["w"] = r1(out[last]["w"] + width - total(out))
    return out


def side_tags(l, key):
    """An OSM left/right/both tag, turned to our left and right (looking away from the intersection)."""
    o = l["osm"]
    both = o.get(key + ":both", o.get(key))
    a, b = o.get(key + ":left", both), o.get(key + ":right", both)
    return (a, b) if l["fwd"] > 0 else (b, a)


def cars_near(ctx_city, shape, pad):
    """Vehicles found by tools/cars.py inside a shape: rows of x, y, length, width, heading, confidence, large."""
    x0, y0, x1, y1 = shape.buffer(pad).bounds
    out = []
    for cx in range(int(x0 // 1000), int(x1 // 1000) + 1):
        for cy in range(int(y0 // 1000), int(y1 // 1000) + 1):
            a = _cars(cx, cy)
            if a is not None and len(a):
                out.append(a[(a[:, 0] > x0) & (a[:, 0] < x1) & (a[:, 1] > y0) & (a[:, 1] < y1)])
    return np.concatenate(out) if out else np.zeros((0, 7))


@functools.lru_cache(maxsize=64)
def _cars(cx, cy):
    p = os.path.join(HERE, ".cache", "cars", f"{cx}_{cy}.npy")
    return np.load(p) if os.path.exists(p) else None


def vehicles(ctx, l):
    """Vehicles on this street: station up the street, feet from the left curb, angle to the street, length, large."""
    whole = l["whole"]; out = []
    for x, y, ln, wd, deg, conf, big in cars_near(ctx.city, whole, 45):
        p = Point(x, y); s = whole.project(p)
        if s <= 0.5 or s >= whole.length - 0.5:
            continue
        c = whole.interpolate(s); h = _dir_at(whole, c, 12)
        o = (x - c.x) * h[1] - (y - c.y) * h[0] - l["lo"]
        if -4 < o < l["width"] + 4:
            t = abs((deg - math.degrees(math.atan2(h[1], h[0])) + 90) % 180 - 90)
            out.append((s, o, t, ln, big, conf))
    return out


BIG = {"motorway": 1, "trunk": 1, "primary": 1, "secondary": 0.9, "tertiary": 0.6}


def observe(ctx, l):
    """Everything seen or recorded about one street, in the form tools/layout.py weighs."""
    w = l["width"]; o = l["osm"]; flow = l["flow"]
    v = vehicles(ctx, l) if ctx.img else []
    seen = layout.Seen(w, flow=flow)
    l["strip"] = None
    raw = []
    if ctx.img and ctx.img.ok:
        st = paint.Strip(ctx.img, l["piece"], l["lo"], l["hi"], l["run"])
        boxes = [(s, c + l["lo"], ln, 6.5) for s, c, t, ln, big, conf in v if t < 30 and s < l["run"] + 10]
        raw = paint.lines(st, boxes=boxes)
        l["strip"] = st
        seen.look = tuple(curbs.score(curbs.features(ctx.img, l, i)) for i in (0, 1))
        for q in raw:
            at = q["o"] - l["lo"]
            if 2.0 < at < w - 2.0:
                seen.lines = [*seen.lines, {"k": q["k"], "o": at, "q": min(1.0, q["frac"] / 0.22) * min(1.0, q["str"] / 0.8), "solid": q["frac"] > 0.55}]
    l["raw_lines"] = raw
    # where vehicles stand across the street, a crowd at one offset counting for a little more than one car
    along = [(s, c, ln, big) for s, c, t, ln, big, conf in v if t < 20 and s < 230]
    seen.cars = [(c, 1.0 / math.sqrt(sum(abs(c - d) < 1.5 for _, d, _, _ in along))) for s, c, ln, big in along if 0 < c < w]
    span = max(30.0, l["whole"].length - 30)
    side = lambda c: (c, w - c)
    rate = [0.0, 0.0]; ang = [0.0, 0.0]
    for s, c, t, ln, big, conf in v:
        for i, d in enumerate(side(c)):
            if t < 20 and 1.6 < d < 5.4:
                rate[i] += 22 / span
            elif 25 < t <= 90 and 3 < d < 14 and ln < 24:
                ang[i] += 10 / span
    seen.park_rate = tuple(rate) if ctx.img else (None, None)
    seen.angled = tuple(min(1.0, a) for a in ang)
    # records
    seen.osm_n = _num(o.get("lanes")) if l["flow_src"] != "median" else None
    seen.state_n = l["state_lanes"] if not l["median"] else None
    seen.shared = not flow and o.get("lanes") == "1"
    f, b = _num(o.get("lanes:forward")), _num(o.get("lanes:backward"))
    if f is not None and b is not None and not flow:
        seen.osm_out, seen.osm_in = (f, b) if l["fwd"] > 0 else (b, f)
    seen.twltl = o.get("lanes:both_ways") == "1" or o.get("centre_turn_lane") == "yes"
    cyc = side_tags(l, "cycleway"); prk = side_tags(l, "parking")
    val = lambda t: 1.0 if t in ("lane", "track") else -0.4 if t in ("no", "none") else 0.0
    bike = [val(t) for t in cyc]
    for wid, tags, geom in ctx.city.ways.near(l["piece"], 40):
        if tags.get("highway") == "cycleway":
            q = l["piece"].interpolate(min(60.0, l["run"] * 0.6))
            if geom.distance(q) < w:
                p = geom.interpolate(geom.project(q)); g = _dir_at(geom, q); h = _dir_at(l["piece"], q)
                if abs(g[0] * h[0] + g[1] * h[1]) > 0.9:
                    off = (p.x - q.x) * h[1] - (p.y - q.y) * h[0] - l["lo"]
                    if 0 < off < w:
                        bike[0 if off < w / 2 else 1] = 1.0
    seen.bike = tuple(bike)
    pval = lambda t: 1.0 if t in ("lane", "street_side", "yes", "parallel", "on_street", "half_on_kerb", "on_kerb") else -1.0 if t in ("no", "none", "no_parking", "no_stopping") else 0.0
    seen.park_tag = tuple(pval(t) for t in prk)
    met = [0, 0]
    for a, p in ctx.city.meters.near(l["whole"], w / 2 + 16):
        s = l["whole"].project(Point(p)); c = l["whole"].interpolate(s); h = _dir_at(l["whole"], c, 12)
        met[0 if (p[0] - c.x) * h[1] - (p[1] - c.y) * h[0] < (l["lo"] + l["hi"]) / 2 else 1] += 1
    seen.meters = tuple(met)
    seen.median = l["median"]
    cls = (l["cls"] or "").strip(); n = (l["aadt"] or {}).get("n", 0)
    seen.big = max(BIG.get((o.get("highway") or "").replace("_link", ""), 0.0), {"PART": 1.0, "MART": 0.9, "COLL": 0.5}.get(cls, 0.0) if not o else 0.0, 0.8 if n > 9000 else 0.0)
    l["vehicles"] = v
    return seen


def observe_all(ctx):
    out = [observe(ctx, l) for l in ctx.legs]
    for a, l in zip(out, ctx.legs):
        for b, m in zip(out, ctx.legs):
            if m is not l and m["key"] == l["key"] and l["dir"][0] * m["dir"][0] + l["dir"][1] * m["dir"][1] < -0.85:
                a.through = (b.park_rate[1], b.park_rate[0])                  # our left curb is their right curb
    return out


MOVE = ("drive", "turn", "bus")
def shape(strips):
    """What matters about a layout: lanes each way, parking and bike lanes on each side."""
    mv = [i for i, s in enumerate(strips) if s["k"] in MOVE]
    a, b = (mv[0], mv[-1]) if mv else (0, 0)
    cnt = lambda d: sum(1 for s in strips if s["k"] in MOVE and s.get("d") == d)
    both = [s for s in strips if s["k"] in MOVE and s.get("d") == "both"]
    wide_both = sum(1 for s in both if s["k"] != "turn"); turn_both = sum(1 for s in both if s["k"] == "turn")
    n_in, n_out = cnt("in") + wide_both, cnt("out") + wide_both           # one shared lane serves both directions
    left, right = strips[:a], strips[b + 1:]
    has = lambda part, k: any(s["k"] == k for s in part)
    # bike lanes may sit between a travel lane and a turn lane; side is decided by the middle of the street
    tot = sum(s["w"] for s in strips); x = 0; bl = br = False
    for s in strips:
        if s["k"] == "bike":
            if x + s["w"] / 2 < tot / 2: bl = True
            else: br = True
        x += s["w"]
    return dict(lanes=(n_in, n_out, turn_both), parkL=has(left, "parking"), parkR=has(right, "parking"), bikeL=bl, bikeR=br)


def to_strips(best, width):
    out = []
    for k, d, w in best:
        s = {"k": layout.NAMES[k], "w": r1(w)}
        if k in (layout.D, layout.B, layout.T, layout.X):
            s["d"] = d
        out.append(s)
    return fit(out, width) if out else out


def own_path(l, seen):
    """Left and right: is a bike lane here a path of its own along the curb, inside the parked cars? OpenStreetMap maps those
    as "separate", "track" or a line of their own; a plain "lane" runs outside the parked cars. True of 336 of the 340 read up close."""
    return tuple(t in ("separate", "track") or t not in ("lane", "shared_lane") and b == 1.0 for t, b in zip(side_tags(l, "cycleway"), seen.bike))


def bike_order(strips, own):
    """Whether bike lanes and parking are in the right order on both sides, and the same strips with them put right"""
    def side(st, own):
        n = next((i for i, s in enumerate(st) if s["k"] in MOVE or s["k"] in ("median", "rail")), len(st)); part = st[:n]; ks = [s["k"] for s in part]
        if "bike" not in ks or "parking" not in ks or (ks.index("bike") < ks.index("parking")) == own:
            return True, st
        b, p = part[ks.index("bike")], part[ks.index("parking")]; f = [s for s in part if s["k"] == "buffer"]
        return False, ([b, *f, p] if own else [p, b, *f]) + st[n:]
    a, st = side(strips, own[0]); b, st = side(st[::-1], own[1])
    return a and b, st[::-1]


def best_layout(seen, width, th=None, own=None):
    """-> (strips, chance that lanes, parking and bike lanes are all right)"""
    ranked = layout.choose(seen, th, top=60)
    if not ranked:
        return fit([{"k": "drive", "w": width, "d": seen.flow or "both"}], width), 0.0
    groups = {}
    for p, best in ranked:                                   # layouts that differ only in a buffer or a foot of width count together
        s = to_strips(best, width); g = groups.setdefault(str(shape(s)), [0.0, []]); g[0] += p; g[1].append(s)
    p, found = max(groups.values(), key=lambda g: g[0])
    if not own:
        return found[0], p
    return next((s for s in found if bike_order(s, own)[0]), None) or bike_order(found[0], own)[1], p


# ---------------------------------------------------------------- reading a junction

VERSION = 6                                                  # raise this when what is gathered below changes
SEEN = os.path.join(HERE, ".cache", "seen")


def evidence(ctx):
    """What was seen on every leg. Slow to gather (it reads the photo), so it is kept on disk and reused when only the weighing changes."""
    c = ctx.J.area.centroid
    key = [VERSION, crossings.stamp(), curbs.stamp(), ctx.control, [(round(l["exit"][0], 1), round(l["exit"][1], 1), round(l["lo"], 1), round(l["hi"], 1), l["flow"], round(l["geo_cross"][0][0], 1), round(l["geo_cross"][1][1], 1)) for l in ctx.legs]]
    path = os.path.join(SEEN, f"{c.x:.0f}_{c.y:.0f}.pkl")
    if os.path.exists(path):
        with open(path, "rb") as f:
            k, out = pickle.load(f)
        if k == key:
            return out
    out = []
    for l, seen in zip(ctx.legs, observe_all(ctx)):
        d = l["dir"]; a, b = l["geo_cross"]; ex = l["exit"]
        ev = {"seen": seen, "lines": [{k: v for k, v in q.items() if k != "path"} for q in l["raw_lines"]], "tint": None, "cross": None}
        if l["strip"] is not None:
            st = l["strip"]; rows = st.rows(8, st.run - 2)
            red = st.rgb[..., 0] - (st.rgb[..., 1] + st.rgb[..., 2]) / 2; green = st.rgb[..., 1] - (st.rgb[..., 0] + st.rgb[..., 2]) / 2
            ev["tint"] = (st.o - st.lo, np.median(red[rows], 0).astype(np.float32), np.median(green[rows], 0).astype(np.float32))
            if math.dist(a, b) >= 12:
                base, _, found = crossings.seek(ctx.img, l, ctx.legs, l["geo_cross"]); a, b = base
                ev["cross"] = dict(base=base, look=crossings.look(ctx.img, l, base, found[2]) if found[0] > 0.03 else None, scan=found, rec=crossings.records(ctx, l), control=ctx.control,
                                   big=1.0 if l["osm"].get("highway") in ("primary", "secondary", "trunk") else 0.5 if l["osm"].get("highway") == "tertiary" else 0.0,
                                   s0=((a[0] + b[0]) / 2 - ex[0]) * d[0] + ((a[1] + b[1]) / 2 - ex[1]) * d[1])
        out.append(ev)
        l["strip"] = None
    if not (ctx.img and ctx.img.ok):
        return out                                           # try again once the photo has been downloaded
    os.makedirs(SEEN, exist_ok=True)
    with open(path + f".{os.getpid()}", "wb") as f:
        pickle.dump((key, out), f)
    os.replace(path + f".{os.getpid()}", path)
    return out


def _lane_list(l, key, d):
    """An OSM per-lane tag for traffic heading in direction d, as our strips are ordered (left to right looking away)."""
    o = l["osm"]
    if l["flow"]:
        v = o.get(key)
    else:
        v = o.get(key + (":forward" if (l["fwd"] > 0) == (d == "out") else ":backward"))
    if not v:
        return None
    v = v.split("|")
    return v if d == "out" else v[::-1]


def name_lanes(ctx, l, strips, tint):
    """Tell turn lanes and bus lanes from ordinary ones."""
    for d in ("in", "out"):
        at = [i for i, s in enumerate(strips) if s["k"] == "drive" and s.get("d") == d]
        tags, buses = _lane_list(l, "turn:lanes", d), _lane_list(l, "bus:lanes", d) or _lane_list(l, "psv:lanes", d)
        if d == "in" and at:
            edge = np.cumsum([0] + [s["w"] for s in strips])
            for k, i in enumerate(at):
                tag = turns.tag_of(tags[k] if tags and len(tags) == len(at) else None)
                if ctx.img and ctx.img.ok:
                    P = turns.place(k, len(at), strips[i]["w"], l, ctx.control)
                    p, to = turns.only(turns.chance(turns.features(ctx.img, l, edge[i], edge[i + 1]), P), tag, P)
                else:
                    p, to = float(bool(tag)), {1: "left", 2: "right"}.get(tag)
                if p > 0.5:
                    strips[i]["k"] = "turn"
                    if to:
                        strips[i]["to"] = to
            if all(strips[i]["k"] == "turn" for i in at) and l["flow"] is None and len(at) == 1:
                strips[at[0]]["k"] = "drive"; strips[at[0]].pop("to", None)
        if buses and len(buses) == len(at):
            for i, t in zip(at, buses):
                if t == "designated":
                    strips[i]["k"] = "bus"
        elif buses and len(at) > 1:
            # the map counts a lane more or less than we do: a bus lane at the edge is still the one at the edge
            for t, i in ((buses[0], at[0]), (buses[-1], at[-1])):
                if t == "designated":
                    strips[i]["k"] = "bus"
    sides = side_tags(l, "busway")
    mv = [i for i, s in enumerate(strips) if s["k"] in MOVE and s.get("d") != "both"]
    x = 0; red = {}
    for i, s in enumerate(strips):
        if tint is not None and s["k"] in MOVE:
            m = (tint[0] > x + 2) & (tint[0] < x + s["w"] - 2)
            red[i] = float(np.median(tint[1][m])) if m.any() else 0.0
        x += s["w"]
    if not mv or len(mv) < 2:
        return red
    base = min(red.values()) if red else 0.0
    for tag, i in ((sides[0], mv[0]), (sides[1], mv[-1])):
        if tag == "lane" and not any(strips[j]["k"] == "bus" and strips[j]["d"] == strips[i]["d"] for j in mv):
            strips[i]["k"] = "bus"
    for i in (mv[0], mv[-1]):
        if red.get(i, 0) > 10 and red[i] > base + 7:
            strips[i]["k"] = "bus"
    return red


def reasons(l, ev, strips, chance):
    """What the layout rests on, in plain words, most telling first."""
    seen = ev["seen"]; out = []
    mv = [i for i, s in enumerate(strips) if s["k"] in MOVE]
    x = 0; want = hit = 0
    for i, s in enumerate(strips[:-1]):
        x += s["w"]
        if {s["k"], strips[i + 1]["k"]} & {"drive", "turn", "bus", "bike"} and not (s["k"] == "parking" or strips[i + 1]["k"] == "parking"):
            want += 1; hit += any(abs(q["o"] - x) < 1.6 and q["q"] > 0.3 for q in seen.lines)
    if ev["tint"] is None:
        out.append("There was no photo to check this street against.")
    elif want and hit == want:
        out.append("The painted lines in the photo match these lanes.")
    elif want and hit:
        out.append(f"{hit} of the {want} lane lines {'shows' if hit == 1 else 'show'} in the photo.")
    elif want or not (seen.osm_n or any(s["k"] == "parking" for s in strips)):
        out.append("No lane lines show in the photo, so the lanes are worked out from the street's width.")
    n = len(mv) + sum(1 for i in mv if strips[i].get("d") == "both" and strips[i]["k"] == "drive")
    if seen.osm_n:
        out.append(f"OpenStreetMap also lists {seen.osm_n} lane{'s' if seen.osm_n > 1 else ''}." if seen.osm_n == n else f"OpenStreetMap lists {seen.osm_n} lane{'s' if seen.osm_n > 1 else ''} instead.")
    parked = [i for i in (0, 1) if (seen.park_rate[i] or 0) > 0.06]
    has = [strips[0]["k"] == "parking" or (len(strips) > 1 and strips[1]["k"] == "parking" and strips[0]["k"] in ("bike", "buffer")),
           strips[-1]["k"] == "parking" or (len(strips) > 1 and strips[-2]["k"] == "parking" and strips[-1]["k"] in ("bike", "buffer"))]
    if any(has):
        empty = [i for i in (0, 1) if has[i] and i not in parked]
        if sum(seen.meters):
            out.append("There are parking meters on this block.")
        elif not empty:
            out.append("Cars are parked along " + ("both curbs" if all(has) else "that curb") + " in the photo.")
        elif ev["tint"] is not None:
            out.append("No cars were parked " + ("on this block" if len(empty) == sum(has) else "along one of the curbs") + " when the photo was taken, so parking there is a guess.")
    if any(s["k"] == "bus" for s in strips):
        out.append("The bus lane is on the map or painted red.")
    if any(s["k"] == "turn" and s.get("to") for s in strips):
        out.append("Turn lanes come from arrows seen in the photo and turns drawn on OpenStreetMap.")
    return out


def level(p, high=0.8, mid=0.5):
    return 3 if p >= high else 2 if p >= mid else 1


def place_cross(road, base, v, look, kind, snap):
    """Move the line that was scanned to where the paint is, v feet further out."""
    a, b = base; turn = 0.0
    r = (look or {}).get("ladder" if kind == 2 else "lines")
    if r and abs((r[0] + r[1]) / 2 - v) < 4:
        v, turn = (r[0] + r[1]) / 2, r[2]
    m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2); L = math.dist(a, b)
    u = ((b[0] - a[0]) / L, (b[1] - a[1]) / L); out = (-u[1], u[0])
    m = (m[0] + out[0] * v, m[1] + out[1] * v)
    t = math.atan2(u[1], u[0]) + turn; u = (math.cos(t), math.sin(t))
    p, q = snap(road, (m[0] - u[0] * L / 2, m[1] - u[1] * L / 2), (m[0] + u[0] * L / 2, m[1] + u[1] * L / 2))
    # inside a wide intersection the curbs fall away: keep the street's own width there
    if not 0.7 * L < math.dist(p, q) < 1.45 * L:
        p, q = (m[0] - u[0] * L / 2, m[1] - u[1] * L / 2), (m[0] + u[0] * L / 2, m[1] + u[1] * L / 2)
    return [p, q]


def _mid(c):
    return ((c[0][0] + c[1][0]) / 2, (c[0][1] + c[1][1]) / 2)


def clash(c, d):
    """Whether two crossings are the same one, or cut through each other. Running over each other near a corner is fine: real ones often do."""
    if math.dist(_mid(c), _mid(d)) < 9:
        return True
    def pull(p, q):
        k = min(14.0, (math.dist(p, q) or 1) * 0.33) / (math.dist(p, q) or 1)
        return (p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k), (q[0] - (q[0] - p[0]) * k, q[1] - (q[1] - p[1]) * k)
    return LineString(pull(*c)).intersects(LineString(pull(*d)))


def read_crossing(ctx, l, ev, snap, taken=()):
    """Set the crosswalk of street l from what was seen, leaving out the ones already `taken` by other streets."""
    l["cross"], l["xw"], l["xw_sure"], l["reach"] = l["geo_cross"], "none", 1, 0.0
    e = ev["cross"]
    if not e:
        rec = crossings.records(ctx, l)
        if rec[0] == 1 and not taken:
            l["xw"] = rec[1] or "lines"
        return
    if taken:
        a, b = e["base"]; L = math.dist(a, b); out = (-(b[1] - a[1]) / L, (b[0] - a[0]) / L)
        free = np.array([not any(clash([(a[0] + out[0] * v, a[1] + out[1] * v), (b[0] + out[0] * v, b[1] + out[1] * v)], t) for t in taken) for v in crossings.FEET])
        e = dict(e, scan=crossings.best(e["scan"][3], free), look=None)
    p = crossings.chances(e); k = 0 if p[0] >= (0.3 if taken else 0.5) else 1 + int(p[2] > p[1])      # a second one here is rarer, so it has to be plain to see
    l["xw"], l["xw_sure"], l["reach"] = ("none", "lines", "ladder")[k], level(max(p[0], 1 - p[0]), 0.88, 0.7), abs(e["scan"][2])
    if k:
        l["cross"] = place_cross(ctx.road, e["base"], e["scan"][2], e["look"], k, snap)


def settle_crossings(ctx, evs, snap):
    """One painted crosswalk can be seen from two streets that face each other. The nearer one keeps it and the other looks again."""
    for l, ev in zip(ctx.legs, evs):
        read_crossing(ctx, l, ev, snap)
    order = sorted(range(len(evs)), key=lambda i: (ctx.legs[i]["xw"] == "none", ctx.legs[i]["reach"]))
    done = []
    for i in order:
        l = ctx.legs[i]
        if l["xw"] != "none":
            if any(clash(l["cross"], t) for t in done):
                read_crossing(ctx, l, evs[i], snap, done)
                if l["xw"] != "none" and any(clash(l["cross"], t) for t in done):
                    l["xw"], l["cross"] = "none", l["geo_cross"]
        if l["xw"] == "none" and any(clash(l["cross"], t) for t in done):
            # nothing painted: the usual line from corner to corner would run into another crossing, so cross a little further up
            a, b = l["geo_cross"]; L = math.dist(a, b); d = l["dir"]
            for s in range(4, int(min(60, l["run"] * 0.6)), 4):
                c = snap(ctx.road, (a[0] + d[0] * s, a[1] + d[1] * s), (b[0] + d[0] * s, b[1] + d[1] * s))
                if math.dist(*c) < 1.3 * L + 4 and not any(clash(c, t) for t in done):
                    l["cross"] = c
                    break
        done.append(l["cross"])


def track_band(l, rails):
    """Where light rail runs along inside this street: feet from the left curb to its near and far edge, or None"""
    found = []
    for r in rails:
        off = []
        for d in np.arange(0, r.length, 10):
            p = r.interpolate(float(d)); s = l["piece"].project(p)
            if not 15 < s < min(l["run"] - 5, 120):
                continue
            a, b = l["piece"].interpolate(max(0, s - 5)), l["piece"].interpolate(s + 5); L = math.dist((a.x, a.y), (b.x, b.y)) or 1
            q = l["piece"].interpolate(s); off.append((s, (p.x - q.x) * (b.y - a.y) / L - (p.y - q.y) * (b.x - a.x) / L))
        if len(off) > 2 and max(o[0] for o in off) - min(o[0] for o in off) > 35 and np.ptp([o[1] for o in off]) < 9:
            m = float(np.median([o[1] for o in off]))
            if l["lo"] + 2 < m < l["hi"] - 2:
                found.append(m - l["lo"])
    if not found:
        return None
    a, b = max(0.0, min(found) - 5.5), min(l["width"], max(found) + 5.5)
    a, b = 0.0 if a < 6 else a, l["width"] if l["width"] - b < 6 else b
    if b - a < 18:
        return None      # one track alone is a siding or a crossing, not trains sharing the street
    # the map's tracks can be a few feet off, and two of them take about 24 ft
    if b - a > 25 and (a == 0) != (b == l["width"]):
        a, b = (0.0, 24.0) if a == 0 else (l["width"] - 24, l["width"])
    return a, b


def put_tracks(l, band):
    """Lay the street out around light rail. What is left on each side is shared out as ordinary lanes."""
    a, b = band; W = l["width"]
    if a == 0 and b == W and W > 31 and l["flow"]:
        a, b = (0.0, 23.5) if l["flow"] == "out" else (W - 23.5, W)      # one lane fits beside them, on the right-hand side
    def side(w, d):
        n = max(1, round(w / 13)) if w >= 8 else 0
        if d is None:                                                    # everything that moves is on this side of the tracks
            n = max(2, n)
            return [{"k": "drive", "w": r1(w / n), "d": "in" if i < n // 2 else "out"} for i in range(n)] if w >= 18 else side(w, "both")
        return [{"k": "drive", "w": r1(w / n), "d": d} for _ in range(n)]
    L, R = (l["flow"], l["flow"]) if l["flow"] else ("in", "out") if a >= 8 and W - b >= 8 else (None, None)
    out = side(a, L) + [{"k": "rail", "w": r1(b - a)}] + side(W - b, R)
    out[[s["k"] for s in out].index("rail")]["w"] += l["width"] - total(out)
    out = [dict(s, w=r1(s["w"])) for s in out]
    l["strips"], l["sure"], l["why"] = out, 1, ["Light rail tracks run along this street.", "The lanes beside them were worked out from the width that is left."]


def read(ctx, snap):
    """Fill in strips, crosswalk and confidence for every leg of a junction."""
    evs = evidence(ctx)
    for l, ev in zip(ctx.legs, evs):
        strips, chance = best_layout(ev["seen"], l["width"], own=own_path(l, ev["seen"]))
        name_lanes(ctx, l, strips, ev["tint"])
        l["strips"], l["sure"], l["why"] = strips, level(chance) if ev["tint"] is not None else 1, reasons(l, ev, strips, chance)
        l["marks"] = [{"o": round(q["o"], 1), "k": q["k"]} for q in ev["lines"]]; l["raw"] = ev["lines"]
    settle_crossings(ctx, evs, snap)
