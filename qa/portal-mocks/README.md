# Mock provider portals for Oya Browser

Three look-alike prior-authorization portals (Availity, Carelon, RadMD) that run on
your machine, plus short Oya SDK scripts that drive them. Every page is marked
MOCKED and every patient is invented, so you can let an agent submit requests freely.

```text
server/   the portals: a dependency-light Node server, run in Docker
client/   SDK scripts you run and copy from
```

Everything runs from this folder. Needs [Docker](https://docs.docker.com/get-docker/) and
[Node 22.18+](https://nodejs.org/) (`nvm use` picks the right one).

## The whole demo in one command

```sh
npx oya-cp-demo
```

This copies the demo into `./oya-cp-demo` and opens its menu; every command below works the same
way (`npx oya-cp-demo full`, `npx oya-cp-demo run radmd`, ...). Run it again from the same folder
and it reuses that copy, with your key and profiles. From a checkout, `./scripts/demo.sh` does the
same.

A menu opens: run the full demo, run chosen portals, install and start, replay playbooks, check
versions, open the portals in your browser, or clean up. Every step shows what happened and the
links to check it (press `o` to open them). The full demo checks Docker and Node, asks for your Oya
API key once (saved to `client/.env`), installs, starts the portals, creates the profiles, then runs
the prompt on RadMD (its sign-in code emailed to your Gmail and read by the Oya server) and on
Availity, saving each as a playbook. Every run starts its own Oya cloud browser on your Oya server's
workers and prints a link to watch it live (see [Where it runs](#where-it-runs)).

It also runs straight through without the menu:

```sh
./scripts/demo.sh full             # everything
./scripts/demo.sh run radmd        # chosen portals
./scripts/demo.sh install          # install, check versions, start, create profiles
./scripts/demo.sh replay availity  # replay saved playbooks
./scripts/demo.sh versions | open | clean
```

On an Oya server or SDK older than 1.0.128 it still runs: it says what behaves differently and how
to update. On a server that is not set up to start cloud browsers, each run says which setting is
missing and uses the [Oya desktop app](https://oyabrowser.com/#download) instead: keep it open. Step logs are in
`.demo-logs/`. The sections below do the same by hand.

## 1. Start the portals

```sh
npm start
```

| What                           | Where                                                   |
| ------------------------------ | ------------------------------------------------------- |
| Launcher: accounts and members | http://localhost:4400                                   |
| Availity                       | http://availity.mock.localhost:4400                     |
| Carelon                        | http://providerportal.mock.localhost:4400               |
| RadMD                          | http://radmd.mock.localhost:4400                        |
| Verification codes sent to you | http://localhost:4400/mock/inbox                        |
| Requests submitted so far      | http://localhost:4400/mock/requests (JSON: /mock/state) |

Every password is `Mock!Pass2026`. Stop with `npm stop`.

## 2. Run a prompt with the SDK

Needs an API key from the Oya dashboard. If your Oya server cannot start cloud browsers, also the
[Oya desktop app](https://oyabrowser.com/#download) on this machine. The client talks to `https://browser-automation-development.manta.health`
(`OYA_BASE_URL` in `client/.env`); point it at another Oya server by changing that line.

```sh
npm install
cp client/.env.example client/.env   # paste your OYA_API_KEY
npm run versions            # your Oya server and the SDK must be 1.0.128 or newer
npm run setup               # once: profiles MOCKED availity, carelon and radmd, each with its login
npm run prompt availity     # the agent submits one request, then it is saved as a playbook
npm run replay availity     # the same steps again, without the LLM (the agent steps in if a step no longer fits)
npm run clean               # delete the mock profiles and their playbooks from the server
```

### Where it runs

Each run starts an Oya cloud browser as that portal's profile (`MOCKED availity`, `MOCKED carelon`
or `MOCKED radmd`): a sandbox on your Oya server's workers, such as a Fargate task on Amazon ECS. It
prints a live view link, and the browser is stopped when the run ends, however it ends.

The portals run on your machine, where a cloud browser cannot reach them. So each run also opens a
[Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/do-more-with-tunnels/trycloudflare/)
(a Docker container, no account): a temporary public `https://….trycloudflare.com` address that
serves only that run's portal, closed when the run ends. The portal's login is saved on its profile
for that address. The cloud browser needs outbound internet access to reach it (on ECS, through the
NAT gateway). For a real portal, which is already public, none of this is needed: start the browser
and go.

If the server is not set up to start cloud browsers (it says which setting is missing, often
`OYA_PUBLIC_WS_URL`), the run uses your Oya desktop app instead, on the portal's local address with no
tunnel. The first such run pairs the app, and each one switches it to the portal's profile: confirm
the Connect prompt in the app when it appears.

Each run signs in first, as its own step: the agent uses the profile's stored login and
authenticator code without seeing either. Then the request runs as a second `ask()`, and only
that one is saved as the playbook, so a replay never depends on a recorded login.

### Each portal

**Availity** signs in with the authenticator app, with nothing to type.

```sh
npm run prompt availity
npm run replay availity
```

**Carelon** also signs in with the authenticator app, and uploads `client/files/clinical-notes.pdf`
at its clinical documentation step. The review page and `/mock/state` show the file's name and size.

```sh
npm run prompt carelon
npm run replay carelon
```

**RadMD** only emails its sign-in code. With [real Gmail](#real-gmail-for-radmds-code) set up,
the portal emails the code to your Gmail and the Oya server reads it from there, with nothing to
type. Without it, the run stops and asks you for the code in the terminal (it is also in
`/mock/inbox`).

```sh
npm run prompt radmd
npm run replay radmd        # signs in from scratch, so a new code is emailed and read again
```

After any run, http://localhost:4400/mock/state lists what was submitted. Every run resets the
portals first, so each one starts signed out with only the seeded requests on file.

What each file in `client/` shows:

| File         | SDK calls                                                                                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `setup.ts`   | `profiles.create`, `profiles.setCredentials`, `profiles.setMfa`                                                                                                               |
| `session.ts` | `browser.start()` for a cloud browser, `liveViewUrl()`, `desktop.connect` when there is none, signing in with `browser.submit()`, answering a code through `onHumanAttention` |
| `run.ts`     | `browser.ask(prompt, { data })`, `toPlaybook`                                                                                                                                 |
| `replay.ts`  | `browser.play(name, data)`, with auto-heal                                                                                                                                    |
| `login.ts`   | `profiles.setCredentials`, `profiles.setMfa` for one site address                                                                                                             |
| `tunnel.ts`  | the per-run Cloudflare tunnel to a portal on this machine (no SDK calls)                                                                                                      |
| `clean.ts`   | `profiles.remove`, `playbooks.remove`                                                                                                                                         |
| `prompt.txt` | the instructions, with `{{placeholders}}` and no data                                                                                                                         |
| `cases.ts`   | portal URLs, test logins, and the request values                                                                                                                              |
| `files/`     | `clinical-notes.pdf`, passed with `file()` and uploaded on Carelon                                                                                                            |

Edit `prompt.txt` or the values in `cases.ts` and run again. Passwords never go in the
prompt: they sit on the profile, and the agent types them without reading them.

## Customer demo: Availity in the desktop app, with control

This shows a customer the agent working in front of them, and a person taking the wheel and giving it
back. It runs in the [Oya desktop app](https://oyabrowser.com/#download) on your machine, never a cloud
browser, so there is no tunnel and nothing to watch in a second window.

Before the call: start the portals (`npm start`), run `npm run setup` once, open the desktop app, and
share its window.

```sh
./scripts/demo-availity.sh          # checks Docker, the key and the app, starts the portals, runs the agent
./scripts/demo-availity.sh replay   # the saved playbook instead, without the LLM
npm run desktop availity            # just the run: `npm run prompt availity` in the desktop app
```

1. The app switches to the **MOCKED availity** profile (confirm **Connect** if it asks) and signs in.
   The toolbar says the agent is driving; the page is watch-only and each action is highlighted as the
   agent makes it.
2. While it fills the request, click **Take control** in the toolbar. The agent stops, and the page is
   yours: point at a field, correct a value, show that nothing happens without a person's say-so.
3. Click **Release** (or **Resume** when the agent paused to ask). The agent reads the page again and
   carries on from where it is.
4. It submits and answers DONE with the reference. Show it at
   [localhost:4400/mock/requests](http://localhost:4400/mock/requests), then save time on the next take
   with `OYA_DESKTOP=1 npm run replay availity` (the playbook, without the LLM).

Every page is marked MOCKED and the patient is invented, so a submit is safe. Run it once before the call:
it resets the portal at the start of every run, so you can repeat it as often as you like.
`OYA_DESKTOP=1` in `client/.env` makes every script use the desktop app.

## 3. Use it in your own project

```sh
npm install @oya-ai/browser
```

Put `OYA_API_KEY` and `OYA_BASE_URL` in your environment, then copy the pattern from `client/run.ts`:

```ts
import { Oya } from '@oya-ai/browser';

const oya = new Oya();
await using browser = await oya.browser.start({ provider: 'oya-cloud', persona: profileId }); // stopped at the end of the block
const answer = await browser.ask(prompt, { data });
await browser.toPlaybook('my-flow'); // then browser.play('my-flow', data)
```

For a real portal, make a separate profile with its real login (`setup.ts` shows how)
and pass real `data`. Check a playbook against the real site before relying on it:
these mocks copy the real portals' flow, not every screen.

## Real Gmail for RadMD's code

RadMD's code travels through a real mailbox, the way it would on the real portal: the mock portal
emails it to your Gmail, and the Oya server reads it through a Gmail factor that `npm run setup`
puts on the **MOCKED radmd** profile. The client never reads your mail or the code. It takes about
15 minutes, once.

You need a Gmail account with [2-Step Verification](https://myaccount.google.com/security) turned
on. One account can both send and receive the codes; the steps below assume that.

### Part A: let the mock portal email the code to your Gmail

1. Open [App passwords](https://myaccount.google.com/apppasswords), name one `Portal mocks`, and
   copy the 16-character password it shows.
2. Create the portal server's settings:

   ```sh
   cp server/.env.example server/.env
   ```

3. In `server/.env`, set:

   ```dotenv
   MOCK_EMAIL_PROVIDER=gmail
   GMAIL_USER=you@gmail.com
   GMAIL_APP_PASSWORD=abcdefghijklmnop
   MOCK_EMAIL_TO=you@gmail.com
   ```

4. Restart the portals: `npm start`. From now on every mock account's email goes to `MOCK_EMAIL_TO`.

### Part B: give Oya read-only access to that Gmail

Oya reads the mailbox through Google's Gmail API, which needs an OAuth client and a refresh token.

1. **Create a Google Cloud project.** Open [Google Cloud Console](https://console.cloud.google.com/),
   click the project picker at the top, then **New project**, name it `Oya portal mocks`, and create it.
2. **Turn on the Gmail API.** Open the [Gmail API page](https://console.cloud.google.com/apis/library/gmail.googleapis.com)
   for that project and click **Enable**.
3. **Set up the consent screen.** Open [OAuth consent screen](https://console.cloud.google.com/apis/credentials/consent):
   choose **External**, fill in the app name and your email, and save. Under **Audience** (or
   **Test users**), add your Gmail address. Leave the app in **Testing**. On a Google Workspace
   address (your own domain), choose **Internal** instead: no test users, and the token never
   expires after 7 days.
4. **Create the OAuth client.** Open [Credentials](https://console.cloud.google.com/apis/credentials),
   click **Create credentials, OAuth client ID**, choose **Web application**, and under
   **Authorized redirect URIs** add exactly `https://developers.google.com/oauthplayground`.
   Create it and copy the **Client ID** and **Client secret**.
5. **Get the refresh token.** Open the [OAuth 2.0 Playground](https://developers.google.com/oauthplayground):
   1. Click the gear icon (top right), tick **Use your own OAuth credentials**, and paste the
      client ID and secret.
   2. In **Step 1**, type `https://www.googleapis.com/auth/gmail.readonly` in the box under the
      list and click **Authorize APIs**. Sign in with your Gmail and allow access. (Google warns
      the app is unverified; click **Continue**: it is your own app.)
   3. In **Step 2**, click **Exchange authorization code for tokens** and copy the **Refresh token**.
6. **Hand it to setup.** Put the three values in `client/.env`:

   ```dotenv
   GMAIL_CLIENT_ID=…apps.googleusercontent.com
   GMAIL_CLIENT_SECRET=GOCSPX-…
   GMAIL_REFRESH_TOKEN=1//…
   ```

   and run `npm run setup`. It gives the **MOCKED radmd** profile a Gmail factor for
   `radmd.mock.localhost`, searching only emails titled "RadMD (mock) verification code":

   ```text
   MOCKED radmd (p-…): login and Gmail saved for radmd.mock.localhost; Oya reads the emailed code
   ```

   The values go to your Oya server, which stores them sealed and reads the mailbox itself. Every
   `npm run setup` saves them again, so `npm run clean` followed by `npm run setup` restores it.

### Part C: run it

```sh
npm run prompt radmd
npm run replay radmd
```

Keep Gmail open: each run's sign-in code arrives there ("RadMD (mock) verification code"), and
the run continues on its own a few seconds later, with no prompt in the terminal. The agent never
sees the code. `http://localhost:4400/mock/requests` shows the submitted request.

**Good to know**

- Access is read-only (`gmail.readonly`): Oya can find a code but cannot send, change or delete mail.
- With an **External** consent screen in **Testing**, Google expires the refresh token after 7 days.
  Repeat step 5 and paste the new token into the profile. An **Internal** (Workspace) app does not expire.
- `npm run clean` deletes the profile and its factor; `npm run setup` recreates both from `client/.env`.
- `client/setup.ts` shows the call: `oya.profiles.setMfa(profileId, { domain, type: 'gmail', clientId, clientSecret, refreshToken, query })`.

Texted codes can go to a real phone the same way through Twilio: see `server/.env.example`.

## Working on the code

One `npm install` sets up both packages (npm workspaces), with shared TypeScript, ESLint
and Prettier settings. VS Code picks up the recommended extensions and formats on save.

| Command                | What it does                                                      |
| ---------------------- | ----------------------------------------------------------------- |
| `npm run dev`          | the portals without Docker, restarting on every save              |
| `npm run check`        | typecheck, lint, format check and tests: what must pass           |
| `npm run format`       | fix formatting                                                    |
| `npm run test:browser` | real-browser tests (`npx playwright install chromium` once first) |
| `npm run package`      | run the check, then build `dist/portal-mocks.zip`                 |

TypeScript runs directly on Node (type stripping), so there is no build step.
[server/ARCHITECTURE.md](server/ARCHITECTURE.md) maps the server code.
