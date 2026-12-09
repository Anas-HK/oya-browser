# Server architecture

The portal server: three mock payer portals on one port, told apart by host name.
No Oya code; the SDK scripts that drive it live in `../client/`.

```text
src/
  app/          entry point (server.ts), static assets, launcher and /mock/* test helpers
  core/         shared services behind one facade (core/index.ts)
    config.ts     every setting read from the environment
    http.ts       cookies, bodies, responses, escaping, lookup(), pick()
    sessions.ts   cookie sessions per portal
    accounts.ts   fixture logins and lockout
    mfa.ts        TOTP, emailed and texted codes
    state.ts      in-memory state, cleared by POST /mock/reset
    page.ts       the shared page shell and MOCKED banner
  portals/      one folder per portal: index.ts (routes), layout.ts, a file per screen group,
                views.ts (markup), scripts.ts (JavaScript that runs in the page)
  views/        pages every portal shares, and the HTML template engine
  messaging/    email and SMS delivery: Mailpit (local), Gmail, Twilio
  fixtures/     the invented world: accounts, members, providers, seeded authorizations
  types/        shared types
tests/
  unit/         pure functions, mirroring src/
  integration/  the real server over HTTP
  browser/      the real server in Chromium, with every non-local request blocked
```

## Conventions

- **Routing** is a command table per portal (`ROUTES: Record<"METHOD path", Handler>`),
  read through `lookup()`, which only matches own keys.
- **Form input** is read with `pick(await bodyOf(req), 'field', …)`: the handler names the
  fields it uses and gets strings back, `''` when a field is missing.
- **HTML templates** in `views/templates/` fill `{{slots}}`. A slot is escaped unless its
  value is wrapped in `markup()`, so forgetting to escape cannot inject into a page.
  Template names are a type, so a typo fails the typecheck. Inline markup escapes with `esc()`.
- **Settings** come from `core/config.ts` (and `messaging/config.ts` for delivery
  credentials). Nothing else reads `process.env`.
- **Numbers** get a name. A number used in one module is a constant in that module;
  `core/constants.ts` holds only the ones shared across modules.
- **Page contracts**: element IDs, field names and URLs copy the real portals, because
  automation depends on them. Change them only on purpose.

## Quality gates

`npm run check` at the repo root runs all of these:

- TypeScript: `strict` with `noUncheckedIndexedAccess`, over source and tests.
- ESLint: typescript-eslint's strict and stylistic type-checked presets. Functions are
  at most 10 lines; portal renderers may reach 50 so a captured page stays in one piece.
- Prettier formatting.
- Tests, using Node's built-in runner. Delivery tests replace the network with fakes, and
  the integration and browser suites start their own server with delivery switched off.

The Docker image holds only `src/`, `public/` and production dependencies, and runs as a
non-root user. `npm run package` runs the check before zipping, so a customer's build does not.
