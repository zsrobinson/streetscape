"""Read paint off the aerial photo with plain image processing (no learned model).

Each street is "straightened": the photo is resampled into a rectangle whose rows are
stations along the centreline and whose columns are offsets across it. Lane lines then
run straight down the rectangle and crosswalk bars straight across it, so both show up
in simple row and column statistics, and parked cars and shadows mostly average out.
"""
import functools, math, os
import numpy as np
from numba import njit
from PIL import Image
from scipy import ndimage

IMG = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".cache", "img")
PX = 4                       # photo pixels per foot
CELL = 1000
Image.MAX_IMAGE_PIXELS = None


@functools.lru_cache(maxsize=8)
def _cell(x, y):
    p = f"{IMG}/{x}_{y}.jpg"
    if not os.path.exists(p):
        return None
    return np.asarray(Image.open(p).convert("RGB"))


class Photo:
    """The aerial photo over a box (state plane feet), stitched from the cached squares."""
    def __init__(self, bb, pad=130):                         # enough for tools/curbs.py to look up the block
        self.x0, self.y1 = math.floor(bb[0]) - pad, math.ceil(bb[3]) + pad
        x1, y0 = math.ceil(bb[2]) + pad, math.floor(bb[1]) - pad
        W, H = (x1 - self.x0) * PX, (self.y1 - y0) * PX
        self.a = np.zeros((H, W, 3), np.float32)
        self.ok = True
        for cx in range(self.x0 // CELL, (x1 - 1) // CELL + 1):
            for cy in range(y0 // CELL, (self.y1 - 1) // CELL + 1):
                im = _cell(cx, cy)
                gx, gy = cx * CELL, cy * CELL
                if im is None:                                   # only matters if it is missing where the intersection is
                    self.ok &= not (gx < bb[2] + 30 and gx + CELL > bb[0] - 30 and gy < bb[3] + 30 and gy + CELL > bb[1] - 30)
                    continue
                xa, xb = max(self.x0, gx), min(x1, gx + CELL); ya, yb = max(y0, gy), min(self.y1, gy + CELL)
                self.a[(self.y1 - yb) * PX:(self.y1 - ya) * PX, (xa - self.x0) * PX:(xb - self.x0) * PX] = \
                    im[(gy + CELL - yb) * PX:(gy + CELL - ya) * PX, (xa - gx) * PX:(xb - gx) * PX]

    def sample(self, X, Y):
        """Colours at state plane points (arrays), bilinear."""
        c = [(self.y1 - Y) * PX - 0.5, (X - self.x0) * PX - 0.5]
        return np.stack([ndimage.map_coordinates(self.a[..., k], c, order=1, mode="nearest") for k in range(3)], -1)


def frame(piece, s_list, reach=10.0):
    """Centre point and right-hand normal at each station (negative stations run back into the intersection)."""
    p0 = np.array(piece.coords[0]); L = piece.length
    q = piece.interpolate(min(20.0, L)); d0 = np.array([q.x, q.y]) - p0; d0 /= np.hypot(*d0) or 1
    C, N = [], []
    for s in s_list:
        if s <= 0:
            c, d = p0 + d0 * s, d0
        else:
            a = piece.interpolate(max(s - reach, 0)); b = piece.interpolate(min(s + reach, L)); m = piece.interpolate(min(s, L))
            d = np.array([b.x - a.x, b.y - a.y]); d /= np.hypot(*d) or 1; c = np.array([m.x, m.y]) + d * max(0.0, s - L)
        C.append(c); N.append((d[1], -d[0]))
    return np.array(C), np.array(N)


def straighten(photo, piece, s_list, o_list):
    C, N = frame(piece, s_list)
    o = np.asarray(o_list)
    return photo.sample(C[:, None, 0] + N[:, None, 0] * o, C[:, None, 1] + N[:, None, 1] * o)


# ---------------------------------------------------------------- lines along the street

DS = DO = 0.25               # sampling step along and across the street, feet
BACK = 34.0                  # how far behind the street's mouth to look


class Strip:
    """One street, straightened. Rows run from BACK feet inside the intersection to `run` feet up the street."""
    def __init__(self, photo, piece, lo, hi, run, pad=6.0):
        self.s = np.arange(-BACK, run, DS)
        self.o = np.arange(lo - pad, hi + pad + 1e-6, DO)
        self.lo, self.hi, self.run = lo, hi, run
        self.rgb = straighten(photo, piece, self.s, self.o)
        self.lum = self.rgb @ np.array([0.3, 0.59, 0.11], np.float32)
        self.yel = (self.rgb[..., 0] + self.rgb[..., 1]) / 2 - self.rgb[..., 2]
        # what bare road looks like here, row by row: the median of the middle of the street, smoothed along it
        mid = (self.o > lo + 2) & (self.o < hi - 2)
        self.base = ndimage.median_filter(np.median(self.lum[:, mid], axis=1), 61, mode="nearest")
        self.ybase = ndimage.median_filter(np.median(self.yel[:, mid], axis=1), 61, mode="nearest")
        self.noise = float(np.median(np.abs(self.lum[:, mid] - self.base[:, None])) * 1.48) + 1.0

    def rows(self, a, b):
        return (self.s >= a) & (self.s < b)

    def cols(self, a, b):
        return (self.o >= a) & (self.o <= b)


@njit(cache=True)
def _sliding(a, k, rank):
    """Rank filter of k samples along the last axis, edges reflected."""
    n, m = a.shape; out = np.empty_like(a); w = np.empty(k, a.dtype)
    at = lambda i: -i - 1 if i < 0 else 2 * m - 1 - i if i >= m else i
    for r in range(n):
        row = a[r]
        for j in range(k):                                    # first window, kept sorted from here on
            v = row[at(j - k // 2)]; q = j
            while q > 0 and w[q - 1] > v:
                w[q] = w[q - 1]; q -= 1
            w[q] = v
        out[r, 0] = w[rank]
        for i in range(1, m):
            old = row[at(i - 1 - k // 2)]; new = row[at(i - k // 2 + k - 1)]
            q = 0
            while w[q] != old:
                q += 1
            while q < k - 1 and w[q + 1] < new:
                w[q] = w[q + 1]; q += 1
            while q > 0 and w[q - 1] > new:
                w[q] = w[q - 1]; q -= 1
            w[q] = new
            out[r, i] = w[rank]
    return out


def percentile(a, pct, k, axis):
    """scipy's percentile_filter along one axis, many times faster."""
    a = np.ascontiguousarray(a if axis == 1 else a.T, np.float32)
    if a.shape[1] < k:
        return ndimage.percentile_filter(a if axis == 1 else a.T, pct, size=(1, k) if axis == 1 else (k, 1))
    out = _sliding(a, k, int(k * pct / 100))
    return out if axis == 1 else out.T


def _tophat(a, w):
    """Narrow bright features only: what a street-wide opening of width w (samples) removes."""
    return a - ndimage.grey_opening(a, size=(1, w))


def responses(st):
    """Per-pixel evidence (0..1) of white and of yellow line paint, with everything wider than a line removed."""
    lum = ndimage.gaussian_filter1d(st.lum, 2.0, axis=0)          # half a foot along the street only
    yel = ndimage.gaussian_filter1d(st.yel, 2.0, axis=0)
    w = _tophat(lum, 6); y = _tophat(yel, 7)
    # a double yellow line is two lines a foot apart: also accept features up to 2.5 ft wide
    y2 = _tophat(ndimage.gaussian_filter1d(yel, 2.0, axis=1), 13)
    y = np.maximum(y, y2 * 1.3)
    k = 24                                                        # paint is continuous for at least a few feet
    wl = percentile(w, 35, k, 0); yl = percentile(y, 35, k, 0)
    W = np.clip((wl - 5) / 16, 0, 1); Y = np.clip((yl - 3.5) / 9, 0, 1)
    yellowish = (yel - st.ybase[:, None]) > 6
    W = W * ~(ndimage.maximum_filter(yellowish & (Y > 0.15), size=(1, 5)))
    return W, Y


@njit(cache=True)
def trace(v, lat=0.14):
    """Best near-vertical path ending at each column -> (score per column, back pointers: 0 straight, 1 from the left, 2 from the right)."""
    n, m = v.shape
    A = v[0].copy(); B = np.zeros((n, m), np.int8)
    for r in range(1, n):
        P = A.copy()
        for c in range(m):
            best = P[c]; k = 0
            if c > 0 and P[c - 1] - lat > best:
                best = P[c - 1] - lat; k = 1
            if c < m - 1 and P[c + 1] - lat > best:
                best = P[c + 1] - lat; k = 2
            A[c] = v[r, c] + best; B[r, c] = k
    return A, B


def lines(st, a=8.0, b=None, boxes=()):
    """Painted lines running along the street: [{o, k, frac, runs, path}], left to right.

    o is the offset near the mouth of the street, frac the painted share of its length and
    runs the painted stretches, so a dashed line, a solid one and a turn-pocket stub differ."""
    b = b if b is not None else st.run - 2
    rows = np.where(st.rows(a, b))[0]
    if len(rows) < 60:
        return []
    W, Y = responses(st)
    hid = np.zeros(W.shape, bool)
    for s, o, ln, wd in boxes:                                # a vehicle hides the paint, and its own edges look like paint
        hid |= (np.abs(st.s[:, None] - s) < ln / 2 + 1) & (np.abs(st.o - o) < wd / 2 + 0.4)
    W[hid] = 0; Y[hid] = 0
    out = []
    for kind, R in (("y", Y), ("w", W)):
        R = R.copy(); R[:, ~st.cols(st.lo + 1.0, st.hi - 1.0)] = 0
        need = 12 / DS * 0.55
        for _ in range(12):
            A, B = trace(np.ascontiguousarray(R[rows], np.float32))
            c = int(np.argmax(A))
            path = np.zeros(len(rows), int); j = c
            for r in range(len(rows) - 1, -1, -1):
                path[r] = j
                k = B[r, j]; j += -1 if k == 1 else 1 if k == 2 else 0
            vals = R[rows, path]
            if vals.sum() < need:
                break
            on = ndimage.binary_closing(vals > 0.3, iterations=4)
            lab, nl = ndimage.label(on)
            runs = []
            for sl in ndimage.find_objects(lab):
                x0, x1 = st.s[rows[sl[0].start]], st.s[rows[sl[0].stop - 1]]
                if x1 - x0 >= 4:
                    runs.append((round(float(x0), 1), round(float(x1), 1)))
            for dc in range(-5, 6):                               # take this line out and look again
                R[rows, np.clip(path + dc, 0, R.shape[1] - 1)] = 0
            if not runs:
                continue
            seen = ~hid[rows, path]
            painted = np.zeros(len(rows), bool)
            for x0, x1 in runs:
                painted |= (st.s[rows] >= x0) & (st.s[rows] <= x1)
            off = st.o[path]
            out.append({"k": kind, "o": float(np.median(off[painted][: int(40 / DS)])), "frac": float(painted[seen].mean()) if seen.sum() > 40 else float(painted.mean()), "runs": runs,
                        "str": float(vals[painted].mean()), "slope": float(np.ptp(off[painted])), "path": off, "s0": float(st.s[rows[0]])})
    return sorted(out, key=lambda l: l["o"])
