"""Save complete native Mars inspection responses for the CSS gap inventory."""
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402

SITES = [line.strip() for line in (ROOT / "qa/mars-compat/sites.txt").read_text().splitlines()
         if line.strip() and not line.startswith("#")]


def main():
    """Inspect each listed page and keep successes and failures separately."""
    bench.MARS_BIN = ROOT / "mars/dist/Mars.app/Contents/MacOS/mars"
    out = HERE / "out/css-inspect"
    out.mkdir(parents=True, exist_ok=True)
    mars = bench.Mars()
    try:
        mars.startup()
        for index, url in enumerate(SITES, 1):
            record = {"url": url}
            try:
                reply = mars.call("page.navigate", {"tab_id": "tab-1", "url": url,
                                                   "control_epoch": mars.epoch})
                record["navigation"] = reply
                if "result" in reply:
                    record["inspection"] = mars.call("page.inspect", {"tab_id": "tab-1"})
            except Exception as error:
                record["error"] = str(error)
            (out / f"{index:02d}.json").write_text(json.dumps(record, indent=2))
            print(index, url, "ok" if "inspection" in record else "failed", flush=True)
    finally:
        mars.close()


if __name__ == "__main__":
    main()
