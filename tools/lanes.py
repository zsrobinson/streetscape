"""Work out what is painted between the curbs of each street today.

No single source knows. OpenStreetMap has lane counts and bike lanes where someone mapped them,
the city lists parking meters and one-way directions, the state counts vehicles, and the aerial
photo shows the paint itself. Each is evidence; this module weighs them and says how sure it is.

A layout is a list of strips from the left curb to the right curb, looking away from the
intersection: {"k": kind, "w": feet, "d": "in" | "out" | "both"}.
"""
import functools, math, os
import numpy as np
from shapely.geometry import LineString, Point
import layout, paint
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
        if o.get("oneway") in ("yes", "-1", "1", "true"):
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


def to_strips(l, best):
    out = []
    for k, d, w in best:
        s = {"k": layout.NAMES[k], "w": r1(w)}
        if k in (layout.D, layout.B, layout.T, layout.X):
            s["d"] = d
        out.append(s)
    return fit(out, l["width"]) if out else out


def read(ctx, fix):
    """Fill in strips, crosswalk and confidence for every leg of a junction."""
    for i, (l, seen) in enumerate(zip(ctx.legs, observe_all(ctx))):
        ranked = layout.choose(seen)
        l["strips"] = to_strips(l, ranked[0][1]) if ranked else fit([{"k": "drive", "w": l["width"], "d": l["flow"] or "both"}], l["width"])
        l["sure"], l["why"] = 1, []
        l["cross"], l["xw"], l["xw_sure"] = l["geo_cross"], "none", 1
        l["marks"] = [{"o": round(q["o"], 1), "k": q["k"]} for q in l["raw_lines"]]
