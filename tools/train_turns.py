"""Fit the turn lane reader in tools/turns.py to lanes whose arrows OpenStreetMap volunteers have tagged,
away from every street in tools/truth.json, then check it on the "tune" half of those.

usage: python3 tools/train_turns.py [again]      again: gather the examples afresh
"""
import json, math, multiprocessing as mp, os, pickle, random, sys
import numpy as np
from scipy.optimize import minimize
import bake, closeup, evaluate, lanes, paint, turns
from city import City, ROOT

EXAMPLES = os.path.join(ROOT, "tools", ".cache", "turn_examples.pkl")
_city = _Js = _truth = None


def lanes_in(strips):
    x = 0; out = []
    for s in strips:
        if s["k"] in lanes.MOVE and s.get("d") == "in":
            out.append((x, x + s["w"], s))
        x += s["w"]
    return out


def _city_job(j):
    J = _Js[j]; g = bake.geometry(_city, J)
    if not g:
        return []
    ctx = lanes.Context(_city, J, g["legs"], g["road"], None); out = []
    if not any(lanes._lane_list(l, "turn:lanes", "in") for l in g["legs"]):
        return []
    img = paint.Photo(g["bb"])
    if not img.ok:
        return []
    ctx = lanes.Context(_city, J, g["legs"], g["road"], img); cs = bake.corners_of(g["road"], g["legs"])
    for i, l in enumerate(g["legs"]):
        l["geo_cross"] = bake.crossing_line(g["road"], g["legs"], cs, i)
    for l, ev in zip(g["legs"], lanes.evidence(ctx)):
        tags = lanes._lane_list(l, "turn:lanes", "in")
        if not tags:
            continue
        at = lanes_in(lanes.best_layout(ev["seen"], l["width"], own=lanes.own_path(l, ev["seen"]))[0])
        if len(at) != len(tags):
            continue
        for i, ((a, b, _), t) in enumerate(zip(at, tags)):
            if turns.tag_of(t) != 3:
                out.append((turns.tag_of(t), turns.features(img, l, a, b).astype(np.float16), turns.place(i, len(at), b - a, l, ctx.control), j))
    return out


def _site_job(e):
    J = min(_Js, key=lambda J: math.dist((J.area.centroid.x, J.area.centroid.y), (e["x"], e["y"])))
    g = bake.geometry(_city, J); out = []
    if not g:
        return []
    img = paint.Photo(g["bb"]); ctx = lanes.Context(_city, J, g["legs"], g["road"], img)
    for l in g["legs"]:
        r = _truth.get(e["slug"], {"legs": {}})["legs"].get(closeup.which(l, _truth.get(e["slug"], {"legs": {}})["legs"]))
        if not r or r.get("sure", 3) < 2 or not r.get("strips") or not img.ok:
            continue
        at = lanes_in(r["strips"]); tags = lanes._lane_list(l, "turn:lanes", "in")
        for i, (a, b, s) in enumerate(at):
            tag = turns.tag_of(tags[i]) if tags and len(tags) == len(at) else None
            out.append((s["k"] == "turn", turns.features(img, l, a, b), turns.place(i, len(at), b - a, l, ctx.control), tag, e["split"], e["slug"]))
    return out


def gather():
    global _city, _Js, _truth
    _city = City(); _Js = bake.prepare(_city); _truth = evaluate.load_truth()
    sites = json.load(open(os.path.join(ROOT, "tools", "eval_sites.json")))
    far = [j for j, J in enumerate(_Js) if all(math.dist((J.area.centroid.x, J.area.centroid.y), (e["x"], e["y"])) > 400 for e in sites)]
    with mp.get_context("fork").Pool(os.cpu_count()) as pool:
        a = [x for r in pool.imap_unordered(_city_job, far, chunksize=16) for x in r]
        b = [x for r in pool.imap_unordered(_site_job, sites) for x in r]
    pickle.dump((a, b), open(EXAMPLES, "wb"))
    return a, b


def fit(ex, ridge, ps=1.0):
    import torch
    F = np.array([e[1] for e in ex], np.float32); P = np.array([e[2] for e in ex], np.float32); y = np.array([e[0] for e in ex])
    mu, sd = F.mean(0), F.std(0) + 1e-3
    X = torch.tensor(np.concatenate([(F - mu) / sd, P * ps], 1)); Y = torch.tensor(y).long()
    W = torch.zeros(X.shape[1], 3, requires_grad=True); b = torch.zeros(3, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], max_iter=150, line_search_fn="strong_wolfe")
    def step():
        opt.zero_grad(); loss = torch.nn.functional.cross_entropy(X @ W + b, Y) + ridge * (W ** 2).sum(); loss.backward(); return loss
    opt.step(step)
    return dict(mu=mu, sd=sd, W=W.detach().numpy(), b=b.detach().numpy(), ps=np.float32(ps))


def fit_last(X, y, ridge):
    def f(w):
        z = X @ w; p = 1 / (1 + np.exp(-z))
        return np.logaddexp(0, np.where(y, -z, z)).sum() + ridge * (w[1:] ** 2).sum(), X.T @ (p - y) + 2 * ridge * np.r_[0, w[1:]]
    return minimize(f, np.zeros(X.shape[1]), jac=True, method="L-BFGS-B").x


def report(name, p, y):
    p, y = np.array(p, float), np.array(y, bool); o = np.argsort(-p); hit = y[o]
    ap = (np.cumsum(hit) / (np.arange(len(hit)) + 1))[hit].mean()
    print(f"  {name}: {y.sum()} of {len(y)}, average precision {ap:.2f};", ", ".join(f"at {t}: found {((p > t) & y).sum()}, wrong {((p > t) & ~y).sum()}" for t in (.3, .5, .7, .85)))


if __name__ == "__main__":
    ex, seen = gather() if "again" in sys.argv or not os.path.exists(EXAMPLES) else pickle.load(open(EXAMPLES, "rb"))
    print("tagged lanes: not turn-only, left only, right only =", np.bincount([e[0] for e in ex]))
    tune = [e for e in seen if e[4] == "tune"]; best = None
    report("tags alone", [bool(e[3]) for e in tune], [e[0] for e in tune])
    for ps in (1.0, 3.0):
        for ridge in (0.003, 0.01, 0.03, 0.1):
            net = fit([e for e in ex if e[3] % 5], ridge, ps); left = [e for e in ex if e[3] % 5 == 0]
            q = np.array([turns.chance(e[1].astype(np.float32), e[2], net) for e in left]); loss = -np.log(q[np.arange(len(left)), [e[0] for e in left]] + 1e-9).mean()
            print(f"ridge {ridge} place {ps}: loss {loss:.3f}, right {(q.argmax(1) == [e[0] for e in left]).mean():.3f} on tagged lanes left out")
            if best is None or loss < best[0]:
                best = (loss, ridge, ps)
    np.savez_compressed(turns.NET, **{k: np.asarray(v, np.float16 if k in ("mu", "W") else np.float32) for k, v in fit(ex, *best[1:]).items()})
    net = turns._net(); X = np.array([turns.vector(turns.chance(e[1], e[2], net), e[3], e[2]) for e in tune]); y = np.array([bool(e[0]) for e in tune])
    slugs = sorted({e[5] for e in tune}); fold = np.array([slugs.index(e[5]) % 7 for e in tune]); best = None
    for ridge in (0.1, 0.3, 1, 3):
        p = np.zeros(len(y))
        for f in range(7):
            p[fold == f] = 1 / (1 + np.exp(-(X[fold == f] @ fit_last(X[fold != f], y[fold != f], ridge))))
        loss = -np.log(np.where(y, p, 1 - p)).mean(); print(f"last ridge {ridge}: loss {loss:.4f}"); report("streets left out", p, y)
        if best is None or loss < best[0]:
            best = (loss, ridge)
    json.dump({"ridge": best[1], "weights": fit_last(X, y, best[1]).round(4).tolist()}, open(turns.FILE, "w"))
    test = [e for e in seen if e[4] == "test"]
    report("held-out half, tags alone", [bool(e[3]) for e in test], [e[0] for e in test])
    report("held-out half", [turns.only(turns.chance(e[1], e[2], net), e[3], e[2])[0] for e in test], [e[0] for e in test])
