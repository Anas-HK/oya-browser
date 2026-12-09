"""Join native CSS diagnostics with same-run visual scores for the A1 report."""
import hashlib
import json
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SITES = [line.strip() for line in (ROOT / "qa/mars-compat/sites.txt").read_text().splitlines()
         if line.strip() and not line.startswith("#")]
PATTERNS = (re.compile(r"CSS property (\S+) is not supported"),
            re.compile(r"A CSS value for (\S+) is not supported"))


def main():
    """Write the gap ranking and account for every site, including failures."""
    results = json.loads((HERE / "out/results.json").read_text())
    scores = {page["page"]: page for page in results["pages"]}
    gaps = {}
    outcomes = []
    for index, url in enumerate(SITES, 1):
        path = HERE / f"out/css-inspect/{index:02d}.json"
        data = json.loads(path.read_text())
        reply = data.get("inspection", {})
        diagnostics = reply.get("result", {}).get("diagnostics", [])
        score = scores.get(url, {})
        number = score.get("similarity")
        if number is None:
            number = "n/a (Oya capture failed)" if score.get("oya") != "ok" else "n/a"
        status = "inspected" if "result" in reply else data.get("navigation", {}).get("error", {}).get("message", data.get("error", "inspection unavailable"))
        outcomes.append(f"| {index} | {url} | {status} | {number} | [raw]({path.relative_to(HERE)}) |")
        for kind, pattern in enumerate(PATTERNS):
            for name in set(match.group(1) for diagnostic in diagnostics if (match := pattern.search(diagnostic))):
                gaps.setdefault((name, kind), []).append((url, number, index))
    rows = []
    for (name, kind), sites in sorted(gaps.items(), key=lambda item: (-len(item[1]), item[0])):
        affected = ", ".join(f"{url} ({score})" for url, score, _ in sites)
        raw = ", ".join(f"[{index}](out/css-inspect/{index:02d}.json)" for _, _, index in sites)
        rows.append(f"| {name} ({'property' if kind == 0 else 'value'}) | {len(sites)} | unavailable from diagnostics | {affected} | {raw} |")
    binary = pathlib.Path(results["mars_bin"])
    digest = hashlib.sha256(binary.read_bytes()).hexdigest()
    lines = ["# CSS gaps on public sites", "", f"Visual run: {results['when']}. Mars binary: `{results['mars_bin']}` (SHA-256 `{digest}`).",
             "Inspection run: 2026-10-28, using the same packaged Mars binary; live page content can differ between passes.",
             "Commands: `MARS_BIN=mars/dist/Mars.app/Contents/MacOS/mars python3 qa/mars-visual/visual.py`, then `python3 qa/mars-visual/capture_css.py`, then `python3 qa/mars-visual/report_css.py`.",
             "Values are unavailable because native diagnostics omit declaration values. A refused or failed page provides no evidence of CSS support. Scores reflect whole-page similarity, not CSS impact alone.",
             "", "| Property | Sites | Example value | Affected sites and parity scores | Raw diagnostics |",
             "|---|---:|---|---|---|", *rows, "", "## Site outcomes", "",
             "| # | Site | Inspection | Parity score | Raw result |", "|---:|---|---|---:|---|", *outcomes, ""]
    (HERE / "css-gaps.md").write_text("\n".join(lines))
    print(f"{len(SITES)} sites; {len(rows)} gap rows")


if __name__ == "__main__":
    main()
