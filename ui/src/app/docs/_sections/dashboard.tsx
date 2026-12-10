/**
 * Docs: the dashboard: overview, onboarding, live view and settings.
 */
'use client';

import type { ReactNode } from 'react';
import { CodeBlock, InlineCode, InlineLink, NoteBox, SectionHeading, Table } from '../_docs/blocks';

/** Rows of a table in the Dashboard section. */
const DASHBOARD_OVERVIEW_ROWS_1: ReactNode[][] = [
  [
    '⌘/Ctrl 1 · 2 · 3 · 4 · 5',
    'Browsers · Profiles · Recorded workflows (Playbooks) · Scheduled tasks · Project activity',
  ],
  ['n', 'Start a browser'],
  ['/', 'Filter the fleet'],
  ['↑ ↓ or j k', 'Move the selection'],
  ['x', 'Stop the selected browser(s)'],
  ['l · r · s', 'URL bar · reload · screenshot'],
  ['Esc', 'Close the panel, or release the keyboard from the live view'],
  ['?', 'The full list'],
];

/** The Dashboard section. */
function DashboardOverview() {
  return (
    <>
      {/* ============ DASHBOARD ============ */}
      <SectionHeading id="dashboard-overview">Dashboard</SectionHeading>
      <p className="mb-4 text-[15px] leading-relaxed">
        Open the <InlineLink href="/dashboard">dashboard</InlineLink> and choose your project. On <strong>Home</strong>,
        copy the desktop setup prompt or use <strong>Show and copy API key</strong> to connect an SDK or CLI. Use the
        sidebar to switch destinations. On a phone, open <strong>Menu</strong>.
      </p>
      <ShowcaseGuide />
      <DashboardTabs />
      <DashboardOverviewPart2 />
      <DashboardOverviewPart3 />
      <DashboardOverviewPart4 />
      <DashboardOverviewPart5 />
      <DashboardOverviewPart6 />
      <DashboardOverviewPart7 />
      <DashboardOverviewPart8 />
      <DashboardOverviewPart9 />
    </>
  );
}

/** Explain which Showcase actions need a connected desktop. */
function ShowcaseGuide() {
  return (
    <>
      <h3 id="showcase" className="text-base font-semibold mt-6 mb-2 text-text">
        Showcase
      </h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Open <InlineLink href="/dashboard?tab=demos">Showcase</InlineLink>. Under <strong>Training portals</strong>,
        watch Availity, Carelon or RadMD handle a fictional case. Under <strong>Web examples</strong>, watch Oya read a
        documentation page title, find a product on Amazon or compare listings on Zillow.
      </p>
      <p className="mb-4 text-[15px] leading-relaxed">
        <strong>Watch recording</strong> plays the saved video, even with no desktop connected. To run the workflow
        yourself, choose <strong>Connect to run live</strong> and pair Oya Desktop with this project. Once it is
        connected, choose <strong>See it live</strong> on the card.
      </p>
    </>
  );
}

/** Describe each destination using the labels people see in the project menu. */
function DashboardTabs() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Project workspaces</h3>
      <ul className="list-disc list-inside space-y-2 mb-4 text-[15px] leading-relaxed">
        <li>
          <InlineLink href="/dashboard?tab=playground">SDK Playground</InlineLink> runs an editable SDK example in a
          fresh cloud browser and keeps its output after the browser closes.
        </li>
        <li>
          <strong>Browsers</strong> lists each browser’s name, health, current page and provider. Use{' '}
          <strong>Search browsers</strong> or expand <strong>Filters</strong> to narrow the list. Select a name to open
          its live panel, or choose <strong>Start browser</strong> to launch one.
        </li>
        <li>
          <strong>Profiles</strong> manages the saved sessions and device settings your browsers can reuse.
        </li>
        <li>
          <strong>Recorded workflows (Playbooks)</strong> lists saved workflows and lets you record, import or replay
          one. Use <strong>Scheduled tasks</strong> to run a playbook on a schedule.
        </li>
        <li>
          <strong>Assistants</strong> lets you give an assistant instructions and try a private conversation. Open an
          assistant to work with its Overview, Events and Tools.
        </li>
        <li>
          <strong>Project activity</strong> shows usage, providers, recordings and audit events. Open{' '}
          <strong>CDP sessions</strong> there to inspect client connections to the gateway.
        </li>
        <li>
          <strong>Settings</strong> configures the selected project. Its sections appear across the top of the page.
        </li>
      </ul>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart2() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Adding a provider</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Open <strong>Project activity → Providers → Add provider</strong>. Give the route a unique name, choose a
        vendor, and enter its API key. A credential already saved in Settings can be reused. For your own Chrome, supply
        its CDP WebSocket URL instead.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        Set the session capacity and routing priority (0 goes first). Providers and your routing strategy are saved for
        your Oya key across restarts; credentials and connection URLs are encrypted. Saving a provider does not launch a
        browser or verify its credentials. Its first connection does that. End active sessions before removing a route.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        These routes serve new CDP connections to <InlineCode>/connect</InlineCode>, with your key in an{' '}
        <InlineCode>Authorization: Bearer</InlineCode> header or a one-use ticket from the API, never in the URL. The{' '}
        <strong>Start browser</strong> action uses your provider selection in <strong>Settings → Browsers</strong>.
        Attaching with <InlineCode>?browser=ID</InlineCode> connects to that existing browser.
      </p>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Driving a browser from the live view</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Choose <strong>Stream</strong> in a browser panel, or <strong>Open live stream in a tab</strong> from its menu,
        to open an interactive viewer in a separate tab. Your dashboard key authorizes the viewer. The{' '}
        <InlineCode>/api/live/:id</InlineCode> endpoint is the raw event stream for integrations.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        Click to control. Clicks land at the page pixel under the cursor, a drag is a drag, the wheel scrolls, typing is
        batched into <InlineCode>keyboard_type</InlineCode> and the named keys go as <InlineCode>press_key</InlineCode>.{' '}
        <InlineCode>Esc</InlineCode> hands the keyboard back. What was typed is never written to the activity log, it
        records <em>2 chars</em>, not the text.
      </p>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart3() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Connect to a browser that is already running</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Right-click any row (or press <strong>Connect</strong> in the panel) for code that targets that exact browser:
        SDK, CLI, an MCP config, curl, and for CDP-backed browsers a Playwright <InlineCode>connectOverCDP</InlineCode>{' '}
        attach with the key in a header. Snippets are written for this deployment and your key; the key is masked until
        you ask, and copy always copies the real one. <strong>Copy CDP attach URL</strong> copies a URL with a one-use
        ticket that expires in 60 seconds, the same <InlineCode>cdpUrl</InlineCode> that{' '}
        <InlineCode>GET /api/browsers/:id</InlineCode> returns, for tools that take only a URL.
      </p>
      <CodeBlock>{`// Attach through the gateway to one browser in the fleet. Closing your
// client leaves the browser running.
const browser = await chromium.connectOverCDP("wss://<host>/connect?browser=<browser-id>", {
  headers: { Authorization: "Bearer <api-key>" },
});`}</CodeBlock>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart4() {
  return (
    <>
      <p className="mb-3 text-[15px] leading-relaxed">
        Any browser that exposes a CDP endpoint has a <InlineCode>cdpUrl</InlineCode>: Browserbase, Steel, Anchor, your
        own Chrome, and Oya browsers through their CDP front door. Playwright and Puppeteer attach the same way to each;
        the SDK, CLI and MCP work too.
      </p>

      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Stop means stop</h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Use <strong>Stop</strong> in the dashboard or call <InlineCode>POST /api/browsers/:id/stop</InlineCode>. A cloud
        browser&apos;s sandbox is destroyed so billing ends; a CDP browser is handed back to its provider; a desktop
        browser disconnects. The confirm says which. Bulk stop takes <InlineCode>{`{ids: [...]}`}</InlineCode> or{' '}
        <InlineCode>{`{all: true}`}</InlineCode>.
      </p>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart5() {
  return (
    <>
      <h3 className="text-base font-semibold mt-6 mb-2 text-text">Keyboard</h3>
      <Table headers={['Key', 'Does']} rows={DASHBOARD_OVERVIEW_ROWS_1} />
      <p className="mb-3 text-[15px] leading-relaxed">
        You can sign in with an account, or by pasting an API key: a self-hosted deployment with{' '}
        <InlineCode>API_KEYS</InlineCode> and no database has no accounts, and still needs its own UI.
      </p>

      <h3 id="onboarding" className="text-base font-semibold mt-6 mb-2 text-text">
        Onboarding
      </h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        A key that has not been set up gets a two-step page. Everything it asks is stored against that key, nothing
        lands in an environment variable, and nothing is inherited from an account.
      </p>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart6() {
  return (
    <>
      <ol className="list-decimal list-inside space-y-1.5 mb-4 text-[15px] leading-relaxed">
        <li>
          <strong>Desktop</strong>: one click opens the desktop browser signed in to the project
        </li>
        <li>
          <strong>AI model</strong>: Claude, OpenAI or Gemini and your key, which Ask in the desktop needs. Ask also
          asks for it inline if it is missing
        </li>
      </ol>
      <p className="mb-3 text-[15px] leading-relaxed">
        Where browsers run, CAPTCHA solving and the model itself are all in Settings, and{' '}
        <InlineCode>oya init</InlineCode> sets them up in a terminal.
      </p>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart7() {
  return (
    <>
      <h3 id="chat" className="text-base font-semibold mt-6 mb-2 text-text">
        Agent panel (desktop app)
      </h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        The desktop app&apos;s agent panel (the <strong>Open Assistant</strong> button in the toolbar, ⌘/Ctrl Shift D)
        has five tabs, and Inspect holds three more:
      </p>
      <ul className="list-disc list-inside space-y-1 mb-4 text-[15px] leading-relaxed">
        <li>
          <strong>Ask</strong>: type a task, watch it run, with tool badges
        </li>
        <li>
          <strong>Record</strong>: the studio; do a task once and save it as a playbook
        </li>
        <li>
          <strong>Playbooks</strong>: the playbooks on this key, replay with new values
        </li>
        <li>
          <strong>Routines</strong>: scheduled playbooks and their runs
        </li>
        <li>
          <strong>Inspect → Actions</strong>: a button for every command: analyze, screenshot, navigate, click by id,
          type, keys, hover, scroll, wait, tabs
        </li>
        <li>
          <strong>Inspect → Activity</strong>: live traffic, in and out, with payloads and a direction filter
        </li>
        <li>
          <strong>Inspect → Source</strong>: the page as the agent sees it, TOON or markdown, beside the HTML
        </li>
      </ul>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart8() {
  return (
    <>
      <h3 id="live-view" className="text-base font-semibold mt-6 mb-2 text-text">
        Live View
      </h3>
      <p className="mb-3 text-[15px] leading-relaxed">
        Select a browser under Browsers to watch it work. Frames stream as JPEG over SSE at ~2fps.{' '}
        <InlineCode>browser.liveViewUrl()</InlineCode> is the console deep link for a person to open;{' '}
        <InlineCode>await browser.liveStreamUrl()</InlineCode> gives you the same frames to embed, with a single-use
        ticket that expires in 60 seconds, EventSource cannot set headers, and a URL that ends up in browser history
        should not be a permanent credential.
      </p>

      <h3 id="settings" className="text-base font-semibold mt-6 mb-2 text-text">
        Settings
      </h3>
    </>
  );
}

/** The Dashboard section, continued. */
function DashboardOverviewPart9() {
  return (
    <>
      <p className="mb-3 text-[15px] leading-relaxed">
        Open <InlineLink href="/dashboard?tab=settings">Settings</InlineLink> in the sidebar. Choose{' '}
        <strong>AI model</strong> for model credentials and defaults, <strong>Browsers</strong> for the browser provider
        and desktop pairing, or <strong>Verification</strong> for verification settings. Use <strong>Alerts</strong> and{' '}
        <strong>Webhooks</strong> for notifications. The <strong>API key</strong> tab shows the selected project’s key
        to its signed-in owner.
      </p>
      <p className="mb-3 text-[15px] leading-relaxed">
        Saved provider credentials are sealed at rest and shown masked. Saving the masked placeholder never overwrites
        the real value.
      </p>
      <NoteBox>
        A key that has set nothing falls back to the deployment-wide defaults. Changing <em>those</em> affects every key
        that has not set its own, so it needs <InlineCode>OYA_OPERATOR_TOKEN</InlineCode> via{' '}
        <InlineCode>POST /config/host</InlineCode> rather than any API key.
      </NoteBox>
    </>
  );
}

/** The dashboard: overview, onboarding, live view and settings. */
export function DashboardDocs() {
  return (
    <>
      <DashboardOverview />
    </>
  );
}
