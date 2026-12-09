"""Mars vs Oya (Electron) footprint bench: cold startup to first render, navigation to render, process-tree memory, installed size."""
import base64, gzip, http.server, json, os, pathlib, re, secrets, shutil, socket, statistics, struct, subprocess, sys, tempfile, threading, time, urllib.request

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
MARS_DIR = ROOT / "mars"
MARS_BIN = pathlib.Path(os.environ.get("MARS_BIN", MARS_DIR / "target/ws-bench/release/mars"))
FIXTURES = MARS_DIR / "fixtures"
COMPAT = ROOT / "qa/mars-compat/results.json"
OYA_APPS = [pathlib.Path("/Applications/Oya Browser.app"), pathlib.Path.home() / "Applications/Oya Browser.app"]
# Paths Mars's owned demo site serves (src/desktop/site/request.rs); Oya gets the same bytes from a local server.
FIXTURE_PATHS = {"/": "desktop.html", "/second": "second.html", "/forms": "forms.html", "/forms.css": "forms.css",
                 "/reading/styled": "reading/styled.html", "/reading/long": "reading/httpbin.html",
                 "/compat/choose-option": "choose-option.html"}
PAGES = [p for p in FIXTURE_PATHS if not p.endswith(".css")]
LAUNCHES, VISITS = 3, 4          # cold launches per browser; visits per page (first is cold, rest warm)
TIMEOUT, SAMPLE, IDLE = 30.0, 0.1, 5.0
CDP_PORT = 9555


# ---------- process tree memory ----------

def tree(root):
    """Every pid descended from root, root included."""
    kids = {}
    for line in subprocess.run(["ps", "-axo", "pid=,ppid="], capture_output=True, text=True).stdout.splitlines():
        pid, ppid = map(int, line.split())
        kids.setdefault(ppid, []).append(pid)
    out, todo = [], [root]
    while todo:
        pid = todo.pop()
        out.append(pid)
        todo += kids.get(pid, [])
    return out


def rss(pids):
    """Summed resident set (bytes) over pids."""
    res = subprocess.run(["ps", "-o", "rss=", "-p", ",".join(map(str, pids))], capture_output=True, text=True).stdout
    return sum(int(x) for x in res.split()) * 1024


def footprint(pids):
    """(sum phys_footprint, sum phys_footprint_peak, pids footprint could read) in bytes."""
    args = ["footprint", "-f", "bytes", "--noCategories"] + [a for p in pids for a in ("-p", str(p))]
    out = subprocess.run(args, capture_output=True, text=True).stdout
    now = [int(x) for x in re.findall(r"phys_footprint: (\d+) B", out)]
    peak = [int(x) for x in re.findall(r"phys_footprint_peak: (\d+) B", out)]
    return sum(now), sum(peak), len(now)


class Sampler(threading.Thread):
    """Polls the tree's summed RSS and keeps the peak."""

    def __init__(self, root):
        super().__init__(daemon=True)
        self.root, self.peak, self.stop = root, 0, threading.Event()
        self.start()

    def run(self):
        while not self.stop.is_set():
            try:
                self.peak = max(self.peak, rss(tree(self.root)))
            except Exception:
                pass
            self.stop.wait(SAMPLE)


def steady(root):
    """Idle, then average RSS over a few samples plus a phys_footprint snapshot."""
    time.sleep(IDLE)
    pids = tree(root)
    samples = []
    for _ in range(10):
        samples.append(rss(tree(root)))
        time.sleep(0.3)
    now, peak, seen = footprint(pids)
    return {"steady_rss": statistics.mean(samples), "steady_footprint": now, "footprint_peak": peak,
            "pids": len(pids), "footprint_pids": seen}


def kill_tree(proc):
    pids = tree(proc.pid)
    proc.terminate()
    try:
        proc.wait(5)
    except subprocess.TimeoutExpired:
        pass
    for pid in pids:
        try:
            os.kill(pid, 9)
        except ProcessLookupError:
            pass


# ---------- Mars driver (versioned NDJSON, same as qa/mars-compat/score.py) ----------

class Mars:
    def __init__(self):
        self.shots = tempfile.mkdtemp(prefix="mars-bench-shots-")
        self.t0 = time.monotonic()
        self.proc = subprocess.Popen([str(MARS_BIN), "desktop", "--agent", "--agent-control", "--ephemeral", "--capture-dir", self.shots, "--url", "demo"],
                                     stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, bufsize=1)
        self.n = 0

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

    def render(self, url=None):
        """Wait until the window shows a page (at url if given) and a native capture of it succeeds."""
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            page = self.call("window.inspect", {}).get("result", {}).get("page")
            # A settling page is the first paint before its scripts ran; wait for the finished one.
            if page and "page_id" in page and not page.get("settling") and (url is None or page.get("url") == url):
                shot = self.call("page.screenshot", {"tab_id": page["tab_id"], "page_id": page["page_id"],
                                                     "expected_revision": page["revision"], "layout_generation": page["layout_generation"]})
                if "result" in shot:
                    return page
            time.sleep(0.01)
        raise RuntimeError("no render")

    def startup(self):
        page = self.render()
        ms = (time.monotonic() - self.t0) * 1000
        self.epoch = self.call("control.status", {})["result"]["epoch"]
        self.origin = re.match(r"https?://[^/]+", page["url"]).group(0)
        return ms

    def navigate(self, url):
        t = time.monotonic()
        reply = self.call("page.navigate", {"tab_id": "tab-1", "url": url, "control_epoch": self.epoch})
        if "result" not in reply:
            raise RuntimeError(reply["error"]["code"])
        self.render(reply["result"].get("url", url))
        return (time.monotonic() - t) * 1000

    def close(self):
        try:
            self.call("runtime.shutdown", {})
        except Exception:
            pass
        kill_tree(self.proc)
        shutil.rmtree(self.shots, ignore_errors=True)


# ---------- Oya driver (its own native CDP front door, raw WebSocket, no Playwright) ----------

class WS:
    def __init__(self, port, path, token):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=TIMEOUT)
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f"GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                           f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\nAuthorization: Bearer {token}\r\n\r\n").encode())
        head = b""
        while b"\r\n\r\n" not in head:
            head += self.sock.recv(1)
        if b" 101 " not in head.split(b"\r\n")[0]:
            raise RuntimeError(head.decode(errors="replace"))
        self.n, self.events = 0, []

    def _read(self, n):
        buf = b""
        while len(buf) < n:
            chunk = self.sock.recv(n - len(buf))
            if not chunk:
                raise RuntimeError("socket closed")
            buf += chunk
        return buf

    def recv(self):
        data = b""
        while True:
            b1, b2 = self._read(2)
            size = b2 & 0x7F
            if size == 126:
                size = struct.unpack(">H", self._read(2))[0]
            elif size == 127:
                size = struct.unpack(">Q", self._read(8))[0]
            data += self._read(size)
            if b1 & 0x0F == 8:
                raise RuntimeError("socket closed")
            if b1 & 0x80 and b1 & 0x0F in (0, 1):
                return json.loads(data)

    def send(self, obj):
        payload, mask = json.dumps(obj).encode(), os.urandom(4)
        n = len(payload)
        head = bytes([0x81]) + (bytes([0x80 | n]) if n < 126 else bytes([0xFE]) + struct.pack(">H", n) if n < 65536 else bytes([0xFF]) + struct.pack(">Q", n))
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload)))

    def call(self, method, params=None, session=None):
        self.n += 1
        msg = {"id": self.n, "method": method, "params": params or {}}
        if session:
            msg["sessionId"] = session
        self.send(msg)
        while True:
            reply = self.recv()
            if reply.get("id") == self.n:
                if "error" in reply:
                    raise RuntimeError(f"{method}: {reply['error']}")
                return reply.get("result", {})
            self.events.append(reply)

    def wait_event(self, method, session):
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            for i, ev in enumerate(self.events):
                if ev.get("method") == method and ev.get("sessionId") == session:
                    del self.events[: i + 1]
                    return ev
            self.events.append(self.recv())
        raise RuntimeError(f"no {method}")


class Oya:
    def __init__(self, app, url):
        self.url = url
        self.profile = tempfile.mkdtemp(prefix="oya-bench-profile-")   # fresh profile: no user data, no cache
        self.token = secrets.token_hex(24)
        env = dict(os.environ, OYA_USER_DATA_DIR=self.profile, OYA_REMOTE_DEBUGGING_PORT=str(CDP_PORT), OYA_NATIVE_CDP_TOKEN=self.token)
        self.t0 = time.monotonic()
        self.proc = subprocess.Popen([str(app / "Contents/MacOS/Oya Browser")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def _endpoint(self):
        deadline = time.monotonic() + TIMEOUT
        while time.monotonic() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"Oya exited with {self.proc.returncode}")
            try:
                req = urllib.request.Request(f"http://127.0.0.1:{CDP_PORT}/json/version", headers={"Authorization": f"Bearer {self.token}"})
                return json.load(urllib.request.urlopen(req, timeout=1))
            except Exception:
                time.sleep(0.02)
        raise RuntimeError("front door never answered")

    def startup(self):
        version = self._endpoint()
        path = re.sub(r"^ws://[^/]+", "", version.get("webSocketDebuggerUrl", "/devtools/browser"))
        self.ws = WS(CDP_PORT, path, self.token)
        target = self.ws.call("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.session = self.ws.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
        self.ws.call("Page.enable", session=self.session)
        self.navigate(self.url + "/")
        return (time.monotonic() - self.t0) * 1000

    def navigate(self, url):
        t = time.monotonic()
        self.ws.events.clear()
        result = self.ws.call("Page.navigate", {"url": url}, self.session)
        if result.get("errorText"):
            raise RuntimeError(result["errorText"])
        self.ws.wait_event("Page.loadEventFired", self.session)
        self.ws.call("Page.captureScreenshot", {"format": "png"}, self.session)
        return (time.monotonic() - t) * 1000

    def close(self):
        kill_tree(self.proc)
        shutil.rmtree(self.profile, ignore_errors=True)


# ---------- fixture server for Oya ----------

def serve_fixtures():
    class H(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            name = FIXTURE_PATHS.get(self.path.split("?")[0], "desktop.html")
            body = (FIXTURES / name).read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", ("text/css" if name.endswith(".css") else "text/html") + "; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *a):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_address[1]}"


# ---------- workload ----------

def run(browser, make, origin_of, sites):
    """LAUNCHES cold launches; the last one also drives the page set and the memory measurements."""
    starts, navs, mem = [], {}, {}
    for i in range(LAUNCHES):
        b = make()
        sampler = Sampler(b.proc.pid)
        try:
            starts.append(b.startup())
            if i < LAUNCHES - 1:
                continue
            pages = [("fixture " + p, origin_of(b) + p) for p in PAGES] + [(u, u) for u in sites]
            for label, url in pages:
                times = []
                try:
                    for _ in range(VISITS):
                        times.append(b.navigate(url))
                    navs[label] = times
                except Exception as e:
                    navs[label] = str(e)[:80]
                print(f"  {browser:5} {label[:60]:60} {navs[label] if isinstance(navs[label], str) else ' '.join(f'{t:.0f}' for t in navs[label])}", flush=True)
            mem = steady(b.proc.pid)
            mem["peak_rss"] = sampler.peak
        finally:
            sampler.stop.set()
            b.close()
        time.sleep(1)
    return {"startup_ms": starts, "nav_ms": navs, **mem}


def size_of(path):
    """(installed bytes, gzip -6 bytes) of a file or bundle tree."""
    files = [path] if path.is_file() else [p for p in path.rglob("*") if p.is_file() and not p.is_symlink()]
    total = sum(f.stat().st_size for f in files)
    comp = 0
    for f in files:
        comp += len(gzip.compress(f.read_bytes(), 6))
    return total, comp


def mb(x):
    return f"{x / 1e6:.1f} MB"


def ratio(a, b):
    return f"{a / b:.1f}x" if a and b else "n/a"


def report(m, o, msize, osize):
    rows = []
    med = statistics.median
    if o:
        rows.append(("Cold startup to first render, p50", f"{med(o['startup_ms']):.0f} ms", f"{med(m['startup_ms']):.0f} ms", ratio(med(o['startup_ms']), med(m['startup_ms']))))
        common = [k for k in m["nav_ms"] if isinstance(m["nav_ms"][k], list) and isinstance(o["nav_ms"].get(k), list)]
        for k in common:
            oc, mc = o["nav_ms"][k][0], m["nav_ms"][k][0]
            ow, mw = med(o["nav_ms"][k][1:]), med(m["nav_ms"][k][1:])
            rows.append((f"Nav to render {k[:48]} cold / warm p50", f"{oc:.0f} / {ow:.0f} ms", f"{mc:.0f} / {mw:.0f} ms", f"{ratio(oc, mc)} / {ratio(ow, mw)}"))
        if common:
            ow = sum(med(o["nav_ms"][k][1:]) for k in common)
            mw = sum(med(m["nav_ms"][k][1:]) for k in common)
            rows.append((f"Nav to render, sum of warm p50 over {len(common)} common pages", f"{ow:.0f} ms", f"{mw:.0f} ms", ratio(ow, mw)))
        for key, name in (("peak_rss", "Peak process-tree RSS (sampled)"), ("footprint_peak", "Process-tree phys_footprint_peak sum"),
                          ("steady_rss", "Steady process-tree RSS"), ("steady_footprint", "Steady process-tree phys_footprint")):
            rows.append((name, mb(o[key]), mb(m[key]), ratio(o[key], m[key])))
        rows.append(("Process count", str(o["pids"]), str(m["pids"]), ratio(o["pids"], m["pids"])))
        rows.append(("Installed size", mb(osize[0]), mb(msize[0]), ratio(osize[0], msize[0])))
        rows.append(("Compressed (gzip -6 per file)", mb(osize[1]), mb(msize[1]), ratio(osize[1], msize[1])))
        head = ("Metric", "Oya (Electron)", "Mars", "Electron/Mars")
    else:
        rows.append(("Cold startup to first render, p50", f"{med(m['startup_ms']):.0f} ms"))
        for k, v in m["nav_ms"].items():
            if isinstance(v, list):
                rows.append((f"Nav to render {k[:48]} cold / warm p50", f"{v[0]:.0f} / {med(v[1:]):.0f} ms"))
        for key in ("peak_rss", "footprint_peak", "steady_rss", "steady_footprint"):
            rows.append((key, mb(m[key])))
        rows.append(("Installed / gzip", f"{mb(msize[0])} / {mb(msize[1])}"))
        head = ("Metric", "Mars")
    lines = ["| " + " | ".join(head) + " |", "|" + "---|" * len(head)] + ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join(lines)


def main():
    if not MARS_BIN.exists():
        sys.exit(f"Missing {MARS_BIN}. Build: cd {MARS_DIR} && CARGO_TARGET_DIR=target/ws-bench cargo build --release --offline --bin mars")
    app = next((a for a in OYA_APPS if a.exists()), None)
    sites = [r["url"] for r in json.loads(COMPAT.read_text()) if r["ok"]] if COMPAT.exists() else []
    print(f"Mars {MARS_BIN}\nOya  {app or 'NOT FOUND'}\nPublic sites Mars passes: {len(sites)}", flush=True)
    m = run("mars", Mars, lambda b: b.origin, sites)
    o, missing = None, None
    if app:
        fixture = serve_fixtures()
        try:
            o = run("oya", lambda: Oya(app, fixture), lambda b: fixture, sites)
        except Exception as e:
            missing = f"Oya could not be driven: {e}"
    else:
        missing = "No Oya Browser.app under /Applications or ~/Applications."
    msize = size_of(MARS_BIN)
    osize = size_of(app) if o else None
    table = report(m, o, msize, osize)
    out = {"mars": m, "oya": o, "mars_size": msize, "oya_size": osize, "missing": missing, "table": table,
           "when": time.strftime("%Y-%m-%d %H:%M:%S")}
    (HERE / "results.json").write_text(json.dumps(out, indent=2) + "\n")
    print("\n" + table)
    if missing:
        print("\n" + missing)


if __name__ == "__main__":
    main()
