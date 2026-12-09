"""Mars compatibility scoreboard: navigate each site in sites.txt in one desktop window, record commit or the refusal."""
import collections, json, pathlib, subprocess, sys, time

HERE = pathlib.Path(__file__).parent
BINARY = sys.argv[1] if len(sys.argv) > 1 else str(HERE.parent.parent / "mars/target/debug/mars")
SITES = [l.strip() for l in (HERE / "sites.txt").read_text().splitlines() if l.strip() and not l.startswith("#")]


class Mars:
    """One visible Mars desktop speaking versioned NDJSON under an operator agent grant."""

    def __init__(self):
        self.proc = subprocess.Popen([BINARY, "desktop", "--agent", "--agent-control", "--ephemeral", "--url", "demo"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.n = 0
        time.sleep(2)
        self.epoch = self.call("control.status", {})["result"]["epoch"]

    def call(self, op, params):
        self.n += 1
        self.proc.stdin.write(json.dumps({"version": 2, "id": str(self.n), "op": op, "params": params}) + "\n")
        self.proc.stdin.flush()
        while True:
            line = self.proc.stdout.readline()
            if not line:
                raise RuntimeError("mars exited")
            msg = json.loads(line)
            if msg.get("id") == str(self.n):
                return msg

    def close(self):
        try:
            self.call("runtime.shutdown", {})
        finally:
            self.proc.stdin.close()
            time.sleep(0.5)
            self.proc.terminate()


def main():
    rows, mars = [], Mars()
    try:
        for url in SITES:
            start = time.monotonic()
            try:
                reply = mars.call("page.navigate", {"tab_id": "tab-1", "url": url, "control_epoch": mars.epoch})
            except RuntimeError:
                mars = Mars()
                reply = {"error": {"code": "crash", "message": "Mars exited during navigation."}}
            ms = round((time.monotonic() - start) * 1000)
            if "result" in reply:
                rows.append({"url": url, "ok": True, "ms": ms, "nodes": len(reply["result"]["nodes"])})
            else:
                error = reply["error"]
                rows.append({"url": url, "ok": False, "ms": ms, "code": error["code"], "reason": error["message"]})
    finally:
        mars.close()
    (HERE / "results.json").write_text(json.dumps(rows, indent=2) + "\n")
    passed = sum(row["ok"] for row in rows)
    print(f"PASS {passed}/{len(rows)} ({100 * passed // len(rows)}%)")
    for row in rows:
        print(("ok  " if row["ok"] else "FAIL"), f'{row["ms"]:>6}ms', row["url"], row.get("nodes", ""), row.get("reason", ""))
    print("\nTop refusal reasons:")
    for reason, count in collections.Counter(r["reason"] for r in rows if not r["ok"]).most_common():
        print(f"{count:>3}  {reason}")


if __name__ == "__main__":
    main()
