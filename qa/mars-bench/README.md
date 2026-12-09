# mars-bench

Measures Mars against the Oya desktop app (Electron) on the targets in `mars/ARCHITECTURE.md`,
"Performance and footprint targets", and reports Electron/Mars ratios. A ratio of 10x or more
on a row means Mars meets the target for that row.

## Run

```sh
cd mars && CARGO_TARGET_DIR=target/ws-bench cargo build --release --offline --bin mars
python3 -I qa/mars-bench/bench.py
```

Both browsers open visible windows. The bench writes `results.json` here and prints the table.

## Per-phase profile

`python3 -I qa/mars-bench/profile.py [url ...]` navigates Mars with `MARS_PERF` set and prints,
per visit, the coordinator's phases (main fetch, parse, batched prefetch, styles, images,
scripts and each V9 step, layout, the navigate reply and the wait for a painted capture) and
every engine call's count, time, encode and decode time and bytes sent. `VISITS` sets visits per
page (default 2). To split one call's cost between JSON and engine work, run Mars with
`MARS_PERF_DUMP=<folder>`, then
`MARS_REPLAY=<folder> cargo test --release --test perf_replay -- --nocapture` in `mars/`.

## What it measures

- **Cold startup to first render**: process spawn until a page is painted and a native capture
  of it succeeds. Mars starts on its owned demo site (`--url demo`); Oya starts with a fresh,
  empty profile and opens the same bytes (`mars/fixtures/`) from a local server. 3 launches, p50.
- **Navigation to render**: navigate, wait for the page, capture a PNG. Mars: `page.navigate`,
  then `window.inspect` until the new page is shown, then `page.screenshot`. Oya: `Page.navigate`,
  `Page.loadEventFired`, `Page.captureScreenshot` over Oya's own native CDP front door (raw
  WebSocket, no Playwright or Chrome). Pages: the loopback fixtures plus every public site that
  passed in `qa/mars-compat/results.json`. Each page is visited 4 times: the first is cold, the
  rest give a warm p50. Ratios use only pages both browsers completed.
- **Memory**: whole process tree (main plus every descendant). Peak is sampled summed RSS every
  100 ms over the run, and the summed `phys_footprint_peak` from `footprint`. Steady is after 5 s
  idle: mean summed RSS and summed `phys_footprint`.
- **Installed size**: bytes of the Mars binary vs the `Oya Browser.app` bundle, plus the
  sum of per-file gzip -6 sizes as a download-size proxy.

## Caveats

- Mars renders a much smaller feature set than Chromium, so equal outcome means "the page
  loaded and painted", not pixel parity. Pages Mars refuses are excluded from the ratios.
- Oya's Electron runs its shell, persona and shield layers on top of the page; that is the
  product being compared, so it counts.
- Network time dominates public sites; the fixture rows isolate engine cost. Warm public-site
  visits favour Oya, which has an HTTP cache; Mars refetches every visit.
- "Cold" means a new process and an empty profile, not a cold OS disk cache.
- The Oya instance uses its own scratch profile and front-door port 9555, so an already-running
  Oya with the person's profile is not touched.
