/**
 * Unit tests for play() (src/play.ts): the playbook's Playwright code is fetched
 * and run here on the caller's page, and the server is never asked to replay.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { OyaError } from '../../dist/index.js';
import { client, type Route } from './support/fake-fetch.ts';

const GET = 'GET /api/playbooks/menu';
const RECOVER = 'POST /api/browsers/b1/playbooks/menu/recover';
const CODE = `export default async function run(page, vars = {}, oya, from = 1) {
  let step = 0;
  try {
    step = 1;
    if (from <= 1) await page.click('a');
    step = 2;
    if (from <= 2) await page.fill('b', String(vars.dish));
  } catch (error) {
    error.oyaStep = step;
    throw error;
  }
}`;
const PLAYBOOK = { name: 'menu', steps: [{}, {}], playwright: CODE, code: CODE };

/** A Playwright page that records what was done to it; `breaks` makes fill() fail. */
function fakePage(breaks = false) {
  const calls: unknown[][] = [];
  return {
    calls,
    url: () => 'https://shop.test/admin',
    click: async (target: string) => void calls.push(['click', target]),
    fill: async (target: string, text: string) => {
      if (breaks) throw new Error('Timeout 10000ms exceeded.\nCall log: waiting for b');
      calls.push(['fill', target, text]);
    },
  };
}

/** A reattached browser `b1` whose control plane answers `routes`. */
async function browser(routes: Record<string, Route | Route[]> = { [GET]: { body: PLAYBOOK } }) {
  const { oya, calls } = client({ 'GET /api/browsers/b1': { body: { id: 'b1', provider: 'steel' } }, ...routes });
  const b = await oya.browser.get('b1');
  calls.length = 0;
  return { b, calls, oya };
}

describe('play', () => {
  it('runs the fetched code on the caller’s page and never asks the server to replay', async () => {
    const { b, calls } = await browser();
    const page = fakePage();
    const result = await b.play('menu', { dish: 'soup' }, { page, pacing: 'performance' });
    assert.deepEqual(page.calls, [
      ['click', 'a'],
      ['fill', 'b', 'soup'],
    ]);
    assert.deepEqual(result, { steps: 2, total: 2, fellBack: false, healed: false, pacing: 'performance' });
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [GET],
    );
  });

  it('refuses a page other than the expected one before any step', async () => {
    const { b } = await browser();
    const page = fakePage();
    await assert.rejects(b.play('menu', {}, { page, expectedUrlHash: '0'.repeat(64) }), {
      status: 409,
      message: 'The active tab is not the one expected, so nothing was replayed.',
    });
    assert.deepEqual(page.calls, []);
    const expectedUrlHash = createHash('sha256').update(page.url()).digest('hex');
    await b.play('menu', { dish: 'x' }, { page, expectedUrlHash });
    assert.equal(page.calls.length, 2);
  });

  it('names the step that broke, with Playwright’s error as the cause', async () => {
    const { b } = await browser();
    const failure = await b.play('menu', { dish: 'x' }, { page: fakePage(true), autoHeal: false }).catch((e) => e);
    assert.ok(failure instanceof OyaError);
    assert.equal(failure.message, 'Replay broke at step 2 of 2: Timeout 10000ms exceeded.');
    assert.deepEqual([failure.status, failure.body], [422, { step: 2 }]);
    assert.match((failure as { cause?: Error }).cause!.message, /Call log/);
  });

  it('never repeats a value the caller passed in a broken step’s error', async () => {
    const leaks = `export default async function run(page, vars) {
      throw Object.assign(new Error('goto https://x.test/?token=' + vars.token + ' timed out'), { oyaStep: 1 });
    }`;
    const { b } = await browser({ [GET]: { body: { ...PLAYBOOK, playwright: leaks } } });
    await assert.rejects(b.play('menu', { token: 's3cret-value' }, { page: fakePage(), autoHeal: false }), {
      message: 'Replay broke at step 1 of 2: goto https://x.test/?token=[redacted] timed out',
    });
  });

  it('hands a broken step to the agent on the same page', async () => {
    const healed = { steps: 1, total: 2, fellBack: true, healed: true, text: 'done' };
    const { b, calls } = await browser({ [GET]: { body: PLAYBOOK }, [RECOVER]: { body: healed } });
    const page = fakePage(true);
    assert.deepEqual(await b.play('menu', { dish: 'secret-soup' }, { page }), healed);
    assert.deepEqual(calls[1].body, {
      step: 2,
      error: 'Timeout 10000ms exceeded.',
      variables: { dish: 'secret-soup' },
      autoHeal: true,
      retried: false,
      expectedUrlHash: createHash('sha256').update(page.url()).digest('hex'),
    });
  });

  it('runs the broken step alone again after a sign-in, and only once', async () => {
    const healed = { steps: 1, total: 2, fellBack: true, healed: true };
    const retryOnce = (call: { body: unknown }) => ({
      body: (call.body as { retried: boolean }).retried ? healed : { retry: true },
    });
    const { b, calls } = await browser({ [GET]: { body: PLAYBOOK }, [RECOVER]: retryOnce });
    const page = fakePage(true);
    assert.deepEqual(await b.play('menu', { dish: 'x' }, { page }), healed);
    assert.deepEqual(page.calls, [['click', 'a']]);
    assert.deepEqual(
      calls.slice(1).map((c) => (c.body as { retried: boolean }).retried),
      [false, true],
    );
  });

  it('sends nothing to the server about a broken step when healing is off', async () => {
    const { b, calls } = await browser({ [GET]: { body: PLAYBOOK }, [RECOVER]: { body: { retry: true } } });
    await assert.rejects(b.play('menu', { dish: 'secret' }, { page: fakePage(true), autoHeal: false }), /step 2 of 2/);
    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [GET],
    );
  });

  it('leaves the broken step’s error standing on a server without the route', async () => {
    const { b } = await browser();
    await assert.rejects(b.play('menu', { dish: 'x' }, { page: fakePage(true) }), { status: 422 });
  });

  it('hands an error raised before the first step to the caller as it was thrown', async () => {
    const missing = `export default async function run() { throw new Error('Missing variables: dish'); }`;
    const { b } = await browser({ [GET]: { body: { ...PLAYBOOK, playwright: missing } } });
    const failure = await b.play('menu', {}, { page: fakePage() }).catch((e) => e);
    assert.equal(failure instanceof OyaError, false);
    assert.equal(failure.message, 'Missing variables: dish');
  });

  it('refuses a tab id guard rather than skipping it', async () => {
    const { b, calls } = await browser();
    await assert.rejects(b.play('menu', {}, { page: fakePage(), expectedTabId: 7 }), /pass expectedUrlHash instead/);
    assert.equal(calls.length, 0);
  });

  it('names a server too old to send code', async () => {
    const { b } = await browser({ [GET]: { body: { name: 'menu', steps: [] } } });
    await assert.rejects(b.play('menu', {}, { page: fakePage() }), /returned no Playwright code/);
  });

  it('answers a model-written field through this client’s llm', async () => {
    const asks = `export default async function run(page, vars, oya) { await page.fill('n', await oya.llm.answer('Why?', vars)); }`;
    const { b } = await browser({
      [GET]: { body: { ...PLAYBOOK, playwright: asks } },
      'POST /api/playbooks/answer': { body: { answer: 'Because' } },
    });
    const page = fakePage();
    await b.play('menu', { a: 1 }, { page });
    assert.deepEqual(page.calls, [['fill', 'n', 'Because']]);
  });

  it('gives a workflow hooks that tag the failing step by its id', async () => {
    const flow = `export default async function run(page, vars, hooks) {
      const error = new Error('gone');
      await hooks.failedStep('s3', error, page);
      throw error;
    }`;
    const { b } = await browser({ [GET]: { body: { ...PLAYBOOK, schemaVersion: 2, playwright: flow } } });
    const failure = await b.play('menu', {}, { page: fakePage() }).catch((e) => e);
    // Without @playwright/test installed the workflow cannot assert, and play() says what to install.
    assert.match(failure.message, /^(Replay broke at step s3: gone|play\(\) needs @playwright\/test)/);
  });

  it('still asks the server to replay when no page is given', async () => {
    const route = 'POST /api/browsers/b1/playbooks/menu/play';
    const { b, calls } = await browser({ [route]: { body: { steps: 2, total: 2, fellBack: false } } });
    assert.equal((await b.play('menu', { dish: 'x' })).steps, 2);
    assert.deepEqual(calls[0].body, { variables: { dish: 'x' }, autoHeal: true });
  });
});

describe('oya.playbooks.get', () => {
  it('reads one playbook with its Playwright code, in the language asked for', async () => {
    const { oya, calls } = await browser({
      [GET]: { body: PLAYBOOK },
      'GET /api/playbooks/menu?language=python': { body: { ...PLAYBOOK, playwright: 'async def run(page): pass' } },
    });
    assert.equal((await oya.playbooks.get('menu')).playwright, CODE);
    assert.match((await oya.playbooks.get('menu', { language: 'python' })).playwright, /^async def run/);
    assert.equal(calls.length, 2);
  });
});
