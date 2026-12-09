"""Real-site scoreboard, screen by screen: load each site in Mars and in a scratch Oya, scroll N screens, write
side-by-side PNGs (Mars left, Oya right) and a ranked summary of the worst screens.

    MARS_BIN=<mars built with --features test-support> python3 sites.py [--screens N] [--out DIR] [--lock DIR] [URL ...]

With no URL it runs every site in qa/mars-compat/sites.txt. Each site takes the visible-window lock (a directory,
mkdir to take, rmdir to give back; --lock or MARS_WINLOCK) only while its windows are open, so other runs can
interleave. Oya runs on a free port with its own temp profile, and only the process tree this script started is
ever stopped, so a left-behind bench instance (or the person's own Oya) can neither answer for it nor be touched.
"""
import argparse, base64, contextlib, json, os, pathlib, re, shutil, signal, socket, subprocess, sys, tempfile, time

HERE = pathlib.Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import visual  # noqa: E402
from visual import bench, normalize, read_png, shrink, similarity, side_by_side, GRID  # noqa: E402

LOCK_POLL = 10          # seconds between tries for the window lock
RETRIES = 30            # Mars inspect/screenshot attempts while the page is stale (0.3 s apart)
SCROLL_SETTLE = 1.0     # seconds after a scroll before capture
LOAD_SETTLE = 3         # extra seconds after load, on top of visual.SETTLE, for late scripts
OYA_TIMEOUT = 20        # front door, socket and load-event wait for Oya, seconds
WORST = 15              # rows in the printed ranking


class Stale(Exception):
    """Mars kept answering with an error: the last error object is in .error."""

    def __init__(self, op, error):
        super().__init__(f"{op}: {error.get('code')}: {error.get('message')}")
        self.error = error


def retry(call, op, params, tries=RETRIES, wait=0.3):
    """call(op, params) until it answers with a result; retries only errors Mars marks retryable (a stale page
    revision or layout while a live page keeps changing), so a real refusal still fails at once."""
    for _ in range(tries):
        reply = call(op, params)
        if "result" in reply:
            return reply["result"]
        if not reply.get("error", {}).get("retryable"):
            break
        time.sleep(wait)
    raise Stale(op, reply.get("error", {}))


def mars_shot(m):
    """One screenshot of the current page, re-inspecting on each retry so the revision is never stale."""
    def once(_op, _params):
        page = m.call("window.inspect", {}).get("result", {}).get("page") or {}
        if "page_id" not in page:
            return {"error": {"code": "no_page", "message": "no page yet", "retryable": True}}
        return m.call("page.screenshot", {"tab_id": "tab-1", "page_id": page["page_id"], "expected_revision": page["revision"],
                                          "layout_generation": page["layout_generation"]})
    return retry(once, "page.screenshot", {})


def free_port():
    """A TCP port nothing is listening on right now, so a left-behind bench Oya cannot answer for ours."""
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@contextlib.contextmanager
def window_lock(path):
    """Hold the one-visible-window lock (mkdir is atomic) for the body; always given back."""
    while True:
        try:
            os.mkdir(path)
            break
        except FileExistsError:
            time.sleep(LOCK_POLL)
    try:
        yield
    finally:
        os.rmdir(path)


@contextlib.contextmanager
def started(make):
    """Run the body with the browser make() starts, and stop exactly that instance however the body ends."""
    b = make()
    try:
        yield b
    finally:
        b.close()


def px(path):
    return int(subprocess.run(["sips", "-g", "pixelHeight", str(path)], capture_output=True, text=True).stdout.split()[-1])


def mars_leg(url, n, work):
    """Capture n screens in Mars; returns the viewport (w, h). Raises Stale or RuntimeError on failure."""
    with started(visual.Mars) as m:
        w, h = m.setup()
        reply = m.call("page.navigate", {"tab_id": "tab-1", "url": url, "control_epoch": m.epoch})
        if "error" in reply and not reply["error"].get("retryable"):
            raise Stale("page.navigate", reply["error"])   # a refusal; a retryable timeout still shows what loaded
        time.sleep(visual.SETTLE + LOAD_SETTLE)
        for i in range(n):
            if i:
                retry(m.call, "window.human", {"action": "scroll", "point": [0, i * h]}, tries=1)   # needs --features test-support
                time.sleep(SCROLL_SETTLE)
            shot = mars_shot(m)
            s = px(shot["path"]) / shot["height"]
            normalize(shot["path"], work / f"m{i}.png", round(visual.MARS_CHROME_TOP * s), round(h * s), w, h)
    return w, h


def oya_leg(url, n, work, w, h, app):
    """Capture n screens in a scratch Oya on a free port; a page that never fires load is captured as is."""
    bench.CDP_PORT, bench.TIMEOUT = free_port(), OYA_TIMEOUT
    with started(lambda: visual.Oya(app, "about:blank")) as o:
        attach(o, w, h)
        o.ws.events.clear()
        o.ws.call("Page.navigate", {"url": url}, o.session)
        with contextlib.suppress(RuntimeError, OSError):
            o.ws.wait_event("Page.loadEventFired", o.session)
        time.sleep(visual.SETTLE + LOAD_SETTLE)
        for i in range(n):
            o.ws.call("Runtime.evaluate", {"expression": f"scrollTo(0,{i * h})"}, o.session)
            time.sleep(SCROLL_SETTLE)
            raw = work / f"o{i}-raw.png"
            raw.write_bytes(base64.b64decode(o.ws.call("Page.captureScreenshot", {"format": "png"}, o.session)["data"]))
            normalize(raw, work / f"o{i}.png", 0, px(raw), w, h)


def attach(o, w, h):
    """bench.Oya.startup without its first navigation (which raises on a slow page), plus visual's viewport pin."""
    path = re.sub(r"^ws://[^/]+", "", o._endpoint().get("webSocketDebuggerUrl", "/devtools/browser"))
    o.ws = bench.WS(bench.CDP_PORT, path, o.token)
    target = o.ws.call("Target.createTarget", {"url": "about:blank"})["targetId"]
    o.session = o.ws.call("Target.attachToTarget", {"targetId": target, "flatten": True})["sessionId"]
    o.ws.call("Page.enable", session=o.session)
    o.ws.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 0, "mobile": False}, o.session)
    o.ws.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "light"}]}, o.session)


def score(url, n, work, out, w, h):
    """Write the n pairs and return one row per screen; a missing Mars screen is grey and scores 0."""
    rows = []
    for i in range(n):
        o = work / f"o{i}.png"
        if not o.exists():
            continue
        b = read_png(o)[2]
        a = read_png(work / f"m{i}.png")[2] if (work / f"m{i}.png").exists() else None
        side_by_side(out / f"{i}.png", w, h, a, b)
        W, H, sb = shrink(w, h, b, GRID)
        sim = similarity(shrink(w, h, a, GRID)[2], sb, W, H) if a else {"score": 0.0, "mad": None, "ssim": None}
        rows.append({"url": url, "screen": i, "pair": str(out / f"{i}.png"), **sim})
    return rows


def slug(url):
    return "".join(c if c.isalnum() else "_" for c in url.split("//")[-1]).strip("_")[:80]


def run_site(url, n, out, lock, app):
    """Both legs under the window lock, then scoring outside it. Returns (rows, notes)."""
    work, notes = pathlib.Path(tempfile.mkdtemp(prefix="mars-sites-")), []
    out.mkdir(parents=True, exist_ok=True)
    w, h = visual.WIDTH, visual.HEIGHT
    try:
        with window_lock(lock):
            try:
                w, h = mars_leg(url, n, work)
            except (Stale, RuntimeError, OSError) as e:
                notes.append(f"mars: {e}")
            try:
                oya_leg(url, n, work, w, h, app)
            except (RuntimeError, OSError, KeyError) as e:
                notes.append(f"oya: {e}")
        return score(url, n, work, out, w, h), notes
    finally:
        shutil.rmtree(work, ignore_errors=True)


def summarize(rows, notes, out):
    """Rank sites by their mean screen score and screens by score, worst first; write summary.json and .md."""
    sites = {}
    for r in rows:
        sites.setdefault(r["url"], []).append(r["score"])
    ranked = sorted(({"url": u, "mean": round(sum(s) / len(s), 1), "worst": min(s), "screens": s} for u, s in sites.items()),
                    key=lambda x: x["mean"])
    lines = ["| # | Site | Mean | Screens |", "|---|---|---|---|"]
    lines += [f"| {i + 1} | {s['url']} | {s['mean']} | {' / '.join(map(str, s['screens']))} |" for i, s in enumerate(ranked)]
    lines += ["", "Worst screens:"] + [f"- {r['score']:5.1f} {r['url']} screen {r['screen']}: {r['pair']}"
                                       for r in sorted(rows, key=lambda r: r["score"])[:WORST]]
    lines += ["", "Notes:"] + [f"- {u}: {m}" for u, ms in notes.items() for m in ms]
    overall = round(sum(s["mean"] for s in ranked) / len(ranked), 1) if ranked else None
    (out / "summary.json").write_text(json.dumps({"when": time.strftime("%Y-%m-%d %H:%M:%S"), "mars_bin": str(visual.MARS_BIN),
                                                  "mean": overall, "sites": ranked, "screens": rows, "notes": notes}, indent=2) + "\n")
    (out / "summary.md").write_text(f"Mean over {len(ranked)} sites: {overall}\n\n" + "\n".join(lines) + "\n")
    return overall, lines


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("urls", nargs="*")
    ap.add_argument("--screens", type=int, default=3)
    ap.add_argument("--out", default=str(HERE / "out/sites"))
    ap.add_argument("--lock", default=os.environ.get("MARS_WINLOCK", os.path.join(tempfile.gettempdir(), "mars-winlock")))
    a = ap.parse_args()
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))   # a killed run still stops its browsers and frees the lock
    if not visual.MARS_BIN.exists():
        sys.exit(f"Missing {visual.MARS_BIN}. Build it (see README.md) or set MARS_BIN.")
    app = next((p for p in bench.OYA_APPS if p.exists()), None) or sys.exit("No Oya Browser.app.")
    bench.MARS_BIN, out = visual.MARS_BIN, pathlib.Path(a.out)
    rows, notes = [], {}
    for url in a.urls or visual.SITES:
        r, ns = run_site(url, a.screens, out / slug(url), a.lock, app)
        rows += r
        if ns:
            notes[url] = ns
        print(f"{url}: {[x['score'] for x in r]} {' | '.join(ns)[:160]}", flush=True)
        summarize(rows, notes, out)
    overall, lines = summarize(rows, notes, out)
    print(f"\nMean over sites: {overall}\n" + "\n".join(lines))


if __name__ == "__main__":
    main()
