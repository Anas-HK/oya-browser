"""Check Google search with Mars client hints on Oya Browser's working transport."""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

browser = bench.Oya(pathlib.Path("/Applications/Oya Browser.app"), "https://www.google.com/")
try:
    browser.startup()
    user_agent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36"
    metadata = {"brands":[{"brand":"Not?A_Brand","version":"24"},{"brand":"Chromium","version":"152"},{"brand":"Mars","version":"152"}],"fullVersionList":[{"brand":"Not?A_Brand","version":"24.0.0.0"},{"brand":"Chromium","version":"152.0.7977.167"},{"brand":"Mars","version":"152.0.7977.167"}],"fullVersion":"152.0.7977.167","platform":"macOS","platformVersion":"26.6.2","architecture":"arm","model":"","mobile":False,"bitness":"64","wow64":False}
    browser.ws.call("Emulation.setUserAgentOverride", {"userAgent":user_agent,"userAgentMetadata":metadata}, browser.session)
    browser.navigate("https://www.google.com/search?q=openai")
    result = browser.ws.call("Runtime.evaluate", {"expression":"({title:document.title,url:location.href,brands:navigator.userAgentData.toJSON().brands})","returnByValue":True}, browser.session)
    state = result["result"]["value"]
    print(json.dumps({"title":state["title"],"path":state["url"].split("?",1)[0],"brands":state["brands"]},indent=2))
finally:
    browser.close()
