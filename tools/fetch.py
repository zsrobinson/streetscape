"""Download the public data the bake reads, for the whole city, into tools/.cache/city.

  City of Baltimore   pavement and curb polygons, street centerlines, parking meters
  State of Maryland   traffic counts, bus stops
  OpenStreetMap       lanes, bike lanes, crossings, signals and buildings (OSM US SliceOSM extract)

usage: python3 tools/fetch.py [name ...]        (everything not already downloaded, or just the named layers)
"""
import json, os, sys, time, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "city")
AGOL = "https://services1.arcgis.com/UWYHeuuJISiGmgXx/arcgis/rest/services/"
CITY = "https://baltegis.baltimorecity.gov/mapping/rest/services/"
STATE = "https://mdgeodata.md.gov/imap/rest/services/Transportation/"
SLICE = "https://slice.openstreetmap.us/"
BOX = {"geometry": "1393000,557000,1447000,622000", "geometryType": "esriGeometryEnvelope", "inSR": "2248", "spatialRel": "esriSpatialRelIntersects"}
LAYERS = {
    "cl": (CITY + "Address_Points/Street_Centerline_Native/FeatureServer/0", "*", {}),
    "eop": (AGOL + "Edgeofavement/FeatureServer/0", "OBJECTID_1,SUBTYPE,SRCDATE", {}),
    "aadt": (STATE + "MD_AnnualAverageDailyTraffic/FeatureServer/1", "ROADNAME,AADT,NUM_LANES,F_SYSTEM_DESC", BOX),
    "stops": (AGOL + "MTA_Bus_Stops/FeatureServer/0", "stop_name,Routes_Ser,stop_id", {}),
    "meters": (CITY + "PABC_Assets/PABC_AssetsP2/FeatureServer/2", "STATUS,METER_ID", {}),
    "hoods": (AGOL + "Neighborhoods/FeatureServer/0", "Name", {}),
}


def get(url, params):
    for attempt in range(6):
        try:
            r = json.load(urllib.request.urlopen(url + "?" + urllib.parse.urlencode(params), timeout=120))
            if "error" not in r:
                return r
            last = RuntimeError(r["error"])
        except OSError as e:
            last = e
        time.sleep(3 * (attempt + 1))
    raise last


def layer(name):
    url, fields, extra = LAYERS[name]
    ids = sorted(get(url + "/query", dict(where="1=1", returnIdsOnly="true", f="json", **extra))["objectIds"])
    key = get(url, {"f": "json"}).get("objectIdField") or "OBJECTID"
    ask = dict(outFields=fields if fields == "*" or key in fields.split(",") else f"{key},{fields}", outSR=2248, f="json", geometryPrecision=2)
    def page(c):
        return get(url + "/query", dict(ask, where=f"{key}>={c[0]} AND {key}<={c[-1]}", **extra))["features"]
    with ThreadPoolExecutor(4) as ex:
        rows = [f for r in ex.map(page, [ids[i:i + 1000] for i in range(0, len(ids), 1000)]) for f in r]
    # the server is not consistent about lines that only graze the edge of the box
    left = sorted(set(ids) - {f["attributes"][key] for f in rows})
    for i in range(0, len(left), 100):
        rows += get(url + "/query", dict(ask, objectIds=",".join(map(str, left[i:i + 100]))))["features"]
    if len(rows) < len(ids):
        raise RuntimeError(f"{name}: got {len(rows)} of {len(ids)}")
    with open(os.path.join(OUT, name + ".json"), "w") as f:
        json.dump(rows, f)
    return len(rows)


def osm():
    ask = json.dumps({"Name": "baltimore", "RegionType": "bbox", "RegionData": [39.190, -76.720, 39.380, -76.520]}).encode()
    job = urllib.request.urlopen(urllib.request.Request(SLICE + "api/", ask, {"content-type": "application/json"}), timeout=60).read().decode().strip(' "\n')
    for _ in range(120):
        if json.load(urllib.request.urlopen(SLICE + "api/" + job, timeout=60)).get("Complete"):
            break
        time.sleep(5)
    data = urllib.request.urlopen(f"{SLICE}files/{job}.osm.pbf", timeout=600).read()
    with open(os.path.join(OUT, "balt.osm.pbf"), "wb") as f:
        f.write(data)
    return len(data)


def main():
    os.makedirs(OUT, exist_ok=True)
    names = sys.argv[1:] or [*LAYERS, "osm"]
    for n in names:
        dest = os.path.join(OUT, "balt.osm.pbf" if n == "osm" else n + ".json")
        if not sys.argv[1:] and os.path.exists(dest):
            continue
        print(n, osm() if n == "osm" else layer(n), flush=True)
        if os.path.exists(os.path.join(OUT, "parsed.pkl")):
            os.remove(os.path.join(OUT, "parsed.pkl"))
    # the photo squares worth having: those near any place where three street ends meet
    ends = {}
    for f in json.load(open(os.path.join(OUT, "cl.json"))):
        if f["attributes"].get("subtype") in ("STRPRD", "STRR", "STRSPR", "STREX", "STRURD"):
            for p in (f.get("geometry") or {}).get("paths", []):
                for q in (p[0], p[-1]):
                    k = (round(q[0]), round(q[1])); ends[k] = ends.get(k, 0) + 1
    cells = {(int((x + a) // 1000), int((y + b) // 1000)) for (x, y), n in ends.items() if n >= 3 for a in (-330, 0, 330) for b in (-330, 0, 330)}
    old = os.path.join(OUT, "grid.json")
    if not os.path.exists(old):
        json.dump(sorted(cells), open(old, "w"))
    print(len(cells), "photo squares")


if __name__ == "__main__":
    main()
