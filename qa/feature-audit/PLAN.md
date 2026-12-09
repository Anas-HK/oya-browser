# Feature audit: desktop and web, one feature at a time

Stack under test: an isolated server on :3200 (SQLite in a scratch dir, `API_KEYS=qa-key`,
`OYA_ALLOW_PRIVATE_TARGETS=true`). The :3100 server stays on the live Supabase config and is
never written to by this audit.

Harnesses
- Web console: Playwright against `http://localhost:3200/dashboard`, key pre-seeded in
  `sessionStorage.oya_console_key`.
- Desktop: real Electron through `_electron.launch`, as `browser/tests/integration/control.mjs`
  does, with `OYA_SERVER_URL=ws://127.0.0.1:3200`, `OYA_API_KEY=qa-key`, a scratch
  `OYA_USER_DATA_DIR`, and assertions taken from the server API as well as the window.
- API and SDK: curl and `@oya-ai/browser` against :3200.

## Areas

| # | Area | Covers |
|:--|:--|:--|
| A | Console onboarding | the three steps, profile pick, provider pick, snippet, skip to console |
| B | Browsers tab | list, health strip filters, start, stop, snippets, connect desktop |
| C | Browser panel | chat, actions, network, source, live view, take and return control |
| D | Profiles | create, device preview, clone, edit, delete, credentials, MFA, proxy |
| E | Playbooks | list, steps, run, draft promote, Playwright export, delete |
| F | Control | health, sessions, providers, routing, usage, audit, recordings, egress |
| G | Settings and keys | settings dialog, API keys, projects, webhooks, Slack |
| H | Desktop app | launch, connect, tabs, Ask, Record, Inspect, take control, save profile, save playbook |
| I | Programmable surfaces | SDK, CLI, MCP per browser, MCP pool, CDP gateway |

Each area: exercise it for real, write what happened, fix what is broken, re-run.
