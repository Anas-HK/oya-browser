"""Test whether a fresh Oya Google session's cookies alone unblock Mars search."""
import json
import pathlib
import subprocess
import sys
import threading
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

browser = bench.Oya(pathlib.Path("/Applications/Oya Browser.app"), "https://www.google.com/")
browser.startup()
browser.ws.call("Network.enable", {}, browser.session)
browser.ws.events.clear()
browser.ws.call("Page.navigate", {"url":"https://www.google.com/search?q=openai"}, browser.session)
time.sleep(3)
browser.ws.call("Runtime.evaluate", {"expression":"document.title","returnByValue":True}, browser.session)
extra = {event.get("params",{}).get("requestId"):event.get("params",{}).get("headers",{}) for event in browser.ws.events if event.get("method")=="Network.requestWillBeSentExtraInfo"}
proof = None
for event in browser.ws.events:
    request = event.get("params",{}).get("request",{})
    if event.get("method")=="Network.requestWillBeSent" and request.get("url","").startswith("https://www.google.com/search?"):
        pairs = dict(item.strip().split("=",1) for item in extra.get(event["params"]["requestId"],{}).get("cookie","").split(";") if "=" in item)
        proof = pairs.get("SG_SS", proof)
cookies = browser.ws.call("Network.getCookies", {"urls":["https://www.google.com/"]}, browser.session)["cookies"]
browser.close()

binary = ROOT / "mars/dist/Mars.app/Contents/MacOS/mars"
proc = subprocess.Popen([str(binary), "desktop", "--agent", "--agent-control", "--ephemeral", "--url", "https://www.google.com/"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
replies = {}


def reader():
    """Index native replies while page scripts settle."""
    for line in proc.stdout:
        try:
            frame = json.loads(line)
            replies[frame.get("id")] = frame
        except json.JSONDecodeError:
            pass


threading.Thread(target=reader, daemon=True).start()


def ask(op, params):
    """Send one bounded native request without printing cookie values."""
    key = str(time.monotonic_ns())
    proc.stdin.write(json.dumps({"version":2,"id":key,"op":op,"params":params}) + "\n")
    proc.stdin.flush()
    for _ in range(600):
        if key in replies:
            return replies.pop(key)
        time.sleep(0.1)
    return {"error":{"code":"timeout"}}


try:
    time.sleep(12)
    epoch = ask("control.status", {}).get("result", {}).get("epoch")
    before = ask("page.inspect", {"tab_id":"tab-1"})["result"]
    imported = [{"name":item["name"],"value":item["value"],"url":"https://www.google.com/","domain":item["domain"],"path":item.get("path","/"),"secure":item.get("secure",False),"http_only":item.get("httpOnly",False),"same_site":item.get("sameSite"),"expires":item.get("expires")} for item in cookies if item["domain"].lstrip(".").endswith("google.com")]
    if proof:
        imported.append({"name":"SG_SS","value":proof,"url":"https://www.google.com/","path":"/","secure":True})
    set_result = ask("page.cookies_set", {"tab_id":"tab-1","control_epoch":epoch,"cookies":imported})
    pressed = ask("page.navigate", {"tab_id":"tab-1","control_epoch":epoch,"url":"https://www.google.com/search?q=openai"})
    after = ask("page.inspect", {"tab_id":"tab-1"})["result"]
    print(json.dumps({"source_cookie_names":sorted(item["name"] for item in imported),"set_error":set_result.get("error"),"navigate_error":pressed.get("error"),"status":after.get("status"),"title":after.get("title"),"path":after.get("url","").split("?",1)[0]},indent=2))
finally:
    ask("runtime.shutdown", {})
    try:
        proc.wait(timeout=5)
    except subprocess.TimeoutExpired:
        proc.terminate()
