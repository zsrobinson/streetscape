"""Find every vehicle in the aerial photo, to tell parking lanes from travel lanes.

Uses an off-the-shelf detector trained on overhead imagery (YOLO11 OBB, DOTA weights, from
https://github.com/ultralytics/assets), run ahead of time on the squares tools/imagery.py saved.
Each square gives rows of x, y (EPSG:2248 feet), length, width (feet), heading (degrees
from east, 0 to 180), confidence, and 1 for a truck or bus.

usage: python3 tools/cars.py        (resumes; keeps going until every square is done)
"""
import json, os, sys, time
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
IMG, OUT, MODEL = (os.path.join(HERE, ".cache", d) for d in ("img", "cars", "models/yolo11s-obb.pt"))
SMALL, LARGE = 10, 9


def main():
    from ultralytics import YOLO
    ov = MODEL.replace(".pt", "_openvino_model")
    if not os.path.exists(ov):
        YOLO(MODEL).export(format="openvino", imgsz=1024, dynamic=False)
    model = YOLO(ov, task="obb")
    os.makedirs(OUT, exist_ok=True)
    grid = [tuple(c) for c in json.load(open(os.path.join(HERE, ".cache", "city", "grid.json")))]
    t0 = time.time(); n = 0
    while True:
        todo = [c for c in grid if not os.path.exists(f"{OUT}/{c[0]}_{c[1]}.npy")]
        ready = [c for c in todo if os.path.exists(f"{IMG}/{c[0]}_{c[1]}.jpg")]
        if not todo:
            break
        if not ready:
            time.sleep(20); continue
        for cx, cy in ready[:50]:
            im = np.asarray(Image.open(f"{IMG}/{cx}_{cy}.jpg").convert("RGB").resize((2000, 2000), Image.BOX))[..., ::-1]
            rows = []
            for ty in (0, 976):
                for tx in (0, 976):
                    r = model.predict(np.ascontiguousarray(im[ty:ty + 1024, tx:tx + 1024]), imgsz=1024, conf=0.2, verbose=False)[0].obb
                    for (x, y, w, h, a), c, k in zip(r.xywhr.numpy(), r.conf.numpy(), r.cls.numpy()):
                        if k not in (SMALL, LARGE):
                            continue
                        deg = np.degrees(a)
                        if h > w:
                            w, h, deg = h, w, deg + 90
                        rows.append((cx * 1000 + (tx + x) / 2, cy * 1000 + 1000 - (ty + y) / 2, w / 2, h / 2, (-deg) % 180, c, float(k == LARGE)))
            rows.sort(key=lambda r: -r[5]); keep = []
            for r in rows:                                    # squares overlap in the middle: keep one of each
                if all((r[0] - q[0]) ** 2 + (r[1] - q[1]) ** 2 > 25 for q in keep):
                    keep.append(r)
            np.save(f"{OUT}/{cx}_{cy}.npy", np.array(keep, np.float32).reshape(-1, 7)); n += 1
            if n % 50 == 0:
                print(n, "done,", len(todo) - n, "left,", round((time.time() - t0) / n, 2), "s each", flush=True)
    print("done", flush=True)


if __name__ == "__main__":
    main()
