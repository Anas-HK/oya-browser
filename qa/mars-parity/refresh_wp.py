"""Refresh the web-platform matrix from the reviewed Mars source snapshot."""
import collections
import json
import pathlib
import re

HERE = pathlib.Path(__file__).resolve().parent
EVIDENCE = {
    "WP-01": ("Partial", "mars/crates/v9/src/v9/syntax/; mars/crates/v9/src/v9/vm/", "V9 now parses and executes the listed core syntax, but full ECMAScript and V8 compatibility are not established."),
    "WP-02": ("Partial", "mars/crates/v9/src/v9/builtins/mod.rs; mars/crates/v9/src/v9/platform/install.rs", "JSON, Math, Date, Promise, collections and many prototypes exist; the complete browser built-in surface remains unfinished."),
    "WP-03": ("Partial", "mars/crates/v9/src/v9/platform/timers.rs; mars/src/runtime/scripting.rs", "Page timers, animation frames and microtasks run through a retained page VM; full browser task scheduling remains unfinished."),
    "WP-04": ("Partial", "mars/crates/v9/src/v9/platform/dom.rs; mars/crates/v9/src/v9/platform/components/", "The DOM supports mutation and observers, but the full Blink DOM surface is not covered."),
    "WP-05": ("Partial", "mars/crates/v9/src/v9/platform/events.rs; mars/src/runtime/interaction.rs", "Event dispatch and listeners now cover more than click; parity across all input, focus, pointer and lifecycle events remains unfinished."),
    "WP-06": ("Partial", "mars/crates/v9/src/v9/platform/net.rs; mars/src/runtime/resources.rs", "Page fetch and XMLHttpRequest use governed CORS and credentials; streaming and full Fetch behavior remain unfinished."),
    "WP-07": ("Partial", "mars/crates/relay/src/network/cors.rs; mars/src/runtime/integrity.rs", "CORS, preflight and SRI are implemented; complete CSP, referrer and mixed-content policy parity remains unfinished."),
    "WP-08": ("Partial", "mars/crates/relay/src/network/cookies.rs; mars/crates/v9/src/v9/platform/window.rs", "Domain cookies and document.cookie now work; partitioning and full browser cookie policy remain unfinished."),
    "WP-09": ("Partial", "mars/crates/v9/src/v9/platform/window.rs; mars/src/runtime/scripting.rs", "Local and session storage persist; full Storage API and event parity remain unfinished."),
    "WP-10": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "No browser IndexedDB or Cache Storage binding is installed."),
    "WP-11": ("Missing", "mars/crates/v9/src/v9/platform/install.rs; mars/crates/v9/src/v9/worker_runtime/", "Worker runtime code serves conformance, but page Worker, SharedWorker and Service Worker APIs are absent."),
    "WP-12": ("Missing", "mars/crates/v9/src/v9/platform/install.rs; mars/crates/relay/src/network/web/", "No page WebSocket or EventSource binding or long-lived transport is installed."),
    "WP-13": ("Partial", "mars/crates/v9/src/v9/modules/mod.rs; mars/src/runtime/modules.rs", "Module scripts, import maps and dynamic imports load; complete module semantics and web compatibility remain unfinished."),
    "WP-14": ("Partial", "mars/crates/v9/src/v9/platform/window.rs; mars/src/runtime/navigation.rs", "pushState, replaceState, hash changes and same-document entries exist; complete traversal event parity remains unfinished."),
    "WP-15": ("Partial", "mars/crates/v9/src/v9/platform/url_bindings.rs; mars/crates/v9/src/v9/platform/encoding.rs", "URL, URLSearchParams, TextEncoder/Decoder, atob/btoa and structuredClone exist; utility API parity remains unfinished."),
    "WP-16": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "Canvas elements and Path2D shapes exist, but no page Canvas 2D drawing context is installed."),
    "WP-17": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "No WebGL or WebGPU context is installed."),
    "WP-18": ("Partial", "mars/crates/v9/src/v9/platform/install.rs; mars/crates/eye/src/document/parser.rs", "Video and audio elements exist, but playback, MSE, EME and autoplay policy are absent."),
    "WP-19": ("Partial", "mars/crates/v9/src/v9/platform/frames.rs; mars/crates/eye/src/document/render/frame.rs", "A bounded frame document path exists; full cross-origin, sandbox and messaging parity is unfinished."),
    "WP-20": ("Partial", "mars/crates/eye/src/document/forms.rs; mars/crates/v9/src/v9/platform/net/body.rs", "GET and POST form behavior exists, including multipart script bodies; file input and complete constraint validation are absent."),
    "WP-21": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "No complete page permission, clipboard, notification, geolocation or fullscreen API is installed."),
    "WP-22": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "No page WebRTC or media-capture API is installed."),
    "WP-23": ("Missing", "mars/crates/v9/src/v9/platform/install.rs", "No page WebAuthn credentials API is installed."),
    "WP-24": ("Done", "mars/crates/core/src/charset.rs; mars/crates/relay/src/network/mime.rs", "-"),
    "WP-25": ("Partial", "mars/crates/relay/src/network/web/h2/mod.rs; mars/crates/relay/src/network/web/transport.rs", "HTTP/2 multiplexing and ALPN are implemented; HTTP/3 is absent."),
    "WP-26": ("Done", "mars/crates/relay/src/network/web/cache.rs; mars/crates/relay/src/network/web/pool.rs", "-"),
    "WP-27": ("Partial", "mars/crates/eye/src/document/parser.rs:981", "Other http-equiv pragmas no longer refuse the page; refresh is diagnosed but not followed, and CSP is incomplete."),
}


def main():
    """Keep JSON and the Markdown matrix synchronized for all WP rows."""
    path = HERE / "parity.json"
    data = json.loads(path.read_text())
    for row in data["rows"]:
        if row["id"] in EVIDENCE:
            row["mars_status"], row["mars_ref"], row["gap"] = EVIDENCE[row["id"]]
    data["generated"] = "2026-10-28"
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n")
    markdown = HERE / "PARITY.md"
    text = markdown.read_text()
    rows = {row["id"]: row for row in data["rows"]}
    for row_id, row in rows.items():
        if row_id not in EVIDENCE:
            continue
        dependencies = ", ".join(row["depends_on"]) or "-"
        fields = [row_id, row["feature"] + (f" **(hub, blocks {row['blocks']})**" if row["hub"] else ""), row["mars_status"], row["gap"], row["size"], row["lands_in"], dependencies, f"`{row['oya_ref']}`", f"`{row['mars_ref']}`"]
        replacement = "| " + " | ".join(fields) + " |"
        text = re.sub(rf"^\| {row_id} \|.*$", lambda _: replacement, text, flags=re.M)
    counts = collections.Counter((row["area"], row["mars_status"]) for row in data["rows"])
    for area in ["web platform", "rendering", "core browsing", "shell UI", "agent", "account/cloud", "platform"]:
        values = [counts[area, status] for status in ["Done", "Partial", "Missing", "Not applicable"]]
        text = re.sub(rf"^\| {re.escape(area)} \|.*$", f"| {area} | {' | '.join(map(str, values))} | {sum(values)} |", text, flags=re.M)
    totals = [sum(counts[area, status] for area in {row["area"] for row in data["rows"]}) for status in ["Done", "Partial", "Missing", "Not applicable"]]
    text = re.sub(r"^\| \*\*all\*\* \|.*$", f"| **all** | {' | '.join(f'**{value}**' for value in totals)} | **{sum(totals)}** |", text, flags=re.M)
    text = re.sub(r"Inventory method: read from code and docs on [^,]+", "Inventory method: WP rows checked against current Mars source on 2026-10-28", text)
    markdown.write_text(text)


if __name__ == "__main__":
    main()
