"""
Camoufox on the same cases as run-sites.mjs, with the same wait, block regex
and verdict, so the two tables line up leg for leg. Headful, macOS fingerprint,
geo from the exit IP; one tab, blanked between legs.
  .venv-camoufox/bin/python run-camoufox.py <cases.json> <outDir>
"""
import json, os, re, sys, time
from camoufox.sync_api import Camoufox

cases_file, out_dir = (sys.argv[1:] + ["cases-a.json", "results-camoufox"][len(sys.argv) - 1:])[:2]
only = os.environ.get("ONLY", "").split(",") if os.environ.get("ONLY") else None
BLOCKED = re.compile(r"access denied|just a moment|verify(ing)? (that )?you are (a )?human|are you a robot|unusual traffic|pardon our interruption|press (and|&) hold|attention required|request blocked|been blocked|whoa there|403 forbidden|enable javascript and cookies|checking your browser|captcha-delivery|px-captcha", re.I)


def verdict_of(c, title, text):
    if c["kind"] == "detector":
        return "DETECTOR"
    if BLOCKED.search(title) or BLOCKED.search(text[:2500]):
        return "BLOCKED"
    return "THIN" if len(text) < 400 else "OK"


os.makedirs(out_dir, exist_ok=True)
results = []
with Camoufox(headless=False, os="macos", geoip=True) as browser:
    page = browser.new_page()
    for c in [x for x in json.load(open(cases_file)) if not only or x["name"] in only]:
        leg = {"name": c["name"], "kind": c["kind"], "vendor": c.get("vendor", ""), "platform": "camoufox"}
        started = time.time()
        try:
            try:
                page.goto(c["url"], wait_until="domcontentloaded", timeout=45000)
            except Exception as e:
                leg["navError"] = str(e)[:160]
            page.wait_for_timeout(c["waitMs"])
            title, text = page.title(), page.evaluate("document.body ? document.body.innerText : ''")
            leg.update(title=title[:80], finalUrl=page.url[:120], textLength=len(text))
            if c.get("match"):
                leg["signals"] = list(dict.fromkeys(m.group(0).strip() for m in re.finditer(c["match"], text, re.I)))[:10]
            leg["verdict"] = verdict_of(c, title, text)
            page.screenshot(path=f"{out_dir}/camoufox-{c['name']}.png")
            open(f"{out_dir}/camoufox-{c['name']}.md", "w").write(text)
        except Exception as e:
            leg.update(verdict="ERROR", error=str(e)[:200])
        leg["ms"] = int((time.time() - started) * 1000)
        results.append(leg)
        print(f"{leg['verdict']:<9} {c['name']:<27} {(' | '.join(leg.get('signals') or []) or leg.get('title') or leg.get('error') or '')[:120]}", flush=True)
        try:
            page.goto("about:blank")
        except Exception:
            pass
        page.wait_for_timeout(800)
json.dump(results, open(f"{out_dir}/camoufox.json", "w"), indent=2)
