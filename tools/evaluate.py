"""Score the automatic street reader against streets read by eye.

tools/truth.json holds the hand readings: about 500 streets at 120 intersections, half used for
tuning ("tune") and half never looked at while tuning ("test").

usage: python3 tools/evaluate.py [tune|test|all] [-v]
"""
import json, math, os, pickle, sys
import bake, lanes, layout, paint
from city import City, ROOT

OBS = os.path.join(ROOT, "tools", ".cache", "observed.pkl")
MOVE = ("drive", "turn", "bus")


def observed(fresh=False):
    """Geometry and observations for the sample, cached because tuning runs the chooser thousands of times."""
    if os.path.exists(OBS) and not fresh:
        return pickle.load(open(OBS, "rb"))
    city = City(); Js = bake.prepare(city)
    sites = json.load(open(os.path.join(ROOT, "tools", "eval_sites.json")))
    out = {}
    for s in sites:
        J = min(Js, key=lambda j: math.dist((j.area.centroid.x, j.area.centroid.y), (s["x"], s["y"])))
        J.geom = bake.geometry(city, J); g = J.geom
        img = paint.Photo(g["bb"])
        if not img.ok:
            continue
        ctx = lanes.Context(city, J, g["legs"], g["road"], img)
        legs = []
        for i, (l, seen) in enumerate(zip(g["legs"], lanes.observe_all(ctx))):
            legs.append(dict(seen=seen, width=l["width"], name=l["name"], flow=l["flow"], flow_src=l["flow_src"], lo=l["lo"], hi=l["hi"], median=l["median"],
                             osm=l["osm"], vehicles=l["vehicles"], raw=[{k: v for k, v in q.items() if k != "path"} for q in l["raw_lines"]], control=ctx.control))
        out[s["slug"]] = dict(legs=legs, split=s["split"], kind=s["kind"], name=s["name"])
    pickle.dump(out, open(OBS, "wb"))
    return out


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


def edges(strips):
    x = 0; out = []
    for s in strips[:-1]:
        x += s["w"]; out.append(x)
    return out


def score(truth, guess_fn, obs, split, verbose=False):
    n = 0; t = dict(lanes=0, total=0, parkL=0, parkR=0, bikeL=0, bikeR=0, all=0, flow=0); bike = [0, 0, 0]; err = []; bad = []
    by = {}
    for slug, o in obs.items():
        if slug not in truth or (split != "all" and o["split"] != split):
            continue
        for i, l in enumerate(o["legs"]):
            g = truth[slug]["legs"].get(str(i))
            if not g or g.get("sure", 3) < 2 or not g.get("strips"):
                continue
            G = guess_fn(l); a, b = shape(g["strips"]), shape(G); n += 1
            ok = {k: a[k] == b[k] for k in ("lanes", "parkL", "parkR", "bikeL", "bikeR")}
            ok["total"] = sum(a["lanes"]) == sum(b["lanes"]); ok["all"] = all(ok[k] for k in ("lanes", "parkL", "parkR", "bikeL", "bikeR"))
            ok["flow"] = {"two": None}.get(g["flow"], g["flow"]) == l["flow"]
            for k in t: t[k] += ok[k]
            for s in ("bikeL", "bikeR"):
                bike[0] += a[s] and b[s]; bike[1] += (not a[s]) and b[s]; bike[2] += a[s] and not b[s]
            d = by.setdefault(o["kind"], [0, 0]); d[0] += ok["all"]; d[1] += 1
            if ok["all"]:
                c0 = g.get("curb", [0, 0])[0]
                E = [e + c0 for e in edges(g["strips"])]
                err += [min(abs(e - f) for f in edges(G)) for e in E if edges(G)]
            elif verbose:
                fmt = lambda S: " ".join(f"{s['k'][:4]}{'' if not s.get('d') else dict(__import__('builtins').dict(zip(['in','out','both'],['v','^','=']))).get(s['d'])}{s['w']:g}" for s in S)
                bad.append(f"{slug}#{i} {l['name']} w{l['width']:.0f} {[k for k in ok if not ok[k]]}\n    eye  {fmt(g['strips'])}  sure{g.get('sure')} {g.get('note','')[:90]}\n    auto {fmt(G)}   lines {[(q['k'], round(q['o'],1), round(q['q'],2)) for q in l['seen'].lines]} park {[round(r,2) for r in l['seen'].park_rate]} osm {l['seen'].osm_n}")
    err.sort()
    return dict(n=n, **{k: round(v / max(1, n), 3) for k, v in t.items()}, bike_tp_fp_fn=bike, edge_ft=(round(err[len(err) // 2], 2), round(err[int(len(err) * .9)], 2)) if err else None, by={k: f"{v[0]}/{v[1]}" for k, v in by.items()}), bad


def auto(l):
    r = layout.choose(l["seen"], top=1)
    return lanes.to_strips(l, r[0][1]) if r else [{"k": "drive", "w": l["width"], "d": l["flow"] or "both"}]


def load_truth():
    return json.load(open(os.path.join(ROOT, "tools", "truth.json")))


if __name__ == "__main__":
    split = next((a for a in sys.argv[1:] if a in ("tune", "test", "all")), "all")
    r, bad = score(load_truth(), auto, observed("--fresh" in sys.argv), split, "-v" in sys.argv)
    print("\n".join(bad)); print(split, r)
