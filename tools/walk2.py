"""Scripted check of the lane editor and the own-photo overlay. usage: walk2.py <base_url> <out_dir> [photo.png]"""
import sys
import os
from playwright.sync_api import sync_playwright
base, out = sys.argv[1], sys.argv[2]
photo = sys.argv[3] if len(sys.argv) > 3 else None
errs = []
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    pg = b.new_context(viewport={"width": 1360, "height": 860}).new_page()
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(base + "/#howard26"); pg.wait_for_selector(".leg-pill"); pg.wait_for_timeout(1500)
    pg.get_by_role("radio", name="Plan", exact=True).click()
    pg.locator("tr.leg-row").nth(2).click(); pg.wait_for_timeout(200)          # N Howard, north leg
    pg.screenshot(path=f"{out}/w1-leg.png")
    # road diet: left parking lane becomes a bike lane, add a buffer, fit lanes
    pg.locator(".sb").nth(0).click(); pg.get_by_role("radio", name="Bike").click()
    pg.get_by_role("button", name="Add a lane").click(); pg.get_by_role("radio", name="Buffer").click()
    pg.wait_for_timeout(100)
    if pg.get_by_role("button", name="Fit travel lanes").count(): pg.get_by_role("button", name="Fit travel lanes").click()
    pg.get_by_role("radio", name="High-visibility").click(); pg.wait_for_timeout(200)
    pg.screenshot(path=f"{out}/w2-diet.png")
    pg.get_by_role("button", name="Done").click()
    pg.locator(".corner-add").nth(1).click(); pg.wait_for_timeout(200)
    pg.get_by_role("radio", name="Photo").click(); pg.wait_for_timeout(300)
    pg.screenshot(path=f"{out}/w3-photo.png")
    print("url length", len(pg.url))
    if photo:
        pg.get_by_role("button", name="Done").click()
        pg.locator("input[type=file]").set_input_files(photo); pg.wait_for_timeout(800)
        pg.screenshot(path=f"{out}/w4-own.png")
    m = b.new_context(viewport={"width": 390, "height": 800}, device_scale_factor=2, has_touch=True, is_mobile=True).new_page()
    m.on("pageerror", lambda e: errs.append(str(e)))
    m.goto(base + "/#biddlebond"); m.wait_for_selector(".leg-pill"); m.wait_for_timeout(1500)
    m.locator("tr.leg-row").nth(0).tap(); m.wait_for_timeout(300)
    m.screenshot(path=f"{out}/w5-phone-leg.png")
    b.close()
print("errors:", errs or "none")
