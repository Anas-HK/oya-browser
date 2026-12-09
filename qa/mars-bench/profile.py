"""Per-phase page-load profile of Mars: navigates pages with MARS_PERF set and prints, per visit,
the coordinator's phase times and every engine call's count, time and wire bytes.

    python3 -I qa/mars-bench/profile.py [url ...]      (VISITS=n, default 2; MARS_BIN overrides)
"""
import collections, importlib.util, os, pathlib, sys, tempfile, time

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("bench", HERE / "bench.py")
bench = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bench)

PAGES = ["https://example.com/", "https://en.wikipedia.org/wiki/Rust_(programming_language)", "https://github.com/",
         "https://www.bbc.com/", "https://www.youtube.com/", "https://go.dev/"]


def visit(mars, log, url):
    """One navigation, split into the navigate reply and the wait for a painted capture."""
    start = time.monotonic()
    reply = mars.call("page.navigate", {"tab_id": "tab-1", "url": url, "control_epoch": mars.epoch})
    replied = time.monotonic()
    if "result" not in reply:
        raise RuntimeError(reply["error"]["code"])
    mars.render(reply["result"].get("url", url))
    done = time.monotonic()
    with open(log, "a") as f:
        f.write(f"split\t{(replied - start) * 1000:.1f}\t{(done - replied) * 1000:.1f}\n")
    return (done - start) * 1000


def summarize(log):
    """Print one block per visit from the MARS_PERF lines between VISIT markers."""
    visits, cur = [], None
    for line in open(log):
        p = line.rstrip("\n").split("\t")
        if p[0] == "VISIT":
            cur = {"name": p[2], "phases": collections.OrderedDict(), "steps": [],
                   "rpc": collections.defaultdict(lambda: [0, 0.0, 0.0, 0.0, 0])}
            visits.append(cur)
        elif cur is None:
            continue
        elif p[0] == "DONE":
            cur["total"] = float(p[1])
        elif p[0] == "split":
            cur["phases"]["reply"], cur["phases"]["paint_wait"] = float(p[1]), float(p[2])
        elif p[0].startswith("page."):
            cur["phases"][p[0][5:]] = cur["phases"].get(p[0][5:], 0) + float(p[1])
        elif p[0] == "script.step":
            cur["steps"].append(f"{p[2]}:{float(p[1]):.0f}")
        elif p[0] in ("rpc.total", "rpc.encode", "rpc.decode"):
            row = cur["rpc"][p[2]]
            if p[0] == "rpc.total":
                row[0] += 1
                row[1] += float(p[1])
            elif p[0] == "rpc.encode":
                row[2] += float(p[1])
                row[4] += int(p[3])
            else:
                row[3] += float(p[1])
    for v in visits:
        print(f"\n== {v['name']}  {v.get('total', -1):.0f} ms")
        print("  phases ms: " + ", ".join(f"{k}={x:.0f}" for k, x in v["phases"].items()))
        print("  script steps ms: " + " ".join(v["steps"]))
        for op, (n, total, enc, dec, sent) in sorted(v["rpc"].items(), key=lambda kv: -kv[1][1]):
            print(f"  {op:22s} n={n:3d} total={total:7.0f} encode={enc:5.0f} decode={dec:5.0f} sent={sent / 1e6:6.2f}MB")


def main():
    pages = sys.argv[1:] or PAGES
    visits = int(os.environ.get("VISITS", "2"))
    log = tempfile.mktemp(prefix="mars-perf-", suffix=".log")
    os.environ["MARS_PERF"] = log
    mars = bench.Mars()
    mars.startup()
    try:
        for url in pages:
            for n in range(visits):
                with open(log, "a") as f:
                    f.write(f"VISIT\t0\t{url} #{n}\n")
                try:
                    ms = visit(mars, log, url)
                except Exception as error:
                    print(url, "failed:", error)
                    ms = -1
                with open(log, "a") as f:
                    f.write(f"DONE\t{ms:.1f}\n")
    finally:
        mars.close()
    summarize(log)
    os.unlink(log)


if __name__ == "__main__":
    main()
