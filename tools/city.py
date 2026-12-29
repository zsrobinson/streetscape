"""The whole city's public street data, loaded once and indexed for fast lookups.

Everything is in Maryland State Plane feet (EPSG:2248). Raw downloads live in
tools/.cache/city (see tools/fetch.py); parsed layers are pickled next to them.
"""
import re, collections, json, math, os, pickle
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAW = os.path.join(ROOT, "tools", ".cache", "city")
PARSED = os.path.join(RAW, "parsed.pkl")

ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
         "pedestrian", "motorway_link", "primary_link", "secondary_link", "tertiary_link", "trunk_link", "busway", "service"}


def esri_poly(f):
    outer, holes = [], []
    for ring in (f.get("geometry") or {}).get("rings", []):
        if len(ring) < 4:
            continue
        area2 = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))
        (holes if area2 > 0 else outer).append(Polygon(ring).buffer(0))      # clockwise = outer
    g = unary_union(outer)
    return g.difference(unary_union(holes)) if holes else g

RAIL = ("light_rail", "rail", "tram")


def _parse_osm():
    import osmium
    from pyproj import Transformer
    tr = Transformer.from_crs(4326, 2248, always_xy=True)
    ways, crossings, buildings, points, rails = [], [], [], [], []

    class H(osmium.SimpleHandler):
        def node(self, n):
            if len(n.tags) and any(k in n.tags for k in ("highway", "traffic_calming", "barrier", "crossing")):
                x, y = tr.transform(n.location.lon, n.location.lat)
                points.append((dict(n.tags), (x, y)))

        def way(self, w):
            hw = w.tags.get("highway")
            if hw is None and "building" not in w.tags and (w.tags.get("railway") not in RAIL or w.tags.get("tunnel") == "yes"):
                return
            try:
                ll = [(n.lon, n.lat) for n in w.nodes]
            except osmium.InvalidLocationError:
                return
            if len(ll) < 2:
                return
            xs, ys = tr.transform([p[0] for p in ll], [p[1] for p in ll])
            pts = list(zip(xs, ys))
            if hw in ROADS and w.tags.get("area") != "yes":
                ways.append((w.id, dict(w.tags), LineString(pts)))
            elif hw in ("footway", "path", "cycleway") and (w.tags.get("footway") == "crossing" or w.tags.get("path") == "crossing" or w.tags.get("cycleway") == "crossing"):
                crossings.append((dict(w.tags), LineString(pts)))
            elif hw == "cycleway":
                ways.append((w.id, dict(w.tags), LineString(pts)))
            elif w.tags.get("railway") in RAIL:
                rails.append(LineString(pts))
            elif "building" in w.tags and len(pts) > 3:
                p = Polygon(pts)
                buildings.append(p if p.is_valid else p.buffer(0))

    H().apply_file(os.path.join(RAW, "balt.osm.pbf"), locations=True)
    return ways, crossings, buildings, points, rails


def _load(name):
    with open(os.path.join(RAW, name + ".json")) as f:
        return json.load(f)


def parse():
    pave = collections.defaultdict(list)
    for f in _load("eop"):
        g = esri_poly(f)
        if not g.is_empty:
            pave[(f["attributes"].get("SUBTYPE") or "?").strip()].append(g)
    ways, crossings, buildings, points, rails = _parse_osm()
    open_ = [w[2] for w in ways if w[1].get("highway") not in ("motorway", "service", "pedestrian", "cycleway", "busway")]
    tree = STRtree(open_)
    segs, seen = [], set()
    for f in _load("cl"):
        a = f["attributes"]; kind = a.get("subtype")
        if kind not in ("STRPRD", "STRR", "STRSPR", "STREX", "STRURD") or a.get("feat_status") not in ("A", "P", None):
            continue
        if kind == "STREX" and re.match(r"(I|US|MD) \d", a.get("feanme") or ""):      # expressways; Russell St and MLK Blvd have street names
            continue
        for path in (f.get("geometry") or {}).get("paths", []):
            key = (round(path[0][0]), round(path[0][1]), round(path[-1][0]), round(path[-1][1]), *(round(v / 5) for v in LineString([p[:2] for p in path]).interpolate(0.5, normalized=True).coords[0])) if len(path) > 1 else None
            if key is None or key in seen:
                continue
            seen.add(key)
            if kind != "STRPRD" or a.get("feat_status") == "P":
                # ramps, planned streets and the parts of a highway that meet streets: only where OpenStreetMap has an ordinary road too
                L = LineString([p[:2] for p in path])
                if a.get("feat_status") == "P" and kind == "STRR" or kind == "STRSPR" and L.length < 250:
                    continue
                at = [L.interpolate(t, normalized=True) for t in (0.2, 0.5, 0.8)]
                if any(not len(tree.query(p.buffer(25), predicate="intersects")) for p in at):
                    continue
            segs.append({k: a.get(k) for k in ("feanme", "dirpre", "dirsuf", "featype", "oneway", "speed", "sha_class", "drivable", "f_elev", "t_elev")} | {"ramp": kind in ("STRR", "STRSPR"), "checked": kind != "STRPRD" or a.get("feat_status") == "P"} | {"pts": [tuple(p) for p in path]})
    counts = [(f["attributes"], LineString(p)) for f in _load("aadt") for p in (f.get("geometry") or {}).get("paths", []) if len(p) > 1]
    pt = lambda f: (f["geometry"]["x"], f["geometry"]["y"])
    stops = [(f["attributes"], pt(f)) for f in _load("stops") if f.get("geometry")]
    meters = [(f["attributes"], pt(f)) for f in _load("meters") if f.get("geometry") and (f["attributes"].get("STATUS") or "") != "Removed"]
    hoods = []
    if os.path.exists(os.path.join(RAW, "hoods.json")):
        hoods = [(f["attributes"], esri_poly(f)) for f in _load("hoods")]
    return dict(pave=dict(pave), segs=segs, counts=counts, stops=stops, meters=meters, 
                ways=ways, crossings=crossings, buildings=buildings, points=points, hoods=hoods, rails=rails)


class Layer:
    """Geometries with a spatial index; `near` returns the original records."""
    def __init__(self, records, geom):
        self.records = records
        self.geoms = [geom(r) for r in records]
        self.tree = STRtree(self.geoms)

    def near(self, shape, dist=0.0):
        g = shape.buffer(dist) if dist else shape
        return [self.records[i] for i in self.tree.query(g, predicate="intersects")]


class City:
    def __init__(self):
        if os.path.exists(PARSED):
            with open(PARSED, "rb") as f:
                d = pickle.load(f)
        else:
            d = parse()
            with open(PARSED, "wb") as f:
                pickle.dump(d, f)
        self.d = d
        pave = [(k, g) for k, gs in d["pave"].items() for g in gs]
        self.pave = Layer(pave, lambda r: r[1])
        self.counts = Layer(d["counts"], lambda r: r[1])
        self.stops = Layer(d["stops"], lambda r: Point(r[1]))
        self.meters = Layer(d["meters"], lambda r: Point(r[1]))
        self.ways = Layer(d["ways"], lambda r: r[2])
        self.crossings = Layer(d["crossings"], lambda r: r[1])
        self.buildings = Layer(d["buildings"], lambda r: r)
        self.points = Layer(d["points"], lambda r: Point(r[1]))
        self.rails = Layer(d["rails"], lambda r: r)
        self.hoods = Layer(d["hoods"], lambda r: r[1]) if d["hoods"] else None
        self._graph()

    def _graph(self):
        """Street segments joined end to end. Ends only join at the same level, so bridges do not meet what they cross."""
        self.segs = self.d["segs"]
        self.nodes = collections.defaultdict(list)          # node key -> [(segment index, end)]
        for i, s in enumerate(self.segs):
            for end, p, z in ((0, s["pts"][0], s["f_elev"]), (1, s["pts"][-1], s["t_elev"])):
                self.nodes[(round(p[0]), round(p[1]), int(z or 0))].append((i, end))
        # a street that ends exactly where others pass, on another level, does meet them: the level on file is wrong
        places = collections.defaultdict(list)
        for n in self.nodes:
            places[n[:2]].append(n)
        self.same = {}
        for ns in places.values():
            ns.sort(key=lambda n: -len(self.nodes[n]))
            for n in ns[1:]:
                if len(self.nodes[n]) == 1:
                    self.nodes[ns[0]] += self.nodes.pop(n); self.same[n] = ns[0]
        self.lines = [LineString(s["pts"]) for s in self.segs]
        self.line_tree = STRtree(self.lines)

    def lines_near(self, shape, along):
        """Street lines in a shape that run alongside the line `along`, other than that street itself."""
        out = []; mid = along.interpolate(0.5, normalized=True)
        a, b = along.interpolate(max(0, along.length / 2 - 10)), along.interpolate(along.length / 2 + 10)
        d = unit(b.x - a.x, b.y - a.y)
        for i in self.line_tree.query(shape, predicate="intersects"):
            g = self.lines[i]; s = g.project(mid); a, b = g.interpolate(max(0, s - 10)), g.interpolate(s + 10)
            e = unit(b.x - a.x, b.y - a.y)
            if abs(d[0] * e[0] + d[1] * e[1]) > 0.8 and g.distance(mid) > 3:
                out.append(g)
        return out

    def node_of(self, seg, end):
        s = self.segs[seg]
        p = s["pts"][-1] if end else s["pts"][0]
        n = (round(p[0]), round(p[1]), int((s["t_elev"] if end else s["f_elev"]) or 0))
        return self.same.get(n, n)


def title(s):
    out = []
    for w in (s or "").split():
        lw = w.lower()
        if lw[:1].isdigit():
            out.append(lw)
        elif lw.startswith("mc") and len(lw) > 3:
            out.append("Mc" + lw[2:].capitalize())
        else:
            out.append("-".join(x.capitalize() for x in lw.split("-")))
    return " ".join(out)


ROUTES = r"(?:I|US|MD) \d+[A-Z]?"


def ramp_name(s):
    """The city describes ramps in full ("NB I 95 EXIT 61 TO EB US 40"): keep the end that is not the street here."""
    n = re.sub(r"\bEXIT \w+\b|\b[NSEW]B\b", " ", (s.get("feanme") or "").upper())
    a, _, b = n.partition(" TO ")
    if not b:
        return "Ramp"
    far = lambda t: re.search(ROUTES, t)
    if far(b):
        return "Ramp to " + far(b)[0].replace(" ", "-", 1)
    if far(a):
        return "Ramp from " + far(a)[0].replace(" ", "-", 1)
    return "Ramp to " + title(" ".join(b.split()))


def street_name(s):
    if s.get("ramp"):
        return ramp_name(s)
    return title(" ".join(v.strip() for v in (s.get("dirpre"), s.get("feanme"), s.get("featype"), s.get("dirsuf")) if v and v.strip()))


def unit(x, y):
    n = math.hypot(x, y) or 1.0
    return x / n, y / n
