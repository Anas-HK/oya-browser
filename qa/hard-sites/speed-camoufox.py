"""Per-step timing and page-reader size for Camoufox: goto (load), aria snapshot (what Playwright MCP gives an agent), screenshot, 2 reps."""
import json, os, time
from camoufox.sync_api import Camoufox
SITES = json.loads(os.environ["SITES"])
t0 = time.time(); rows = []
with Camoufox(headless=False, os="macos", geoip=True) as b:
    p = b.new_page(); startup = int((time.time() - t0) * 1000)
    for rep in range(2):
        for name, url in SITES:
            t = time.time()
            try: p.goto(url, wait_until="load", timeout=60000)
            except Exception: pass
            nav = int((time.time() - t) * 1000); p.wait_for_timeout(3000)
            t = time.time(); snap = p.locator("body").aria_snapshot(); read = int((time.time() - t) * 1000)
            t = time.time(); p.screenshot(); shot = int((time.time() - t) * 1000)
            html = len(p.content())
            rows.append(dict(rep=rep, name=name, nav=nav, read=read, shot=shot, chars=len(snap), html=html))
            print(rep, name, nav, read, shot, len(snap), flush=True); p.goto("about:blank")
json.dump(dict(startup=startup, rows=rows), open("results-vs-camoufox/speed-camoufox.json", "w"), indent=2)
