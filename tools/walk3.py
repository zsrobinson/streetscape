"""Scripted check of direct editing: pick a lane on the map, drag a lane line, drag a crosswalk end, draw along a curb."""
import sys, json, base64
import os
from playwright.sync_api import sync_playwright
base, out = sys.argv[1], sys.argv[2]
errs = []
def state(pg):
    h = pg.url.split('#', 1)[1].split('/', 1)
    if len(h) < 2: return {}
    s = h[1] + '=' * (-len(h[1]) % 4)
    v = json.loads(base64.urlsafe_b64decode(s))
    return v if isinstance(v, dict) else {"items": v}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    pg = b.new_context(viewport={"width": 1360, "height": 860}).new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(base + "/#howard26"); pg.wait_for_selector(".leg-pill"); pg.wait_for_timeout(1500)
    pg.get_by_role("radio", name="Plan", exact=True).click(); pg.wait_for_timeout(200)
    # 1. tap the third lane of the north leg of Howard, on the map
    bb = pg.locator('g.leg[data-id="2"] [data-strip="2"]').bounding_box()
    pg.mouse.click(bb["x"] + bb["width"] / 2, bb["y"] + bb["height"] * 0.3); pg.wait_for_timeout(200)
    print("panel:", pg.locator(".panel-head h2").inner_text(), "| selected lane:", pg.locator('.sb[aria-selected="true"]').inner_text().replace("\n", " "))
    pg.screenshot(path=f"{out}/x1-lane.png")
    # 2. drag the first lane line 30 px to the right
    h = pg.locator(".handle").nth(0).bounding_box()
    x, y = h["x"] + h["width"] / 2, h["y"] + h["height"] / 2
    pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x + 30, y, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
    print("after lane drag:", [(s["k"], s["w"]) for s in state(pg).get("plan", {}).get("2", {}).get("strips", [])])
    # 3. drag one end of the crosswalk
    h = pg.locator(".handle-x").nth(0).bounding_box()
    x, y = h["x"] + h["width"] / 2, h["y"] + h["height"] / 2
    pg.mouse.move(x, y); pg.mouse.down(); pg.mouse.move(x + 4, y - 40, steps=6); pg.mouse.up(); pg.wait_for_timeout(200)
    print("crosswalk moved to:", state(pg).get("plan", {}).get("2", {}).get("cross"))
    pg.screenshot(path=f"{out}/x2-drag.png")
    pg.get_by_role("button", name="Undo").click(); pg.get_by_role("button", name="Undo").click(); pg.wait_for_timeout(150)
    print("after two undos, plan:", state(pg).get("plan"))
    # 4. draw an area with two taps on the same curb, either side of a corner
    pg.get_by_role("button", name="Done").click()
    pg.get_by_role("button", name="Draw area").click()
    c = pg.locator(".corner-add").count()
    box = pg.locator("svg.canvas").bounding_box()
    # the south-east corner sits right of centre, below it: tap the curb north of the corner, then east of it, then a point in the road
    cx, cy = box["x"] + (box["width"] - 356) / 2, box["y"] + 64 + (box["height"] - 64) / 2
    for wx, wy in ((24.5, 80), (60, 47), (40, 62)):   # on the curb south of the corner, on the curb east of it, out in the road
        pg.mouse.click(box['x'] + 502 + 3.0 * wx, box['y'] + 462 + 3.0 * wy); pg.wait_for_timeout(80)
    pg.screenshot(path=f"{out}/x3-draw.png")
    pg.get_by_role("button", name="Finish").click(); pg.wait_for_timeout(200)
    areas = [i for i in state(pg).get("items", []) if i["kind"] == "area" and i["id"] != "plaza"]
    print("area points after 3 taps:", len(areas[0]["pts"]) if areas else None)
    pg.screenshot(path=f"{out}/x4-area.png")
    b.close()
print("errors:", errs or "none")
