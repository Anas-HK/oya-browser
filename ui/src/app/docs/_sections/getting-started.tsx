/**
 * Docs: get started (the quickstart, API keys, desktop sign-in and connecting),
 * and the SDK and CLI references.
 */
'use client';

import type { ReactNode } from 'react';
import { browserDownloads } from '@/lib/browser-downloads';
import {
  CodeBlock,
  InlineAnchor,
  InlineCode,
  InlineLink,
  NoteBox,
  SectionHeading,
  Step,
  Table,
  WarnBox,
} from '../_docs/blocks';
import { useDocsNav } from '../_docs/nav';

/** Rows of a table in the Desktop Sign-in section. */
const DOWNLOAD_ROWS_1: ReactNode[][] = [
  [
    'macOS (Intel + Apple Silicon)',
    <a
      key="mac"
      data-track="download_clicked"
      data-track-label="macOS"
      data-track-place="docs"
      href={browserDownloads[0].href}
      className="text-accent hover:text-accent-hover transition-colors"
    >
      Oya Browser.dmg
    </a>,
  ],
  [
    'Windows (x64)',
    <a
      key="win"
      data-track="download_clicked"
      data-track-label="Windows"
      data-track-place="docs"
      href={browserDownloads[1].href}
      className="text-accent hover:text-accent-hover transition-colors"
    >
      Oya Browser.exe
    </a>,
  ],
];

/** Rows of a table in the Connect section. */
/** The first run: do a task once with the model, save it, replay it without. */
const FIRST_RUN = `import { Oya } from "@oya-ai/browser";

const oya = new Oya();                          // reads OYA_API_KEY
const browser = await oya.browser.start({ provider: "oya-cloud" });

try {
  // 1. Do the task once, in plain language. The model works it out.
  await browser.ask(
    "On https://httpbin.org/forms/post order a medium pizza for {{name}} and submit it.",
    { data: { name: "Ada Lovelace" } },
  );

  // 2. Save that run as a playbook: Playwright steps, with your values as variables.
  const playbook = await browser.toPlaybook("pizza-order");
  console.log(playbook.variables);              // the inputs play() takes

  // 3. Replay it with new values. No model, no tokens.
  console.log(await browser.play("pizza-order", { name: "Grace Hopper" }, { autoHeal: false }));
} finally {
  await browser.close();                        // stop paying for it, even on an error
}`;

/** The Quickstart section: three steps from nothing to a replayed playbook. */
function Quickstart() {
  return (
    <>
      <SectionHeading id="quickstart" first>
        Quickstart
      </SectionHeading>
      <p className="mb-6">
        To try the SDK in the browser, open <InlineLink href="/dashboard?tab=playground">SDK Playground</InlineLink>,
        choose <strong>Getting started</strong> and press <strong>Play</strong>. To record and replay a task from your
        terminal, follow the steps below with an AI model configured in <strong>Settings → AI model</strong>.
      </p>
      <Step n={1} title="Get an API key">
        <p className="mb-3">
          Sign in to the <InlineLink href="/dashboard">console</InlineLink> as the project owner. Choose your project,
          open <strong>Home → Project API key</strong>, and select <strong>Show and copy API key</strong>. In your
          terminal, export the copied value.
        </p>
        <CodeBlock label="Terminal">{'export OYA_API_KEY=oya_...'}</CodeBlock>
      </Step>
      <Step n={2} title="Install the SDK">
        <CodeBlock label="Terminal">{'npm i @oya-ai/browser'}</CodeBlock>
      </Step>
      <Step n={3} title="Run a task, save it, replay it">
        <CodeBlock label="first-run.mjs">{FIRST_RUN}</CodeBlock>
      </Step>
      <QuickstartNext />
    </>
  );
}

/** Where to go after the first run, and the CLI route for people who would rather not write code yet. */
function QuickstartNext() {
  const { navigate } = useDocsNav();
  return (
    <>
      <p className="mb-3">
        Read <InlineAnchor onClick={() => navigate('playbooks')}>Playbooks</InlineAnchor> for variables, free-text
        fields and healing, or <InlineAnchor onClick={() => navigate('mcp-setup')}>MCP</InlineAnchor> to hand the
        browser to Claude or Cursor.
      </p>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">From a terminal instead</h3>
      <CodeBlock label="Terminal">{`npm i -g @oya-ai/cli
oya login && oya start
oya ask "find the pricing page on example.com"`}</CodeBlock>
      <NoteBox>
        Everything belongs to the API key: browsers, personas, cookies, playbooks, settings and usage. One key never
        sees another&apos;s. Choose the default browser provider in <strong>Settings → Browsers</strong>. To connect Oya
        Desktop and configure the model for Ask, follow{' '}
        <InlineAnchor onClick={() => navigate('onboarding')}>onboarding</InlineAnchor>.
      </NoteBox>
    </>
  );
}

/** Point readers to the four runnable programs and explain the Play and Copy actions. */
function PlaygroundGuide() {
  return (
    <>
      <h3 id="sdk-playground" className="text-base font-semibold mt-6 mb-2 text-text">
        SDK Playground
      </h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Open <InlineLink href="/dashboard?tab=playground">SDK Playground</InlineLink> in your project. Choose{' '}
        <strong>Getting started</strong> to read a page title, <strong>CDP</strong> to inspect the browser’s protocol
        version, <strong>Playbook</strong> to replay a navigation step, or <strong>Full example</strong> to combine
        navigation, tab inspection and CDP in one run.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        Change the lines marked <strong>Editable code</strong> and press <strong>Play</strong>. Oya starts a fresh cloud
        browser, runs your edits and closes it. Follow the browser in <strong>Live view</strong> and read the result in{' '}
        <strong>Output</strong>. Each example keeps its own edits while you switch tabs.
      </p>
      <p className="mb-4 text-[15px] leading-relaxed">
        <strong>Copy example</strong> copies the complete file shown in the editor, including your edits, SDK setup and
        cleanup. Expand <strong>Run locally</strong> for the install command and instructions for running the file with
        your project key on Node.js 22 or newer.
      </p>
    </>
  );
}

/** The SDK section. */
function Sdk() {
  return (
    <>
      {/* ============ SDK ============ */}
      <SectionHeading id="sdk">SDK</SectionHeading>
      <p className="mb-3 text-[15px] leading-relaxed">
        <InlineCode>@oya-ai/browser</InlineCode> is TypeScript with no runtime dependencies, shipped as ESM, CJS and
        types. Element IDs come from <InlineCode>analyze()</InlineCode> and are only valid until the page changes, after
        a navigation or a click that redraws, analyze again.
      </p>
      <PlaygroundGuide />
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Start a cloud browser from Node.js</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Install <InlineCode>@oya-ai/browser</InlineCode> and set <InlineCode>OYA_API_KEY</InlineCode> as in the
        quickstart. Save this example as <InlineCode>first-page.mjs</InlineCode> and run{' '}
        <InlineCode>node first-page.mjs</InlineCode>.
      </p>
      <CodeBlock label="first-page.mjs">{`import { Oya } from "@oya-ai/browser";

const oya = new Oya();
const browser = await oya.browser.start({ provider: "oya-cloud" });
try {
  await browser.goto("https://oyabrowser.com/docs");
  for (const tab of await browser.tabs()) {
    console.log(tab.title, tab.url);
  }
} finally {
  await browser.close();
}`}</CodeBlock>

      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Bring your own tools</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        <InlineCode>browser.cdpUrl</InlineCode> is our gateway URL, not the vendor&apos;s, point Playwright, Puppeteer,
        Stagehand or browser-use at it and you get routing, profile capture and session recording without any of them
        knowing this exists.
      </p>
      <CodeBlock>{`const browser = await oya.browser.start();
const pw = await chromium.connectOverCDP(browser.cdpUrl);`}</CodeBlock>
      <SdkPart2 />
    </>
  );
}

/** The SDK section, continued. */
function SdkPart2() {
  return (
    <>
      <p className="mb-3 text-[15px] leading-relaxed">
        The gateway also answers <InlineCode>/json/version</InlineCode> and <InlineCode>/json/list</InlineCode>, which
        is what lets those clients treat it as an ordinary browser.
      </p>
    </>
  );
}

/** The CLI section. */
function Cli() {
  return (
    <>
      {/* ============ CLI ============ */}
      <SectionHeading id="cli">CLI</SectionHeading>
      <CodeBlock>{`oya login                       Save an API key for this machine
oya init                        Model, browser provider, solver, desktop sign-in
oya start [--persona auto]      Start a browser and print its id
oya goto <url>                  Navigate (defaults to the newest browser)
oya ask "<prompt>"              Drive it in plain language
oya ls                          What is running
oya rm <id> | --all             Stop browsers
oya personas [new|rm <id>]      Identities and their concurrency
oya open                        Watch a browser work
oya playbooks                   Saved playbooks
oya playbooks export <name>     One playbook as JSON [--out <file>]
oya playbooks import <file>     Save an export here [--name <n>] [--replace]
oya config [key=value ...]      This key's settings
oya usage                       What this key has spent
oya stealth-test [--live]       Score this deployment against bot detectors`}</CodeBlock>
      <p className="mb-3 text-[15px] leading-relaxed">
        Flags and <InlineCode>OYA_API_KEY</InlineCode> / <InlineCode>OYA_BASE_URL</InlineCode> beat the saved file, so
        CI never needs <InlineCode>oya login</InlineCode>. The key is stored at{' '}
        <InlineCode>~/.oya/config.json</InlineCode>, mode 600.
      </p>
    </>
  );
}

/** The Create API Key section. */
function CreateKey() {
  return (
    <>
      {/* ============ CREATE KEY ============ */}
      <SectionHeading id="create-key">API keys</SectionHeading>
      <p className="mb-3 text-[15px] leading-relaxed">
        Sign in with the project owner account and select your project in the{' '}
        <InlineLink href="/dashboard">dashboard</InlineLink>. Choose <strong>Show and copy API key</strong> on Home, or
        open <strong>Settings → API key</strong>.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        Set <InlineCode>OYA_API_KEY</InlineCode> in the environment where your SDK or CLI runs. The key can start
        browsers and access resources in that project. Keep it out of source control and shared examples.
      </p>
    </>
  );
}

/** The Desktop Sign-in section. */
function Download() {
  return (
    <>
      {/* ============ DOWNLOAD ============ */}
      <SectionHeading id="download">Desktop sign-in</SectionHeading>
      <p className="mb-3 text-[15px] leading-relaxed">
        For browsers on Oya infrastructure, the desktop app is a one-time step: log into the sites your agents need, and
        those cookies move to the remote browsers, which run the same fingerprint as that identity. The agent arrives
        already signed in, and the site sees one device returning rather than a fleet sharing an account.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        In <strong>Settings → Browsers</strong>, choose <strong>Open desktop</strong>. During onboarding, choose{' '}
        <strong>Connect desktop</strong>. Oya builds an <InlineCode>oya://</InlineCode> link carrying a single-use
        pairing code, never your API key, because a protocol URL is reachable by any page you visit and lands in OS logs
        on the way. The app exchanges that code over HTTPS with the server the link names.
      </p>
      <WarnBox>
        The desktop app asks before connecting, naming the destination host, with Cancel as the default. Connecting
        shares that browser&apos;s cookies and logged-in sessions with the control plane it dials, so if a web page
        opened the dialog rather than your own dashboard, cancel it.
      </WarnBox>
      <Table headers={['Platform', 'Download']} rows={DOWNLOAD_ROWS_1} />
      <p className="mb-3 text-[15px] leading-relaxed">
        <strong>macOS:</strong> Open the .dmg and drag the app to Applications. The build is signed and notarized, so it
        opens normally. If an older download is blocked, right-click the app → Open → Open.
      </p>
      <DownloadPart2 />
    </>
  );
}

/** The Desktop Sign-in section, continued. */
function DownloadPart2() {
  return (
    <>
      <p className="mb-3 text-[15px] leading-relaxed">
        <strong>Windows:</strong> Run the .exe installer and follow the setup prompts.
      </p>

      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Running multiple instances</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        To open multiple browser windows (e.g. different accounts or different API keys):
      </p>
      <CodeBlock>{`# macOS, open another instance
open -n "/Applications/Oya Browser.app"

# With separate sessions (own cookies, own config)
open -n "/Applications/Oya Browser.app" --args --user-data-dir=/tmp/oya-2
open -n "/Applications/Oya Browser.app" --args --user-data-dir=/tmp/oya-3`}</CodeBlock>
      <p className="mb-3 text-[15px] leading-relaxed">
        Each <InlineCode>--user-data-dir</InlineCode> gets its own cookies, logins, and config, fully isolated sessions.
      </p>
    </>
  );
}

/** The Connect section. */
function Connect() {
  return (
    <>
      {/* ============ CONNECT ============ */}
      <SectionHeading id="connect">Connect a desktop browser</SectionHeading>
      <p className="mb-3 text-[15px] leading-relaxed">
        Open Oya Browser. The first screen asks how you want to connect it.
      </p>
      <Step n={1} title="Pick a way to connect">
        <p className="mb-3 text-[15px] leading-relaxed">
          Every way is on that one screen. <strong>Continue with ChatGPT</strong> or <strong>Continue with Oya</strong>{' '}
          to sign in with an account you have. Or click the AI app on this computer you want Oya in: Claude Code, Codex,
          Cursor or VS Code. Below those, <strong>Use your own AI key</strong> takes a key from Gemini, Claude or
          OpenRouter, and <strong>Connect to my own server</strong> takes a server address and an Oya key.{' '}
          <strong>No AI for now, just browse</strong> skips setup.
        </p>
      </Step>
      <ConnectSteps />
    </>
  );
}

/** The Connect section's remaining steps: the footer button, logins, a new session. */
function ConnectSteps() {
  return (
    <>
      <Step n={2} title="Connect your agent from the footer">
        <p className="mb-3 text-[15px] leading-relaxed">
          Every coding agent installed on this computer gets a <strong>Connect</strong> button in the Oya window footer.
          One click writes an MCP server named <InlineCode>oya-browser</InlineCode> at{' '}
          <InlineCode>http://127.0.0.1:47321/mcp</InlineCode> into that agent&apos;s config, with the token kept in the
          OS keychain. Click again to remove it.
        </p>
      </Step>
      <Step n={3} title="Bring your logins">
        <p className="mb-3 text-[15px] leading-relaxed">
          Accept <strong>Bring your logins</strong> to import saved logins from Chrome, Arc, Brave, Edge, Firefox or
          Safari, so sites are already signed in. Bookmarks and history are a separate, optional step you can skip.
        </p>
      </Step>
      <Step n={4} title="Start a new session">
        <p className="mb-3 text-[15px] leading-relaxed">
          Restart your agent&apos;s session so the <InlineCode>oya-browser</InlineCode> tools appear. Each session
          drives its own tab, marked in the tab strip; you keep every other tab and can take control at any time.
        </p>
      </Step>
      <NoteBox>
        If you signed in with Oya, the browser also appears in the <InlineLink href="/dashboard">dashboard</InlineLink>.
        Local agents connected from the footer need no account and no key.
      </NoteBox>
    </>
  );
}

/** Get started: the quickstart, then the key, the desktop app and connecting it. */
export function GetStartedDocs() {
  return (
    <>
      <Quickstart />
      <CreateKey />
      <Download />
      <Connect />
    </>
  );
}

/** The SDK reference. */
export function SdkDocs() {
  return <Sdk />;
}

/** The CLI reference. */
export function CliDocs() {
  return <Cli />;
}
