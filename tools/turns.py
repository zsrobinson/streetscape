"""Find turn-only lanes in the aerial photo.

Each lane heading for the intersection is straightened and turned so traffic drives up the picture.
Texture features from the first layers of the aerial-photo network that tools/cars.py uses are pooled
along the lane, and a small layer on top (turn_net.npz, fitted by tools/train_turns.py) gives the chance
that the arrows there allow only a turn. A last small fit (turn_weights.json), on streets read one at a time by a vision model,
adds what the records say.
"""
import functools, json, os
import numpy as np
import crossings, paint

NET = os.path.join(os.path.dirname(os.path.abspath(__file__)), "turn_net.npz")
FILE = os.path.join(os.path.dirname(NET), "turn_weights.json")
NEAR, FAR = 4.0, 116.0


def features(photo, l, a, b):
    """l: the street; a, b: the lane's edges in feet from its left curb, looking away from the intersection."""
    m = l["lo"] + (a + b) / 2; far = min(FAR, max(40.0, l["piece"].length - 4))
    s = np.arange(NEAR, far, 0.25); o = m + 8 - (np.arange(64) + 0.5) * 0.25      # drivers come the other way, so their left is our right
    return texture(paint.straighten(photo, l["piece"], s, o), ((0.25, 0.5), (0.5, 0.75)), 16, 48, 8)


def texture(x, bands, lo, hi, share):
    """Pool features along a straightened strip 64 samples wide: for each band across it, the average and the strongest 1/share.
    lo to hi: the columns that show what bare road looks like."""
    import torch
    g = x @ np.array([0.3, 0.59, 0.11], np.float32); base = np.median(g[:, lo:hi], axis=1, keepdims=True); n0 = len(x)
    x = np.clip((x - base[..., None]) * 1.4 + 95, 0, 255)                        # sun and shade alike
    H = int(np.ceil(n0 / 32) * 32); pad = np.full((H, 64, 3), 95, np.float32); pad[:n0] = x
    t = torch.from_numpy(pad / 255).permute(2, 0, 1)[None]; out = []
    with torch.no_grad():
        for i, layer in enumerate(crossings._backbone()):
            t = layer(t)
            if i in (2, 4, 6):
                step = {2: 4, 4: 8, 6: 16}[i]; n = max(1, n0 // step); w = t.shape[3]
                f = t[0].numpy()[:, :n]
                for a, b in bands:
                    q = np.sort(f[:, :, int(w * a):max(int(w * a) + 1, int(w * b))].mean(2), axis=1); k = max(1, n // share)
                    out += [q.mean(1), q[:, -k:].mean(1)]
    return np.concatenate(out).astype(np.float32)


def place(i, n, w, l, control):
    """Where the lane sits among those heading in, counted from the driver's left."""
    k = n - 1 - i; hw = l["osm"].get("highway")
    return np.array([n == 1, n == 2 and k == 0, n == 2 and k == 1, n > 2 and k == 0, n > 2 and k == n - 1, n > 2 and 0 < k < n - 1, n > 3,
                     control == "signal", hw in ("primary", "secondary", "trunk"), l["flow"] is not None, (w - 11) / 2], np.float32)


@functools.lru_cache(maxsize=1)
def _net():
    d = np.load(NET)
    return {k: d[k].astype(np.float32) for k in d.files}


def chance(F, P, net=None):
    """-> chances of: no turn-only arrow, left only, right only"""
    d = net or _net()
    z = np.concatenate([(F - d["mu"]) / d["sd"], P * d["ps"]]) @ d["W"] + d["b"]; p = np.exp(z - z.max())
    return p / p.sum()


def tag_of(t):
    """What an OpenStreetMap turn tag says of one lane: 0 through or nothing painted, 1 left only, 2 right only, 3 both ways but not through. None: untagged."""
    if t is None:
        return None
    if not t or any(x in t for x in ("through", "none", "merge")):
        return 0
    return 1 if "left" in t and "right" not in t else 2 if "right" in t and "left" not in t else 3


def vector(p, tag, P):
    """Photo and records together, as numbers. p: chances from the photo, tag: from tag_of, P: from place."""
    q = float(np.clip(1 - p[0], 1e-3, 1 - 1e-3)); z = float(np.log(q / (1 - q)))
    return np.array([1, z, max(z, 0), tag is not None and tag > 0, tag == 0, z * (tag is None), P[0], P[1], P[2], P[3], P[4], P[7], P[8], P[9]], float)


@functools.lru_cache(maxsize=1)
def _weights():
    return np.array(json.load(open(FILE))["weights"])


def only(p, tag, P, w=None):
    """-> chance that this lane is for turning only, and which way"""
    z = float((_weights() if w is None else w) @ vector(p, tag, P))
    return 1 / (1 + np.exp(-z)), {1: "left", 2: "right"}.get(tag) or ("left" if p[1] >= p[2] else "right")
