"""Reproduce Google search or apps behavior in an ephemeral Mars window."""
import base64
import json
import os
import pathlib
import subprocess
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
BIN = ROOT / "mars/dist/Mars.app/Contents/MacOS/mars"
MODE = sys.argv[1]
OUT = pathlib.Path("/private/tmp") / f"mars-google-{MODE}.json"
environment = os.environ.copy()
environment["MARS_PERF"] = f"/private/tmp/mars-google-{MODE}.perf"
proc = subprocess.Popen([str(BIN), "desktop", "--agent", "--agent-control", "--ephemeral", "--url", "https://www.google.com/"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=environment)
replies = {}


def reader():
    """Collect replies without blocking the caller on page scripts."""
    for line in proc.stdout:
        try:
            frame = json.loads(line)
            replies[frame.get("id")] = frame
        except json.JSONDecodeError:
            pass


threading.Thread(target=reader, daemon=True).start()


def ask(op, params):
    """Send one native request and bound its wait."""
    key = str(time.monotonic_ns())
    proc.stdin.write(json.dumps({"version": 2, "id": key, "op": op, "params": params}) + "\n")
    proc.stdin.flush()
    for _ in range(600):
        if key in replies:
            return replies.pop(key)
        time.sleep(0.1)
    return {"error": "no reply in 60 seconds"}


def inspect():
    """Read the first tab's complete native page state."""
    return ask("page.inspect", {"tab_id": "tab-1"}).get("result", {})


def target(page, role, name):
    """Choose the named control from the current page revision."""
    return next(node for node in page["nodes"] if node.get("role") == role and node.get("name", "").strip() == name)


def state(page, node):
    """Attach current identity and control ownership to an input action."""
    return {"tab_id": "tab-1", "control_epoch": epoch, "page_id": page["page_id"], "expected_revision": page["revision"], "node_id": node["node_id"]}


def capture(page):
    """Save a native screenshot without printing its base64 payload."""
    args = {"tab_id": "tab-1", "page_id": page["page_id"], "expected_revision": page["revision"], "layout_generation": page["layout_generation"]}
    shot = ask("page.screenshot", args)
    encoded = shot.get("result", {}).get("png_base64")
    if encoded:
        (OUT.with_suffix(".png")).write_bytes(base64.b64decode(encoded))
    return {"error": shot.get("error"), "saved": bool(encoded)}


try:
    time.sleep(12)
    epoch = ask("control.status", {}).get("result", {}).get("epoch")
    before = inspect()
    report = {"mode": MODE, "before": {k: before.get(k) for k in ("title", "url", "status", "degraded", "diagnostics")}}
    if MODE == "fingerprint":
        expression = "JSON.stringify({ua:navigator.userAgent,platform:navigator.platform,languages:navigator.languages,webdriver:navigator.webdriver,uaData:navigator.userAgentData.toJSON(),screen:[screen.width,screen.height,devicePixelRatio],hardware:navigator.hardwareConcurrency})"
        report["fingerprint"] = ask("page.devtools_peek", {"tab_id":"tab-1","request":{"kind":"evaluate","expression":expression,"options":{"return_by_value":True}}})
    elif MODE == "search":
        field = target(before, "textbox", "Search")
        report["type"] = ask("page.type", {**state(before, field), "text": "openai"})
        typed = inspect()
        field = target(typed, "textbox", "Search")
        report["typed_value"] = field.get("value")
        report["press"] = ask("page.press", {**state(typed, field), "key": "Enter"})
        time.sleep(0.35)
        challenge = inspect()
        report["challenge_state"] = {k: challenge.get(k) for k in ("title", "url", "status", "diagnostics")}
        report["challenge_scripts"] = ask("page.devtools_peek", {"tab_id":"tab-1","request":{"kind":"evaluate","expression":"JSON.stringify({challenge:typeof solveSimpleChallenge, scripts:Array.from(document.scripts).map(script=>({src:script.src, length:script.textContent.length, head:script.textContent.slice(0,200)})), html:document.documentElement.outerHTML.slice(-4000)})","options":{"return_by_value":True}}})
    else:
        apps = target(before, "button", "Google apps")
        report["click"] = ask("page.click", state(before, apps))
    time.sleep(3)
    after = inspect()
    report["after"] = {k: after.get(k) for k in ("title", "url", "status", "degraded", "diagnostics")}
    if MODE == "search":
        report["console"] = ask("page.console", {"tab_id":"tab-1"}).get("result", {})
        expression = "JSON.stringify({challenge:typeof solveSimpleChallenge, scripts:Array.from(document.scripts).map(script=>({src:script.src, length:script.textContent.length, head:script.textContent.slice(0,120)}))})"
        expression = "JSON.stringify({challenge:typeof solveSimpleChallenge, grecaptcha:typeof grecaptcha, enterprise:typeof enterprise, scripts:Array.from(document.scripts).map(script=>({src:script.src, length:script.textContent.length, head:script.textContent.slice(0,200)})), full:document.documentElement.outerHTML.length, solveIndex:document.documentElement.outerHTML.indexOf('solveSimpleChallenge'), solveContext:document.documentElement.outerHTML.slice(document.documentElement.outerHTML.indexOf('solveSimpleChallenge')-500,document.documentElement.outerHTML.indexOf('solveSimpleChallenge')+700)})"
        report["script_state"] = ask("page.devtools_peek", {"tab_id":"tab-1","request":{"kind":"evaluate","expression":expression,"options":{"return_by_value":True}}})
    if MODE == "search":
        cookies = ask("page.cookies_list", {"tab_id":"tab-1"})
        report["cookie_names"] = sorted({cookie.get("name") for cookie in cookies.get("result",{}).get("cookies",[]) if cookie.get("name")})
    report["visible_controls"] = [{k: node.get(k) for k in ("role", "name", "text", "value")} for node in after.get("nodes", []) if node.get("name") and any(word in node.get("name", "").lower() for word in ("apps", "search", "gmail", "maps", "drive"))][:35]
    if MODE == "apps":
        report["launcher_nodes"] = [node for node in after.get("nodes", []) if any(word in str(node).lower() for word in ("maps", "gmail", "sign in to arrange"))][:60]
        report["frame_nodes"] = [{k: node.get(k) for k in ("node_id", "tag", "role", "name", "text", "href", "bounds")} for node in after.get("frame_nodes", []) if node.get("name") and any(word in node.get("name", "").lower() for word in ("maps", "gmail", "drive", "search"))][:30]
    report["screenshot"] = capture(after)
    if MODE == "apps":
        maps = next((node for node in after.get("frame_nodes", []) if node.get("role") == "link" and node.get("name", "").startswith("Maps,")), None)
        if maps:
            box = maps["bounds"]
            report["tile_click"] = ask("page.click_at", {"tab_id": "tab-1", "control_epoch": epoch, "page_id": after["page_id"], "expected_revision": after["revision"], "x": box["x"] + box["width"] / 2, "y": box["y"] + box["height"] / 2})
            report["tile_after"] = {k: inspect().get(k) for k in ("title", "url", "status")}
    OUT.write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2)[:6000])
finally:
    if proc.poll() is None:
        ask("runtime.shutdown", {})
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.terminate()
