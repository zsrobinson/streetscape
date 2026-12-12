"""Bake existing conditions for each intersection in tools/intersections.json.

Pulls the City of Baltimore edge-of-pavement polygons and street centerlines and
the State of Maryland six-inch aerial photo, all in Maryland State Plane feet
(EPSG:2248), then derives the model the editor starts from: a clean curb line,
legs with curb-to-curb widths, and corners with fitted tangent lines.

Output coordinates are local feet: x east of the intersection centre, y SOUTH of
it (screen orientation), so the editor never has to flip an axis.

usage: python3 tools/bake.py [slug ...]      (raw downloads are cached in tools/.cache)
"""
import json, math, os, subprocess, sys, urllib.parse
from shapely.geometry import Polygon, LineString, Point, box
from shapely.ops import unary_union, substring, linemerge

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", ".cache")
EOP = "https://services1.arcgis.com/UWYHeuuJISiGmgXx/arcgis/rest/services/Edgeofavement/FeatureServer/0/query"
CL = "https://baltegis.baltimorecity.gov/mapping/rest/services/Address_Points/Street_Centerline_Native/FeatureServer/0/query"
IMG = "https://mdgeodata.md.gov/imagery/rest/services/SixInch/SixInchImagery/ImageServer/exportImage"  # the MapServer export sometimes returns blank tiles
SR = "2248"
HALF = 210.0      # half-size of the baked square, feet
FTPP = 0.3        # photo resolution, feet per pixel (source is 0.5)
CUT = 70.0        # how far up each leg the model extends, feet


def fetch(url, params, dest):
    if not os.path.exists(dest):
        q = urllib.parse.urlencode(params)
        subprocess.run(["curl", "-sS", "-m", "90", "-o", dest, url + "?" + q], check=True)
    return dest


def fetch_json(url, params, dest):
    with open(fetch(url, params, dest)) as f:
        d = json.load(f)
    if "error" in d:
        os.remove(dest)
        raise SystemExit(f"service error for {dest}: {d['error']}")
    return d


def title(s):
    out = []
    for w in s.split():
        lw = w.lower()
        out.append(lw if lw[:1].isdigit() else lw.capitalize())
    return " ".join(out)


def esri_poly(feature):
    outer, holes = [], []
    for ring in feature["geometry"]["rings"]:
        if len(ring) < 4:
            continue
        area2 = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))
        (holes if area2 > 0 else outer).append(Polygon(ring).buffer(0))  # clockwise = outer
    g = unary_union(outer)
    return g.difference(unary_union(holes)) if holes else g


def unit(x, y):
    n = math.hypot(x, y) or 1.0
    return x / n, y / n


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


def bake(spec):
    slug = spec["slug"]
    d = os.path.join(CACHE, slug)
    os.makedirs(d, exist_ok=True)

    # 1. find the node where the two named streets meet
    def segs(name, dirpre, dest):
        where = f"feanme='{name}' AND subtype='STRPRD'" + (f" AND dirpre='{dirpre}'" if dirpre else "")
        return fetch_json(CL, {"where": where, "outFields": "OBJECTID", "outSR": SR, "f": "json"}, dest)["features"]
    fa = segs(*spec["a"], f"{d}/cl_a.json"); fb = segs(*spec["b"], f"{d}/cl_b.json")
    ends = [p for f in fa for path in f["geometry"]["paths"] for p in (path[0], path[-1])]
    nodes = []
    for f in fb:
        for path in f["geometry"]["paths"]:
            for p in (path[0], path[-1]):
                if any(math.dist(p, e) < 3 for e in ends) and not any(math.dist(p, n) < 5 for n in nodes):
                    nodes.append(p)
    if not nodes:
        raise SystemExit(f"{slug}: the two streets share no node")
    cx = sum(n[0] for n in nodes) / len(nodes); cy = sum(n[1] for n in nodes) / len(nodes)
    bb = (cx - HALF, cy - HALF, cx + HALF, cy + HALF)
    env = ",".join(f"{v:.2f}" for v in bb)
    geo = {"geometry": env, "geometryType": "esriGeometryEnvelope", "inSR": SR,
           "spatialRel": "esriSpatialRelIntersects", "outSR": SR, "f": "json"}
    eop = fetch_json(EOP, dict(geo, outFields="OBJECTID_1,SUBTYPE,SRCDATE"), f"{d}/eop.json")["features"]
    cl = fetch_json(CL, dict(geo, outFields="OBJECTID,feanme,dirpre,featype,subtype,oneway,speed,sha_class"), f"{d}/cl.json")["features"]
    px = int(round(2 * HALF / FTPP))
    fetch(IMG, {"bbox": env, "bboxSR": SR, "imageSR": SR, "size": f"{px},{px}", "format": "jpg", "f": "image"}, f"{d}/photo.jpg")

    # 2. roadway = dissolved road + intersection polygons (removes the cut lines between them)
    by = {}
    for f in eop:
        by.setdefault((f["attributes"].get("SUBTYPE") or "?").strip(), []).append(esri_poly(f))
    road = unary_union(by.get("RDPVD", []) + by.get("RDINT", []) + by.get("RDUPD", [])).buffer(0.4).buffer(-0.4)
    parts = list(road.geoms) if road.geom_type == "MultiPolygon" else [road]
    road = min(parts, key=lambda p: p.distance(Point(cx, cy)))

    # 3. intersection area = the intersection polygons at the matched nodes, grown through neighbours
    ints = by.get("RDINT", [])
    sel = [p for p in ints if any(p.distance(Point(n)) < 15 for n in nodes)]
    grew = True
    while grew:
        grew = False
        for p in ints:
            if not any(p is s for s in sel) and any(p.distance(s) < 1 for s in sel):
                sel.append(p); grew = True
    A = unary_union(sel).buffer(0.5)
    ac = A.centroid

    # 4. legs = road centerlines leaving that area
    legs = []
    for f in cl:
        a = f["attributes"]
        if a.get("subtype") != "STRPRD":
            continue
        for path in f["geometry"]["paths"]:
            line = LineString(path)
            if not line.intersects(A) or line.within(A):
                continue
            outside = line.difference(A)
            for piece in (outside.geoms if hasattr(outside, "geoms") else [outside]):
                if piece.geom_type != "LineString" or piece.length < 25:
                    continue
                pts = list(piece.coords)
                if Point(pts[-1]).distance(A) < Point(pts[0]).distance(A):
                    piece = LineString(pts[::-1])
                if Point(piece.coords[0]).distance(A) > 2:
                    continue
                dist = min(CUT, piece.length * 0.6)
                p0 = piece.interpolate(max(dist - 8, 0)); p1 = piece.interpolate(dist)
                ux, uy = unit(p1.x - p0.x, p1.y - p0.y)
                cut = LineString([(p1.x - uy * 150, p1.y + ux * 150), (p1.x + uy * 150, p1.y - ux * 150)])
                x = cut.intersection(road)
                cs = [g for g in (x.geoms if hasattr(x, "geoms") else [x]) if g.geom_type == "LineString"]
                if not cs:
                    continue
                s = min(cs, key=lambda g: g.distance(p1))
                name = title(" ".join(v for v in (a.get("dirpre"), a.get("feanme"), a.get("featype")) if v))
                legs.append({"name": name, "oneway": a.get("oneway"), "speed": a.get("speed"),
                             "cls": a.get("sha_class"), "exit": piece.coords[0], "at": (p1.x, p1.y),
                             "dir": (ux, uy), "width": s.length, "cut": list(s.coords)})
    legs.sort(key=lambda l: math.atan2(l["exit"][0] - ac.x, l["exit"][1] - ac.y))  # clockwise from north

    # 5. corners = curb between neighbouring legs
    ext = road.exterior
    corners = []
    for i, l1 in enumerate(legs):
        if len(legs) < 2:
            break
        l2 = legs[(i + 1) % len(legs)]
        _, p, q = min((math.dist(p, q), p, q) for p in (l1["cut"][0], l1["cut"][-1]) for q in (l2["cut"][0], l2["cut"][-1]))
        c = {"legA": i, "legB": (i + 1) % len(legs), "ok": False}
        corners.append(c)
        if Point(p).distance(ext) > 3 or Point(q).distance(ext) > 3:
            c["why"] = "This corner sits on an island."
            continue
        sp, sq = ext.project(Point(p)), ext.project(Point(q))
        lo, hi = sorted((sp, sq))
        path = substring(ext, lo, hi)
        if path.length > ext.length / 2:
            path = linemerge([substring(ext, hi, ext.length), substring(ext, 0, lo)])
        if path.geom_type != "LineString" or path.length < 20 or path.length > 400:
            c["why"] = "The curb here is not a simple corner."
            continue
        n = int(path.length)
        P = [path.interpolate(float(s)) for s in range(n + 1)]
        P = [(pt.x, pt.y) for pt in P]
        if math.dist(P[0], p) > math.dist(P[-1], p):
            P.reverse()
        head = [math.atan2(P[min(k + 2, n)][1] - P[max(k - 2, 0)][1], P[min(k + 2, n)][0] - P[max(k - 2, 0)][0]) for k in range(n + 1)]
        dh = [((head[k + 1] - head[k] + math.pi) % (2 * math.pi)) - math.pi for k in range(n)]
        best = (0.0, 0, 0); k = 0
        while k < n:
            if abs(dh[k]) > math.radians(0.8):
                j = k; sign = dh[k] > 0; tot = 0.0
                while j < n and abs(dh[j]) > math.radians(0.8) and (dh[j] > 0) == sign:
                    tot += dh[j]; j += 1
                if abs(tot) > abs(best[0]):
                    best = (tot, k, j)
                k = j
            else:
                k += 1
        tot, i0, i1 = best
        c["path"] = P
        if abs(tot) < math.radians(30):
            c["why"] = "The curb here has no clear corner."
            continue
        A_pts = P[max(0, i0 - 45): max(0, i0 - 1)]
        B_pts = P[min(n, i1 + 2): min(n + 1, i1 + 46)]
        if len(A_pts) < 8 or len(B_pts) < 8:
            c["why"] = "There is too little straight curb next to this corner."
            continue
        (ax, ay), (adx, ady), ra = fit_line(A_pts)
        (bx, by_), (bdx, bdy), rb = fit_line(B_pts)
        if (P[0][0] - P[i0][0]) * adx + (P[0][1] - P[i0][1]) * ady < 0:
            adx, ady = -adx, -ady
        if (P[-1][0] - P[i1][0]) * bdx + (P[-1][1] - P[i1][1]) * bdy < 0:
            bdx, bdy = -bdx, -bdy
        den = adx * bdy - ady * bdx
        theta = math.degrees(math.acos(max(-1, min(1, adx * bdx + ady * bdy))))
        if abs(den) < 0.3 or not (45 <= theta <= 135) or max(ra, rb) > 2.0:
            c["why"] = "The curbs here do not meet at a regular angle."
            continue
        t = ((bx - ax) * bdy - (by_ - ay) * bdx) / den
        pi = (ax + adx * t, ay + ady * t)
        mid = P[(i0 + i1) // 2]
        if math.dist(pi, mid) > 45:
            c["why"] = "The curbs here do not meet at a regular angle."
            continue
        c.update(ok=True, pi=pi, a=(adx, ady), b=(bdx, bdy), angle=theta,
                 radius=max((i1 - i0) - 4, 0) / abs(tot))

    # 6. write, in local screen-oriented feet
    L = lambda p: [round(p[0] - cx, 2), round(cy - p[1], 2)]
    V = lambda v: [round(v[0], 5), round(-v[1], 5)]
    clipbox = box(*bb)
    def rings(geom, tol=0.15):
        out = []
        g = geom.intersection(clipbox)
        for poly in (g.geoms if hasattr(g, "geoms") else [g]):
            if poly.geom_type != "Polygon" or poly.area < 4:
                continue
            poly = poly.simplify(tol)
            out.append({"outer": [L(p) for p in poly.exterior.coords],
                        "holes": [[L(p) for p in r.coords] for r in poly.interiors]})
        return out
    inner = box(bb[0] + 0.6, bb[1] + 0.6, bb[2] - 0.6, bb[3] - 0.6)
    curb = road.boundary.intersection(inner)
    curb = linemerge(curb) if curb.geom_type == "MultiLineString" else curb
    curbs = [[L(p) for p in g.simplify(0.1).coords] for g in (curb.geoms if hasattr(curb, "geoms") else [curb]) if g.length > 3]
    extras = []
    for kind, key in (("driveway", "DWPVD"), ("alley", "ALYPVD"), ("parking", "PRKNG"), ("median", "MEDPVD"), ("median", "MEDUPD")):
        for g in by.get(key, []):
            for r in rings(g, 0.3):
                extras.append({"kind": kind, **r})
    out = {
        "slug": slug, "name": spec["name"], "note": spec.get("note"),
        "origin": {"x": round(cx, 2), "y": round(cy, 2), "crs": "EPSG:2248"},
        "half": HALF, "photo": f"/photo/{slug}.jpg",
        "road": rings(road), "curbs": curbs, "extras": extras,
        "legs": [{"id": i, "name": l["name"], "oneway": l["oneway"], "speed": l["speed"], "cls": l["cls"],
                  "exit": L(l["exit"]), "at": L(l["at"]), "dir": V(l["dir"]), "width": round(l["width"], 1),
                  "cut": [L(l["cut"][0]), L(l["cut"][-1])]} for i, l in enumerate(legs)],
        "corners": [dict({"id": i, "legA": c["legA"], "legB": c["legB"], "ok": c["ok"], "why": c.get("why")},
                         **({"path": [L(p) for p in c["path"]]} if "path" in c else {}),
                         **({"pi": L(c["pi"]), "a": V(c["a"]), "b": V(c["b"]), "angle": round(c["angle"], 1),
                             "radius": round(c["radius"], 1)} if c["ok"] else {})) for i, c in enumerate(corners)],
    }
    with open(os.path.join(ROOT, "public", "data", f"{slug}.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    subprocess.run(["cp", f"{d}/photo.jpg", os.path.join(ROOT, "public", "photo", f"{slug}.jpg")], check=True)
    print(f"{slug}: {len(legs)} legs, {sum(c['ok'] for c in corners)}/{len(corners)} corners fitted, "
          f"{len(out['road'])} road polys, {len(curbs)} curb lines, {len(extras)} extras")
    return {"slug": slug, "name": spec["name"], "note": spec.get("note")}


if __name__ == "__main__":
    specs = json.load(open(os.path.join(ROOT, "tools", "intersections.json")))
    want = set(sys.argv[1:])
    index = [bake(s) for s in specs if not want or s["slug"] in want]
    if not want:
        with open(os.path.join(ROOT, "public", "data", "index.json"), "w") as f:
            json.dump(index, f, indent=1)
