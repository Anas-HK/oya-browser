# Mars visual parity

Loads every page in Mars and in Oya Browser (Electron) at one viewport, captures the page content
area only (no toolbar, tabs or status bar), and scores how alike the two look.

```sh
cd mars && CARGO_TARGET_DIR=$PWD/target/ws-visual cargo build --offline --release --bin mars
cp target/ws-visual/release/mars /tmp/mars-visual-bin      # the tree moves under you; run a copy
cd ../qa/mars-visual
MARS_BIN=/tmp/mars-visual-bin python3 visual.py            # about 4 minutes, needs the network
python3 visual.py --selftest                               # metric and PNG codec anchors
```

`MARS_BIN` defaults to `mars/target/ws-visual/release/mars`. `OYA_PORT` (default 9566) is the
CDP front-door port of the scratch Oya.

## What it does

- **Pages.** The six fixture pages the Mars desktop serves from its owned demo origin (`/`,
  `/second`, `/forms`, `/reading/styled`, `/reading/long`, `/compat/choose-option`), plus every
  URL in `qa/mars-compat/sites.txt`. Oya gets the same fixture bytes from a local server (the same
  table as `qa/mars-bench`). `fixtures/hello.html` is the headless demo only and
  `fixtures/reading/example.html` is not routed by the desktop, and Mars refuses loopback origins
  other than its own, so those two are not compared.
- **Mars.** One visible `mars desktop --agent --agent-control --capture-dir` window over NDJSON:
  `window.appearance` light, `window.resize` to 1100 wide, then per page `page.navigate`, 1.5 s
  settle, `page.screenshot`. The screenshot is the whole window content view, so the harness crops
  86 pt of toolbar and tab row from the top and keeps exactly the reported viewport height.
- **Oya.** Launched with a scratch `OYA_USER_DATA_DIR`, a random `OYA_NATIVE_CDP_TOKEN` and its
  own CDP front door, driven over a raw WebSocket (the drivers are imported from
  `qa/mars-bench/bench.py`). `Emulation.setDeviceMetricsOverride` pins the page viewport to the
  Mars viewport, `Emulation.setEmulatedMedia` forces `prefers-color-scheme: light`; per page
  `Page.navigate`, wait for the load event (capture anyway after 30 s), 1.5 s settle,
  `Page.captureScreenshot` of the viewport. The person's real Oya profile is never used.
- **Viewport.** 1100x760 CSS px is requested. Mars clamps its window to the screen, so on a
  smaller display the viewport is shorter (1100x724 on the run below); both browsers use whatever
  Mars reports, recorded as `viewport` in `results.json`. Device scale is recorded per page
  (`mars_scale`, `oya_scale`; 2.0 on a Retina display). Both captures are resampled with `sips` to
  1x CSS pixels before scoring.

## The metric

Both 1x images are box-averaged down 4x (275 px wide), then:

- **MAD**: mean absolute difference over R, G and B, 0 to 255.
- **SSIM**: the standard SSIM formula (C1 = (0.01*255)^2, C2 = (0.03*255)^2) on luminance
  (0.299R + 0.587G + 0.114B), over non-overlapping 8x8 blocks of that grid (32x32 CSS px each),
  each block clipped at 0, averaged.
- **Similarity** = 100 x SSIM x (1 - MAD/255). Identical images score 100, an inverted image
  scores about 0 (`--selftest` checks both). SSIM catches layout and typography shifts; the MAD
  factor catches colour and fill differences SSIM forgives. Two blank white pages score 100, so
  read the score next to the pair image.

A page Mars refuses scores 0, with its error `code` and `reason` recorded. A page Oya fails to
capture is left out of both means and marked `n/a`.

## Output

- `out/results.json`: per page Mars status, refusal code and reason, final URL, scales,
  `similarity`, `mad`, `ssim`, the pair path; plus `parity_all` (mean over every scored page,
  refusals as 0) and `parity_loaded` (mean over pages Mars loads).
- `out/pairs/NN-page.png`: Mars on the left, Oya on the right, 16 px grey gutter, both at 1x. A
  refused page has a solid grey left half.
- The same table printed to stdout.

## Run of 2026-10-23

Viewport 1100x724 CSS px, device scale 2.0 in both, light appearance.

| Page | Mars | Similarity |
|---|---|---|
| fixture / | ok | 71.3 |
| fixture /second | ok | 85.6 |
| fixture /forms | ok | 70.5 |
| fixture /reading/styled | ok | 86.0 |
| fixture /reading/long | ok | 16.8 |
| fixture /compat/choose-option | ok | 88.8 |
| https://example.com/ | ok | 72.3 |
| https://httpbin.org/html | ok | 17.6 |
| https://info.cern.ch/hypertext/WWW/TheProject.html | ok | 55.9 |
| 27 other sites.txt URLs | refused | 0 |

Visual parity: **15.7** over all 36 pages, **62.8** over the 9 pages Mars loads.
