"""Every block is read twice, once from each end. Compare the two.

On the tuning streets a layout is right far less often when the two ends disagree (sure ones 78% instead
of 93%, likely ones 50% instead of 68%), so those are shown as less certain. Where one end was read up
close and the other end's automatic reading is not sure, the close reading is carried over.
"""
import json, math, os
from scipy.spatial import cKDTree
import lanes

BACK = {"in": "out", "out": "in", "both": "both"}


def pairs(legs):
    """legs: dicts with slug, name, exit, dir (y north) -> for each, the index of the leg at the block's other end, or None"""
    tree = cKDTree([l["exit"] for l in legs])
    def far(l):
        best = None
        for j in tree.query_ball_point(l["exit"], 900):
            m = legs[j]
            if m["slug"] == l["slug"] or m["name"] != l["name"] or l["dir"][0] * m["dir"][0] + l["dir"][1] * m["dir"][1] > -0.95:
                continue
            dx, dy = m["exit"][0] - l["exit"][0], m["exit"][1] - l["exit"][1]
            along = dx * l["dir"][0] + dy * l["dir"][1]; off = abs(dx * l["dir"][1] - dy * l["dir"][0])
            if along > 10 and off < 6 + 0.05 * along and (best is None or along < best[0]):
                best = (along, j)
        return best and best[1]
    to = [far(l) for l in legs]
    return [j if j is not None and to[j] == i else None for i, j in enumerate(to)]


def mirror(strips):
    """The same street looked at from its other end. A turn lane at one end is an ordinary lane at the other."""
    out = []
    for s in strips[::-1]:
        s = {k: v for k, v in s.items() if k not in ("to", "also")}
        if s.get("d"):
            s["d"] = BACK[s["d"]]
        if s["k"] == "turn" and s["d"] != "both":
            s["k"] = "drive"
        out.append(s)
    return out


def busy(s):
    """At traffic signals the "likely right" layouts turned out right only half the time, so call them guesses"""
    n = 0
    for l in s["legs"] if s["control"] == "signal" else []:
        if l["sure"] == 2 and not l.get("read") and not l["why"][0].startswith("Taken from"):
            l["sure"] = 1; l["why"].append("Busy intersections like this one are easy to misread."); n += 1
    return n


def settle(folder, where):
    """Go through the baked files. where: turns a file's `at` into feet"""
    files = {}; legs = []
    for f in sorted(os.listdir(folder)):
        with open(os.path.join(folder, f)) as fh:
            s = files[f] = json.load(fh)
        x, y = where(*s["at"])
        for l in s["legs"]:
            legs.append(dict(slug=f, name=l["name"], exit=(x + l["exit"][0], y - l["exit"][1]), dir=(l["dir"][0], -l["dir"][1]), leg=l))
    dirty = set(); carried = doubted = 0
    for a, j in zip(legs, pairs(legs)):
        if j is None:
            continue
        l, m = a["leg"], legs[j]["leg"]; flow = BACK.get(m["flow"])
        if l.get("read") or abs(l["width"] - m["width"]) > 3 or lanes.shape(l["strips"]) == lanes.shape(mirror(m["strips"])):
            continue
        if m.get("read") and l["sure"] < 3 and l["flow"] == flow and not any(s["k"] == "rail" for s in l["strips"]):
            S = lanes.fit(mirror(m["strips"]), l["width"])
            if min(s["w"] for s in S) >= 1.4:
                l["strips"] = S; l["why"] = ["Taken from the other end of this block, which was measured up close on the 2025 photo."]
                carried += 1; dirty.add(a["slug"]); continue
        if l["sure"] > 1:
            l["sure"] -= 1; l["why"].append("The other end of this block looks different.")
            doubted += 1; dirty.add(a["slug"])
    for f, s in files.items():
        if busy(s):
            dirty.add(f)
    for f in dirty:
        with open(os.path.join(folder, f), "w") as fh:
            json.dump(files[f], fh, separators=(",", ":"), ensure_ascii=False)
    return carried, doubted
