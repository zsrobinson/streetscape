"""Fit the curb reader in tools/curbs.py to streets whose parking OpenStreetMap volunteers have mapped,
away from every street in tools/truth.json. Run tools/evaluate.py with --fresh and tools/train.py after it.

usage: python3 tools/train_curbs.py
"""
import json, math, multiprocessing as mp, os
import numpy as np
import bake, curbs, lanes, paint
from city import City, ROOT

YES, NO = ("lane", "street_side", "yes", "parallel"), ("no", "none", "no_parking", "no_stopping")
_city = _Js = None


def _job(j):
    g = bake.geometry(_city, _Js[j])
    if not g:
        return []
    lanes.Context(_city, _Js[j], g["legs"], g["road"], None)
    todo = [(l, i, t in YES) for l in g["legs"] for i, t in enumerate(lanes.side_tags(l, "parking")) if t in YES + NO]
    img = paint.Photo(g["bb"]) if todo else None
    return [(y, curbs.features(img, l, i).astype(np.float16)) for l, i, y in todo] if img and img.ok else []


def main(ridge=0.1):
    import torch
    global _city, _Js
    _city = City(); _Js = bake.prepare(_city)
    sites = json.load(open(os.path.join(ROOT, "tools", "eval_sites.json")))
    far = [j for j, J in enumerate(_Js) if all(math.dist((J.area.centroid.x, J.area.centroid.y), (e["x"], e["y"])) > 400 for e in sites)]
    with mp.get_context("fork").Pool(os.cpu_count()) as pool:
        ex = [x for r in pool.imap_unordered(_job, far, chunksize=16) for x in r]
    X = np.array([x[1] for x in ex], np.float32); y = np.array([x[0] for x in ex], np.float32)
    print(len(y), "mapped curbs,", int(y.sum()), "with parking")
    mu, sd = X.mean(0), X.std(0) + 1e-3; X, y = torch.tensor((X - mu) / sd), torch.tensor(y)
    W = torch.zeros(X.shape[1], requires_grad=True); b = torch.zeros(1, requires_grad=True)
    opt = torch.optim.LBFGS([W, b], max_iter=200, line_search_fn="strong_wolfe")
    def step():
        opt.zero_grad(); loss = torch.nn.functional.binary_cross_entropy_with_logits(X @ W + b, y) + ridge * (W ** 2).sum(); loss.backward(); return loss
    opt.step(step)
    np.savez_compressed(curbs.NET, mu=mu, sd=sd, W=W.detach().numpy(), b=np.float32(b.item()))


if __name__ == "__main__":
    main()
