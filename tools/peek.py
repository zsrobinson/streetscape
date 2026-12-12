"""Screenshot one app state. usage: peek.py <url> <out.png> [desktop|phone] [today] [plan]"""
import sys
import os
from playwright.sync_api import sync_playwright
url, out, flags = sys.argv[1], sys.argv[2], sys.argv[3:]
phone = "phone" in flags
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=os.environ.get("CHROME", "/usr/bin/google-chrome"), args=["--no-sandbox"])
    ctx = b.new_context(viewport={"width": 390, "height": 800} if phone else {"width": 1360, "height": 860},
                        device_scale_factor=2 if phone else 1, has_touch=phone, is_mobile=phone)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(url); pg.wait_for_selector(".leg-pill", timeout=15000); pg.wait_for_timeout(1200)
    if "today" in flags: pg.get_by_role("radio", name="Today").click()
    if "plan" in flags: pg.get_by_role("radio", name="Plan", exact=True).click()
    pg.wait_for_timeout(300); pg.screenshot(path=out); b.close()
print(out, "errors:", errs or "none")
