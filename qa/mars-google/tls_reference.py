"""Measure the successful Oya Browser transport identity in an isolated profile."""
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

browser = bench.Oya(pathlib.Path("/Applications/Oya Browser.app"), "https://tls.peet.ws/api/all")
try:
    browser.startup()
    time.sleep(3)
    result = browser.ws.call("Runtime.evaluate", {"expression": "document.body.innerText", "returnByValue": True}, browser.session)
    raw = result.get("result", {}).get("value", "")
    if not raw.startswith("{"):
        print(json.dumps({"url": browser.url, "body": raw[:500]}))
        sys.exit(1)
    data = json.loads(raw)
    print(json.dumps({"ja4": data.get("tls", {}).get("ja4"), "ja3": data.get("tls", {}).get("ja3"), "akamai": data.get("http2", {}).get("akamai_fingerprint"), "headers": data.get("http2", {}).get("sent_frames", [])[:2]}, indent=2)[:4000])
finally:
    browser.close()
