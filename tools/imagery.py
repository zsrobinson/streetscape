"""Download the State of Maryland's three-inch aerial photo as 1,000 ft squares, for reading paint.

The app never uses these files: it streams the same photo straight from the state's tile
cache. They exist so the bake can look at every street in the city. One file per square,
named by its south-west corner in thousands of feet (EPSG:2248), four pixels to the foot.

usage: python3 tools/imagery.py        (resumes; about 5 GB for the whole city)
"""
import json, os, subprocess, sys, time
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "tools", ".cache", "img")
GRID = os.path.join(ROOT, "tools", ".cache", "city", "grid.json")
URL = ("https://mdgeodata.md.gov/imagery/rest/services/ThreeInch/MD_ThreeInchImagery/ImageServer/exportImage"
       "?bbox={x},{y},{x2},{y2}&bboxSR=2248&imageSR=2248&size=4000,4000&format=jpg&compressionQuality=80"
       "&interpolation=RSP_BilinearInterpolation&f=image")


def get(cell):
    x, y = cell
    dest = f"{OUT}/{x}_{y}.jpg"
    if os.path.exists(dest):
        return True
    for attempt in range(5):
        url = URL.format(x=x * 1000, y=y * 1000, x2=x * 1000 + 1000, y2=y * 1000 + 1000)
        subprocess.run(["curl", "-sS", "-m", "180", "-o", dest + ".part", url], stderr=subprocess.DEVNULL)
        try:
            with open(dest + ".part", "rb") as f:
                ok = f.read(2) == b"\xff\xd8"
        except FileNotFoundError:
            ok = False
        if ok and os.path.getsize(dest + ".part") > 20000:
            os.rename(dest + ".part", dest)
            return True
        time.sleep(5 * (attempt + 1))
    print("failed", cell, flush=True)
    return False


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    cells = json.load(open(GRID))
    t0 = time.time(); done = 0
    with ThreadPoolExecutor(6) as ex:          # a public service: stay gentle
        for ok in ex.map(get, cells):
            done += ok
            if done % 50 == 0:
                print(done, "of", len(cells), round(time.time() - t0), "s", flush=True)
    print("done", done, "of", len(cells), flush=True)
