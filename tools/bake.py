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
from pyproj import Transformer
import numpy as np
from PIL import Image, ImageDraw
import paint

TO_LL = Transformer.from_crs(2248, 4326, always_xy=True)
TO_SP = Transformer.from_crs(4326, 2248, always_xy=True)

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "tools", ".cache")
EOP = "https://services1.arcgis.com/UWYHeuuJISiGmgXx/arcgis/rest/services/Edgeofavement/FeatureServer/0/query"
CL = "https://baltegis.baltimorecity.gov/mapping/rest/services/Address_Points/Street_Centerline_Native/FeatureServer/0/query"
IMG = "https://mdgeodata.md.gov/imagery/rest/services/ThreeInch/MD_ThreeInchImagery/ImageServer/exportImage"  # 2025 flight, 3 in per pixel
OSM = "https://api.openstreetmap.org/api/0.6/map.json"
AADT = "https://mdgeodata.md.gov/imap/rest/services/Transportation/MD_AnnualAverageDailyTraffic/FeatureServer/1/query"
SR = "2248"
HALF = 210.0      # half-size of the baked square, feet
FTPP = 0.2        # photo resolution, feet per pixel (source is 0.25)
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
    fetch(IMG, {"bbox": env, "bboxSR": SR, "imageSR": SR, "size": f"{px},{px}", "format": "jpg", "compressionQuality": 82,
                "interpolation": "RSP_BilinearInterpolation", "f": "image"}, f"{d}/photo3.jpg")
    w_, s_ = TO_LL.transform(bb[0], bb[1]); e_, n_ = TO_LL.transform(bb[2], bb[3])
    osm = fetch_json(OSM, {"bbox": f"{w_:.6f},{s_:.6f},{e_:.6f},{n_:.6f}"}, f"{d}/osm.json")["elements"]
    onode = {el["id"]: TO_SP.transform(el["lon"], el["lat"]) for el in osm if el["type"] == "node"}
    ROADS = {"motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street",
             "pedestrian", "primary_link", "secondary_link", "tertiary_link", "trunk_link", "busway"}
    oways = [(el.get("tags", {}), LineString([onode[i] for i in el["nodes"] if i in onode]))
             for el in osm if el["type"] == "way" and el.get("tags", {}).get("highway") in ROADS and len(el["nodes"]) > 1]
    big = ",".join(f"{v:.0f}" for v in (cx - 500, cy - 500, cx + 500, cy + 500))
    aadt = fetch_json(AADT, {"geometry": big, "geometryType": "esriGeometryEnvelope", "inSR": SR, "spatialRel": "esriSpatialRelIntersects",
                             "outSR": SR, "outFields": "ROADNAME,AADT,NUM_LANES,F_SYSTEM_DESC", "f": "json"}, f"{d}/aadt.json")["features"]
    counts = [(f["attributes"], LineString(p)) for f in aadt for p in (f.get("geometry") or {}).get("paths", []) if len(p) > 1]
    otagged = [(el.get("tags", {}), Point(onode[el["id"]])) for el in osm if el["type"] == "node" and el.get("tags")]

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
                rev = Point(pts[-1]).distance(A) < Point(pts[0]).distance(A)
                if rev:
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
                ow = (a.get("oneway") or "").strip()
                flow = None if ow not in ("FT", "TF") else ("out" if (ow == "FT") != rev else "in")
                run = min(piece.length, 170.0)
                legs.append({"flow": flow, "piece": substring(piece, 0, run), "run": run,
                             "name": name, "oneway": a.get("oneway"), "speed": a.get("speed"),
                             "cls": a.get("sha_class"), "exit": piece.coords[0], "at": (p1.x, p1.y),
                             "dir": (ux, uy), "width": s.length, "cut": list(s.coords)})
    legs.sort(key=lambda l: math.atan2(l["exit"][0] - ac.x, l["exit"][1] - ac.y))  # clockwise from north

    # 4b. what OpenStreetMap says about each leg: lanes, direction, bike and parking tags, crossing, stop sign
    for l in legs:
        q = l["piece"].interpolate(min(40.0, l["piece"].length * 0.5))
        best = None
        for tags, geom in oways:
            dd = geom.distance(q)
            if dd > 22:
                continue
            s0 = geom.project(q)
            g0 = geom.interpolate(max(s0 - 5, 0)); g1 = geom.interpolate(min(s0 + 5, geom.length))
            gx, gy = unit(g1.x - g0.x, g1.y - g0.y)
            al = gx * l["dir"][0] + gy * l["dir"][1]
            if abs(al) < 0.8:
                continue
            if best is None or dd < best[0]:
                best = (dd, tags, al)
        o = {}
        if best:
            _, tags, al = best
            o = {k: v for k, v in tags.items() if k in ("highway", "lanes", "lanes:forward", "lanes:backward", "maxspeed", "turn:lanes", "width")
                 or k.startswith(("cycleway", "parking", "busway", "lanes:bus", "bus:lanes"))}
            if tags.get("oneway") in ("yes", "-1"):
                fwd = (tags["oneway"] == "yes") == (al > 0)
                l["flow"] = "out" if fwd else "in"
            elif tags.get("oneway") == "no" or (tags.get("lanes:forward") and tags.get("lanes:backward")):
                l["flow"] = None
            o["along"] = "out" if al > 0 else "in"   # which way the OSM way is drawn, for forward/backward tags
        l["osm"] = o
        hit = None
        for attrs, geom in counts:
            dd = geom.distance(q)
            if dd > 60 or not attrs.get("AADT"):
                continue
            s0 = geom.project(q)
            g0 = geom.interpolate(max(s0 - 10, 0)); g1 = geom.interpolate(min(s0 + 10, geom.length))
            gx, gy = unit(g1.x - g0.x, g1.y - g0.y)
            if abs(gx * l["dir"][0] + gy * l["dir"][1]) < 0.8:
                continue
            if hit is None or dd < hit[0]:
                hit = (dd, attrs)
        l["aadt"] = {"n": int(hit[1]["AADT"]), "cls": hit[1].get("F_SYSTEM_DESC")} if hit else None
        mouth = Point(l["exit"])
        xw = None; stop = False
        for tags, pt in otagged:
            if tags.get("highway") == "crossing" and pt.distance(mouth) < 45 and pt.distance(l["piece"]) < 14:
                mk = tags.get("crossing:markings") or ("no" if tags.get("crossing") == "unmarked" else "yes")
                kind = "none" if mk == "no" else ("ladder" if any(w in mk for w in ("zebra", "ladder", "dashes")) else "lines")
                if xw is None or kind != "none":
                    xw = kind
            if tags.get("highway") == "stop" and pt.distance(l["piece"]) < 14 and pt.distance(mouth) < 90:
                stop = True
        l["xw"] = xw; l["stop"] = stop
    for l in legs:
        l["median"] = None
        for m in legs:
            if m is l or m["name"] != l["name"] or l["dir"][0] * m["dir"][0] + l["dir"][1] * m["dir"][1] < 0.9:
                continue
            off = (m["exit"][0] - l["exit"][0]) * l["dir"][1] - (m["exit"][1] - l["exit"][1]) * l["dir"][0]
            if abs(off) > 12:
                l["median"] = "right" if off > 0 else "left"
    # 4c. read the paint off the photo: lane lines along each street, crosswalks across its mouth
    photo = np.asarray(Image.open(f"{d}/photo3.jpg").convert("RGB"), dtype=float)
    debug = []
    for i, l in enumerate(legs):
        nrm = (l["dir"][1], -l["dir"][0])
        offs = sorted((p[0] - l["at"][0]) * nrm[0] + (p[1] - l["at"][1]) * nrm[1] for p in (l["cut"][0], l["cut"][-1]))
        lo_, hi_ = offs
        lines, colour, dbg = paint.lane_lines(photo, bb, l["piece"], lo_, hi_, l["run"])
        l["paint"] = None; l["pxw"] = None; l["pcross"] = None
        ys_ = [o for o, k_, _ in lines if k_ == "y"]
        # distance from the left curb to the yellow centre line, and every painted line found (for snapping in the editor)
        l["centre"] = round((ys_[0] + ys_[-1]) / 2 - lo_, 1) if ys_ and ys_[-1] - ys_[0] < 15 else None
        l["plines"] = [{"o": round(o, 1), "k": k_} for o, k_, _ in lines]
        if colour is not None:
            flow = (spec.get("flow") or {}).get(str(i), l["flow"])
            # full lane layouts from white lines are not reliable enough yet, so they stay off by default
            l["paint"] = paint.strips_from_lines(lo_, hi_, lines, flow, colour) if os.environ.get("PAINT_LANES") else None
            asphalt = float(np.median(0.3 * colour[1][:, 0] + 0.59 * colour[1][:, 1] + 0.11 * colour[1][:, 2]))
            found, prof = paint.crosswalk(photo, bb, l["piece"], lo_, hi_, asphalt)
            if found:
                l["pxw"] = found[0]
                # the chord across the roadway one foot inside the near edge of the paint
                p0 = l["piece"].interpolate(0.0)
                c = (p0.x + l["dir"][0] * (found[1] + 1), p0.y + l["dir"][1] * (found[1] + 1)) if found[1] < 0 else None
                if c is None:
                    m = l["piece"].interpolate(found[1] + 1); c = (m.x, m.y)
                chord = LineString([(c[0] - nrm[0] * 150, c[1] - nrm[1] * 150), (c[0] + nrm[0] * 150, c[1] + nrm[1] * 150)]).intersection(road)
                segs_ = [g for g in (chord.geoms if hasattr(chord, "geoms") else [chord]) if g.geom_type == "LineString"]
                if segs_:
                    sg = min(segs_, key=lambda g: g.distance(Point(c)))
                    ends = sorted(sg.coords, key=lambda p: (p[0] - c[0]) * nrm[0] + (p[1] - c[1]) * nrm[1])
                    if sg.distance(Point(c)) < 3 and sg.length < l["width"] * 1.5:
                        l["pcross"] = [ends[0], ends[-1]]
            debug.append((i, l["name"], lo_, hi_, lines, dbg, found))
        print("   paint", i, l["name"], "| centre", l["centre"], "| lines", len(lines), "| crosswalk", l["pxw"])
    if debug:
        tiles = []
        for i, name, lo_, hi_, lines, dbg, found in debug:
            s_list, o_list, st, _w, _y = dbg
            im = Image.fromarray(np.clip(st, 0, 255).astype("uint8")).resize((len(o_list) * 3, len(s_list) * 2))
            dr = ImageDraw.Draw(im)
            for o, k, _ in lines:
                x = (o - o_list[0]) / paint.DO * 3
                dr.line([(x, 0), (x, 14)], fill=(255, 220, 0) if k == "y" else (0, 255, 255), width=3)
            for o in (lo_, hi_):
                x = (o - o_list[0]) / paint.DO * 3
                dr.line([(x, 0), (x, im.height)], fill=(255, 0, 255), width=1)
            dr.text((4, im.height - 14), f"{i} {name}", fill=(255, 255, 255))
            tiles.append(im)
        sheet = Image.new("RGB", (sum(t.width for t in tiles) + 8 * len(tiles), max(t.height for t in tiles)), (20, 20, 20))
        x = 0
        for t in tiles:
            sheet.paste(t, (x, 0)); x += t.width + 8
        sheet.save(f"{d}/paint-debug.png")

    centre = Point(cx, cy)
    signal = any((t.get("highway") == "traffic_signals" or t.get("crossing") == "traffic_signals") and
                 (pt.distance(A) < 25) for t, pt in otagged)
    control = "signal" if signal else ("stop" if any(l["stop"] for l in legs) else None)
    stops = [{"name": t.get("name"), "routes": t.get("route_ref"), "pt": (pt.x, pt.y)} for t, pt in otagged
             if t.get("highway") == "bus_stop" and pt.distance(centre) < 200]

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
    buildings = []
    for el in osm:
        if el["type"] == "way" and "building" in el.get("tags", {}) and len(el["nodes"]) > 3:
            pts = [onode[i] for i in el["nodes"] if i in onode]
            if len(pts) > 3:
                buildings += [r["outer"] for r in rings(Polygon(pts).buffer(0), 0.5)]
    out = {
        "slug": slug, "name": spec["name"], "note": spec.get("note"),
        "origin": {"x": round(cx, 2), "y": round(cy, 2), "crs": "EPSG:2248"},
        "half": HALF, "photo": f"/photo/{slug}.jpg", "control": control,
        "busStops": [{"name": b["name"], "routes": b["routes"], "at": L(b["pt"])} for b in stops],
        "seed": spec.get("seed", []),
        "road": rings(road), "buildings": buildings, "curbs": curbs, "extras": extras,
        "legs": [{"id": i, "name": l["name"], "oneway": l["oneway"], "speed": l["speed"], "cls": l["cls"],
                  "aadt": l.get("aadt"), "centre": l.get("centre"), "paint": l.get("plines") or [], "flow": (spec.get("flow") or {}).get(str(i), l["flow"]), "median": l["median"], "osm": l["osm"], "xw": (spec.get("xw") or {}).get(str(i), l.get("pxw") or l["xw"]), "stop": l["stop"], "run": round(l["run"], 1),
                  "line": [L(p) for p in l["piece"].simplify(0.3).coords],
                  "strips": (spec.get("strips") or {}).get(str(i)) or l.get("paint"),
                  "src": "checked" if (spec.get("strips") or {}).get(str(i)) else ("paint" if l.get("paint") else None),
                  "cross": (spec.get("cross") or {}).get(str(i)) or ([L(p) for p in l["pcross"]] if l.get("pcross") else None),
                  "exit": L(l["exit"]), "at": L(l["at"]), "dir": V(l["dir"]), "width": round(l["width"], 1),
                  "cut": [L(l["cut"][0]), L(l["cut"][-1])]} for i, l in enumerate(legs)],
        "corners": [dict({"id": i, "legA": c["legA"], "legB": c["legB"], "ok": c["ok"], "why": c.get("why")},
                         **({"path": [L(p) for p in c["path"]]} if "path" in c else {}),
                         **({"pi": L(c["pi"]), "a": V(c["a"]), "b": V(c["b"]), "angle": round(c["angle"], 1),
                             "radius": round(c["radius"], 1)} if c["ok"] else {})) for i, c in enumerate(corners)],
    }
    with open(os.path.join(ROOT, "public", "data", f"{slug}.json"), "w") as f:
        json.dump(out, f, separators=(",", ":"))
    subprocess.run(["cp", f"{d}/photo3.jpg", os.path.join(ROOT, "public", "photo", f"{slug}.jpg")], check=True)
    print(f"{slug}: {len(legs)} legs, {sum(c['ok'] for c in corners)}/{len(corners)} corners fitted, "
          f"{len(out['road'])} road polys, {len(curbs)} curb lines, {len(extras)} extras")
    print("   control", control, "| buildings", len(buildings))
    return {"slug": slug, "name": spec["name"], "note": spec.get("note")}


if __name__ == "__main__":
    specs = json.load(open(os.path.join(ROOT, "tools", "intersections.json")))
    want = set(sys.argv[1:])
    index = [bake(s) for s in specs if not want or s["slug"] in want]
    if not want:
        with open(os.path.join(ROOT, "public", "data", "index.json"), "w") as f:
            json.dump(index, f, indent=1)
