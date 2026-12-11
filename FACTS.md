# FACTS.md: the only source for public claims

Every compliance, security, pricing and customer claim on oyabrowser.com must trace to a line here.
A line marked **CONFIRM** is what the site says today, pre-filled from its source; change it if it is
wrong, then mark it **OK**. A line marked **FILL IN** has no source yet; nothing gets published on it
until you fill it in.

> This repository is public. Do not write a customer's name or metrics here until that customer has
> approved being named publicly, or keep that section in a private copy.

## 0. Wording decision (applies site-wide)

- **CONFIRM** The site says "HIPAA compliant" (HIPAA mode, on Oya Cloud and self-hosted) and "we sign
  BAAs". Approved by you on 2026-11-08. Alternative: "supports HIPAA workflows" everywhere.
  Never "HIPAA certified".
  Decision: ______

## 1. BAA

- **CONFIRM** Who gets one: the Enterprise plan ("PHI workloads under a signed BAA",
  `ui/src/app/_home/pricing-content.ts`). Free, Developer and Startup do not.
- **CONFIRM** How to request it: sales-assisted, from enterprise.oyabrowser.com/trust or sales@getoya.ai
  (`/baa`). Not self-serve.
- **CONFIRM** Self-hosted HIPAA mode: does the customer sign a BAA with Oya at all? `/baa` says it "runs
  entirely in your own cloud" and the home FAQ says "we sign BAAs". Which is it: BAA offered,
  not needed (Oya never touches PHI), or both? ______
- **CONFIRM** Community (free, self-hosted up to 5 browsers): not covered by a BAA. ______
- **CONFLICT** `/baa` says Oya signed BAAs with Google Cloud, Vertex AI and Sentry on 2026-10-07, but
  `compliance/baas.json` lists Google Cloud, Supabase and the model provider with no signed date
  (`null`). Which is current? ______

## 2. Deployment options

- **CONFIRM** Desktop app: free, macOS and Windows, local MCP. Not for PHI under a BAA. ______
- **CONFIRM** Oya Cloud: browsers Oya runs. HIPAA mode is a per-project setting.
- **CONFIRM** Self-hosted: Docker one-liner, ECS, GCP, Kubernetes (`docs/self-hosting.md`).
- **CONFIRM** Third-party browser providers the control plane can route to: Browserbase, Steel, Anchor,
  Browser Use (llms.txt). Any CDP / Chrome endpoint as well? ______
- **CONFIRM** HIPAA mode uses no outside browser vendors, proxies or CAPTCHA solvers (`/baa`).

## 3. Where data lives, retention, encryption

- **CONFLICT** Oya Cloud data path. `/trust` lists Supabase (database, recordings) and Daytona (cloud
  browser sandboxes) as subprocessors. `/baa` says HIPAA mode runs on a dedicated GKE cluster with
  Cloud SQL and Vertex AI. Confirm: is HIPAA mode a separate stack from standard Oya Cloud? ______
- **CONFIRM** Self-hosted: pages, recordings and audit records stay in the customer's infrastructure
  (`/trust`).
- **CONFIRM** Self-hosted metadata that leaves the customer's network: the license check sends an
  identifier, software version, browsers connected and peak concurrent browsers (`LICENSE.md` line 48).
  No page content or PHI? ______ (A "keep PHI in your VPC" page should state this plainly.)
- **CONFIRM** Recordings expire after 7 days by default; audit records kept six years (`/trust`, `/baa`).
- **CONFIRM** Encryption: TLS in transit; credentials, MFA seeds, cookies, proxy credentials and
  recordings sealed with AES-256-GCM, tenant-bound, with key rotation (`/trust`).
- **CONFIRM** Encryption at rest for the database itself (Cloud SQL / Supabase default disk
  encryption)? ______
- **CONFIRM** Audit: append-only, hash-chained, database refuses edits and deletes, chain head anchored
  outside it; every read of ePHI audited (`/trust`, `/baa`).
- **CONFIRM** Access control: TOTP MFA, owner / operator / viewer roles per project, hashed API keys,
  staff impersonation audited (`/trust`). SSO / SAML? ______

## 4. Certifications and attestations

- **CONFIRM** SOC 2 Type I: the site says "we hold a SOC 2 Type I report" in about 8 places. My notes
  from 2026-11-08 only say "Type II audit in progress". Does the Type I report exist, and its date? ______
- **CONFIRM** SOC 2 Type II: audit in progress. Expected date, if public: ______
- **CONFIRM** HIPAA Security Rule: 14 of 15 controls verified, evidence regenerated 2026-10-11
  (`/baa`). Still current? Which control is open? ______
- **FILL IN** HITRUST: ______ (or "none")
- **FILL IN** Third-party penetration test: ______ (or "none yet")
- **CONFIRM** AWS Partner; AWS and Google for Startups (my notes, 2026-11-08). ______

## 5. Licensing

- **CONFIRM** `@oya-ai/browser` (SDK) and `@oya-ai/cli`: MIT (`LICENSE.md`).
- **CONFIRM** Everything else (control plane, desktop app): Sustainable Use License 1.0, free for
  internal use up to 5 concurrent self-hosted cloud browsers; more needs a commercial license
  (`LICENSE.md`).
- **CONFLICT** `/pricing` Enterprise card says "Self-hosting above 50 cloud browsers"; `LICENSE.md` and
  llms.txt say 5. Which number? ______
- **CONFIRM** Python SDK `oya-browser` license: ______

## 6. Pricing (from `ui/src/app/_home/pricing-content.ts`)

- **CONFIRM** Free: $0, desktop app, 500 agent steps/month, 1 cloud browser hour.
- **CONFIRM** Developer: $500/month, 100 browser hours, 1 GB proxy, 5,000 agent steps, extra hours $0.10.
- **CONFIRM** Startup: $2,500/month, 500 browser hours, 5 GB proxy, 50,000 agent steps, extra hours $0.08.
- **CONFIRM** Enterprise: custom; PHI under a signed BAA.
- **CONFIRM** Overage: $8/GB proxy, $0.002/agent step.

## 7. Customers and pilots

- **FILL IN** Customers or pilots you may name publicly, each with written approval:

| Name | Approved by (role) and date | Workflow | Before | After | Quote (verbatim, approved) |
|:---|:---|:---|:---|:---|:---|
| ______ | ______ | ______ | ______ | ______ | ______ |

- **CONFIRM** Anonymous metric on the site and in my notes: prior auth went from 22-26 minutes to under
  2 minutes. Whose data is this, and may it appear unattributed ("a revenue-cycle team")? ______

## 8. Amazon Nova Act comparison (needed for the new page)

Nothing to confirm from you except: has Oya been compared with Nova Act in a sales conversation, and
is there anything about it you do **not** want said? ______ (Competitor facts will be cited from
Amazon's public docs, with anything unverified marked "check vendor".)
