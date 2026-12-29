"""Score the automatic street reader against streets read one at a time by a vision model.

tools/truth.json holds the streets read one at a time from the photo. Most are for tuning ("tune");
those at 60 intersections are kept out of all fitting ("test").

usage: python3 tools/evaluate.py [tune|test|all] [-v] [--fresh]
       python3 tools/evaluate.py baked [tune|test|all]        the finished files, but without the close readings that replace some of them
"""
import json, math, multiprocessing as mp, os, pickle, sys
import bake, closeup, crossings, lanes, layout, paint
from city import City, ROOT

closeup.ON = False      # the automatic reading is what is being fitted and scored
OBS = os.path.join(ROOT, "tools", ".cache", "observed.pkl")


def observed(fresh=False):
    """Geometry and observations for the sample, cached because tuning runs the chooser thousands of times."""
    if os.path.exists(OBS) and not fresh:
        return pickle.load(open(OBS, "rb"))
    city = City(); Js = bake.prepare(city)
    sites = json.load(open(os.path.join(ROOT, "tools", "eval_sites.json")))
    out = {}; truth = load_truth(); todo = []
    for s in sites:
        J = min(Js, key=lambda j: math.dist((j.area.centroid.x, j.area.centroid.y), (s["x"], s["y"])))
        J.geom = bake.geometry(city, J)
        if J.geom:
            todo.append((s, J))
    global _work
    truth = load_truth(); _work = city, truth
    with mp.get_context("fork").Pool(os.cpu_count()) as pool:
        for slug, o in pool.imap(_observe, todo):
            if o:
                out[slug] = o
    pickle.dump(out, open(OBS, "wb"))
    return out


def _observe(t):
    s, J = t; g = J.geom; city, truth = _work
    img = paint.Photo(g["bb"])
    if img.ok:
        ctx = lanes.Context(city, J, g["legs"], g["road"], img)
        cs = bake.corners_of(g["road"], g["legs"])
        for i, l in enumerate(g["legs"]):
            l["geo_cross"] = bake.crossing_line(g["road"], g["legs"], cs, i)
        legs = [dict(tid=closeup.which(l, truth.get(s["slug"], {"legs": {}})["legs"]) if not (l.get("half") or l.get("whole_road")) else None, at=l["at"], dir=l["dir"], width=l["width"], name=l["name"], flow=l["flow"], flow_src=l["flow_src"], lo=l["lo"], hi=l["hi"], median=l["median"], osm=l["osm"], fwd=l["fwd"], control=ctx.control, **ev)
                for l, ev in zip(g["legs"], lanes.evidence(ctx))]
        return s["slug"], dict(legs=legs, split=s["split"], kind=s["kind"], name=s["name"], xy=(s["x"], s["y"]))
    return s["slug"], None


def edges(strips):
    x = 0; out = []
    for s in strips[:-1]:
        x += s["w"]; out.append(x)
    return out


def score(truth, guess_fn, obs, split, verbose=False):
    n = 0; t = dict(lanes=0, total=0, parkL=0, parkR=0, bikeL=0, bikeR=0, all=0, flow=0); bike = [0, 0, 0]; err = []; bad = []
    by = {}; sure = {1: [0, 0], 2: [0, 0], 3: [0, 0]}
    for slug, o in obs.items():
        if slug not in truth or (split != "all" and o["split"] != split):
            continue
        for i, l in enumerate(o["legs"]):
            g = truth[slug]["legs"].get(l["tid"])
            if not g or g.get("sure", 3) < 2 or not g.get("strips"):
                continue
            G, p = guess_fn(l); a, b = lanes.shape(g["strips"]), lanes.shape(G); n += 1
            ok = {k: a[k] == b[k] for k in ("lanes", "parkL", "parkR", "bikeL", "bikeR")}
            ok["total"] = sum(a["lanes"]) == sum(b["lanes"]); ok["all"] = all(ok[k] for k in ("lanes", "parkL", "parkR", "bikeL", "bikeR"))
            ok["flow"] = {"two": None}.get(g["flow"], g["flow"]) == l["flow"]
            for k in t: t[k] += ok[k]
            for s in ("bikeL", "bikeR"):
                bike[0] += a[s] and b[s]; bike[1] += (not a[s]) and b[s]; bike[2] += a[s] and not b[s]
            z = sure[lanes.level(p)]; z[0] += ok["all"]; z[1] += 1
            d = by.setdefault(o["kind"], [0, 0]); d[0] += ok["all"]; d[1] += 1
            if ok["all"]:
                c0 = g.get("curb", [0, 0])[0]
                E = [e + c0 for e in edges(g["strips"])]
                err += [min(abs(e - f) for f in edges(G)) for e in E if edges(G)]
            elif verbose:
                fmt = lambda S: " ".join(f"{s['k'][:4]}{'' if not s.get('d') else dict(__import__('builtins').dict(zip(['in','out','both'],['v','^','=']))).get(s['d'])}{s['w']:g}" for s in S)
                bad.append(f"{slug}#{i} {l['name']} w{l['width']:.0f} {[k for k in ok if not ok[k]]}\n    eye  {fmt(g['strips'])}  sure{g.get('sure')} {g.get('note','')[:90]}\n    auto {fmt(G)}   lines {[(q['k'], round(q['o'],1), round(q['q'],2)) for q in l['seen'].lines]} park {[round(r,2) for r in l['seen'].park_rate]} osm {l['seen'].osm_n}")
    err.sort()
    return dict(n=n, **{k: round(v / max(1, n), 3) for k, v in t.items()}, bike_tp_fp_fn=bike, edge_ft=(round(err[len(err) // 2], 2), round(err[int(len(err) * .9)], 2)) if err else None, by={k: f"{v[0]}/{v[1]}" for k, v in by.items()}, by_confidence={k: f"{a}/{b}" for k, (a, b) in sure.items()}), bad


def auto(l):
    return lanes.best_layout(l["seen"], l["width"], own=lanes.own_path(l, l["seen"]))


def load_truth():
    return json.load(open(os.path.join(ROOT, "tools", "truth.json")))


def crossing_rows(split):
    truth, out = load_truth(), []
    for slug, o in observed().items():
        if slug in truth and split in ("all", o["split"]):
            for i, l in enumerate(o["legs"]):
                g = truth[slug]["legs"].get(l["tid"])
                if g and l["cross"]:
                    out.append((slug, l["cross"], g))
    return out


def score_crossings(split):
    """Crosswalks: whether there is one, of which kind, and how far off its middle is drawn (feet)."""
    kinds = ["none", "lines", "ladder"]; M = [[0] * 3 for _ in range(3)]; off = []; sure = {1: [0, 0], 2: [0, 0], 3: [0, 0]}
    for _, c, g in crossing_rows(split):
        p = crossings.chances(c); k = 0 if p[0] >= 0.5 else 1 + int(p[2] > p[1]); t = kinds.index(g["xw"]); M[t][k] += 1
        s = sure[lanes.level(max(p[0], 1 - p[0]), 0.88, 0.7)]; s[1] += 1; s[0] += (t > 0) == (k > 0)
        if t and k and g.get("xw_at"):
            r = (c["look"] or {}).get(kinds[k]); v = c["scan"][2]
            if r and abs((r[0] + r[1]) / 2 - v) < 4:
                v = (r[0] + r[1]) / 2
            off.append(abs(v + c["s0"] - sum(g["xw_at"]) / 2))
    n = sum(map(sum, M)); off.sort()
    return dict(n=n, present=round((M[0][0] + M[1][1] + M[1][2] + M[2][1] + M[2][2]) / n, 3), kind=round((M[0][0] + M[1][1] + M[2][2]) / n, 3), table=M,
                feet_off=(round(off[len(off) // 2], 1), round(off[int(len(off) * 0.9)], 1)), by_confidence={k: f"{a}/{b}" for k, (a, b) in sure.items()})


def _one(t):
    return t[0], bake.bake(_work, t[1], t[0], t[0])["legs"]


def _published(split):
    """What the app would be given for the sample without the close readings."""
    global _work
    truth = load_truth(); _work = City(); Js = bake.prepare(_work); obs = observed(); todo = []
    for e in json.load(open(os.path.join(ROOT, "tools", "eval_sites.json"))):
        if e["slug"] in obs and e["slug"] in truth and split in ("all", e["split"]):
            J = min(Js, key=lambda j: math.dist((j.area.centroid.x, j.area.centroid.y), (e["x"], e["y"])))
            J.geom = bake.geometry(_work, J); todo.append((e["slug"], J))
    with mp.get_context("fork").Pool(os.cpu_count()) as pool:
        for slug, legs in pool.imap(_one, todo):
            yield slug, obs[slug], legs


def score_baked(split):
    """The same questions asked of what the app loads, after every later step has had its say."""
    truth = load_truth(); kinds = ["none", "lines", "ladder"]
    lay = {1: [0, 0], 2: [0, 0], 3: [0, 0]}; walk = {1: [0, 0], 2: [0, 0], 3: [0, 0]}; clear = {2: [0, 0], 3: [0, 0]}; kind = turn = turns = 0
    for slug, o, legs in _published(split):
        if [l["name"] for l in legs] != [l["name"] for l in o["legs"]]:
            print("streets differ from when it was read:", slug); continue
        for l, seen in zip(legs, o["legs"]):
            g = truth[slug]["legs"].get(seen["tid"])
            if not g:
                continue
            if g.get("sure", 3) >= 2 and g.get("strips"):
                ok = lanes.shape(g["strips"]) == lanes.shape(l["strips"]); lay[l["sure"]][1] += 1; lay[l["sure"]][0] += ok
                clear[g.get("sure", 3)][1] += 1; clear[g.get("sure", 3)][0] += ok
                t = lambda S: sorted((x["k"], x.get("d")) for x in S if x["k"] in ("turn", "bus"))
                if ok and (t(g["strips"]) or t(l["strips"])):
                    turns += 1; turn += t(g["strips"]) == t(l["strips"])
            ok = (g["xw"] != "none") == (l["xw"] != "none"); walk[l["xwSure"]][1] += 1; walk[l["xwSure"]][0] += ok; kind += g["xw"] == l["xw"]
    show = lambda d: f"{sum(v[0] for v in d.values())}/{sum(v[1] for v in d.values())}, by confidence " + ", ".join(f"{k}: {a}/{b}" for k, (a, b) in d.items())
    print(f"as published, {split}: whole layout right {show(lay)}\n    of those, streets that were hard (2) or easy (3) to read up close {show(clear)}\n    crosswalk or not right {show(walk)}\n    kind of crosswalk right {kind}\n    turn and bus lanes named right {turn}/{turns}")


if __name__ == "__main__":
    split = next((a for a in sys.argv[1:] if a in ("tune", "test", "all")), "all")
    if "baked" in sys.argv:
        sys.exit(score_baked(split))
    r, bad = score(load_truth(), auto, observed("--fresh" in sys.argv), split, "-v" in sys.argv)
    print("\n".join(bad)); print("lanes     ", split, r); print("crosswalks", split, score_crossings(split))
