# Portal

Three provider-portal fixtures for testing **Oya Browser and its control plane**.
The sites retain visible MOCKED labels. Prompts are environment-independent;
URLs and request values arrive through the SDK's `data` object, while sign-in
credentials and MFA belong to the active Oya profile.

```sh
docker compose up -d --build --wait
```

Open [localhost:4400](http://localhost:4400). Requires Docker with Compose;
the first build needs internet access. No repository checkout or host Node is needed.

Follow [the test guide](docs/testing.md) to configure your server, provision three
profiles through the SDK, run a prompt, save its generated playbook, and replay it.
**No prewritten playbooks are included.** Generated artifacts live in `test-results/`
and on your control plane, and are excluded from the portable package.

```text
src/          TypeScript server, portal domains, delivery adapters, SDK runner
public/       Local stylesheets and images
automation/   Parameterized prompt and SDK scenario data
tests/       Unit, HTTP integration, browser tests, reference captures
scripts/      Portable package builder
docs/         One customer test guide
```

For contributors, see [ARCHITECTURE.md](ARCHITECTURE.md).

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:browser
npm run package
```

The package builder uses npm's allowlist and produces `dist/portal-0.4.0.tgz`.
Secrets, environment files, generated playbooks, run results, caches and personal
browser state are never included. Node 22.18+ is needed only for non-Docker development.

UI fidelity is incomplete for uncaptured authenticated screens. Passing fixture
runs proves workflow behavior against these sites, not equivalence to a payer's
production UI. The test guide records the current scope.
