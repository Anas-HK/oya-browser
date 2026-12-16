/**
 * Unit tests for the telemetry seams: every event goes out with only the
 * properties its catalog entry names, the few that have a Slack line post it
 * to the right channel with nothing sensitive in it, a seam never waits on
 * anything, and nothing at all leaves when the operator set no destination.
 */
import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { track, clientOf } from '../../../../src/modules/telemetry/index.ts';
import { forgetAllForTests, keyLabel } from '../../../../src/modules/telemetry/who.ts';
import { drain, resetForTests } from '../../../../src/platform/analytics.ts';
import { stubFetch, json } from '../../support/http.ts';

/** A key long enough to look like one; no owner is known for it here (no database in tests). */
const KEY = 'oya_k_0123456789abcdef0123456789abcdef';
/** Every seam that takes a key, driven with realistic props. */
const KEYED: Array<() => void> = [
  () => track.browserStarted(KEY, { provider: 'browserbase', persona: true, via: 'mcp', first: true }),
  () => track.browserStopped(KEY, { provider: 'oya-desktop', seconds: 3960 }),
  () => track.playbookSaved(KEY, { steps: 14 }),
  () => track.playbookReplayed(KEY, { outcome: 'healed', steps: 14, healed: true }),
  () =>
    track.mcpToolCalled(KEY, { tool: 'click', duration_ms: 0, platform: 'linux', version: '1.0.373', outcome: 'ok' }),
  () => track.cdpAttached(KEY, { provider: 'oya-cloud' }),
  () => track.desktopConnected(KEY, { platform: 'MacIntel', first: true, version: '1.0.115' }),
  () => track.desktopUpdated(KEY, { platform: 'MacIntel', from: '1.0.114', to: '1.0.115' }),
  () => track.personaCreated(KEY, { has_proxy: false }),
  () => track.serverError(KEY, { ref: '9f2b7c1d', method: 'POST', route: '/browsers/:id/playbooks' }),
  () => track.runFailed(KEY, { run_id: 'run_1', error: 'Timed out' }),
];

/** Business alerts, including agent onboarding and both payment outcomes. */
const BUSINESS: Array<() => void> = [
  () => track.accountSignedUp({ id: 'u-1', email: 'ana@example.com' }, 'google'),
  () => track.agentSignedUp(KEY, 'ana@example.com'),
  () => track.agentKeyClaimed({ id: 'u-1', email: 'ana@example.com' }),
  () => track.apiKeyCreated({ id: 'u-1', email: 'ana@example.com' }, '7c1e9a02-aaaa'),
  () =>
    track.paymentReceived(
      { id: 'u-1', email: 'ana@example.com' },
      { amount_cents: 9900, currency: 'usd', reason: 'subscription_cycle' },
    ),
  () =>
    track.paymentFailed({ id: 'u-1', email: 'ana@example.com' }, { amount_cents: 2000, currency: 'eur', attempt: 2 }),
];

/** Fixed UTC time and separators from the original business cards. */
const AT = '2026-12-15T16:11:18.687Z';
/** A literal divider catches changes to the width of the Slack card. */
const RULE = '━━━━━━━━━━━━━━━━━━━━━━';

/** Expected webhook payload with an explicit, independently supplied detail block. */
function expectedCard(event: string, details: string, actor = 'ana@example.com') {
  return [RULE, `📌 Event: ${event}`, `👤 User: ${actor}`, '', details, '', `🕒 Time: ${AT}`, RULE].join('\n');
}

/** Nonbusiness events include every formerly noisy card and signup line. */
function noise() {
  for (const seam of KEYED) seam();
  track.agentCloudRefused(KEY, 'oya-cloud');
  track.downloadServed('dl-1', {
    platform: 'mac',
    version: '1.0.115',
    file_type: 'installer',
    via: 'web',
    source: 'direct',
    client: '',
  });
  track.updateChecked('dl-1', { platform: 'mac', from_version: '1.0.115' });
  track.installPinged('i-1', { version: '1.0.135', browsers: 9, peak_cloud: 9, licensed: false });
}

/** Turns every destination on, pointed at a fake network. */
function allOn() {
  process.env.POSTHOG_KEY = 'phc_test';
  process.env.POSTHOG_HOST = 'https://ph.example.test';
  process.env.SLACK_OPS_WEBHOOK_SIGNUPS = 'https://hooks.example.test/signups';
  process.env.SLACK_OPS_WEBHOOK_EVENTS = 'https://hooks.example.test/events';
  process.env.SLACK_OPS_WEBHOOK_PRODUCT = 'https://hooks.example.test/product';
}

/** Turns everything off. */
function allOff() {
  for (const name of [
    'POSTHOG_KEY',
    'POSTHOG_HOST',
    'SLACK_OPS_WEBHOOK_SIGNUPS',
    'SLACK_OPS_WEBHOOK_EVENTS',
    'SLACK_OPS_WEBHOOK_PRODUCT',
    'SLACK_OPS_PREFER_PRODUCT',
  ])
    delete process.env[name];
}

/** Lets fire-and-forget work settle. */
const settle = () => new Promise((r) => setTimeout(r, 5));

describe('track', () => {
  beforeEach(() => {
    allOff();
    resetForTests();
    forgetAllForTests();
  });
  afterEach(() => {
    mock.restoreAll();
    allOff();
  });

  it('counts local connections without attaching earlier anonymous events to a signed-in person', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    track.localMcpConnected('installation', null);
    track.localMcpConnected('installation', 'user');
    await drain();
    assert.equal(calls.length, 1);
    const { batch } = JSON.parse(calls[0].init.body);
    assert.deepEqual(
      batch.map((row) => [
        row.event,
        row.distinct_id,
        row.properties.signed_in,
        row.properties.$process_person_profile,
      ]),
      [
        ['local_mcp_connected', 'local-mcp-installation', false, false],
        ['local_mcp_connected', 'user', true, true],
      ],
    );
    assert.ok(!JSON.stringify(batch[1]).includes('installation'));
  });

  it('keeps named server snapshots separate from license pings, person profiles and direct Slack alerts', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    const sample = {
      version: '1.0.372',
      browsers: 0,
      name: 'private',
      operator: 'operator',
      digest: 'digest',
      credential: 'credential',
    };
    const sampledAt = '2026-01-01T01:02:03.000Z';
    track.registeredServerCheckedIn('registration', sample, sampledAt);
    track.installPinged('installation', { version: sample.version, browsers: 0, peak_cloud: 0, licensed: false });
    await drain();
    assert.equal(calls.length, 1);
    const { batch } = JSON.parse(calls[0].init.body);
    assert.deepEqual(
      batch.map((e) => [e.event, e.distinct_id]),
      [
        ['registered_server_checked_in', 'registered-server-registration'],
        ['install_pinged', 'install-installation'],
      ],
    );
    assert.equal(batch[0].timestamp, sampledAt);
    assert.deepEqual(batch[0].properties, {
      version: sample.version,
      browsers: 0,
      $geoip_disable: true,
      $process_person_profile: false,
    });
  });

  it('counts detailed local calls independently without leaking an installation across login', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    const batch = {
      id: 'private-install',
      version: '1.0.374',
      platform: 'win32',
      events: [
        { kind: 'initialize', outcome: 'ok', duration_ms: 0 },
        { kind: 'tool', tool: 'type', outcome: 'refused', duration_ms: 1 },
        { kind: 'close', outcome: 'ok', duration_ms: 2 },
      ],
    } as const;
    track.localActivity(batch.id, null, { ...batch, events: [...batch.events] });
    track.localActivity(batch.id, 'user', { ...batch, events: [...batch.events] });
    await drain();
    assert.equal(calls.length, 1);
    const rows = JSON.parse(calls[0].init.body).batch;
    assert.deepEqual(
      rows.map((x) => x.event),
      Array(2).fill(['local_mcp_initialized', 'local_mcp_tool_called', 'local_mcp_session_closed']).flat(),
    );
    assert.deepEqual(rows[0].properties, {
      signed_in: false,
      duration_ms: 0,
      outcome: 'ok',
      version: batch.version,
      platform: batch.platform,
      $geoip_disable: true,
      $process_person_profile: false,
    });
    assert.equal(rows[0].distinct_id, 'local-mcp-private-install');
    assert.equal(rows[4].distinct_id, 'user');
    assert.equal(rows[4].properties.tool, 'type');
    assert.equal(rows[4].properties.signed_in, true);
    assert.ok(!JSON.stringify(rows.slice(3)).includes(batch.id));
  });

  it('sends nothing anywhere when no destination is configured', async () => {
    const calls = stubFetch(() => json({}));
    track.accountSignedUp({ id: 'u-1', email: 'ana@example.com' }, 'email');
    for (const seam of KEYED) seam();
    await settle();
    await drain();
    assert.equal(calls.length, 0);
  });

  it('never puts a key, a URL, an email outside the allowed lines, or free text into what leaves', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    track.accountSignedUp({ id: 'u-1', email: 'ana@example.com' }, 'email');
    track.apiKeyCreated({ id: 'u-1', email: 'ana@example.com' }, '7c1e9a02-aaaa-bbbb');
    for (const seam of KEYED) seam();
    await settle();
    await drain();
    const everything = calls.map((c) => c.init.body).join('\n');
    assert.ok(!everything.includes(KEY), 'the API key must never leave');
    assert.ok(!/[A-Za-z0-9_-]{32,}/.test(everything.replace(/phc_test/g, '')), 'nothing key-shaped leaves');
    const slackTexts = calls.filter((c) => c.url.includes('hooks.')).map((c) => JSON.parse(c.init.body).text);
    for (const text of slackTexts) assert.ok(!/:\/\//.test(text), `no URL in a Slack line: ${text}`);
    const posthog = calls.filter((c) => c.url.includes('/batch/'));
    const events = posthog.flatMap((c) => JSON.parse(c.init.body).batch);
    for (const e of events) assert.ok(!JSON.stringify(e.properties).includes('://'), e.event);
  });

  it('posts each event with a Slack line to its channel, and the rest to PostHog only', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    track.accountSignedUp({ id: 'u-1', email: 'ana@example.com' }, 'email');
    track.apiKeyCreated({ id: 'u-1', email: 'ana@example.com' }, '7c1e9a02-aaaa');
    track.desktopConnected(KEY, { platform: 'MacIntel', first: true, version: '1.0.115' });
    track.desktopConnected(KEY, { platform: 'MacIntel', first: false, version: '1.0.115' });
    track.downloadServed('dl-1', {
      platform: 'mac',
      version: '1.0.115',
      file_type: 'installer',
      via: 'web',
      source: 'facebook ad',
      client: '',
    });
    track.downloadServed('dl-2', {
      platform: 'windows',
      version: '1.0.115',
      file_type: 'installer',
      via: 'web',
      source: 'direct',
      client: 'curl',
    });
    track.downloadServed('dl-1', {
      platform: 'mac',
      version: '1.0.116',
      file_type: 'update',
      via: 'updater',
      source: 'direct',
      client: '',
    });
    track.updateChecked('dl-1', { platform: 'mac', from_version: '1.0.115' });
    track.installPinged('i-1', { version: '1.0.135', browsers: 9, peak_cloud: 9, licensed: false });
    track.paymentReceived(
      { id: 'u-2', email: 'bo@example.com' },
      { amount_cents: 9900, currency: 'usd', reason: 'subscription_cycle' },
    );
    track.paymentFailed({ id: 'u-2', email: 'bo@example.com' }, { amount_cents: 2000, currency: 'eur', attempt: 2 });
    track.installPinged('i-2', { version: '1.0.135', browsers: 9, peak_cloud: 9, licensed: true });
    track.installPinged('i-3', { version: '1.0.135', browsers: 3, peak_cloud: 3, licensed: false });
    track.agentSignedUp(KEY, 'ana@example.com');
    track.agentKeyClaimed({ id: 'u-1', email: 'ana@example.com' });
    track.cdpAttached(KEY, { provider: 'oya-cloud' });
    track.playbookSaved(KEY, { steps: 1 });
    track.browserStarted(KEY, { provider: 'cdp', persona: false, via: 'rest', first: false });
    track.serverError(null, { ref: '9f2b7c1d', method: 'GET', route: 'middleware' });
    track.runFailed(KEY, { run_id: 'run_1', error: 'Timed out\n    at step 3' });
    await settle();
    const lines = calls
      .filter((c) => c.url.includes('hooks.') && !c.url.endsWith('/product'))
      .map((c) => [c.url.split('/').at(-1), JSON.parse(c.init.body).text]);
    const label = keyLabel(KEY);
    // Keyed events look their owner up off the request path, so they land a tick later: order is not the rule.
    assert.deepEqual(
      lines.sort(),
      [
        ['signups', `🤖 Agent signed up for: ana@example.com (${label})`],
        ['signups', '🤝 Agent key claimed by: ana@example.com'],
        ['events', `CDP client connected · ${label} · oya-cloud`],
        ['events', `Playbook saved · ${label} · 1 step`],
        ['events', `Run failed · Run run_1 · Timed out · ${label}`],
        ['events', 'Server error · Ref 9f2b7c1d · GET middleware'],
        ['signups', '🎉 New signup: ana@example.com'],
        ['signups', '🔑 API key created: ana@example.com (project 7c1e9a02)'],
        ['events', `First desktop connection · ${label} · macOS · 1.0.115`],
        ['events', 'Desktop installer downloaded · macOS · 1.0.115 · From facebook ad'],
        ['events', 'Desktop installer downloaded · Windows · 1.0.115 · From direct · Client curl'],
        ['events', 'Cloud limit exceeded · Peak 9 · No license reported · Installation install-i-1 · 1.0.135'],
        ['signups', '💰 Payment received: $99.00 from bo@example.com (renewal)'],
        ['signups', '⚠️ Payment failed: 20.00 EUR from bo@example.com (attempt 2)'],
      ].sort(),
    );
  });

  it('sends the original six detailed cards when the line and card destinations differ', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(AT) });
    allOn();
    const calls = stubFetch(() => json({}));
    for (const seam of BUSINESS) seam();
    const cards = calls.filter((c) => c.url.endsWith('/product')).map((c) => JSON.parse(c.init.body).text);
    assert.deepEqual(cards, [
      expectedCard('account_signed_up', '🔐 Method: google'),
      expectedCard('agent_signed_up', '🤖 An AI agent signed up for its person', `ana@example.com (${keyLabel(KEY)})`),
      expectedCard('agent_key_claimed', '🤝 Claimed the key an agent signed up for'),
      expectedCard('api_key_created', '📁 Project: 7c1e9a02'),
      expectedCard('payment_received', '💰 Amount: $99.00\n🧾 Reason: renewal'),
      expectedCard('payment_failed', '⚠️ Amount: 20.00 EUR\n🔁 Attempt: 2'),
    ]);
    assert.equal(calls.filter((c) => c.url.endsWith('/signups')).length, BUSINESS.length);
    assert.ok(!JSON.stringify(calls).includes(KEY));
  });

  it('prefers cards across distinct hosted URLs unless separate channels are explicitly enabled', () => {
    allOn();
    const calls = stubFetch(() => json({}));
    process.env.SLACK_OPS_PREFER_PRODUCT = 'true';
    track.accountSignedUp({ id: 'a' }, 'github');
    process.env.SLACK_OPS_PREFER_PRODUCT = 'false';
    track.accountSignedUp({ id: 'b' }, 'google');
    assert.deepEqual(
      calls.map((call) => call.url.split('/').at(-1)),
      ['product', 'signups', 'product'],
    );
  });

  it('sends only the short emoji lines when only SIGNUPS is configured', () => {
    process.env.SLACK_OPS_PREFER_PRODUCT = 'true';
    process.env.SLACK_OPS_WEBHOOK_SIGNUPS = 'https://hooks.example.test/business';
    const calls = stubFetch(() => json({}));
    const user = { id: 'u-1', email: 'ana@example.com' };
    track.accountSignedUp(user, 'github');
    track.apiKeyCreated(user, 'prj_b549-hidden');
    assert.deepEqual(
      calls.map((c) => JSON.parse(c.init.body).text),
      ['🎉 New signup: ana@example.com', '🔑 API key created: ana@example.com (project prj_b549)'],
    );
  });

  it('sends one card per event to a shared webhook without merging separate business events', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(AT) });
    const url = 'https://hooks.example.test/business';
    process.env.SLACK_OPS_WEBHOOK_SIGNUPS = url;
    process.env.SLACK_OPS_WEBHOOK_PRODUCT = url;
    const calls = stubFetch(() => json({}));
    const user = { id: 'u-1', email: 'ana@example.com' };
    track.accountSignedUp(user, 'github');
    track.apiKeyCreated(user, 'prj_b549-hidden');
    assert.deepEqual(
      calls.map((c) => JSON.parse(c.init.body).text),
      [expectedCard('account_signed_up', '🔐 Method: github'), expectedCard('api_key_created', '📁 Project: prj_b549')],
    );
  });

  it('keeps analytics even if the shared webhook fails and never retries as a line', async () => {
    allOn();
    process.env.SLACK_OPS_WEBHOOK_SIGNUPS = process.env.SLACK_OPS_WEBHOOK_PRODUCT;
    const calls = stubFetch((url) => (url.includes('hooks.') ? Promise.reject(new Error('offline')) : json({})));
    for (const seam of BUSINESS) seam();
    await drain();
    const alerts = calls.filter((c) => c.url.includes('hooks.'));
    assert.equal(alerts.length, BUSINESS.length);
    assert.ok(alerts.every((c) => JSON.parse(c.init.body).text.startsWith(RULE)));
    const batch = calls.filter((c) => c.url.includes('/batch/')).flatMap((c) => JSON.parse(c.init.body).batch);
    assert.equal(batch.length, BUSINESS.length);
    assert.doesNotMatch(JSON.stringify(batch), /ana@example\.com/);
  });

  it('escapes hostile actor text once and keeps it on a single row', (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: Date.parse(AT) });
    allOn();
    const calls = stubFetch(() => json({}));
    track.accountSignedUp({ id: 'user', email: '<!channel>\nA & B' }, 'email');
    const texts = calls.filter((c) => c.url.includes('hooks.')).map((c) => JSON.parse(c.init.body).text);
    assert.deepEqual(texts, [
      '🎉 New signup: &lt;!channel&gt; A &amp; B',
      expectedCard('account_signed_up', '🔐 Method: email', '&lt;!channel&gt; A &amp; B'),
    ]);
  });

  it('keeps run references without sending raw browser errors to Slack', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    track.runFailed(KEY, { run_id: 'abc', error: 'https://private.invalid/?token=secret\n    at timed out' });
    await settle();
    const lines = calls.filter((c) => c.url.endsWith('/events')).map((c) => JSON.parse(c.init.body).text);
    assert.deepEqual(lines, [`Run failed · Run abc · ${keyLabel(KEY)}`]);
  });

  it('keeps all nonbusiness events out of both business feeds while retaining analytics and operational lines', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    noise();
    await settle();
    await drain();
    assert.equal(calls.filter((c) => /\/(signups|product)$/.test(c.url)).length, 0);
    const lines = calls.filter((c) => c.url.endsWith('/events')).map((c) => JSON.parse(c.init.body).text);
    for (const prefix of [
      'First desktop connection',
      'Desktop installer downloaded',
      'Cloud limit exceeded',
      'CDP client connected',
    ])
      assert.ok(
        lines.some((line) => line.startsWith(prefix)),
        prefix,
      );
    const events = calls.filter((c) => c.url.includes('/batch/')).flatMap((c) => JSON.parse(c.init.body).batch);
    assert.deepEqual(events.map((e) => e.event).sort(), [
      'agent_cloud_refused',
      'browser_started',
      'browser_stopped',
      'cdp_attached',
      'desktop_connected',
      'desktop_updated',
      'download_served',
      'install_pinged',
      'mcp_tool_called',
      'persona_created',
      'playbook_replayed',
      'playbook_saved',
      'run_failed',
      'server_error',
      'update_checked',
    ]);
    const stopped = events.find((e) => e.event === 'browser_stopped');
    assert.equal(stopped.properties.provider, 'oya-desktop');
    assert.equal(stopped.properties.seconds, 3960);
    assert.equal(events.find((e) => e.event === 'cdp_attached').properties.provider, 'oya-cloud');
  });

  for (const mode of ['product alone', 'shared business webhook']) {
    it(`suppresses nonbusiness alerts with ${mode} configured`, async () => {
      process.env.SLACK_OPS_WEBHOOK_PRODUCT = 'https://hooks.example.test/business';
      if (mode === 'shared business webhook')
        process.env.SLACK_OPS_WEBHOOK_SIGNUPS = process.env.SLACK_OPS_WEBHOOK_PRODUCT;
      const calls = stubFetch(() => json({}));
      noise();
      await settle();
      assert.equal(calls.length, 0);
      track.accountSignedUp({ id: 'u-1' }, 'email');
      assert.equal(calls.length, 1);
      assert.match(JSON.parse(calls[0].init.body).text, /📌 Event: account_signed_up\n👤 User: u-1/);
    });
  }

  it('knows a person in PostHog by user id, never by email, and marks a bare key as no person', async () => {
    allOn();
    const calls = stubFetch(() => json({}));
    track.accountSignedUp({ id: 'u-1', email: 'ana@example.com' }, 'email');
    track.playbookSaved(KEY, { steps: 3 });
    await settle();
    await drain();
    const batch = calls.filter((c) => c.url.includes('/batch/')).flatMap((c) => JSON.parse(c.init.body).batch);
    const signup = batch.find((e) => e.event === 'account_signed_up');
    assert.deepEqual([signup.distinct_id, signup.properties.$process_person_profile], ['u-1', true]);
    assert.doesNotMatch(JSON.stringify(batch), /ana@example\.com/);
    const keyed = batch.find((e) => e.event === 'playbook_saved');
    assert.equal(keyed.properties.$process_person_profile, false);
    assert.notEqual(keyed.distinct_id, KEY);
  });

  it('returns at once from every seam even when the network never answers', () => {
    allOn();
    stubFetch(() => new Promise(() => {}));
    const started = Date.now();
    track.accountSignedUp({ id: 'u-1' }, 'email');
    for (const seam of KEYED) seam();
    assert.ok(Date.now() - started < 50);
  });

  it('reads which client a start came from off its header, and calls anything else rest', () => {
    assert.equal(clientOf({ 'x-oya-client': 'mcp' }), 'mcp');
    assert.equal(clientOf({ 'x-oya-client': 'console' }), 'console');
    assert.equal(clientOf({ 'x-oya-client': 'curl' }), 'rest');
    assert.equal(clientOf({}), 'rest');
  });
});
