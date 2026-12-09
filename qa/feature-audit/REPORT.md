# Feature audit, round 1

Stack: isolated server on :3200 (SQLite in a scratch dir, keys `qa-key` and `qa-fresh`,
`OYA_ALLOW_PRIVATE_TARGETS=true`, the chat model taken from `server/.env`). The :3100 server
on the live config was never written to.

Harnesses, all runnable again:
- `qa/feature-audit/desktop.mjs` (17 checks) real Electron, driven with Playwright
- `qa/feature-audit/console.mjs` (18 checks) the web console in Chrome, with a desktop browser enrolled
- `qa/feature-audit/playbooks.mjs` (8 checks) record, replay, heal, promote, delete
- `qa/feature-audit/surfaces.mjs` (9 checks) SDK, MCP per browser, MCP pool, CDP discovery, CLI, tenant isolation
- `qa/feature-audit/personas.mjs` (6 checks) device stability, sealed credentials and factors, sign in once
- `qa/feature-audit/governance.mjs` (5 checks) the egress allow-list and the human-only host rule

## Result: 63 of 63 checks pass

| Area | Checks | What is now proven |
|:--|:--|:--|
| Desktop | 17 | window, enrolment, connection pill, navigate, analyze, click, type, screenshot, tabs (open/list/switch/close), dev panel and its panes, profile save, command palette, recording, both directions of the control handoff, Ask answering through the real model |
| Console | 18 | onboarding on a fresh tenant, fleet table, health strip, filter, Code snippets, browser panel, take and release and resume control, address bar gated on control, screenshot, profiles list and create, playbooks tab, all six Control views, the event log, settings dialog, no page errors or failed requests |
| Playbooks | 8 | an agent run saved by name, catalog entry with steps and Playwright code, replay with new inputs and no model usage, a renamed and relabelled control still replayed, promote, delete |
| Surfaces | 9 | SDK list/get/goto/analyze, personas, playbooks, usage, 19 tools on the per-browser MCP endpoint, 17 on the pool, a pool tool call, CDP discovery, the CLI, and one key not seeing another key's browsers |
| Personas | 6 | a device that does not move between reads and does move on a clone, a credential stored without reading back, a TOTP factor listed by site without its seed, a sign-in saved from one browser, and a second browser that started **signed in with both the cookie and localStorage** |
| Governance | 5 | an allowed host loads, a host off the list never does, a humanHosts rule stays shut under agent control and opens when a person takes over |

## Bugs found and fixed

1. **The desktop could stay on the setup screen while connected.** `mode-changed` is sent once,
   when the server accepts the browser. A renderer that was still loading never saw it, and
   nothing re-sent it, so the toolbar, the dev panel and the profile dialog stayed hidden for
   the rest of the session. It reproduces against a local server, which answers faster than the
   window loads. Fixed by reporting `browsing` in `get-status`, which the renderer asks for
   after it loads (`main/ipc/session.cjs`, `renderer/connection/status.js`), with a unit test.

2. **A trailing slash on the model base URL made every agent call fail.** `endpointFor` trimmed
   it on the Gemini native path but not on the OpenAI-compatible one, so a base URL written
   `.../v1beta/openai/` became `.../openai//chat/completions`, which Google answers 404.
   Verified both ways with curl. Fixed in `server/src/platform/llm.ts`, with a unit test.

3. **`llms.txt` described pool tools that do not exist.** It said "same tools as per-browser
   MCP" and documented `list_tabs`, `open_tab`, `switch_tab`, `close_tab`; the pool has 17
   tools and none of those four, nor `read_elements`. Corrected against the live `tools/list`.

## Notes, not defects

- `ui/.env.local` sets `NEXT_PUBLIC_API_URL=http://localhost:3100/api`, so a local production
  build talks to :3100 whatever port it is served from. CI builds without that file.
- The console returns 409 for a command sent while a person holds control. That is the guard
  working, and the desktop refuses it too.
- Replay survived the fixture's submit button changing both its id and its visible label, so
  the heal path did not need to produce a draft. Worth a harder mutation next round.
- The onboarding screen still opens with "Your browser control plane", the phrase the new
  positioning drops.


## Also done in this round

- **The stealth numbers were re-measured** (`cd server && npm run stealth -- --live`, Chrome
  153.0.8010.52, 2026-09-20): CreepJS headless 0% against a bare headless browser's 100%,
  Bot.Sannysoft 31 of 31, the local probe suite 64 of 64 against a bare 55. The CreepJS lies
  count was not readable on the page this time, for either browser, so **"0 lies" was removed
  from the README, docs/why-oya.md and the numbers table** rather than carried on trust.
- **A drift guard**, `server/tests/unit/docs/claims.test.ts`: every relative link in the public
  documents resolves, the pool section of `llms.txt` names exactly the tools the pool serves,
  no documented tool is missing from the code, and no document carries an em-dash. Checked by
  breaking a link and an em-dash on purpose and watching it fail.
- `tests/integration/stealth.test.js` still told the reader to run `node test-stealth.js`, a
  file that has not existed for some time. It now says `npm run stealth`.

## Not covered yet

CAPTCHA solving (needs a solver key), cloud provisioning (needs Daytona), Slack and webhook
delivery, recording playback, and the settings dialog's save paths.

# Round 2: the developer's first five minutes

`qa/feature-audit/devex.mjs` plays a new developer against a key that has nothing set up,
with and without the desktop browser running, and prints what they would see.

## Before

```
What the README tells them to run:
  ✗ const browser = await new Oya().browser.start()  (5ms)
      wsUrl is required for the cdp provider
```

That was with the desktop browser **open and connected on the same key**: `list()` showed it
sitting there while `start()` refused, quoting an internal parameter at someone who had just
typed their first five lines.

## After

```
(the desktop browser is open and connected on this key)
  ✓ const browser = await new Oya().browser.start()  (7ms)      got oya-db68094c00cd9328
  ✓ await browser.goto("https://example.com")        (938ms)    navigated
  ✓ await browser.ask("What is this page?")          (2915ms)   DONE: Example Domain
  ✓ await browser.stop()                             (0ms)      stopped

(nothing is running)
  ✗ const browser = await new Oya().browser.start()  (10ms)
      No browser provider is set for this key and no browser is connected. Three ways on:
      open the Oya desktop browser and this call will use it, run `npx @oya-ai/cli init` to
      pick a provider, or pass wsUrl for a Chrome you started with --remote-debugging-port.
```

## What changed

| Where | |
|:--|:--|
| `browsers/lifecycle/start-connected.ts` | A start with no provider and no CDP URL could only ever fail, so it now hands over the browser already connected on that key, marked `reused`. It runs as a launcher like any other, so the provisioning gate and the audit trail still apply, and it never crosses keys. |
| `packages/sdk/src/browser.ts` | `stop()` leaves a borrowed browser alone. Ending a script should not disconnect someone's desktop browser. |
| `packages/sdk/src/cli-config.ts` | `new Oya()` now reads the credentials `oya login` saved, so the CLI's own sign-in makes scripts work. Node 22.3+, guarded so a browser bundle carries no `node:` import, and the environment still wins. |
| `packages/sdk/src/client.ts` | `fetch failed` became "Could not reach http://localhost:3200. Is the server running, and is OYA_BASE_URL right?", and a timeout says which address did not answer. |
| `drivers/providers.ts` | `wsUrl` accepts the plain `http://localhost:9222` Chrome prints, resolved through its own `/json/version`, refusing an answer that points at another host. |
| `browser/main/app/constants.cjs` | A fresh desktop install pointed at `ws://localhost:3100/ws`, which is nothing for someone who just downloaded it. It now points at the hosted workspace, and the setup screen has a button that opens that workspace to copy a key. |
| Model presets | Anthropic's default was `claude-sonnet-4-5` in four places. Now `claude-sonnet-5`, with Opus 5 added to the console's menu. |
| `examples/` | `npm run typecheck` failed at HEAD on an optional `markdown`; fixed, and the "production-ready, showcasing the full power" blurb is now "short scripts that run". |

Every claim above was re-checked: 63 of 63 feature checks, server 2308, ui 505, browser 700,
packages 135, examples typecheck, and lint and format clean in all four parts.
