# Architecture

This package hosts deterministic mock sites and an optional SDK test runner.
It does not implement or replace the Oya control plane.

- `src/app/server.ts` composes the HTTP server and portal route table.
- `src/portals/{availity,carelon,radmd}/index.ts` is each portal's entry point.
  Authentication, request handling, inquiry, layout and captured-field helpers
  live in that domain. Browser event scripts remain explicit template strings;
  their IDs, names and behavior are part of the automation contract.
- `src/core/` owns typed sessions, local MFA, configuration and HTTP helpers.
  `index.ts` is its facade. The in-memory state is deliberately ephemeral.
- `src/fixtures/` contains accounts, members, providers and seeded cases.
- `src/views/templates/` contains HTML. `template-repository.ts` loads and caches
  trusted assets; `template.ts` substitutes declared slots without evaluating code.
  Renderers escape untrusted fields before supplying slots.
- `src/messaging/` selects Gmail, Twilio or local capture strategies. Network
  dependencies are injectable for hermetic tests. Secrets stay in configuration.
- `src/cli/` uses `@oya-ai/browser` for every control-plane operation. `setup`
  provisions separate profiles and credentials; `login` resolves credentials
  from the selected profile; `run` passes scenario data to `browser.ask`, then
  calls `browser.toPlaybook` only on a confirmed result. `replay` uses the saved
  generated name with healing disabled. It never imports authored workflow steps.
- `src/cli/artifacts.ts` owns filesystem access for scenarios and generated results.

## Quality gates

TypeScript uses `strict: true` with no implicit-any or null-check exceptions.
ESLint rejects explicit `any` and unused variables; Prettier owns formatting.
Every service and SDK function has a ten-line budget. The preserved portal
controllers/renderers, diagnostic views and shared authorization views have a
**documented migration ceiling of fifty lines**: their markup and field ordering
are deliberately retained while UI fidelity remains under review. New business
logic belongs in small helpers, not more inline markup. This exception is scoped
in `eslint.config.js`; it does not apply to delivery services or SDK orchestration.

Tests use Node's built-in runner and assert library. Unit tests mirror `src/`.
HTTP tests start a separate server with outbound delivery disabled; browser tests
use Playwright and reject external page requests. SDK tests use the actual
published SDK with an injected fake transport, never a live control plane.
Provider tests substitute transport factories and never send real email or SMS.

Build and test artifacts are excluded by `.gitignore`, `.dockerignore`, and the
npm package allowlist. The Docker build runs TypeScript, lint and hermetic tests
before assembling the non-root runtime image. No environment file is copied into it.
