"""Read Google search request metadata through Oya Browser's agent front door."""
import json
import re
import base64
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

browser = bench.Oya(pathlib.Path("/Applications/Oya Browser.app"), "https://www.google.com/")
try:
    browser.startup()
    browser.ws.call("Network.enable", {}, browser.session)
    browser.ws.events.clear()
    browser.ws.call("Page.navigate", {"url":"https://www.google.com/search?q=openai"}, browser.session)
    time.sleep(3)
    browser.ws.call("Runtime.evaluate", {"expression":"document.title","returnByValue":True}, browser.session)
    events = [event for event in browser.ws.events if event.get("method", "").startswith("Network.")]
    matches = []
    extra = {event.get("params",{}).get("requestId"):event.get("params",{}).get("headers") for event in events if event.get("method")=="Network.requestWillBeSentExtraInfo"}
    response_extra = {event.get("params",{}).get("requestId"):event.get("params",{}).get("headers",{}) for event in events if event.get("method")=="Network.responseReceivedExtraInfo"}
    for event in events:
        params = event.get("params", {})
        request = params.get("request", {})
        if request.get("url", "").startswith("https://www.google.com/search?"):
            headers = extra.get(params.get("requestId"),request.get("headers",{}))
            response = response_extra.get(params.get("requestId"),{})
            set_cookie = response.get("set-cookie", "")
            cookies = dict(item.strip().split("=",1) for item in headers.get("cookie","").split(";") if "=" in item)
            matches.append({"url":request.get("url"),"request_cookie_names":list(cookies),"sg_ss_bytes":len(cookies.get("SG_SS","")),"set_cookie_names":[item.split("=",1)[0].strip() for item in set_cookie.split("\n") if item],"request_headers":sorted(headers)})
            if len(matches) == 1:
                try:
                    body = browser.ws.call("Network.getResponseBody", {"requestId":params["requestId"]}, browser.session)
                    source = base64.b64decode(body["body"]).decode(errors="replace") if body.get("base64Encoded") else body["body"]
                    proof = re.search(r"var p='([^']+)'", source)
                    matches[-1]["challenge_bytes"] = len(proof.group(1)) if proof else None
                except Exception as error:
                    matches[-1]["challenge_error"] = str(error)[:100]
    print(json.dumps({"events":len(events),"matches":matches[:2]}, indent=2)[:3000])
finally:
    browser.close()
