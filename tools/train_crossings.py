"""Fit the crosswalk reader in tools/crossings.py.

1. crossing_net.npz: says for each foot of street whether a crosswalk is there. Fitted to crossings
   that OpenStreetMap volunteers tagged by type, away from every street in tools/truth.json.
2. crossing_weights.json: combines that with the plain image measurements and the records. Fitted
   to the "tune" half of the streets read one at a time by a vision model.

usage: python3 tools/train_crossings.py          fit the last stage
       python3 tools/train_crossings.py net      gather examples again with the current reader and refit it first
"""
import json, math, multiprocessing as mp, os, pickle, random, sys
import numpy as np
from scipy.optimize import minimize
import bake, crossings, evaluate, lanes, paint
from city import City, ROOT

EXAMPLES = os.path.join(ROOT, "tools", ".cache", "crossing_examples.pkl")
KINDS = ["none", "lines", "ladder"]
_city = _Js = None


def _gather(j):
    J = _Js[j]
    g = bake.geometry(_city, J)
    if not g:
        return []
    ctx = lanes.Context(_city, J, g["legs"], g["road"], None)
    recs = [crossings.records(ctx, l) for l in g["legs"]]
    if not any(r[1] for r in recs):
        return []
    img = paint.Photo(g["bb"])
    if not img.ok:
        return []
    cs = bake.corners_of(g["road"], g["legs"]); out = []
    for i, (l, r) in enumerate(zip(g["legs"], recs)):
        a, b = bake.crossing_line(g["road"], g["legs"], cs, i)
        if r[1] and math.dist(a, b) >= 12:
            out.append(_example(img, l, g["legs"], (a, b), KINDS.index(r[1]), r[2]))
    return out


def _example(img, l, legs, geo, kind, s):
    """Features along the line that fits best, near the mapped spot when there is paint: the same choice the reader will make."""
    best = None
    for a, b in crossings.candidates(l, legs, geo):
        s0 = ((a[0] + b[0]) / 2 - l["exit"][0]) * l["dir"][0] + ((a[1] + b[1]) / 2 - l["exit"][1]) * l["dir"][1]
        F = crossings.features(img, (a, b)); at = s - s0; free = np.abs(crossings.FEET - at) < 7 if kind else None
        q = crossings.scan(F)[0] if free is None else crossings.best(crossings.scan(F)[3], free)[0]
        if best is None or q > best[0] + 0.03:
            best = (q, at, F.astype(np.float16))
    return kind, best[1], best[2]


def gather():
    global _city, _Js
    _city = City(); _Js = bake.prepare(_city)
    held = [(s["x"], s["y"]) for s in json.load(open(os.path.join(ROOT, "tools", "eval_sites.json")))]
    near = [j for j, J in enumerate(_Js) if all(math.dist((J.area.centroid.x, J.area.centroid.y), e) > 400 for e in held)]
    random.seed(1); random.shuffle(near)
    out = []; n = [0, 0, 0]
    with mp.get_context("fork").Pool(os.cpu_count()) as pool:
        for r in pool.imap_unordered(_gather, near, chunksize=8):
            for x in r:
                if n[x[0]] < 2200:
                    n[x[0]] += 1; out.append(x)
    print("examples: none, lines, ladder =", n)
    pickle.dump(out, open(EXAMPLES, "wb"))
    return out


def softmax_fit(X, y, w, ridge):
    import torch
    X, y, w = torch.tensor(X), torch.tensor(y), torch.tensor(w, dtype=torch.float32)
    W = torch.zeros(X.shape[1], 3, requires_grad=True); b = torch.zeros(3, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], max_iter=120, line_search_fn="strong_wolfe")
    def step():
        opt.zero_grad()
        loss = (torch.nn.functional.cross_entropy(X @ W + b, y, reduction="none") * w).sum() / w.sum() + ridge * (W ** 2).sum()
        loss.backward(); return loss
    opt.step(step)
    return W.detach().numpy(), b.detach().numpy()


def fit_net(ex, spots, ridge):
    rng = np.random.default_rng(0); X, y, w = [], [], []
    for (k, _, F), at in zip(ex, spots):
        for j in range(5, len(F) - 5, 3):
            if k == 0 or (abs(crossings.FEET[j] - at) > 9 and rng.random() < 0.5):
                X.append(F[j]); y.append(0); w.append(1)
        for o in (-2, 0, 2) if k else ():
            j = int(round(at + o + crossings.BACK - 0.5))
            if 0 <= j < len(F):
                X.append(F[j]); y.append(k); w.append(5)
    X = np.array(X, np.float32); mu = X.mean(0); sd = X.std(0) + 1e-3
    X -= mu; X /= sd
    return mu, sd, *softmax_fit(X, np.array(y), np.array(w), ridge)


def train_net(ex, ridge=0.01):
    spots = [at for _, at, _ in ex]
    net = fit_net(ex, spots, ridge)
    # a mapped point can be a few feet off the paint: move each to where this first fit sees it best, and fit again
    for i, (k, at, F) in enumerate(ex):
        if k:
            z = (F.astype(np.float32) - net[0]) / net[1] @ net[2] + net[3]
            near = np.flatnonzero(np.abs(crossings.FEET[:len(F)] - at) < 6)
            if len(near):
                spots[i] = float(crossings.FEET[near[(z[near, k] - z[near, 0]).argmax()]])
    return fit_net(ex, spots, ridge)


def fit_last(X, y, ridge):
    n = X.shape[1]
    def f(w):
        W = w.reshape(3, n); z = X @ W.T; z -= z.max(1, keepdims=True); p = np.exp(z); p /= p.sum(1, keepdims=True)
        return -np.log(p[np.arange(len(y)), y] + 1e-12).sum() + ridge * (W ** 2).sum(), ((p - np.eye(3)[y]).T @ X + 2 * ridge * W).ravel()
    return minimize(f, np.zeros(3 * n), jac=True, method="L-BFGS-B").x.reshape(3, n)


def main():
    if "net" in sys.argv:
        ex = gather()
        mu, sd, W, b = train_net(ex)
        np.savez_compressed(crossings.NET, mu=mu.astype(np.float16), sd=sd.astype(np.float32), W=W, b=b)
        crossings._net.cache_clear()
    data = evaluate.crossing_rows("tune")
    X = np.array([crossings.vector(c) for _, c, _ in data]); y = np.array([KINDS.index(g["xw"]) for _, _, g in data])
    slugs = sorted({d[0] for d in data}); fold = np.array([slugs.index(d[0]) % 7 for d in data])
    best = None
    for ridge in (0.3, 1, 3, 10):
        P = np.zeros((len(y), 3))
        for f in range(7):
            W = fit_last(X[fold != f], y[fold != f], ridge)
            P[fold == f] = [crossings.chances(c, W) for (_, c, _), g in zip(data, fold) if g == f]
        loss = -np.log(P[np.arange(len(y)), y]).mean(); g = np.where(P[:, 0] >= 0.5, 0, 1 + (P[:, 2] > P[:, 1]))
        print(f"ridge {ridge}: loss {loss:.3f}  present {((g > 0) == (y > 0)).mean():.3f}  kind {(g == y).mean():.3f}  on streets left out")
        if best is None or loss < best[0]:
            best = (loss, ridge)
    json.dump({"ridge": best[1], "weights": fit_last(X, y, best[1]).round(4).tolist()}, open(crossings.FILE, "w"))


if __name__ == "__main__":
    main()
