# Mars parity with Oya Browser

The work list for making Mars (the Rust browser in `mars/`) match every feature of Oya Browser
(the Electron app in `browser/` and what it exposes through `server/`), then beat it by 10x for
people and for agents. Every row cites the Oya source that defines the feature and the Mars source
that implements it, or the evidence that it is absent.

- Machine-readable rows: [`parity.json`](parity.json). Fields: `id, area, feature, oya_ref,
  mars_status, mars_ref, gap, size, lands_in, depends_on`, plus `impact` (1 to 5, user impact),
  `hub` (a prerequisite for many rows) and `blocks` (how many rows depend on it, transitively).
- Status: **Done** (works at Oya's level for what exists), **Partial** (the gap column says what is
  missing), **Missing**, **Not applicable** (with the reason).
- Size: S (days), M (one to three weeks), L (one to two months), XL (a quarter or more, one team).
- Inventory method: WP rows were checked against the Mars source paths cited in each row on
  2026-10-28; no browser parity run was performed for this status refresh. Other areas retain the
  original 2026-10-23 source inventory.

## Where Mars stands

| Area | Done | Partial | Missing | Not applicable | Total |
|:---|---:|---:|---:|---:|---:|
| web platform | 5 | 13 | 9 | 0 | 27 |
| rendering | 2 | 12 | 4 | 1 | 19 |
| core browsing | 4 | 5 | 20 | 0 | 29 |
| shell UI | 2 | 1 | 15 | 0 | 18 |
| agent | 7 | 7 | 16 | 0 | 30 |
| account/cloud | 0 | 0 | 11 | 0 | 11 |
| platform | 1 | 1 | 8 | 0 | 10 |
| **all** | **21** | **39** | **83** | **1** | **144** |

The WP rows below were checked against Mars source on 2026-10-28. Mars now has retained script
state, timers, module loading, DOM events and mutation, script fetch/XHR, domain cookies, legacy
encoding, and HTTP/2. These paths remain partial where the row names a broader browser API. The
other areas and the priority ranking below retain the 2026-10-23 inventory and need their own
refresh; their historical claims should not be read as the current WP implementation status.

Two documentation findings: `mars/README.md`'s bounds table is stale against
`crates/core/src/constants.rs` (scripts are now 2 MiB each and 64 per page, CSS rules 8,192), and the
README still says unsupported layout "fails explicitly" where the code now degrades
(`render/degrade.rs`, `page.degraded`). The Oya invariant "egress host matcher is byte-identical"
cannot hold for a Rust port; AG-25 proposes a shared test-vector file instead.

## Top 15 gaps by user impact

Ranked by what a person or agent hits first on real sites, then by how many rows each unblocks.

| # | Row | Why it matters | Size | Unblocks |
|---:|:---|:---|:---|---:|
| 1 | WP-01 Full ECMAScript language | Every real bundle uses classes, try/catch, templates, regex, destructuring, async | XL | 50 |
| 2 | WP-02 Standard built-ins (JSON, Math, Date, Promise, Map/Set, prototypes) | Only 16 intrinsics exist | XL | 26 |
| 3 | WP-03 Event loop, timers, microtasks, persistent page VM | Nothing can happen after load; SPAs, waits and animations depend on it | XL | 23 |
| 4 | WP-04 Full DOM API | Scripts cannot build or change the page | XL | 15 |
| 5 | WP-05 DOM events (input, keydown, submit, focus, bubbling) | Form validation, React handlers, keyboard UIs never run | L | 9 |
| 6 | RN-19 + WP-27 SVG path commands and `http-equiv` refusals | 13 of 30 scoreboard sites fail on these two alone | S + S | 0 |
| 7 | RN-01 Real-web size limits (8,192 nodes, depth 32, 256 JS objects, 2 KiB URLs, 64 cookies) | Typical pages and apps exceed the caps | L | 7 |
| 8 | RN-04 Floats and height properties | Most real layouts depend on both; wrapped flex columns fail on go.dev | L | 4 |
| 9 | WP-08 Domain cookies and a realistic jar | Sign-in fails on most multi-host sites | M | 2 |
| 10 | WP-06 fetch() and XMLHttpRequest | No dynamic content, no API-driven pages | L | 2 |
| 11 | WP-19 iframes | Embedded sign-in, payments, captchas | XL | 0 |
| 12 | AG-24 + WP-25 Chrome-like TLS ClientHello and HTTP/2 | rustls over HTTP/1.1 is classified as a bot by Cloudflare/Akamai; Oya's stealth promise | XL + L | 1 |
| 13 | AC-01 Control socket to the Oya server | Without it Mars is invisible to the SDK, pool MCP, dashboard, playbooks and routines | L | 24 |
| 14 | AG-01 + AG-10 Attachable MCP and agent-owned tabs | An agent cannot join the person's running browser or open its own tab | M + S | 3 |
| 15 | CB-02 + CB-13 Address bar (scheme inference, search) and page text selection/copy | Typing `example.com` fails; text cannot be copied | S + M | 1 |

Ship gates outside the top 15 that must not be forgotten: PL-01 (no app bundle, signing or
notarization), PL-09 (services are not OS-sandboxed while Oya's renderers are), CB-23 (one engine
failure takes down every tab).

## Prerequisite hubs

Rows many others wait on. Start these first; they are on the critical path for everything else.

| Hub | Blocks (transitive) | First consumers |
|:---|---:|:---|
| WP-01 V9 language | 50 | WP-02, WP-03, WP-08, WP-09, WP-13, RN-01, AG-17, AG-19 |
| WP-02 built-ins incl. Promise | 26 | WP-04, WP-06, WP-15, AG-13, WP-23 |
| AC-01 server link | 24 | AC-02..AC-11, AG-22, AG-25, UI-02, UI-05, UI-07 |
| WP-03 event loop | 23 | WP-05, WP-06, WP-11, WP-12, RN-11, RN-15, CB-16, AG-05 |
| WP-04 DOM | 15 | WP-05, WP-16, WP-18, WP-19, CB-14 |
| WP-05 events | 9 | WP-14, WP-20, AG-07, AG-08 |
| RN-01 limits | 7 | RN-04, RN-12, CB-22 |
| CB-07 history store | 7 | CB-02, CB-08, CB-24, AG-15 |

## 10x better: where Mars leads, and the targets

Evidence first, then a measurable target and the change that gets there. Benchmarks come from
`qa/mars-bench/results.json` (2026-10-23, same machine, release builds, nine pages both products
render) unless noted. A target counts only when both browsers complete the same workload with
equivalent results (`mars/ARCHITECTURE.md` comparison rules).

| Area | Mars today vs Oya | 10x target | Change that gets there |
|:---|:---|:---|:---|
| Cold start to first render | 231 ms vs 531 ms (2.3x) | at most 53 ms | Paint the shell before engines are ready; spawn the three services in parallel and lazily; read the three Keychain items on a background thread after first paint (`src/desktop/window.rs`, `src/runtime/supervisor.rs`). |
| Steady memory | 91 MB vs 527 MB phys_footprint (5.8x); 139 MB vs 724 MB RSS (5.2x) | at most 53 MB with one tab; at most 100 MB with five real tabs (Oya: 0.8 to 1.1 GB per browsing browser) | Keep the budgets as engines grow: memory accounting instead of fixed caps (RN-01), shared immutable style/font caches across tabs, drop retained VM snapshots once WP-03 keeps the VM resident. |
| Installed size | 6.8 MB vs 555 MB (81x); 3.0 MB vs 234 MB compressed (79x) | Already 10x. Budget: stay under 55 MB through media, fonts and GPU | Use OS frameworks (AVFoundation, ImageIO, CoreText, PDFKit, AuthenticationServices) instead of bundling codecs and engines. |
| Navigation to render | **slower**: warm sum over nine pages 2,285 ms vs 702 ms (0.3x); `/forms` 264 ms vs 52 ms | at most 70 ms warm sum (10x faster than Oya) | Profile first. Suspects in the code: JSON framing of whole documents across three private pipes (`FRAME_BYTES` 48 MiB, serde_json), V9 state snapshot serialized per request (`VM_STATE_BYTES`), full restyle and relayout on every change (`src/runtime/presentation.rs`). Move to binary frames or shared memory, keep the VM resident (WP-03), incremental layout (RN-15), parallel subresource fetch, h2 multiplexing (WP-25). |
| Real-site coverage | 16 of 30 sites commit (`qa/mars-compat`) | 30 of 30 commit and 20 of 30 pass a scripted task | RN-19 and WP-27 first (13 sites), then the WP hubs. Extend `qa/mars-compat` to record task success, not just commit. |
| Agent tokens per task | Sign-up form: 2 calls and about 1k to 1.5k response tokens with `page_summary` + `page_act`, vs 11 calls and 30k to 40k with an inspect loop (`mars/docs/agent-tools.md`) | at most one tenth of Oya's tokens and one third of its calls on the `qa/agent-bench` task set, at equal success | Run the same tasks through Oya's `analyze_page` + click loop and Mars's summary + act loop; add AG-02 (text rendering with numbered ids) if models do better on text; report per-task tokens in `qa/mars-bench`. |
| Agent wall time per action | Mars `page_type` commits text atomically; Oya types with human cadence (`browser/src/main/input/constants.ts` TYPE_BASE 8 to 26 ms per key plus word pauses) and waits for loads | at most one tenth of Oya's seconds per form step | Keep atomic commits, but once WP-05 lands dispatch the real input/keydown events in the same transaction so sites see a normal edit. Stealth-sensitive personas can opt into cadence. |
| Agent safety | Mars ahead: exact `control_epoch` + `expected_revision` preconditions, revocation during network I/O, atomic batches with per-step admission (`src/runtime/authority.rs`, `src/runtime/batch.rs`); page reads need no injected script (Oya injects its analyzer into an isolated world) | Zero agent mutations committed on a stale page or after takeover; zero page-visible agent artifacts | Keep the property tests; add a test page that tries to detect agent reads (timing, DOM, globals) and assert nothing changes. |
| Agent reach | Mars behind: stdio MCP per new window, no CDP, no server link | Same tools as Oya plus Mars-only ones, reachable from the running browser, the pool MCP and CDP clients | AG-01, AG-10, AG-11, AG-19, AC-01. |
| Human input latency | Native AppKit controls; the event loop polls worker updates every 16 ms (`mars/ARCHITECTURE.md`) | Keypress to paint at most 8 ms; tab switch at most 16 ms without relayout | Replace the 16 ms poll with a wakeup (pipe or CFRunLoop source); cache each tab's display list so activation does not rerender (today it does, `ARCHITECTURE.md` "Activating a saved page rerenders"). |
| Secrets at rest | Mars ahead: cookies, storage and session in Keychain with recovery markers, no plaintext fallback (`src/profile.rs`) | Keep; extend to history, bookmarks and personas | New repositories follow the same pattern; large stores (IndexedDB) encrypt at rest with a Keychain-held key. |
| Process isolation | Mars behind: separate services but no OS sandbox | Each service sandboxed with less privilege than Chromium's renderer | PL-09: Seatbelt profiles; V9 and document services get no network and no file system. |

## Workstreams

Eight workstreams with disjoint file ownership in `mars/`, so they can run in parallel. Each owns
the listed paths outright; anything else it needs goes through the owner as a small request.

| WS | Name | Owns (in `mars/`) | Rows |
|:---|:---|:---|:---|
| W1 | V9 language | `crates/v9/src/v9/` except the files W2 owns: `lexer*`, `parser/`, `interpreter/` (non-`dom*`), `value/` (except `host.rs`), `graph/`, `registry.rs`, `source.rs`, `literals.rs`, `operator.rs`, `binding.rs`, `errors.rs`; `crates/v9/tests/` | WP-01, WP-02, V9 half of RN-01, AG-17 realm |
| W2 | Web platform host and page lifecycle | `crates/v9/src/v9/dom.rs`, `crates/v9/src/v9/interpreter/dom*.rs`, `crates/v9/src/v9/value/host.rs`; new crate `crates/web/` (timers, events, fetch glue, URL, TextEncoder, Storage, console); `crates/core/` (contracts and constants); `src/runtime/{page,interaction,navigation,resources,lifetime,service,images,integrity,languages}.rs` | WP-03..WP-06, WP-09..WP-11, WP-13..WP-15, WP-19, WP-21, WP-27, CB-14 runtime, CB-16, RN-01 coordination |
| W3 | Eye rendering | `crates/eye/src/document/`, `crates/eye/tests/` | RN-02..RN-15, RN-19, WP-16 paint, WP-20 form model, CB-13 hit model |
| W4 | Relay networking | `crates/relay/` | WP-07 network half, WP-08, WP-12, WP-24, WP-25, AG-24, AG-26, CB-09 streaming, CB-18, AG-25 matcher |
| W5 | Native shell for people | `src/desktop/` except `mcp_io*` and `capture.rs`; new `src/library/` (history, bookmarks, site permissions repositories); `src/main.rs`, `src/lib.rs` (composition root: other workstreams expose constructors, W5 wires them) | CB-02..CB-29 shell work, UI-01..UI-18, CB-28 |
| W6 | Agent surface | `src/mcp/`, `src/desktop/mcp_io*`, `src/desktop/capture.rs`, `src/runtime/{agent,observe,batch,authority}.rs`, `docs/agent-tools.md`; new crate `crates/cdp/` | AG-01..AG-21, AG-27 capture |
| W7 | Oya link, identity and profiles | new crate `crates/link/` (control socket, pairing, cookie and storage sync, personas, routines, server agent tools); new crate `crates/import/`; `src/profile.rs` | AC-01..AC-09, AC-11, AG-22, AG-23, AG-25 rule source, CB-19, UI-13 data |
| W8 | Platform and hardening | new `packaging/`; `crates/eye/src/platform/` (ports); `src/runtime/supervisor.rs` (sandbox, per-service restart) | PL-01..PL-10, CB-23, AC-10 runtime, PL-02/PL-03 ports |

Two setup moves keep ownership disjoint: move the `VM_*` and `JS_*` constants from
`crates/core/src/constants.rs` into `crates/v9` (re-exported from core so names stay stable) so W1
does not edit W2's file, and give `src/runtime/presentation.rs` to W3 (it is Eye's transactional
restyle seam) while W2 keeps navigation.

## Build plan

Phases overlap; inside a phase the workstreams run in parallel. Each phase ends with a measurable
exit on the existing harnesses (`qa/mars-compat`, `qa/mars-bench`, `qa/agent-bench`).

**Phase 0: quick wins (one to two weeks, all workstreams).** RN-19 and WP-27 (13 scoreboard
sites), CB-02 address bar, AG-09 screenshot in MCP, AG-10 agent-owned tabs, AG-01 loopback HTTP
MCP attached to the running app, CB-11 zoom, UI-01 start page, PL-01 app bundle and signing.
Exit: 29 of 30 scoreboard sites commit; Claude Code can attach to a running Mars and open its own tab.

**Phase 1: a real web runtime (critical path, about two quarters).** W1 WP-01 then WP-02;
W2 WP-03 event loop and persistent page VM, then WP-04/WP-05 DOM and events, WP-15 utilities,
WP-06 fetch/XHR with W4's CORS (WP-07), WP-13 modules, WP-14 History API; W3 RN-04 floats and
heights, RN-06 grid, RN-10 scroll containers, RN-12 images via ImageIO, RN-09 web fonts, RN-15
incremental layout; W4 WP-25 HTTP/2, WP-08 domain cookies, WP-24 encodings, AG-24 Chrome-like
ClientHello. RN-01 limits rise as each engine adds memory accounting.
Exit: 20 of 30 scoreboard sites pass a scripted task (search, sign-in form, SPA navigation); warm
navigation at or below Oya's on the nine bench pages.

**Phase 2: an everyday browser (W5 with W3/W4, in parallel with late Phase 1).** CB-07 history,
CB-08 bookmarks, CB-09 downloads, CB-13 selection and copy, CB-12 context menus, CB-04 tab strip
commands, CB-05 windows, CB-06 incognito, CB-14 popups (after WP-04), CB-16 dialogs (after WP-03),
CB-17 uploads, CB-21 PDFs, CB-22 favicons, CB-25 shortcuts, CB-28 accessibility, UI-11 control
shield visuals, CB-23 per-service restart, PL-09 sandbox.
Exit: a person can use Mars for a day of ordinary browsing; the `test:shell`-equivalent native
suite passes.

**Phase 3: agent parity and beyond (W6).** AG-07 pointer, AG-08 keyboard, AG-11 lanes, AG-13
traces, AG-15/AG-16 library and notification tools, AG-02 text rendering, AG-05 network idle,
AG-20 recording, AG-21 playback, AG-19 CDP front door. Exit: the `qa/agent-bench` suite runs on
Mars at Oya's success rate with at most one tenth of the tokens.

**Phase 4: Oya account and cloud (W7, W8).** AC-01 link first, then AC-02 accounts, AC-05
personas with AG-23 deterministic identity, AC-03/AC-04 sync, AG-26/AC-07 proxies, AG-25 egress
rules, AG-22 server tools, CB-19 imports, AC-06 routines, UI-02/UI-05/UI-07/UI-08 panes, AC-09
models, PL-04 updates, PL-05 default browser, PL-03 Linux headless and AC-10 cloud runtime.
Exit: the SDK's `oya.browser.start()` and the pool MCP drive a Mars browser end to end.

**Later:** WP-18 media, WP-16/WP-17 canvas and GPU, WP-22 WebRTC and CB-26 screen share,
WP-11 service workers, PL-02 Windows.

Deliberate non-goals for parity: RN-18 print (Oya has none). Electron-specific workarounds
(`tabs/google-app-load.ts`, `tabs/gmail-popup.ts`, `shell/view-stack.ts`, `app/cdp-passthrough.ts`'s
debugger) need no port: Mars owns the engine, so the behaviour they protect is specified in the
matching rows instead.

## The matrix

### web platform

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| WP-01 | Full ECMAScript language (classes, try/catch/throw, template literals, regex, destructuring, rest/default params, for-of/for-in, spread calls, optional chaining, getters/setters, Symbol, generators, async/await) **(hub, blocks 50)** | Done | Nothing in the listed language remains. test262 runs 43837 pass and 4225 fail, and the failures are mostly Temporal and Intl402 built-ins (WP-02), not syntax. | XL | v9 | - | `V8 via Electron 44 (browser/package.json)` | `mars/crates/v9/src/v9/syntax/, compile/, vm/; tests: crates/v9/tests/test262_runner.rs, language.rs, asyncgen.rs, using_declarations.rs` |
| WP-02 | Standard built-ins (Object/Array/String prototypes, JSON, Math, Date, Number, Map/Set/WeakMap, Promise, Error types, Intl basics, Reflect/Proxy) **(hub, blocks 26)** | Done | Every built-in the row lists exists. Most of the 4225 remaining test262 failures are Temporal and Intl402 edge cases beyond these basics. | XL | v9 | WP-01 | `V8` | `mars/crates/v9/src/v9/builtins/ (json, math, date, collections, promise, proxy, reflect, intl, temporal, typed); tests: crates/v9/tests/test262_runner.rs, builtins_ports.rs, intl_locale.rs` |
| WP-03 | Event loop: macrotask queue, microtasks, setTimeout/setInterval, requestAnimationFrame, idle callbacks, page-lifetime VM **(hub, blocks 23)** | Partial | Background timers stop 20 s after the last commit or interaction (TICK_WINDOW in src/runtime/scripting.rs), so an idle live page freezes until touched. Animation frames run on a 16 ms virtual clock, not the display's refresh. | XL | v9 + src/runtime | WP-01 | `Chromium/Blink scheduler` | `mars/crates/v9/src/v9/platform/timers.rs; mars/src/runtime/scripting.rs (virtual clock, background ticks); mars/src/runtime/service.rs (resident VM state); tests: crates/v9/tests/timer_slice.rs, conformance_microtasks.rs` |
| WP-04 | Full DOM API (createElement, append/remove/insertBefore, innerHTML/outerHTML, attributes, classList, dataset, style object, closest/matches, full querySelector, NodeList/HTMLCollection, detached nodes, MutationObserver) **(hub, blocks 15)** | Partial | getComputedStyle answers inline declarations, a few defaults and the cascaded position only, not the full cascade. Layout reads (getBoundingClientRect, offset*) see the previous step's layout, because V9 cannot force a synchronous layout. | XL | v9 + eye + core | WP-01, WP-02 | `Blink` | `mars/crates/v9/src/v9/platform/dom.rs, nodes.rs, html.rs, components/observer.rs (MutationObserver); tests: crates/v9/tests/real_dom.rs, dom_tree_ports.rs, live_collections.rs` |
| WP-05 | DOM events: all types (input, change, keydown, submit, focus, mouse*, pointer*, scroll, load/DOMContentLoaded), capture/bubble, dispatchEvent, window/document listeners **(hub, blocks 9)** | Partial | Capture, bubble, dispatchEvent and window/document listeners work, but trusted events reach pages only for click (with focus), input/change, scroll, DOMContentLoaded/load and the Escape key. No mouse down/up/move, hover, pointer, wheel or drag events, no keydown/keyup for other keys, and a native form submission does not fire submit at the page. | L | v9 + src/runtime | WP-04, WP-03 | `Blink` | `mars/crates/v9/src/v9/platform/events.rs; mars/crates/v9/src/v9/mod.rs (click_page, input_page, page_event); mars/crates/v9/src/v9/keyboard.rs; tests: crates/v9/tests/dom_event_dispatch.rs, tests/dom_listeners.rs` |
| WP-06 | fetch() and XMLHttpRequest (with CORS, credentials modes, streaming bodies, AbortController) **(hub, blocks 2)** | Partial | No streaming bodies: a ReadableStream request or response body throws unsupported. One script response is capped at 256 KiB (VM_RESPONSE_BYTES). | L | v9 + relay + src/runtime | WP-02, WP-03, WP-07 | `Blink + network service` | `mars/crates/v9/src/v9/platform/net.rs, net/body.rs; mars/src/runtime/scripting.rs; mars/crates/relay/src/network/cors.rs; tests: crates/v9/tests/cors_xhr.rs, xhr_states.rs, fetch_body.rs, tests/cors_fetch.rs` |
| WP-07 | Same-origin policy, CORS, CSP, Referrer-Policy, mixed-content blocking, SRI **(hub, blocks 4)** | Partial | CORS with preflight and SRI work. CSP is read only from meta tags and enforces script sources only, with no response-header CSP or other directives; there is no mixed-content blocking, and no page-level Referrer-Policy, since the referer always follows Chrome's default. | L | relay + src/runtime | - | `Blink` | `mars/crates/relay/src/network/cors.rs; mars/src/runtime/csp.rs; mars/src/runtime/integrity.rs; mars/crates/relay/src/network/web/fields.rs (referer); tests: tests/cors_fetch.rs, crates/relay/tests/cors_cookies.rs` |
| WP-08 | Cookies: domain cookies, document.cookie, partitioning, realistic jar size **(hub, blocks 2)** | Partial | No partitioned (CHIPS) cookies and no Cookie Store API. | M | relay + v9 | WP-01 | `Chromium cookie store; browser/src/main/sync/cookie-sync.ts` | `mars/crates/relay/src/network/cookies.rs (Domain cookies, public suffix list, 3000 total, 180 per site), cookies/tests.rs; mars/crates/v9/src/v9/platform/window.rs (document.cookie); tests: crates/relay/tests/cors_cookies.rs, tests/cookies.rs` |
| WP-09 | Web Storage (localStorage/sessionStorage) | Partial | Quotas are still 256 entries and 64 KiB per origin, 512 KiB across the profile, where real apps store megabytes. The storage event is never delivered to other tabs. | M | v9 + src/profile.rs | WP-01 | `Chromium` | `mars/crates/v9/src/v9/platform/window.rs (Storage with key, length, named properties); mars/src/profile.rs; mars/crates/core/src/constants.rs STORAGE_ENTRIES, STORAGE_AREA_BYTES; tests: crates/v9/tests/platform.rs` |
| WP-10 | IndexedDB, Cache Storage, CacheStorage quotas | Missing | No IndexedDB and no Cache Storage. Needs an on-disk store per origin, encrypted at rest. | L | new crate mars-storage + v9 | WP-02, WP-03 | `Chromium` | `absent: no indexedDB or caches global in mars/crates/v9/src/v9/platform/install.rs` |
| WP-11 | Web Workers, SharedWorker, Service Workers | Missing | Pages get no Worker, SharedWorker or service worker. The worker runtime in crates/v9/src/v9/worker_runtime/ serves the conformance build only. | XL | v9 + src/runtime | WP-03, WP-06 | `Chromium; browser/src/main/tabs/workers.ts (worker persona protection)` | `absent: no page Worker in mars/crates/v9/src/v9/platform/install.rs; the only Worker is the opt-in d8 conformance one in mars/crates/v9/src/v9/builtins/conformance/workers.rs` |
| WP-12 | WebSockets and EventSource | Missing | No WebSocket upgrade and no EventSource stream. | M | relay + v9 | WP-03 | `Chromium` | `absent: no WebSocket or EventSource in mars/crates/v9/src/v9/platform/install.rs or mars/crates/relay/src/network/web/` |
| WP-13 | ES modules, import maps, dynamic import() | Done | - | L | v9 + src/runtime/navigation.rs | WP-01, WP-06 | `V8` | `mars/crates/v9/src/v9/modules/mod.rs, link.rs, import_map.rs; mars/src/runtime/modules.rs; tests: crates/v9/tests/modules.rs, modules_conformance.rs` |
| WP-14 | History API and location (pushState/replaceState/popstate, hashchange, location.assign/href writes) | Partial | pushState and replaceState only change the tab's URL. They add no entries to the tab history, so Back reloads the previous full navigation and popstate never fires from the browser's own Back. | M | v9 + src/runtime | WP-05 | `Blink` | `mars/crates/v9/src/v9/platform/window.rs (pushState, replaceState, hashchange); mars/src/runtime/scripting.rs apply_history; tests: crates/v9/tests/platform.rs` |
| WP-15 | Web utility APIs (URL/URLSearchParams, TextEncoder/Decoder, atob/btoa, Blob/File/FileReader, FormData, crypto.getRandomValues/subtle, structuredClone, performance.now) | Partial | FileReader and crypto.subtle are missing. The rest of the list (URL, TextEncoder/Decoder, atob/btoa, Blob/File, FormData, getRandomValues, structuredClone, performance.now) exists. | L | v9 | WP-02 | `Blink` | `mars/crates/v9/src/v9/platform/url_bindings.rs, encoding.rs, blob.rs, form_data.rs, performance.rs, random.rs; mars/crates/v9/src/v9/builtins/clone.rs; tests: crates/v9/tests/url_standard.rs, webapis.rs` |
| WP-16 | Canvas 2D | Missing | No Canvas 2D context: getContext returns null and canvas stays an inert box. | L | eye + v9 + src/desktop/canvas | WP-04 | `Blink/Skia` | `mars/crates/v9/src/v9/platform/components/install.rs (getContext returns null)` |
| WP-17 | WebGL / WebGPU | Missing | No WebGL or WebGPU. | XL | new crate mars-gpu | WP-16 | `Chromium GPU process` | `absent: getContext returns null in mars/crates/v9/src/v9/platform/components/install.rs` |
| WP-18 | HTML media: <video>/<audio>, MSE/EME, autoplay policy | Missing | Nothing plays. Media elements exist as stubs and a video shows only its poster; no decode, MSE, EME or autoplay policy. | XL | new crate mars-media + src/desktop | WP-04, WP-03 | `Chromium media` | `mars/crates/v9/src/v9/platform/interfaces.rs (HTMLMediaElement stubs), dom.rs (canPlayType answers empty); mars/crates/eye/src/document/parser.rs (video poster only)` |
| WP-19 | iframes (same-origin and cross-origin, sandbox attr, postMessage, isolation) **(hub, blocks 0)** | Partial | Frames load and paint, and scripts reach same-origin about:blank and srcdoc documents. Framed documents run no script and take no input, and there is no postMessage between frames, so embedded sign-in, payments and captchas still fail. | XL | eye + v9 + src/runtime | WP-04, WP-07 | `browser/src/main/native/frames.ts, native/frame-tree.ts` | `mars/src/runtime/frames.rs; mars/crates/v9/src/v9/platform/frames.rs; tests: crates/eye/tests/embed_frames.rs, crates/v9/tests/frame_documents.rs, src/runtime/frame_tests.rs` |
| WP-20 | Forms completeness (multipart/form-data, file input, input types date/number/email/range/color, form validation API, form.submit()) | Partial | Native submission is GET and urlencoded POST only (no multipart), and script form.submit() is GET only. No file input, pattern is not checked, and checkValidity always answers true. | M | eye + relay + src/desktop/canvas | WP-05 | `browser/src/main/workflow/native-files.ts (upload)` | `mars/crates/eye/src/document/forms.rs; mars/crates/v9/src/v9/platform/form_submit.rs; mars/crates/v9/src/v9/platform/dom.rs (validity); tests: crates/v9/tests/form_submit.rs, tests/forms.rs` |
| WP-21 | Clipboard, Notifications, Geolocation, Permissions API, Fullscreen, Vibration/Battery stubs | Missing | None of these page APIs exist. | M | v9 + src/desktop | WP-02, CB-15 | `browser/src/main/identity/permissions.ts` | `absent: no clipboard, Notification, geolocation or permissions in mars/crates/v9/src/v9/platform/install.rs; requestFullscreen throws unsupported in platform/dom.rs` |
| WP-22 | WebRTC, getUserMedia, getDisplayMedia | Missing | No WebRTC, getUserMedia or getDisplayMedia. | XL | new crate mars-media | WP-03, CB-15 | `browser/src/main/app/media-permissions.ts, app/screen-share.ts` | `absent: no RTCPeerConnection or getUserMedia in mars/crates/v9/src/v9/platform/` |
| WP-23 | WebAuthn / passkeys | Missing | No WebAuthn. AuthenticationServices is reachable from Rust but nothing calls it. | L | v9 + src/desktop | WP-02 | `browser/src/main/app/passkeys.ts` | `absent: no navigator.credentials or PublicKeyCredential in mars/crates/v9/src/v9/platform/` |
| WP-24 | Legacy text encodings (Shift_JIS, GBK, windows-1252, ISO-8859-x) and BOM sniffing | Done | Small residue: only a UTF-8 byte order mark is sniffed (not UTF-16), a page with no declared charset and malformed UTF-8 is refused rather than decoded with replacement characters, and an unknown label is refused rather than defaulting. | S | relay | - | `Chromium` | `mars/crates/relay/src/network/mime.rs (decode, html_charset); mars/crates/core/src/charset.rs (WHATWG labels via encoding_rs, meta prescan); tests: mime.rs unit tests (shift_jis), crates/eye/tests/charset_settled.rs` |
| WP-25 | HTTP/2 and HTTP/3 (ALPN, multiplexing, server push off) **(hub, blocks 1)** | Partial | HTTP/2 with ALPN and multiplexing is done. HTTP/3 over QUIC is not implemented. | L | relay | - | `Chromium net` | `mars/crates/relay/src/network/web/h2/ (RFC 9113 with HPACK); mars/crates/relay/src/network/web/hello.rs (ALPN h2 then http/1.1); tests: h2/tests.rs` |
| WP-26 | HTTP cache and connection reuse | Done | - | - | - | - | `Chromium net` | `mars/crates/relay/src/network/web/cache.rs, cache/disk.rs (top-site partitioned), pool.rs, encoding.rs; tests: crates/relay/tests/cache.rs, reuse.rs, encoding.rs` |
| WP-27 | <meta http-equiv> handling (refresh, content-security-policy, default-style, origin-trial) instead of refusing the page | Partial | No pragma refuses the page any more and meta CSP feeds script enforcement. A meta refresh is noted but never followed, and default-style is ignored. | S | src/runtime/navigation.rs + eye | - | `Blink` | `mars/crates/eye/src/document/parser.rs meta(); mars/src/runtime/csp.rs; tests: crates/eye/tests/metadata.rs` |

### rendering

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| RN-01 | Real-web size limits (nodes, depth, image count/bytes, JS string/object caps, URL length, table size) **(hub, blocks 7)** | Partial | Typical news/shopping pages exceed 8,192 nodes and depth 32; React apps exceed 256 objects instantly; signed URLs exceed 2 KiB. Raise each bound to a real-web budget backed by memory accounting instead of fixed small caps. (README limit table is stale vs constants.rs: scripts are now 2 MiB.) | L | core + eye + v9 | WP-01 | `Chromium (effectively unbounded)` | `mars/crates/core/src/constants.rs NODES=8192, DOCUMENT_DEPTH=32, IMAGE_COUNT=16, IMAGE_BYTES=128 KiB, JS_STRING_UNITS=2048, VM_OBJECTS=256, URL_BYTES=2 KiB, TABLE_ROWS=256` |
| RN-02 | HTML5 tree construction (full spec algorithm, foster parenting, templates, foreign content) | Partial | Recovery covers implied/special elements; not the complete tree builder (template, foster parenting, adoption agency, SVG/MathML namespaces). | M | eye | - | `Blink` | `mars/crates/eye/src/document/parser.rs, recovery.rs, tokenizer.rs` |
| RN-03 | CSS selectors and cascade (attribute, pseudo-classes incl. :hover/:focus/:checked, :has, pseudo-elements ::before/::after, @layer, inheritance of all properties) | Partial | No dynamic state matching (:hover, :focus), no ::before/::after generated content, partial property coverage. | M | eye | - | `Blink` | `mars/crates/eye/src/document/style/selector_parse.rs (nth-child, not/is/where; user-state classes never match)` |
| RN-04 | Block/inline layout completeness (floats, clear, height/min-height/max-height, inline-block, line-height edge cases, margin collapsing) **(hub, blocks 4)** | Partial | No floats and no height properties; inline-block treated as inline. Most real layouts depend on both. | L | eye | RN-01 | `Blink` | `mars/crates/eye/src/document/render/flow.rs; style/apply.rs; README 'Height properties are not supported'` |
| RN-05 | Flexbox completeness (reverse, order, align-self/content, baseline, column wrap) | Partial | Unsupported shapes degrade to block layout. | M | eye | RN-04 | `Blink` | `mars/crates/eye/src/document/render/flex*.rs; render/degrade.rs` |
| RN-06 | CSS Grid | Missing | Grid degrades to block, which scrambles most modern layouts. | L | eye | RN-04 | `Blink` | `mars/crates/eye/src/document/style/apply.rs ('CSS display grid lays out as block')` |
| RN-07 | Positioning (relative/absolute/fixed/sticky), z-index stacking, transforms, overflow clipping | Partial | Absolute/fixed and 2D effects exist; sticky is parsed but needs scroll-linked placement; nested scroll containers missing (RN-10). | M | eye | RN-10 | `Blink` | `mars/crates/eye/src/document/render/positioned.rs, effects.rs; style/visual.rs` |
| RN-08 | Tables (rowspan/colspan, nested tables, table CSS, auto layout) | Partial | No spans or nested tables; display:table* lays out as block. | M | eye | - | `Blink` | `mars/crates/eye/src/document/table.rs, render/table.rs` |
| RN-09 | Web fonts (@font-face, woff/woff2), font fallback, font-family lists beyond system-ui/sans-serif | Missing | Only native system families. Icon fonts render as tofu; brand typography lost. Use CoreText font registration from downloaded bytes. | M | eye + relay | - | `Blink` | `mars/crates/eye/src/document/style/sheet.rs (@font-face noted unsupported); style/font.rs` |
| RN-10 | Scrolling: nested overflow scroll containers, smooth scroll, scroll anchoring, scroll events, scrollbars | Partial | Only the page scrolls. Chat panes, sidebars and modals with overflow:auto cannot scroll. | M | eye + src/desktop/canvas | RN-04 | `Blink` | `mars/src/desktop/canvas.rs (one page scroll view); runtime page.scroll` |
| RN-11 | CSS transitions, animations (@keyframes), Web Animations | Missing | Static final states only. Needs the event loop's frame clock. | M | eye + src/desktop | WP-03 | `Blink` | `mars/crates/eye/src/document/style/sheet.rs (keyframes noted unsupported)` |
| RN-12 | Images: GIF/WebP/AVIF/SVG-as-img/ICO, srcset/picture, lazy loading, background-image, object-fit | Partial | PNG and JPEG only, 16 images of 128 KiB max. Use ImageIO for every OS-supported format; add CSS background images. | M | eye + src/runtime | RN-01 | `Blink` | `mars/src/runtime/images.rs, navigation.rs resolve_images (PNG/JPEG only)` |
| RN-13 | Inline SVG and SVG documents | Partial | Path subset only; no text, gradients, use/defs, CSS on SVG. | M | eye | - | `Blink` | `mars/crates/eye/src/document/render/svg.rs (bounded path subset)` |
| RN-14 | Text: bidi, complex shaping, writing modes, hyphenation, text-overflow, word-break | Partial | Shaping/bidi via AppKit work; vertical writing modes, hyphens, text-overflow ellipsis missing. | M | eye | - | `Blink/HarfBuzz` | `mars/crates/eye/src/platform/text.rs (AppKit shaping; Arabic RTL works in example.com fixture)` |
| RN-15 | Incremental style/layout/paint and compositing (only redo what changed; layer cache) **(hub, blocks 0)** | Missing | Every mutation and resize re-runs full cascade and layout. Fine for static pages, fatal once the event loop drives 60 fps updates. | L | eye + src/desktop/canvas | WP-03 | `Blink + cc` | `mars/src/runtime/presentation.rs (whole-page restyle and relayout on every change)` |
| RN-16 | Native form controls rendering (text, password, checkbox, radio, select, textarea, buttons) | Done | - | - | - | - | `Blink form controls` | `mars/src/desktop/canvas/controls.rs, choice_button.rs, push_button.rs` |
| RN-17 | Dark mode, color-scheme, light-dark(), prefers-color-scheme | Done | - | - | - | - | `Chromium + browser/src/main/shell/page-tone.ts` | `mars/crates/eye/src/document/style/media.rs; src/desktop/window/appearance.rs` |
| RN-18 | Print / print preview / print CSS | Not applicable | Oya has no print command; out of parity scope. Later add NSPrintOperation over the display list. | - | - | - | `Not shipped in Oya (no print item in browser/src/main/shell/menu.ts)` | `-` |
| RN-19 | SVG path commands Eye refuses (whole page fails today) | Partial | Quick win: implement the remaining path commands (arcs, smooth curves, relative forms) or degrade an unsupported icon to an empty box instead of refusing the page. | S | eye | - | `Blink` | `mars/crates/eye/src/document/render/path.rs; qa/mars-compat/results.json (9 of 30 sites refused: MDN, Apple, BBC, Reddit, Google, NYTimes, nodejs.org, oyabrowser.com)` |

### core browsing

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| CB-01 | Navigation: address entry, back/forward, reload, stop, redirects, error page with retry | Done | - | - | - | - | `browser/src/main/tabs/navigation.ts, actions/history-commands.ts` | `mars/src/runtime/navigation.rs; src/desktop/mars.rs (BACK/FORWARD/RELOAD/STOP/RETRY)` |
| CB-02 | Address bar intelligence: scheme inference (example.com), search fallback for words, URL completion from history | Missing | Typing 'example.com' or a query fails; no suggestions dropdown. | S | src/desktop | CB-07 | `browser/src/main/library/suggestions.ts, browser/src/renderer/features/toolbar/components/address-suggestions.tsx` | `mars/src/desktop/window/actions.rs (passes field text raw to page.navigate); crates/relay/src/network/policy.rs web_url` |
| CB-03 | Tabs: open, close, select, select 1-9/last, reopen closed, session restore | Done | Tab limit is 16 (crates/core/src/constants.rs TABS); Oya has none. Restore covers URLs only. | S | core | - | `browser/src/main/tabs/tabs.ts, tabs/session-tabs.ts` | `mars/src/desktop/mars/tabs.rs, src/desktop/window.rs (reopen), src/profile.rs (session item)` |
| CB-04 | Tab strip commands: drag reorder, pin/unpin, duplicate, new tab to right, close others/right, tab context menu, move left/right shortcuts | Missing | No reorder, pin, duplicate or context menu. | M | src/desktop | - | `browser/src/main/tabs/tab-menu.ts, tabs/tab-order.ts, browser/src/renderer/features/tabs/components/tab-gestures.ts` | `mars/src/desktop/mars/tabs.rs (select/close buttons only)` |
| CB-05 | Multiple windows, tab tear-off and transfer, window bounds restore | Missing | One window per process; one Runtime per window. | L | src/desktop + src/runtime | - | `browser/src/main/windows/*, shell/window-bounds.ts` | `mars/ARCHITECTURE.md ('multiple windows ... remain future work')` |
| CB-06 | Incognito/private windows (throwaway session, never listed to agents) | Missing | Needs an in-memory profile alongside the Keychain profile. | M | src/desktop + src/profile.rs | CB-05 | `browser/src/main/incognito/, windows/kinds.ts` | `-` |
| CB-07 | History: persisted per profile (2,000 entries), History page with search/filter/sort, clear history with confirm | Missing | No global history store or UI. | M | src/profile.rs + src/desktop | - | `browser/src/main/library/library.ts, library/query.ts, browser/src/renderer/features/library/` | `mars/src/runtime/navigation.rs (64-entry per-tab back stack only)` |
| CB-08 | Bookmarks: toggle (Cmd+D), bookmarks bar, Bookmarks page | Missing | No bookmarks store or UI. | M | src/profile.rs + src/desktop | CB-07 | `browser/src/main/library/, shell/bookmarks-bar.ts, browser/src/renderer/features/toolbar/components/bookmarks-bar.tsx` | `-` |
| CB-09 | Downloads: save to Downloads with unique names, download chip/ring, blank-tab cleanup, open/show in Finder | Missing | Any file link fails. Needs streaming to disk in Relay (outside page budgets) and a download UI. | M | relay + src/desktop | - | `browser/src/main/downloads/*, browser/src/renderer/features/toolbar/components/download-chip.tsx` | `mars/crates/relay/src/network/mime.rs (non-HTML responses are refused)` |
| CB-10 | Find in page (Cmd+F/G/Shift+G) with match count | Done | - | - | - | - | `browser/src/main/shell/find-bar.ts` | `mars/src/desktop/window/find.rs, src/desktop/mars/find.rs` |
| CB-11 | Page zoom (Cmd +/-/0) with per-site memory and zoom chip | Missing | Display list is in logical points; zoom is a render-context scale plus viewport change. | S | src/desktop + src/runtime/presentation.rs | - | `browser/src/main/shell/page-zoom.ts, browser/src/renderer/features/toolbar/components/zoom-chip.tsx` | `-` |
| CB-12 | Page context menu (back/forward/reload, copy/paste, open link in new tab, view source, inspect) | Missing | No right-click handling on the canvas. | S | src/desktop/canvas | CB-13 | `browser/src/main/tabs/context-menu.ts` | `-` |
| CB-13 | Text selection and copy of page text; link hover status and cursor changes; middle/Cmd-click opens new tab | Missing | People cannot copy text from a page. Needs a selection model over the display list. | M | src/desktop/canvas + eye | - | `Chromium` | `mars/src/desktop/canvas.rs (custom painted text, no selection model)` |
| CB-14 | Popups and window.open, target=_blank, OAuth sign-in popups that keep opener | Partial | Links follow in the same tab; no window.open, no opener, no popup windows. Google/Microsoft sign-in breaks. | M | src/runtime + src/desktop | WP-04, CB-05 | `browser/src/main/tabs/popup-tabs.ts, tabs/auth-popup.ts, tabs/tab-windows.ts` | `mars/src/runtime/navigation.rs follow()` |
| CB-15 | Site permission prompts and per-site memory (camera, mic, screen, geolocation, notifications, external apps) | Missing | No permission model (nothing requests yet). Must keep Oya's gate rules: human-owned tab, same document, never agent tabs. | M | src/desktop + src/profile.rs | - | `browser/src/main/app/media-gate.ts, app/site-permissions.ts, identity/permissions.ts` | `-` |
| CB-16 | JavaScript dialogs (alert/confirm/prompt/beforeunload) routed to the current owner | Missing | Needs V9 host functions that suspend the VM until the human or agent answers. | M | v9 + src/desktop + src/runtime | WP-03 | `browser/src/main/dialogs/*` | `-` |
| CB-17 | File upload (native open panel; agent upload with explicit paths) | Missing | Depends on file inputs and multipart. | M | src/desktop + relay | WP-20 | `browser/src/main/workflow/native-files.ts` | `-` |
| CB-18 | HTTP auth (Basic/Digest site auth, proxy auth) | Missing | Oya answers proxy auth only; Mars needs the same once proxies exist (AC-07). Site Basic auth is an easy add. | S | relay | AC-07 | `browser/src/main/identity/exit-zone.ts (proxy login only)` | `-` |
| CB-19 | Saved logins: import from Chrome/Arc/Brave/Edge/Firefox/Safari, password CSV import to server sealed store | Missing | Oya copies real browser cookies/logins into the persona. Mars has no import (README: 'does not import Electron cookies'). | L | new crate mars-import | AC-03 | `browser/src/main/mirror/*, mirror/passwords.ts` | `-` |
| CB-20 | Passkeys account chooser | Missing | See WP-23. | M | src/desktop | WP-23 | `browser/src/main/app/passkeys.ts` | `-` |
| CB-21 | PDF viewing | Missing | Oya relies on Chromium's behaviour. PDFKit (PDFView) gives Mars a native viewer cheaply. | S | src/desktop | CB-09 | `Electron default (no explicit viewer in browser/src/main/)` | `-` |
| CB-22 | Favicons in tabs | Missing | Fetch through the tab's profile. | S | src/runtime + src/desktop | RN-12 | `browser/src/main/tabs/favicon.ts` | `mars/src/desktop/mars/tabs.rs (reserved inset, generic icon)` |
| CB-23 | Tab hang/crash recovery (detect hung renderer, recover on Reload) | Partial | One engine failure kills every tab and asks for an app restart. Add per-service restart with tab reload. | M | src/runtime/supervisor.rs | - | `browser/src/main/tabs/tab-health.ts, tabs/tab-recovery.ts` | `mars/src/runtime/supervisor.rs (service failure retires all engines; 'No automatic restart or replay')` |
| CB-24 | Clear browsing data (cookies, site storage, history, cache) and Forget site permissions | Partial | No history/cache clearing (history does not exist yet). | S | src/desktop | CB-07 | `browser/src/main/library/menu.ts` | `mars/src/desktop/window/menus.rs (Clear Saved Cookies, Clear Saved Site Storage)` |
| CB-25 | Keyboard shortcuts registry (address, reload, back/forward, find, zoom, history, bookmark, windows, tabs next/prev/move, palette, workspace panes) | Partial | Has new/close/reopen tab, select 1-9, location, find, reload, back/forward. Missing zoom, next/previous tab, move tab, history, bookmark, windows, palette, F6/F1. | S | src/desktop | CB-04, CB-07, CB-11 | `browser/src/shared/shortcuts.ts` | `mars/src/desktop/window/menus.rs` |
| CB-26 | Screen-share source picker and sharing indicator | Missing | Depends on getDisplayMedia. | L | src/desktop | WP-22 | `browser/src/main/screen-share/*` | `-` |
| CB-27 | External app links (zoommtg:, slack:) with confirm | Missing | NSWorkspace open with a Cancel-default confirm, human-owned tabs only. | S | src/desktop | - | `browser/src/main/app/external-apps.ts, app/external-app-gate.ts` | `-` |
| CB-28 | Accessibility (VoiceOver over page content, keyboard focus traversal) | Partial | Native controls are accessible and traversable; painted text, headings and links are not exposed to VoiceOver. Mars already computes roles for agents: publish the same tree to NSAccessibility. | M | src/desktop/canvas | - | `Chromium AX tree` | `mars/src/desktop/canvas/controls.rs (NSAccessibility on native controls); canvas.rs (Tab/Shift-Tab key views)` |
| CB-29 | Loading progress, status band, security glyph, error banner | Done | - | - | - | - | `browser/src/renderer/features/toolbar/, app/browser-footer.tsx` | `mars/src/desktop/mars/views.rs, address.rs, banner.rs` |

### shell UI

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| UI-01 | Start page (oya:home) with agent task box | Missing | New tabs open the demo fixture. | S | src/desktop | - | `browser/src/renderer/features/start/, browser/src/main/tabs/home.ts` | `mars/src/desktop/site.rs (owned demo site instead)` |
| UI-02 | Setup/onboarding, sign-in, account chooser, saved accounts, account page | Missing | No Oya account concept. | M | src/desktop | AC-01 | `browser/src/renderer/features/connection/components/setup-screen.tsx, account-*.tsx; browser/src/main/app/saved-accounts.ts` | `-` |
| UI-03 | Command palette (Cmd+K) with settings search | Missing | - | M | src/desktop | - | `browser/src/renderer/features/connection/components/command-palette.tsx` | `-` |
| UI-04 | Keyboard shortcut guide (Cmd+/, F1) | Missing | - | S | src/desktop | CB-25 | `browser/src/renderer/features/connection/components/shortcut-guide.tsx` | `-` |
| UI-05 | Ask Oya pane: chat with the agent, model picker, run cards, plan notice, save run as playbook | Missing | The in-browser agent UI. Needs the server link and agent loop. | L | src/desktop | AC-01, AC-09 | `browser/src/renderer/features/ask/, browser/src/main/connection/chat.ts` | `-` |
| UI-06 | Studio: record, steps editor, run, generated code tab, variables, export/import Playwright | Missing | - | XL | src/desktop + src/runtime | AG-20, AG-21 | `browser/src/renderer/features/studio/, browser/src/main/workflow/*` | `-` |
| UI-07 | Playbooks pane (list, rename, delete, transfer, replay) | Missing | - | M | src/desktop | AC-01 | `browser/src/renderer/features/playbooks/, browser/src/main/ipc/playbooks.ts` | `-` |
| UI-08 | Routines pane (schedule, run now, enable, history) | Missing | - | M | src/desktop | AC-08 | `browser/src/renderer/features/routines/, browser/src/main/routines/` | `-` |
| UI-09 | Inspect/dev panel: actions pane, network pane, source pane, page format select | Missing | View source and network list for people; agents get the same via traces (AG-13). | M | src/desktop | AG-13 | `browser/src/renderer/features/inspect/, app/page-format-select.tsx` | `-` |
| UI-10 | AI Mode / Human Mode control (allow agent, take control) | Done | - | - | - | - | `browser/src/renderer/features/control/components/control-bar.tsx, browser/src/main/control/control-state.ts` | `mars/src/desktop/mars.rs (CONTROL pill), src/runtime/authority.rs` |
| UI-11 | Control shield: veil over agent-driven tab, element highlights, narration line, companion, takeover confirm | Partial | Ownership is enforced but a person cannot see what the agent is doing: no highlight of the target, no narration, no veil. | M | src/desktop | - | `browser/src/main/shell/control-shield.ts, narration.ts, highlight-*.ts, takeover-prompt.ts; browser/src/renderer/control-shield/` | `mars/src/desktop/mars.rs (ownership pill); src/runtime/authority.rs (human input refused/revokes)` |
| UI-12 | Toolbar chips: download, zoom, screen share, incognito badge, notifications bell | Missing | Follow their features. | S | src/desktop | CB-09, CB-11, CB-06 | `browser/src/renderer/features/toolbar/components/*-chip.tsx, browser/src/renderer/features/notifications/` | `-` |
| UI-13 | Profiles/personas switcher and fingerprint view | Missing | - | M | src/desktop | AC-05 | `browser/src/renderer/features/profiles/` | `-` |
| UI-14 | Footer: connect local coding agents (Claude Code, Codex, Cursor, VS Code), page format | Missing | Writing the client config by hand is the only path. | S | src/desktop | AG-01 | `browser/src/renderer/app/browser-footer.tsx, browser/src/main/local-mcp/agents.ts` | `mars/README.md (manual mcpServers JSON)` |
| UI-15 | Model settings (ChatGPT plan sign-in, Gemini key, API keys) | Missing | - | M | src/desktop | AC-09 | `browser/src/main/chatgpt/*, browser/src/renderer/features/ask/components/model-picker.tsx` | `-` |
| UI-16 | Reconnect overlay and server status | Missing | - | S | src/desktop | AC-01 | `browser/src/renderer/features/connection/components/reconnect-overlay.tsx` | `-` |
| UI-17 | Update status UI (check, install, version) | Missing | - | S | src/desktop | PL-04 | `browser/src/main/ipc/updates.ts` | `-` |
| UI-18 | Oya visual language (tab shapes, palette, light/dark) | Done | - | - | - | - | `browser/src/renderer/core/tokens.css, features/tabs/` | `mars/src/desktop/mars/theme.rs, views.rs, tabs.rs` |

### agent

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| AG-01 | MCP endpoint attachable to the running browser (local HTTP with bearer token, Origin/Host checks), plus remote pool via server **(hub, blocks 3)** | Partial | Stdio only, and each MCP launch opens a new window: an agent cannot join the person's existing browser. Add a loopback streamable-HTTP transport with a sealed token served by the running app. | M | src/mcp + src/desktop/mcp_io.rs | - | `browser/src/main/local-mcp/server.ts (127.0.0.1:47321/mcp), server/src/mcp/pool-server.ts` | `mars/src/mcp/ (stdio, MCP 2025-11-25); README 'desktop --mcp opens one new visible native window'` |
| AG-02 | Page reading for models (analyze_page in markdown/TOON/JSONL with numbered element ids, read_elements by selector) | Partial | Structured JSON only; add a compact text rendering (markdown with [n] ids) for models that read text better, and measure tokens against Oya's analyze_page. | S | src/runtime/observe.rs | - | `browser/src/main/actions/page-format.ts, scripts/analyzer.js, browser/src/page/render/` | `mars/src/runtime/observe.rs (page_summary, page_find), page_inspect fields/compact` |
| AG-03 | Element actions: click, type, select option, set checked, submit, scroll | Done | - | - | - | - | `server/src/mcp/browser-tools.ts` | `mars/src/runtime/interaction.rs, src/mcp/catalog.rs` |
| AG-04 | Batched multi-step actions with per-step ownership checks | Done | Mars ahead: one call, find-query targets, atomic preconditions. | - | - | - | `server/src/modules/agent/batch.ts (same-turn id remap only)` | `mars/src/runtime/batch.rs, docs/agent-tools.md page_act` |
| AG-05 | Waits (selector, wait_for text, network idle) | Partial | Text/role/url/revision waits exist; no network-idle condition. Waits become meaningful once WP-03 lets pages change on their own. | S | src/runtime + src/mcp | WP-03 | `server/src/mcp/browser-tools.ts wait, modules/agent native-tools wait_for` | `mars/src/mcp/session/waits.rs, docs/agent-tools.md page_wait` |
| AG-06 | Page diff since revision | Done | Mars only. | - | - | - | `-` | `mars/src/runtime/observe.rs page_diff` |
| AG-07 | Pointer: click_coordinates, mouse_move, hover, double_click, drag, scroll_at | Missing | Needs hover/drag events in V9 (WP-05) for anything beyond native controls. | M | src/runtime + src/mcp | WP-05 | `browser/src/main/actions/pointer-commands.ts, input/mouse.ts, input/native-drag.ts` | `-` |
| AG-08 | Keyboard: press_key, key_chord, keyboard_type, edit_text (select-all/undo/redo) | Missing | page_type sets text atomically; no key events (Enter to submit, Escape, arrows in comboboxes). | M | src/runtime + src/mcp | WP-05 | `browser/src/main/input/keyboard.ts, input/editing.ts` | `-` |
| AG-09 | Screenshot returned to the agent | Partial | Not in the MCP catalog and not returned inline. Return an image content block (optionally element-clipped) from the display list without a capture dir. | S | src/mcp + src/desktop/capture.rs | - | `server/src/mcp/browser-tools.ts screenshot, browser/src/main/connection/native-screenshot.ts` | `mars/src/desktop/capture.rs (NDJSON page.screenshot writes a PNG to --capture-dir; not in MCP)` |
| AG-10 | Agent tab management: open_tab, switch_tab, close_tab (own tabs only) | Partial | Agents can list but not open their own tab, so they must take over the person's tab. | S | src/runtime + src/mcp | AG-11 | `server/src/mcp/browser-tools.ts, browser/src/main/control/agent-tab.ts` | `mars/README NDJSON table: tab.open/select/close are human only; tab_list in MCP` |
| AG-11 | Lanes: several agents each in their own tabs, Human Mode pauses them, agent closes only tabs it opened **(hub, blocks 1)** | Partial | Per-tab epochs exist, but one MCP session per window and no tab-to-session ownership. | M | src/runtime/authority.rs + src/mcp | AG-01 | `browser/src/main/control/agent-tab.ts; ARCHITECTURE 'Local MCP port' (lane mcp-<session>)` | `mars/src/runtime/authority.rs (per-tab owner epochs)` |
| AG-12 | handle_dialog tool | Missing | - | S | src/mcp | CB-16 | `server/src/mcp/browser-tools.ts handle_dialog` | `-` |
| AG-13 | Console and network observation: read_console, read_network, start/read/stop_trace | Missing | Mars owns the network and VM, so traces need no hooks: log Relay requests and V9 console calls per tab. | M | src/runtime + src/mcp + v9 (console) | WP-02 | `browser/src/main/observe/*, connection/trace-commands.ts` | `-` |
| AG-14 | upload_file tool | Missing | - | S | src/mcp | CB-17 | `server/src/modules/agent/native-tools.ts upload_file` | `-` |
| AG-15 | Library tools: search_history, list/add/remove_bookmark, clear_history, list_closed_tabs, reopen_closed_tab | Missing | - | S | src/mcp | CB-07, CB-08 | `browser/src/main/connection/library-commands.ts` | `-` |
| AG-16 | Notification tools and list_keyboard_shortcuts | Missing | - | S | src/mcp | CB-25 | `browser/src/main/connection/notification-commands.ts, shortcut-commands.ts` | `-` |
| AG-17 | run_script / evaluate in an isolated world | Missing | Deliberately absent. If added, run in a separate V9 realm that sees a read-only projection, never page globals. | M | v9 + src/mcp | WP-01 | `server/src/modules/agent/native-tools.ts run_script; browser/src/main/native/runtime-worlds.ts` | `mars/README 'No ... arbitrary-script ... tool is exposed'` |
| AG-18 | Control ownership: human/agent, takeover revokes in-flight work, agent cannot self-grant | Done | Mars ahead: control_epoch + expected_revision preconditions and revocation during network I/O. | - | - | - | `browser/src/main/control/control-state.ts` | `mars/src/runtime/authority.rs, src/desktop/broker.rs` |
| AG-19 | CDP front door for Playwright/Puppeteer/Stagehand (native translation, page-session passthrough) **(hub, blocks 0)** | Missing | SDK users and benchmarks drive Oya over CDP. Mars must terminate CDP in native ops (no debugger exists anyway): Target, Page.navigate, Runtime.evaluate (needs AG-17), Input.dispatch*, DOM snapshot, screenshots. | XL | new crate mars-cdp | AG-07, AG-08, AG-09, AG-17, WP-01 | `browser/src/main/native-front-door/, app/cdp-passthrough.ts, front-door/` | `-` |
| AG-20 | Recording human actions into replayable steps (recorder, masking secrets) | Missing | Mars sees every human intent natively (broker Command::Human), so recording is a log of committed actions with find-query targets. | M | src/runtime + src/desktop | - | `browser/src/main/recording/*, native/document-recorder.ts` | `-` |
| AG-21 | Workflow playback and validation (locators by role/label/text/css/test-id, assertions, checkpoints) | Missing | - | L | src/runtime | AG-20, AG-07, AG-08 | `browser/src/main/workflow/native-*.ts` | `mars/src/runtime/batch.rs (find targets role/name/label/text are the base)` |
| AG-22 | Server agent tools: list_playbooks, run_playbook, run_task, challenge tools (solve_captcha, complete_mfa, sign_in, request_human) | Missing | Server side already exists; Mars needs the control socket and the command vocabulary. | M | new crate mars-link | AC-01 | `server/src/mcp/agent-tools.ts, modules/challenges/` | `-` |
| AG-23 | Persona fingerprint: deterministic UA, client hints, platform, languages, timezone, hardware concurrency, screen, canvas/audio noise | Missing | Mars reports its own identity. Must reproduce the persona's identity deterministically from the server seed (same persona, same device, forever). | L | relay + v9 + new crate mars-link | AC-05 | `browser/src/main/identity/*, native-policy/*; browser/anonymity/*; server/src/modules/personas/fingerprint.ts` | `mars/src/runtime/languages.rs (OS languages only)` |
| AG-24 | Stealth at the network layer: Chrome-identical TLS ClientHello (JA3/JA4), HTTP/2 SETTINGS/priority fingerprint, header order **(hub, blocks 0)** | Missing | rustls + HTTP/1.1 is trivially classified as non-browser by Cloudflare/Akamai. Needs a configurable ClientHello and HTTP/2 (PL-agnostic). | XL | relay | WP-25 | `Chromium BoringSSL (inherent)` | `mars/crates/relay/src/network/web/transport.rs (rustls ClientHello, HTTP/1.1)` |
| AG-25 | Egress governance: managed host rules (byte-identical matcher with server), permission refusal in governed runtime | Partial | No server host rules. A Rust port cannot be byte-identical: replace the invariant with a shared test-vector file both implementations must pass. | M | relay + new crate mars-link | AC-01 | `browser/src/main/identity/governance.ts, identity/host-rules.ts; server/src/modules/control/egress.ts` | `mars/crates/relay/src/network/policy.rs (public-address + DNS pinning only)` |
| AG-26 | Proxy per persona (HTTP/SOCKS, auth, exit-zone timezone) | Missing | - | M | relay | - | `browser/src/main/identity/exit-zone.ts, browser/src/anonymity/proxy.ts; server/src/modules/proxies/` | `mars/ARCHITECTURE.md ('Proxy environment is not inherited')` |
| AG-27 | Live view stream of the active tab to the server; fleet recording screenshots at 2 fps | Missing | Capture from the display list (no GPU readback) and stream over the link. | M | src/desktop + new crate mars-link | AC-01, AG-09 | `browser/src/main/connection/stream.ts, ARCHITECTURE 'Registry-backed Oya fleet recordings'` | `-` |
| AG-28 | Agent page reads invisible to the page (no injected scripts or isolated worlds) | Done | Mars ahead by construction. | - | - | - | `browser/src/main/native/world.ts (analyzer injected into isolated world)` | `mars/src/runtime/observe.rs (reads the owned document)` |
| AG-29 | Secret protection in agent views (password/hidden values never exposed) | Done | - | - | - | - | `browser/src/main/recording masking` | `mars/docs/agent-tools.md; src/runtime/observe.rs` |
| AG-30 | Capability discovery | Done | - | - | - | - | `browser/src/main/actions/vocabulary.ts; native-front-door Oya.getCapabilities` | `mars/runtime_capabilities (src/runtime/agent.rs)` |

### account/cloud

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| AC-01 | Control socket to the Oya server (auth, reconnect with backoff, command map, pairing via oya://connect deep link) **(hub, blocks 24)** | Missing | Mars is invisible to the SDK, MCP pool, dashboard and routines. Build a link client that speaks the existing server protocol and maps commands onto native ops. | L | new crate mars-link | - | `browser/src/main/connection/socket.ts, server-messages.ts, pairing.ts, app/deep-links.ts` | `mars/ARCHITECTURE.md ('no route into the existing Electron product, server, persona store or published CLI')` |
| AC-02 | Account sign-in, API key, saved accounts sealed with the OS keychain, sign-out | Missing | - | M | new crate mars-link + src/profile.rs | AC-01 | `browser/src/main/app/saved-accounts.ts, ipc/onboarding.ts` | `-` |
| AC-03 | Cookie sync with the server pool (full dump on connect, per-host pull before navigating, batched pushes) | Missing | Depends on a realistic cookie jar (WP-08). | M | new crate mars-link + relay | AC-01, WP-08 | `browser/src/main/sync/cookie-sync.ts` | `-` |
| AC-04 | Persona storage capture/hydrate (localStorage/IndexedDB per origin), profile_capture on stop | Missing | - | M | new crate mars-link + src/profile.rs | AC-01, WP-09 | `browser/src/main/sync/persona-storage.ts, native-storage.ts, connection/profile-capture.ts` | `-` |
| AC-05 | Persona switching: fingerprint + cookies + proxy as one immutable unit, closes tabs on switch **(hub, blocks 4)** | Missing | Needs multiple profiles keyed by persona; never re-roll a fingerprint (clone instead). | M | src/profile.rs + new crate mars-link | AC-01 | `browser/src/main/app/persona.ts, app/persona-session.ts` | `mars/src/profile.rs (one Keychain profile)` |
| AC-06 | Routines: claim scheduled runs from the server and run them | Missing | - | S | new crate mars-link | AC-01, AG-22 | `browser/src/main/routines/routines.ts, play.ts` | `-` |
| AC-07 | Proxy assignment from the server persona | Missing | See AG-26. | S | new crate mars-link | AG-26, AC-05 | `server/src/modules/proxies/` | `-` |
| AC-08 | Routines scheduling UI data and history | Missing | - | S | new crate mars-link | AC-01 | `server/src/modules/routines/` | `-` |
| AC-09 | Model providers: ChatGPT plan OAuth sign-in (loopback), Gemini key, API keys | Missing | - | M | new crate mars-link + src/desktop | AC-01 | `browser/src/main/chatgpt/*` | `-` |
| AC-10 | Cloud runtime: headless Linux browser in Docker/Daytona, managed (governed) mode, server-launched fleet **(hub, blocks 0)** | Missing | Mars is macOS-only for real networking. Needs a Linux headless build of Eye text (no AppKit), Relay desktop policy, and the link. | XL | eye/platform + src/runtime + new crate mars-link | AC-01, PL-03 | `browser ARCHITECTURE.md 'In a sandbox, the same code runs headless'; server/src/modules/control/managed.ts, fleet/` | `mars/src/main.rs 'agent' (headless, literal-loopback GET only)` |
| AC-11 | Console and billing links, version reporting | Missing | - | S | src/desktop | AC-01 | `browser/src/main/ipc/agents.ts, app/updater.ts (X-Oya-Version)` | `-` |

### platform

| ID | Feature | Mars | Gap / what is missing | Size | Lands in | Depends on | Oya ref | Mars ref |
|:---|:---|:---|:---|:---|:---|:---|:---|:---|
| PL-01 | macOS app bundle, code signing, notarization, DMG **(hub, blocks 5)** | Missing | No .app bundle, icon, Info.plist, entitlements or notarization. | M | new mars/packaging/ | - | `browser/electron-builder config, release scripts` | `mars/Cargo.toml (bare binary, run via cargo)` |
| PL-02 | Windows desktop | Missing | Needs DirectWrite text, a Win32 shell and DPAPI profile store. | XL | eye/platform + new src/desktop_windows | - | `browser (NSIS, Windows App Paths)` | `mars/crates/eye/src/platform/ (macOS primitives, limited fallback)` |
| PL-03 | Linux (cloud headless first, desktop later) **(hub, blocks 1)** | Missing | Headless needs only text measurement (FreeType/HarfBuzz or bundled metrics) and file-backed secure storage. | L | eye/platform + src/profile.rs | - | `browser under Xvfb` | `mars/crates/eye/src/platform/` |
| PL-04 | Auto-update (background download, install on quit) | Missing | Sparkle-style appcast with signature check. | M | new mars/packaging/ + src/desktop | PL-01 | `browser/src/main/app/updater.ts` | `-` |
| PL-05 | Default browser opt-in and OS link delivery (open-url) | Missing | LSSetDefaultHandlerForURLScheme + application:openURLs:. | S | src/desktop | PL-01 | `browser/src/main/app/default-browser.ts, app/deep-links.ts` | `-` |
| PL-06 | oya:// protocol registration | Missing | - | S | src/desktop | PL-01, AC-01 | `browser/src/main/app/boot.ts registerProtocolClient` | `-` |
| PL-07 | OS notifications (update ready, routine finished) | Missing | - | S | src/desktop | PL-01 | `browser/src/main/app/updater.ts Notification` | `-` |
| PL-08 | Secrets at rest in the OS keychain, no plaintext fallback | Done | Mars ahead: cookies, storage and session in Keychain with recovery markers. | - | - | - | `browser/src/main/local-mcp/token.ts (sealed), app/saved-accounts.ts` | `mars/src/profile.rs` |
| PL-09 | OS-level sandbox of page-handling processes **(hub, blocks 0)** | Missing | Network/document/V9 services run unsandboxed. Apply a macOS Seatbelt profile per service (no file system, V9 and document without network). | M | src/runtime/supervisor.rs | - | `Chromium renderer sandbox` | `mars/ARCHITECTURE.md ('Process separation is not an OS sandbox')` |
| PL-10 | Quit/close lifecycle: ask before ending a call, flush session/recordings | Partial | Session flush exists; nothing else to flush yet. | S | src/desktop | - | `browser/src/main/app/lifecycle.ts, app/call-guard.ts` | `mars/README ('If the final tab-session write fails on close, the desktop offers retry...')` |
