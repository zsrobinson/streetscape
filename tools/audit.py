"""Check every baked intersection for things that cannot be right.

usage: python3 tools/audit.py [-v]        -v lists examples of each problem
"""
import collections, json, math, os, sys
from city import ROOT
from lanes import clash

S = os.path.join(ROOT, "public", "data", "s")
MOVE = ("drive", "turn", "bus")


def problems(s):
    n = len(s["legs"])
    if n < 3:
        yield "fewer than three streets", ""
    for l in s["legs"]:
        st = l["strips"]; mv = [x for x in st if x["k"] in MOVE]; w = sum(x["w"] for x in st); at = f"{l['id']} {l['name']}"
        if abs(w - l["width"]) > 0.35:
            yield "lanes do not fill the street", f"{at}: {w:.1f} of {l['width']}"
        if not mv:
            yield "no travel lane", at
        for x in mv:
            if x["w"] < 8 and l["width"] >= 10:
                yield "travel lane under 8 ft", f"{at}: {x['w']}"
            if x["w"] > 24:
                yield "travel lane over 24 ft", f"{at}: {x['w']}"
        if any(x["w"] < 6.5 or x["w"] > 20 for x in st if x["k"] == "parking"):
            yield "odd parking width", at
        d = {x.get("d") for x in mv}
        if l["flow"] and {x.get("d") for x in mv if (x["k"], x.get("d")) != ("turn", "both")} - {l["flow"]}:   # a centre turn lane is shared
            yield "lane against a one-way street", at
        if not l["flow"] and "both" not in d and not {"in", "out"} <= d:
            yield "two-way street missing a direction", at
        order = [x["d"] for x in mv if x.get("d") in ("in", "out")]
        if not l["flow"] and order != sorted(order):
            yield "traffic on the wrong side", f"{at}: {order}"
        if l["width"] < 8 or l["width"] > 130:
            yield "odd street width", f"{at}: {l['width']}"
        a, b = l["cross"]; L = math.dist(a, b)
        if not 0.75 * l["width"] - 4 < L < 1.9 * l["width"] + 12:
            yield "crossing length far from the street's width", f"{at}: {L:.0f} against {l['width']:.0f}"
        if math.dist(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), l["exit"]) > 70:
            yield "crossing far from the corner", at
        c = (l["aadt"] or {}).get("n", 0) / (2 if l["median"] else 1)          # the state counts both sides of a divided road together
        if c > 13000 * max(1, len(mv)):
            yield "more traffic than the lanes could carry", f"{at}: {c:.0f} a day on {len(mv)} lanes"
        if not l["why"]:
            yield "no reason given", at
    for i, c in enumerate(s["corners"]):
        if c["ok"] and not 0 < c["radius"] < 200:
            yield "odd corner radius", f"{i}: {c['radius']}"
    for i, l in enumerate(s["legs"]):
        a = l["cross"]
        for m in s["legs"][i + 1:]:
            if clash(a, m["cross"]):
                yield "two crossings overlap", f"{l['id']} {l['name']} and {m['id']} {m['name']}"


def main():
    found = collections.defaultdict(list); legs = n = 0; sure = collections.Counter(); xw = collections.Counter(); xs = collections.Counter()
    for f in sorted(os.listdir(S)):
        s = json.load(open(os.path.join(S, f))); n += 1; legs += len(s["legs"])
        for l in s["legs"]:
            sure[l["sure"]] += 1; xw[l["xw"]] += 1; xs[l["xwSure"]] += 1
        for kind, what in problems(s):
            found[kind].append((s["slug"], what))
    print(f"{n} intersections, {legs} streets; lanes sure {dict(sorted(sure.items()))}; crosswalks {dict(xw)}, sure {dict(sorted(xs.items()))}")
    for k, v in sorted(found.items(), key=lambda t: -len(t[1])):
        print(f"{len(v):6}  {k}")
        if "-v" in sys.argv:
            for slug, what in v[::max(1, len(v) // 8)][:8]:
                print(f"          {slug}  {what}")


if __name__ == "__main__":
    main()
