"""Drive the built app in headless Chrome and save screenshots, so changes can be checked by eye.

usage: python3 tools/shot.py <base_url> <out_dir>
"""
import sys
import os
from playwright.sync_api import sync_playwright

base, out = sys.argv[1], sys.argv[2]
errors = []

with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])

    def page(w, h, mobile=False):
        ctx = b.new_context(viewport={"width": w, "height": h}, device_scale_factor=2 if mobile else 1,
                            has_touch=mobile, is_mobile=mobile)
        pg = ctx.new_page()
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        return pg

    # desktop: first look, add a bump-out, drag a handle, switch to plan
    d = page(1360, 860)
    d.goto(base + "/#howard26"); d.wait_for_selector(".leg-pill"); d.wait_for_timeout(900)
    d.screenshot(path=f"{out}/d1-start.png")
    d.locator(".corner-add").nth(1).click(); d.wait_for_timeout(200)
    d.screenshot(path=f"{out}/d2-bump.png")
    h = d.locator(".handle").nth(0).bounding_box()
    d.mouse.move(h["x"] + h["width"] / 2, h["y"] + h["height"] / 2); d.mouse.down()
    d.mouse.move(h["x"] + h["width"] / 2 - 40, h["y"] + h["height"] / 2 + 5, steps=6); d.mouse.up()
    d.locator(".corner-add").nth(0).click(); d.wait_for_timeout(100)
    d.get_by_role("radio", name="Plan", exact=True).click(); d.wait_for_timeout(200)
    d.screenshot(path=f"{out}/d3-plan.png")
    print("desktop url:", d.url[-120:])

    # desktop: draw an area on Belair & White
    d.goto(base + "/#belairwhite"); d.reload(); d.wait_for_selector(".leg-pill"); d.wait_for_timeout(900)
    d.get_by_role("button", name="Draw area").click()
    box = d.locator("svg.canvas").bounding_box()
    cx, cy = box["x"] + (box["width"] - 356) / 2, box["y"] + 64 + (box["height"] - 64) / 2
    for dx, dy in ((-120, -60), (-40, -90), (10, -20), (-60, 10)):
        d.mouse.click(cx + dx, cy + dy)
    d.screenshot(path=f"{out}/d4-drawing.png")
    d.get_by_role("button", name="Finish").click(); d.wait_for_timeout(200)
    d.screenshot(path=f"{out}/d5-area.png")

    # phone
    m = page(390, 800, mobile=True)
    m.goto(base + "/#biddlebond"); m.wait_for_selector(".leg-pill"); m.wait_for_timeout(900)
    m.screenshot(path=f"{out}/m1-start.png")
    m.locator(".corner-add").nth(0).tap(); m.wait_for_timeout(200)
    m.screenshot(path=f"{out}/m2-bump.png")
    b.close()

print("console errors:", errors[:6] if errors else "none")
