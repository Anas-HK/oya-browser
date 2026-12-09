# Test Oya through the portal fixtures

This guide starts the test sites, provisions isolated profiles on **your Oya
server using the SDK**, then exercises prompt → generated playbook → replay.
It does not deploy the Oya control plane or submit requests to real payer portals.

## 1. Start the sites

Extract the package, open a terminal in its directory, and run:

```sh
docker compose up -d --build --wait
```

| Site                           | URL                                       |
| ------------------------------ | ----------------------------------------- |
| Launcher and fixture accounts  | http://localhost:4400                     |
| Availity                       | http://availity.mock.localhost:4400       |
| Carelon                        | http://providerportal.mock.localhost:4400 |
| RadMD                          | http://radmd.mock.localhost:4400          |
| Captured verification messages | http://localhost:4400/mock/inbox          |
| Local email viewer             | http://localhost:8025                     |

The fixtures run independently of Oya. Use your own Oya desktop on this same
machine for automation: localhost refers to the browser's machine. A remote
browser needs reachable fixture URLs configured in `.env` instead.

## 2. Configure and provision the control plane

Copy `.env.example` to `.env`. Fill `OYA_BASE_URL` with your control-plane URL and
`OYA_API_KEY` with your project key. Keep all real credentials in this local file.
Apply changes and provision the server-side profiles:

```sh
docker compose up -d --force-recreate --wait
docker compose exec portals node src/cli/index.ts setup
```

The SDK creates or reuses **MOCKED Availity**, **MOCKED Carelon**, and **MOCKED RadMD**.
Each receives only its portal's fixture credentials and supported authenticator
factor. No cookies are copied, and no prewritten playbooks are installed.
`setup` is for these test profiles only; do not use it to overwrite production profiles.

Pair your own Oya desktop to this control plane and select the relevant profile.
Inspect connected IDs:

```sh
docker compose exec portals node src/cli/index.ts doctor
```

Set the corresponding `.env` entry (`AVAILITY_BROWSER_ID`, `CARELON_BROWSER_ID`,
`RADMD_BROWSER_ID`) to **your own** connection ID. Recreate the service after `.env`
changes. The runner rejects a disconnected browser or mismatched profile; it
never automatically chooses a colleague's connection. Refresh IDs after switching
profiles if Oya creates a new connection.

## 3. Run a prompt, then save the generated playbook

Select the matching desktop profile, then:

```sh
docker compose exec portals node src/cli/index.ts login availity
docker compose exec portals node src/cli/index.ts run availity
```

Repeat using `carelon` or `radmd`. Login resolves credentials and MFA from the
active Oya profile; neither passwords nor usernames are embedded in the prompt.
If Gmail/SMS requires operator input, complete it in your browser and press Enter
when the interactive runner asks. RadMD has no default authenticator factor, so
its email code may require this intervention even in local capture mode.

`automation/prompts/authorize.txt` contains only instructions and placeholders.
`automation/cases.json` supplies request values. The SDK runner executes:

```ts
const answer = await browser.ask(prompt, { data });
// Save only after the prompt confirms completion.
const playbook = await browser.toPlaybook(name);
```

No browser steps are predetermined. Oya generates and saves the playbook from
what actually ran. The server stores it; this installation saves its returned
name, metadata and code under `test-results/` in a Docker volume. A failed or
unconfirmed prompt produces no new playbook. Review the portal's confirmation
and `/mock/state` ledger before replaying. A model's DONE response alone is not
a substitute for reviewing the resulting request.

## 4. Replay the generated flow

Reset the fixtures, sign in again, then replay the learned authorization flow:

```sh
docker compose exec portals node -e "fetch('http://localhost:4400/mock/reset',{method:'POST'})"
docker compose exec portals node src/cli/index.ts login availity
docker compose exec portals node src/cli/index.ts replay availity
```

The runner calls `browser.play(generatedName, data, { autoHeal: false })`. It reads
the name created by the previous prompt run; it never uses a hardcoded playbook.
Check the replay result and ledger for exactly one matching submission. Reset
clears all three portals' sessions and ledger, so test sequentially.

Copy generated evidence to your machine when needed:

```sh
docker compose cp portals:/app/test-results ./results
```

To reuse the same prompt after testing, supply the appropriate production `data`
object and production profile through your application’s SDK integration.
`start`, patient, provider, procedure, clinical answers, duplicate handling and
`submit_authorized` are parameters. Credentials remain on the production profile.
A generated flow still needs verification against the actual site's DOM and
navigation before being used there; mock UI matching is not complete. This
package never automatically switches a test run to production.

## Optional: Gmail and Twilio delivery

**Gmail:** enable [2-Step Verification](https://myaccount.google.com/security),
then create an [App Password](https://myaccount.google.com/apppasswords) named
`Portal QA`. Google documents the requirements [here](https://support.google.com/mail/answer/185833).
Use that app password, not your Google sign-in password. If your account policy
disables app passwords, ask your administrator; this adapter does not implement OAuth.

```dotenv
MOCK_EMAIL_PROVIDER=gmail
GMAIL_USER=sender@gmail.com
GMAIL_APP_PASSWORD=your-app-password
MOCK_EMAIL_TO=recipient@gmail.com
OYA_MFA_METHOD=email
```

**Twilio:** in [Twilio Console](https://console.twilio.com/), obtain your Account
SID, Auth Token and an SMS-capable sender number. Use your own recipient phone
in international format. Trial accounts require a verified recipient; complete
any sender registration Twilio requires. See [trial setup](https://www.twilio.com/docs/usage/tutorials/how-to-use-your-free-trial-account).

```dotenv
MOCK_SMS_PROVIDER=twilio
TWILIO_ACCOUNT_SID=ACyour-account-sid
TWILIO_AUTH_TOKEN=your-auth-token
TWILIO_FROM_NUMBER=+1your-twilio-number
MOCK_SMS_TO=+1your-phone-number
OYA_MFA_METHOD=sms
```

Recreate the service after editing `.env`. Gmail/SMS challenges use profile
factors where configured, otherwise the operator enters the received code.
Provider acceptance appears in `/mock/inbox`; it does not prove final receipt.
Twilio's normal charges apply. No automatic delivery retries are sent.
Leave both providers as `local` for offline fixture capture after the initial build.

## Checks and lifecycle

```sh
docker compose ps
docker compose logs --tail=50 portals
docker compose exec portals node --test tests/integration/http.test.ts
docker compose down
```

Use `docker compose down -v` only when you also intend to remove generated test
artifacts. The fixture ledger is in memory and clears on restart.
For source development: `npm ci`, `npm run check`, then `npx playwright install
chromium` and `npm run test:browser`. Provider and SDK unit tests are hermetic;
interactive SDK commands intentionally use your configured Oya server.

## Current visual scope

Public sign-in layouts and selected authenticated fields have captured references.
RadMD patient, physician and procedure Step 3 fields retain observed IDs/names;
Availity's signed-in shell and authorization catalog are reconstructed from captures.
RadMD Step 4 onward, most authorization/clinical screens and MFA layouts remain
approximations. SMS choices are deliberate fixture extensions. Production APIs,
CAPTCHA, WebForms state and real security implementations are not reproduced.
The MOCKED title and banner remain visible on every fixture page. Reference
captures under `tests/references/` exclude authenticated account and patient data.
