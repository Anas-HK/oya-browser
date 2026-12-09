"""Compare live Google behavior in a scratch Oya Browser profile."""
import base64
import json
import pathlib
import sys
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

browser = bench.Oya(pathlib.Path("/Applications/Oya Browser.app"), "https://www.google.com")


def evaluate(source, await_promise=False):
    """Read page state through Oya's authenticated front door."""
    result = browser.ws.call("Runtime.evaluate", {"expression": source, "returnByValue": True, "awaitPromise": await_promise}, browser.session)
    return result.get("result", {}).get("value")


def capture(name):
    """Save one Oya viewport capture for visual comparison."""
    result = browser.ws.call("Page.captureScreenshot", {"format": "png"}, browser.session)
    pathlib.Path("/private/tmp", f"oya-google-{name}.png").write_bytes(base64.b64decode(result["data"]))


try:
    browser.startup()
    time.sleep(3)
    home = evaluate("({title:document.title,url:location.href,apps:!!document.querySelector('[aria-label=\"Google apps\"]'),ua:navigator.userAgent,platform:navigator.platform,languages:navigator.languages,webdriver:navigator.webdriver,uaData:navigator.userAgentData.toJSON(),screen:[screen.width,screen.height,devicePixelRatio],hardware:navigator.hardwareConcurrency})")
    home["highEntropy"] = evaluate("navigator.userAgentData.getHighEntropyValues(['architecture','bitness','formFactors','fullVersion','fullVersionList','model','platformVersion','wow64'])", True)
    capture("home")
    evaluate("document.querySelector('[aria-label=\"Google apps\"]').click()")
    time.sleep(2)
    capture("apps")
    browser.navigate("https://www.google.com/search?q=openai")
    time.sleep(3)
    search = evaluate("({title:document.title,url:location.href,text:document.body.innerText.slice(0,500)})")
    capture("search")
    print(json.dumps({"home": home, "search": search}, indent=2))
finally:
    browser.close()
