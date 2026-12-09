"""Mars vs Oya (Electron) visual parity: capture each page's content area in both browsers at one viewport, score how alike they look."""
import base64, json, os, pathlib, shutil, struct, subprocess, sys, tempfile, time, zlib

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(ROOT / "qa/mars-bench"))
import bench  # noqa: E402  (Mars NDJSON driver, Oya CDP front-door driver, fixture server)

MARS_BIN = pathlib.Path(os.environ.get("MARS_BIN", ROOT / "mars/target/ws-visual/release/mars"))
SITES = [l.strip() for l in (ROOT / "qa/mars-compat/sites.txt").read_text().splitlines() if l.strip() and not l.startswith("#")]
ONLY = [u for u in os.environ.get("MARS_VISUAL_SITES", "").split() if u]   # compare just these URLs, no fixtures
FIXTURES = [p for p in bench.FIXTURE_PATHS if not p.endswith(".css")]   # every fixture page the Mars desktop serves
WIDTH, HEIGHT = 1100, 760          # requested CSS viewport; Mars clamps its window to the screen, see viewport in results.json
MARS_CHROME_TOP, MARS_CHROME_BOTTOM = 86, 28   # logical points of toolbar+tab row above, status bar below the page (measured)
SETTLE = float(os.environ.get("MARS_VISUAL_SETTLE", 1.5))   # seconds after load before capture, for late images and fonts
GRID = 4                           # score on a 1/4-scale grid of the 1x image (275 px wide)
BLOCK = 8                          # SSIM window on that grid (8x8 = 32x32 CSS px)
C1, C2 = (0.01 * 255) ** 2, (0.03 * 255) ** 2
bench.CDP_PORT = int(os.environ.get("OYA_PORT", 9566))   # off bench's port so the two can coexist


# ---------- PNG in/out (stdlib only) ----------

def read_png(path):
    """(width, height, flat list of RGB bytes) for an 8-bit non-interlaced PNG; alpha is composited on white."""
    data = pathlib.Path(path).read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos, idat, plte = 8, b"", None
    while pos < len(data):
        n, kind = struct.unpack(">I4s", data[pos:pos + 8])
        body = data[pos + 8:pos + 8 + n]
        if kind == b"IHDR":
            w, h, depth, ctype, _, _, interlace = struct.unpack(">IIBBBBB", body)
        elif kind == b"PLTE":
            plte = body
        elif kind == b"IDAT":
            idat += body
        pos += 12 + n
    if depth != 8 or interlace:
        raise ValueError(f"unsupported PNG depth {depth} interlace {interlace}")
    bpp = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}[ctype]
    raw, stride = zlib.decompress(idat), w * bpp
    rows, prev = [], bytearray(stride)
    for y in range(h):
        f, line = raw[y * (stride + 1)], bytearray(raw[y * (stride + 1) + 1:(y + 1) * (stride + 1)])
        unfilter(f, line, prev, bpp)
        rows.append(line)
        prev = line
    return w, h, to_rgb(b"".join(rows), ctype, plte)


def unfilter(f, line, prev, bpp):
    """Undo one PNG row filter in place."""
    if f == 1:
        for i in range(bpp, len(line)):
            line[i] = (line[i] + line[i - bpp]) & 255
    elif f == 2:
        for i in range(len(line)):
            line[i] = (line[i] + prev[i]) & 255
    elif f == 3:
        for i in range(len(line)):
            line[i] = (line[i] + ((line[i - bpp] if i >= bpp else 0) + prev[i]) // 2) & 255
    elif f == 4:
        for i in range(len(line)):
            a, b, c = (line[i - bpp], prev[i], prev[i - bpp]) if i >= bpp else (0, prev[i], 0)
            p = a + b - c
            pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
            line[i] = (line[i] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255


def to_rgb(px, ctype, plte):
    """Flat RGB bytes from any 8-bit PNG colour type."""
    if ctype == 2:
        return px
    if ctype == 0:
        return bytes(v for g in px for v in (g, g, g))
    if ctype == 3:
        return b"".join(plte[i * 3:i * 3 + 3] for i in px)
    out, step = bytearray(), 2 if ctype == 4 else 4
    for i in range(0, len(px), step):
        a = px[i + step - 1]
        for c in (px[i:i + 1] * 3 if ctype == 4 else px[i:i + 3]):
            out.append((c * a + 255 * (255 - a)) // 255)
    return bytes(out)


def write_png(path, w, h, rgb):
    """Write flat RGB bytes as a PNG (filter 0, zlib)."""
    raw = b"".join(b"\0" + rgb[y * w * 3:(y + 1) * w * 3] for y in range(h))
    chunk = lambda k, b: struct.pack(">I", len(b)) + k + b + struct.pack(">I", zlib.crc32(k + b))
    pathlib.Path(path).write_bytes(b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
                                   + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b""))


def normalize(src, dst, crop_top, crop_h, w, h):
    """sips: crop to the page content (device pixels), then resample to w x h (CSS px, 1x)."""
    tmp = str(dst) + ".crop.png"
    pw = int(subprocess.run(["sips", "-g", "pixelWidth", str(src)], capture_output=True, text=True).stdout.split()[-1])
    subprocess.run(["sips", "--cropOffset", str(crop_top), "0", "-c", str(crop_h), str(pw), str(src), "--out", tmp], check=True, capture_output=True)
    subprocess.run(["sips", "-z", str(h), str(w), tmp, "--out", str(dst)], check=True, capture_output=True)
    os.remove(tmp)
    return pw / w   # device scale


# ---------- metric ----------

def shrink(w, h, rgb, k):
    """Box-average RGB down by k: returns (w', h', list of (r, g, b) floats)."""
    W, H, out = w // k, h // k, []
    for Y in range(H):
        for X in range(W):
            s = [0, 0, 0]
            for y in range(Y * k, Y * k + k):
                o = (y * w + X * k) * 3
                for x in range(k):
                    s[0] += rgb[o]; s[1] += rgb[o + 1]; s[2] += rgb[o + 2]; o += 3
            out.append((s[0] / k / k, s[1] / k / k, s[2] / k / k))
    return W, H, out


def similarity(a, b, W, H):
    """{mad, ssim, score}: per-pixel mean absolute RGB difference (0-255), mean block SSIM on luminance, and the combined 0-100 score."""
    mad = sum(abs(p[i] - q[i]) for p, q in zip(a, b) for i in range(3)) / (3 * len(a))
    la = [0.299 * r + 0.587 * g + 0.114 * bl for r, g, bl in a]
    lb = [0.299 * r + 0.587 * g + 0.114 * bl for r, g, bl in b]
    ss = []
    for by in range(0, H - BLOCK + 1, BLOCK):
        for bx in range(0, W - BLOCK + 1, BLOCK):
            idx = [y * W + x for y in range(by, by + BLOCK) for x in range(bx, bx + BLOCK)]
            xa, xb = [la[i] for i in idx], [lb[i] for i in idx]
            ma, mb = sum(xa) / len(idx), sum(xb) / len(idx)
            va = sum((v - ma) ** 2 for v in xa) / len(idx)
            vb = sum((v - mb) ** 2 for v in xb) / len(idx)
            cov = sum((p - ma) * (q - mb) for p, q in zip(xa, xb)) / len(idx)
            ss.append(max(0.0, ((2 * ma * mb + C1) * (2 * cov + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2))))
    ssim = sum(ss) / len(ss)
    return {"mad": round(mad, 2), "ssim": round(ssim, 4), "score": round(100 * ssim * (1 - mad / 255), 1)}


def side_by_side(path, w, h, left, right):
    """Mars on the left, Oya on the right, a 16 px grey gutter between; a missing side is solid grey."""
    gap, grey = 16, bytes([128, 128, 128])
    left = left or grey * (w * h)
    rows = [left[y * w * 3:(y + 1) * w * 3] + grey * gap + right[y * w * 3:(y + 1) * w * 3] for y in range(h)]
    write_png(path, 2 * w + gap, h, b"".join(rows))


# ---------- browsers ----------

class Mars(bench.Mars):
    """Bench's Mars driver plus light appearance, viewport sizing and a capture that returns the PNG path."""

    def setup(self):
        self.startup()
        e = {"control_epoch": self.epoch, "tab_id": "tab-1"}
        self.call("window.appearance", {"appearance": "light", **e})
        self.call("window.resize", {"width": WIDTH, "height": HEIGHT + MARS_CHROME_TOP + MARS_CHROME_BOTTOM, **e})
        time.sleep(1)
        vp = self.call("window.inspect", {})["result"]["page"]["viewport"]
        return int(vp["width"]), int(vp["height"])

    def capture(self, url):
        """(png path, window height in points, final url) or raises with the refusal as (code, message)."""
        reply = self.call("page.navigate", {"tab_id": "tab-1", "url": url, "control_epoch": self.epoch})
        if "error" in reply:
            raise Refused(reply["error"]["code"], reply["error"]["message"])
        time.sleep(SETTLE)
        for _ in range(10):
            p = self.call("window.inspect", {})["result"]["page"]
            shot = self.call("page.screenshot", {"tab_id": "tab-1", "page_id": p["page_id"], "expected_revision": p["revision"],
                                                 "layout_generation": p["layout_generation"]})
            if "result" in shot:
                return shot["result"]["path"], shot["result"]["height"], p.get("url", url)
            time.sleep(0.3)
        raise Refused(shot["error"]["code"], "screenshot: " + shot["error"]["message"])


class Refused(Exception):
    def __init__(self, code, message):
        super().__init__(message)
        self.code, self.message = code, message


class Oya(bench.Oya):
    """Bench's Oya driver with the page viewport pinned to Mars's and light colour scheme."""

    def setup(self, w, h):
        self.startup()
        self.ws.call("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 0, "mobile": False}, self.session)
        self.ws.call("Emulation.setEmulatedMedia", {"features": [{"name": "prefers-color-scheme", "value": "light"}]}, self.session)

    def capture(self, url, dst):
        """Write the viewport PNG to dst; returns a load note (None when the load event fired)."""
        note = None
        self.ws.events.clear()
        result = self.ws.call("Page.navigate", {"url": url}, self.session)
        if result.get("errorText"):
            raise Refused("navigation", result["errorText"])
        try:
            self.ws.wait_event("Page.loadEventFired", self.session)
        except RuntimeError:
            note = "no load event within 30 s; captured as is"
        time.sleep(SETTLE)
        data = self.ws.call("Page.captureScreenshot", {"format": "png"}, self.session)["data"]
        pathlib.Path(dst).write_bytes(base64.b64decode(data))
        return note


# ---------- run ----------

def main():
    if not MARS_BIN.exists():
        sys.exit(f"Missing {MARS_BIN}. Build it (see README.md) or set MARS_BIN.")
    app = next((a for a in bench.OYA_APPS if a.exists()), None)
    if not app:
        sys.exit("No Oya Browser.app under /Applications or ~/Applications.")
    bench.MARS_BIN = MARS_BIN
    out, pairs = HERE / "out", HERE / "out/pairs"
    shutil.rmtree(out, ignore_errors=True)
    pairs.mkdir(parents=True)
    work = pathlib.Path(tempfile.mkdtemp(prefix="mars-visual-"))
    fixture = bench.serve_fixtures()
    rows = {}
    mars = Mars()
    try:
        w, h = mars.setup()
        pages = [(u, u, u) for u in ONLY] if ONLY else [("fixture " + p, mars.origin + p, fixture + p) for p in FIXTURES] + [(u, u, u) for u in SITES]
        print(f"Mars {MARS_BIN}\nOya  {app}\nViewport {w}x{h} CSS px (requested {WIDTH}x{HEIGHT}), light appearance", flush=True)
        for i, (label, murl, _) in enumerate(pages):
            row = rows[label] = {"page": label, "mars": "ok"}
            try:
                path, win_h, row["mars_url"] = mars.capture(murl)
                pw = int(subprocess.run(["sips", "-g", "pixelHeight", path], capture_output=True, text=True).stdout.split()[-1])
                s = pw / win_h
                row["mars_scale"] = normalize(path, work / f"{i}-mars.png", round(MARS_CHROME_TOP * s), round(h * s), w, h)
            except Refused as e:
                row.update(mars="refused", code=e.code, reason=e.message)
            except RuntimeError as e:           # Mars exited: record it and start a fresh window
                row.update(mars="crashed", code="crash", reason=str(e))
                bench.kill_tree(mars.proc)
                mars = Mars()
                mars.setup()
            print(f"  mars {label[:60]:60} {row['mars']} {row.get('reason', '')[:70]}", flush=True)
    finally:
        mars.close()
    oya = Oya(app, fixture)
    try:
        oya.setup(w, h)
        for i, (label, _, ourl) in enumerate(pages):
            row = rows[label]
            raw = work / f"{i}-oya-raw.png"
            try:
                note = oya.capture(ourl, raw)
                if note:
                    row["oya_note"] = note
                pw = int(subprocess.run(["sips", "-g", "pixelHeight", str(raw)], capture_output=True, text=True).stdout.split()[-1])
                row["oya_scale"] = normalize(raw, work / f"{i}-oya.png", 0, pw, w, h)
                row["oya"] = "ok"
            except Exception as e:
                row.update(oya="failed", oya_reason=str(e)[:200])
            print(f"  oya  {label[:60]:60} {row['oya']} {row.get('oya_reason', '')[:70]}", flush=True)
    finally:
        oya.close()
    for i, (label, _, _) in enumerate(pages):
        score_row(rows[label], work, i, pairs, w, h)
    finish(list(rows.values()), w, h, out)
    shutil.rmtree(work, ignore_errors=True)


def score_row(row, work, i, pairs, w, h):
    """Fill similarity fields and write the side-by-side pair."""
    name = f"{i:02d}-" + "".join(c if c.isalnum() else "-" for c in row["page"].split("//")[-1])[:60].strip("-") + ".png"
    if row["oya"] != "ok":
        row["similarity"] = None
        return
    _, _, orgb = read_png(work / f"{i}-oya.png")
    mrgb = read_png(work / f"{i}-mars.png")[2] if row["mars"] == "ok" else None
    side_by_side(pairs / name, w, h, mrgb, orgb)
    row["pair"] = f"out/pairs/{name}"
    if mrgb is None:
        row.update(similarity=0.0, mad=None, ssim=None)
        return
    W, H, a = shrink(w, h, mrgb, GRID)
    b = shrink(w, h, orgb, GRID)[2]
    m = similarity(a, b, W, H)
    row.update(similarity=m["score"], mad=m["mad"], ssim=m["ssim"])


def finish(rows, w, h, out):
    scored = [r for r in rows if r["similarity"] is not None]
    loaded = [r for r in scored if r["mars"] == "ok"]
    mean = lambda rs: round(sum(r["similarity"] for r in rs) / len(rs), 1) if rs else None
    lines = ["| Page | Mars | Similarity | MAD | SSIM |", "|---|---|---|---|---|"]
    for r in rows:
        status = r["mars"] if r["mars"] == "ok" else f"{r['mars']}: {r.get('code')}"
        sim = "n/a (Oya failed)" if r["similarity"] is None else f"{r['similarity']:.1f}"
        lines.append(f"| {r['page']} | {status} | {sim} | {r.get('mad') if r.get('mad') is not None else ''} | {r.get('ssim') if r.get('ssim') is not None else ''} |")
    lines += ["", f"Visual parity, all {len(scored)} scored pages: {mean(scored)}",
              f"Visual parity, the {len(loaded)} pages Mars loads: {mean(loaded)}"]
    table = "\n".join(lines)
    (out / "results.json").write_text(json.dumps({"when": time.strftime("%Y-%m-%d %H:%M:%S"), "mars_bin": str(MARS_BIN),
                                                   "viewport": [w, h], "requested_viewport": [WIDTH, HEIGHT],
                                                   "parity_all": mean(scored), "parity_loaded": mean(loaded),
                                                   "pages": rows, "table": table}, indent=2) + "\n")
    print("\n" + table)


def selftest():
    """The metric's anchors: identical images score 100, an inverted image scores near 0, PNG round-trips."""
    w, h = 64, 48
    img = bytes((x * 4 + y) & 255 for y in range(h) for x in range(w) for _ in range(3))
    inv = bytes(255 - v for v in img)
    W, H, a = shrink(w, h, img, GRID)
    assert similarity(a, a, W, H)["score"] == 100.0
    assert similarity(a, shrink(w, h, inv, GRID)[2], W, H)["score"] < 20
    p = tempfile.mktemp(suffix=".png")
    write_png(p, w, h, img)
    assert read_png(p) == (w, h, img)
    os.remove(p)
    print("selftest ok")


if __name__ == "__main__":
    selftest() if "--selftest" in sys.argv else main()
