"""Fit the layout weights to streets read by eye (the "tune" half of tools/truth.json only).

For each street the chance given to the layouts that match the hand reading is pushed up, and
weights are held near their starting guesses so a few hundred streets are enough.

usage: python3 tools/train.py [strength]
"""
import json, sys
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from scipy.optimize import minimize
import evaluate, lanes, layout

TOP = 250


def one(job):
    l, truth, th = job
    r = layout.choose(l["seen"], th, top=4000, measure=True)
    want = evaluate.shape(truth)
    hit = np.array([evaluate.shape(lanes.to_strips(l, x[1])) == want for x in r], bool)
    keep = np.zeros(len(r), bool); keep[:TOP] = True; keep[np.flatnonzero(hit)[:12]] = True
    return np.array([x[2] for x in r])[keep], hit[keep]


def rows(split, truth, obs):
    out = []
    for slug, o in obs.items():
        if slug in truth and o["split"] == split:
            for i, l in enumerate(o["legs"]):
                g = truth[slug]["legs"].get(str(i))
                if g and g.get("sure", 3) >= 2 and g.get("strips") and {"two": None}.get(g["flow"], g["flow"]) == l["flow"]:
                    out.append((slug, l, g))
    return out


def fit(data, strength, rounds=4, th=None):
    th0 = np.array([layout.START[k] for k in layout.KEYS]); th = th0.copy() if th is None else th
    scale = np.maximum(1.0, np.abs(th0))
    with ProcessPoolExecutor() as ex:
        for _ in range(rounds):
            ex_ = [(F, h, g["sure"]) for (F, h), (_, _, g) in zip(ex.map(one, [(l, g["strips"], th) for _, l, g in data], chunksize=4), data) if h.any()]
            def loss(t):
                L = 0.0; g = np.zeros_like(t)
                for F, h, s in ex_:
                    v = F @ t; m = v.max(); p = np.exp(v - m); Z = p.sum(); q = p * h; H = q.sum() + 1e-300
                    w = 1.0 if s == 3 else 0.7
                    L -= w * np.log(H / Z); g += w * (F.T @ (p / Z) - F.T @ (q / H))
                d = (t - th0) / scale
                return L + strength * (d @ d), g + 2 * strength * d / scale
            r = minimize(loss, th, jac=True, method="L-BFGS-B", options={"maxiter": 300})
            th = r.x
            print(f"  loss {r.fun:.1f}  per street {(r.fun - strength * (((th - th0) / scale) ** 2).sum()) / len(ex_):.3f}  reachable {len(ex_)}/{len(data)}", flush=True)
    return th


def right(job):
    l, truth, th = job
    r = layout.choose(l["seen"], th, top=1)
    return bool(r) and evaluate.shape(lanes.to_strips(l, r[0][1])) == evaluate.shape(truth)


if __name__ == "__main__":
    truth, obs = evaluate.load_truth(), evaluate.observed()
    data = rows("tune", truth, obs); print(len(data), "streets")
    grid = [float(a) for a in sys.argv[1:]] or [0.3, 1, 3]
    slugs = sorted({d[0] for d in data}); fold = {s: i % 4 for i, s in enumerate(slugs)}
    best = None
    for st in grid:                                          # how tightly to hold the weights: whichever does best on streets left out
        ok = n = 0
        for f in range(4):
            th = fit([d for d in data if fold[d[0]] != f], st, rounds=3)
            with ProcessPoolExecutor() as ex:
                z = list(ex.map(right, [(l, g["strips"], th) for s, l, g in data if fold[s] == f]))
            ok += sum(z); n += len(z)
        print(f"strength {st}: {ok}/{n} = {ok / n:.3f} on streets left out", flush=True)
        if best is None or ok > best[0]:
            best = (ok, st)
    th = fit(data, best[1], rounds=5)
    json.dump({"strength": best[1], "weights": {k: round(float(v), 3) for k, v in zip(layout.KEYS, th)}}, open(layout.FILE, "w"), indent=1)
