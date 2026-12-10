/**
 * Unit tests for the demo service: an admin sees and starts demos only in their
 * own desktop browsers, the mock login lands on that browser's profile first,
 * the prompt is the server's, and only the admin who started a run can read it.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DemoService, type DemoDeps, type LiveBrowser } from '../../../../src/modules/demos/index.ts';
import { PROMPT } from '../../../../src/modules/demos/cases.ts';
import { AVAILITY_TOTP } from '../../../../src/modules/demos/constants.ts';

/** Connected browsers: mine on the desktop, mine in the cloud, and someone else's desktop. */
const BROWSERS: [string, LiveBrowser][] = [
  ['desk-1', { apiKey: 'my-key', provider: 'oya-desktop', persona: { id: 'p-desk' }, name: 'MacBook' }],
  ['desk-2', { apiKey: 'my-key', provider: 'oya-desktop', persona: null }],
  ['cloud-1', { apiKey: 'my-key', provider: 'oya-cloud', persona: { id: 'p-cloud' } }],
  ['theirs', { apiKey: 'their-key', provider: 'oya-desktop', persona: { id: 'p-theirs' } }],
];

/** A service over fakes, and what the fakes were asked to do. */
function harness() {
  const calls = { logins: [] as unknown[], factors: [] as unknown[], runs: [] as any[] };
  const deps: DemoDeps = {
    browsers: () => BROWSERS,
    keyDigestsOf: async (userId) => new Set(userId === 'admin-1' ? ['d:my-key'] : []),
    digest: (key) => `d:${key}`,
    defaultPersona: (key) => `default-of-${key}`,
    saveLogin: async (...args) => void calls.logins.push(args),
    saveFactor: async (...args) => void calls.factors.push(args),
    startRun: async (apiKey, browserId, prompt, data) => {
      calls.runs.push({ apiKey, browserId, prompt, data });
      return { id: `run-${calls.runs.length}` };
    },
    getRun: async (apiKey, runId) =>
      apiKey === 'my-key' && runId === 'run-1' ? { id: runId, status: 'running' } : undefined,
  };
  return { demos: new DemoService(deps), calls };
}

/** The status an awaited call was refused with. */
async function refusal(call: () => unknown) {
  try {
    await call();
  } catch (err) {
    return (err as { status: number }).status;
  }
  return null;
}

describe('DemoService', () => {
  it('lists only the admin’s own desktop browsers', async () => {
    const { browsers, demos } = await harness().demos.catalog('admin-1');
    assert.deepEqual(browsers, [
      { id: 'desk-1', name: 'MacBook' },
      { id: 'desk-2', name: 'desk-2' },
    ]);
    assert.deepEqual(
      demos.map((d) => d.id),
      ['availity', 'carelon', 'radmd', 'amazon', 'bot-check', 'zillow'],
    );
  });

  it('refuses an unknown demo, including prototype keys', async () => {
    const { demos } = harness();
    for (const id of ['launcher', '__proto__', 'constructor', 'toString'])
      assert.equal(await refusal(() => demos.start('admin-1', id, 'desk-1')), 404, id);
  });

  it('refuses a browser that is not the admin’s desktop', async () => {
    const { demos, calls } = harness();
    for (const id of ['cloud-1', 'theirs', 'nope'])
      assert.equal(await refusal(() => demos.start('admin-1', 'availity', id)), 404);
    assert.equal(await refusal(() => demos.start('someone-else', 'availity', 'desk-1')), 404);
    assert.equal(calls.runs.length, 0);
    assert.equal(calls.logins.length, 0);
  });

  it('saves the mock login and authenticator seed on the browser’s profile for the portal host', async () => {
    const { demos, calls } = harness();
    await demos.start('admin-1', 'availity', 'desk-1');
    const [[persona, host, login]] = calls.logins as [string, string, any][];
    assert.equal(persona, 'p-desk');
    assert.equal(host, 'availity.mock.localhost');
    assert.equal(login.username, 'provider1');
    assert.deepEqual(calls.factors[0], ['p-desk', 'availity.mock.localhost', { type: 'totp', secret: AVAILITY_TOTP }]);
  });

  it('reads RadMD’s emailed sign-in code from the mock’s outbox', async () => {
    const { demos, calls } = harness();
    await demos.start('admin-1', 'radmd', 'desk-1');
    const [, host, factor] = calls.factors[0] as [string, string, any];
    assert.equal(host, 'radmd.mock.localhost');
    assert.equal(factor.type, 'email');
    assert.equal(factor.url, 'http://radmd.mock.localhost:4400/mock/outbox?to=jordan%40mock.test');
  });

  it('starts a live-site demo with its own prompt and saves no login', async () => {
    const { demos, calls } = harness();
    await demos.start('admin-1', 'amazon', 'desk-1');
    assert.equal(calls.logins.length + calls.factors.length, 0);
    assert.match(calls.runs[0].prompt, /Do not go to checkout/);
  });

  it('marks which demos are mocks', async () => {
    const { demos } = harness();
    const { demos: list } = await demos.catalog('admin-1');
    const mock = Object.fromEntries(list.map((d) => [d.id, d.mock]));
    assert.deepEqual(mock, {
      availity: true,
      carelon: true,
      radmd: true,
      amazon: false,
      'bot-check': false,
      zillow: false,
    });
  });

  it('falls back to the key’s default profile when the browser names none', async () => {
    const { demos, calls } = harness();
    await demos.start('admin-1', 'carelon', 'desk-2');
    assert.equal((calls.logins[0] as string[])[0], 'default-of-my-key');
  });

  it('runs the server’s prompt and request under the browser’s key, without the login in the data', async () => {
    const { demos, calls } = harness();
    const run = await demos.start('admin-1', 'carelon', 'desk-1');
    const [started] = calls.runs;
    assert.equal(run.id, 'run-1');
    assert.equal(started.apiKey, 'my-key');
    assert.equal(started.prompt, PROMPT);
    assert.equal(started.data.member_id, 'J123456');
    assert.equal(started.data.portal, 'Carelon');
    assert.ok(!JSON.stringify(started.data).includes('Mock!Pass2026'));
  });

  it('lets only the admin who started a run read it', async () => {
    const { demos } = harness();
    await demos.start('admin-1', 'availity', 'desk-1');
    assert.deepEqual(await demos.status('admin-1', 'run-1'), { id: 'run-1', status: 'running' });
    assert.equal(await refusal(() => demos.status('admin-2', 'run-1')), 404);
    assert.equal(await refusal(() => demos.status('admin-1', 'run-9')), 404);
  });
});

it('launches every public showcase without installing account credentials', async () => {
  const { demos, calls } = harness();
  for (const id of ['docs', 'amazon', 'zillow', 'availity', 'carelon', 'radmd'])
    await demos.showcase('my-key', 'desk-1', id);
  assert.equal(calls.runs.length, 6);
  assert.deepEqual(calls.logins, []);
  assert.deepEqual(calls.factors, []);
  assert.ok(calls.runs.slice(3).every((r) => new URL(r.data.start).pathname === '/showcase/start'));
});

it('refuses a foreign desktop, a cloud browser and private or inherited example IDs', async () => {
  const { demos, calls } = harness();
  for (const id of ['theirs', 'cloud-1', 'missing'])
    assert.equal(await refusal(() => demos.showcase('my-key', id, 'docs')), 404);
  for (const id of ['bot-check', 'constructor', 'unknown'])
    assert.equal(await refusal(() => demos.showcase('my-key', 'desk-1', id)), 404);
  assert.deepEqual(calls.runs, []);
});
