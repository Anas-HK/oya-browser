# Login rig

A real IAM and a real mailbox to test the login paths against, because a
fixture agrees with whatever the code does and Keycloak does not.

| Path | What provides it |
|:---|:---|
| Password | Keycloak's own login form, and its "Invalid username or password." |
| TOTP | A pre-seeded authenticator credential on `alice` |
| Account lockout | Brute-force protection, `failureFactor: 2`, permanent |
| Email codes | Mailpit's JSON API, the shape `MfaConfig`'s `email` type polls |

## Run it

```bash
./run-logins.sh            # use whatever is on :8080, or start Keycloak; then run both suites
./run-logins.sh --docker   # force the compose rig, which adds Mailpit
./run-logins.sh --down     # stop whichever rig is running
```

Needs a Chrome binary; without one the live half skips rather than fails.

Docker is optional. The JVM path wants the distribution unpacked once:

```bash
mkdir -p ~/.cache/oya-login-rig && cd ~/.cache/oya-login-rig
curl -fLO https://github.com/keycloak/keycloak/releases/download/26.7.4/keycloak-26.7.4.zip
unzip -q keycloak-26.7.4.zip
```

Keycloak 26 needs a JDK 21; `run-logins.sh` defaults `JAVA_HOME` to
Homebrew's `openjdk@21`. Realm changes are picked up by `--down` then a
re-run, which re-imports from `data/import`.

## What each suite covers

`run-logins.mjs` — against Keycloak, a real IAM that enforces its own rules:
password, TOTP, a refused password reported rather than retried, the attempt
budget, and the account actually disabling (checked through the admin API).

`run-shapes.mjs` — against a fixture portal, the shapes Keycloak cannot show:
an account-first page (the Microsoft and Okta two-page flow), a code prompt
with one box per digit, a CAPTCHA standing in front of a form, and a page that
names a lockout. Nothing here solves a CAPTCHA; the rule under test is that a
run notices one and hands over instead of looping on the form behind it.

## The accounts

| Who | Password | Second factor |
|:---|:---|:---|
| `alice` | `hunter2-secret` | TOTP, seed `GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ` |
| `bob` | `hunter2-secret` | none — the lockout fixture |
| `admin` | `admin` | none — Keycloak's own console, realm `master` |

Keycloak stores the OTP secret as the raw string `12345678901234567890`, whose
base32 form is the RFC 6238 SHA-1 seed already pinned in
`server/tests/unit/modules/challenges/totp.test.ts`. So a code this rig accepts
is a code those vectors describe — the rig tests the wiring, the vectors test
the arithmetic.

- Portal (what the persona signs in to): <http://127.0.0.1:8080/realms/oya-test/account>
- Keycloak admin: <http://127.0.0.1:8080/admin>
- Mailpit: <http://127.0.0.1:8025>

## What it does not cover

Keycloak has no native email-OTP step in its default browser flow — its mails
carry links, not six-digit codes. The email-code path (`extractCode`, relay
polling, staleness) stays covered by the fixtures in
`server/tests/integration/login-auto.test.js`. Mailpit is here so the relay
plumbing has a real endpoint to poll, and for whatever mail Keycloak does send.
