"""Tell a parking lane from a travel lane by how the curb looks along the block.

The first 16 feet from the curb are straightened, texture features from the aerial-photo network that
tools/cars.py uses are pooled along the block, and a small layer on top (curb_net.npz, fitted by
tools/train_curbs.py to streets whose parking OpenStreetMap volunteers have mapped) gives how likely
parking is. It is one more measurement for tools/layout.py to weigh, next to the parked cars themselves.
"""
import functools, os, zlib
import numpy as np
import paint, turns

NET = os.path.join(os.path.dirname(os.path.abspath(__file__)), "curb_net.npz")


def features(photo, l, side):
    """side: 0 for the left curb looking away from the intersection, 1 for the right."""
    line = l["piece"] if l.get("half") else l["whole"]
    far = min(210.0, max(45.0, line.length - 20), max(45.0, line.length - 3))
    c = (np.arange(64) + 0.5) * 0.25 - 3
    x = paint.straighten(photo, line, np.arange(12, far, 0.25), l["lo"] + c if side == 0 else l["hi"] - c)
    return turns.texture(x, ((0.19, 0.47), (0.5, 0.95)), 20, 64, 6)


@functools.lru_cache(maxsize=1)
def _net():
    d = np.load(NET)
    return {k: d[k].astype(np.float32) for k in d.files}


def score(F, net=None):
    """Log odds of parking, near 0 when the photo does not say."""
    d = net or _net()
    return float(np.clip(((F - d["mu"]) / d["sd"]) @ d["W"] + d["b"], -4, 4))


@functools.lru_cache(maxsize=1)
def stamp():
    with open(NET, "rb") as f:
        return zlib.crc32(f.read())
