/** Guard, timing, stale-control and readiness behavior through the public classic replay API. */
import { beforeEach, afterEach, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ownDataDir } from '../../support/data-dir.ts';
ownDataDir();
const { play } = await import('../../../../src/modules/playbooks/replay.ts');
const { scriptedBrowser } = await import('../../support/agent.ts');
const key = 'performance-key';
const id = 'performance-browser';
const url = 'https://example.test/start?session=private';
const hash = createHash('sha256').update(url).digest('hex');
const link = { domId: 'orders', type: 'link', tag: 'a', text: 'Orders' };
const target = { count: 1, handle: link, url, token: 'replay:' + 'f'.repeat(32) };
const click = { action: 'click', el: link };
const option = { pacing: 'performance', autoHeal: false };
let browser;
let answer;
const ok = (data) => ({ ok: true, data });
/** Readiness checks sent before a replay's first action, kept out of the recorded calls the other tests count. */
let startWaits = 0;
/** Makes the starting-page wait reject, as a timed-out command does. */
let startFails = false;
let acted = false;
const replay = (steps = [click], options = {}) => {
  acted = false;
  return play(key, id, { steps, defaults: {} }, {}, { ...option, ...options });
};

/** Answer the starting-page wait as ready and unrecorded, so each test states only its own commands. */
function scripted(action, params) {
  if (!acted && action === 'run_script' && params.script.includes('document.readyState')) {
    startWaits++;
    browser.calls.pop();
    if (startFails) throw new Error('Command run_script timed out after 20s');
    return ok({ value: { met: true } });
  }
  if (action !== 'list_tabs') acted = true;
  return answer(action, params);
}

/** A successful direct lookup returns an opaque reference, never a selector from the page. */
function response(action, params) {
  if (action === 'list_tabs') return ok({ tabs: [{ id: 8, active: true, url }] });
  if (action === 'run_script')
    return ok({ value: params.script.includes('querySelectorAll') ? target : { met: true } });
  if (action === 'analyze') return ok({ url, elements: [{ ...link, id: 1, visible: true }] });
  return ok({ url });
}

beforeEach(() => {
  answer = response;
  startWaits = 0;
  startFails = false;
  browser = scriptedBrowser(id, key, scripted, 'oya');
});
afterEach(() => {
  browser.disconnect();
  mock.restoreAll();
  mock.timers.reset();
});

it('checks the active tab once and skips full analysis for a unique stable control', async () => {
  const checkpoint = mock.fn(async () => false);
  const result = await replay([click, click], { expectedTabId: 8, expectedUrlHash: hash, checkpoint });
  assert.deepEqual(browser.actions(), [
    'list_tabs',
    'run_script',
    'click',
    'run_script',
    'run_script',
    'click',
    'run_script',
  ]);
  assert.equal(browser.calls[2].params.selector, target.token);
  assert.equal(result.pacing, 'performance');
  assert.equal(result.fellBack, false);
  assert.equal(checkpoint.mock.callCount(), 2);
  assert.deepEqual(
    result.timings.steps.map((s) => s.step),
    [1, 2],
  );
  assert.ok(result.timings.steps.every((s) => s.analyses === 0 && s.commands === 2 && s.actionMs >= s.commandMs));
  for (const step of result.timings.steps) {
    assert.equal(step.commands, step.roundTripsMs.length);
    assert.equal(
      step.commandMs,
      step.roundTripsMs.reduce((a, b) => a + b, 0),
    );
  }
  assert.ok(result.timings.totalMs >= result.timings.tabCheckMs);
  assert.doesNotMatch(JSON.stringify(result), /private|orders|replay:|https:|session=/i);
});

for (const bad of [{ expectedTabId: '8' }, { expectedUrlHash: '0'.repeat(64) }, { expectedTabId: 9 }]) {
  it('refuses a mismatch before the first action ' + JSON.stringify(bad), async () => {
    await assert.rejects(replay([click], bad), { status: 409 });
    assert.deepEqual(browser.actions(), ['list_tabs']);
  });
}

it('refuses two identical page URLs even when one is active', async () => {
  answer = () =>
    ok({
      tabs: [
        { id: 1, active: true, url },
        { id: 2, active: false, url },
      ],
    });
  await assert.rejects(replay([click], { expectedUrlHash: hash }), /More than one tab/);
  assert.deepEqual(browser.actions(), ['list_tabs']);
});
it('rejects invalid options and workflow drafts without sending a command', async () => {
  for (const bad of [{ pacing: 'super' }, { expectedTabId: null }, { expectedUrlHash: 'page' }]) {
    await assert.rejects(replay([click], bad), { status: 400 });
  }
  await assert.rejects(play(key, id, { steps: [], schemaVersion: 2 }, {}, option), { status: 400 });
  assert.deepEqual(browser.calls, []);
});
it('never clicks the first of two live matches', async () => {
  answer = () => ok({ value: { count: 2 } });
  await assert.rejects(replay(), /More than one control/);
  assert.deepEqual(browser.actions(), ['run_script']);
});
it('does not trust a reused DOM id that has different text', async () => {
  answer = () => ok({ value: { ...target, handle: { ...link, text: 'Delete' } } });
  await assert.rejects(replay(), /target changed/);
  assert.deepEqual(browser.actions(), ['run_script']);
});
it('falls back before dispatch when the engine lacks a one-use reference', async () => {
  answer = (a, p) =>
    a === 'run_script' && p.script.includes('querySelectorAll') ? ok({ value: { count: 1 } }) : response(a, p);
  const result = await replay();
  assert.equal(result.timings.steps[0].analyses, 1);
  assert.deepEqual(browser.actions(), ['run_script', 'analyze', 'click', 'run_script']);
});
it('rejects ambiguous full matching on an older engine', async () => {
  answer = () =>
    ok({
      elements: [
        { ...link, id: 1 },
        { ...link, id: 2 },
      ],
    });
  await assert.rejects(
    replay([{ action: 'click', el: { tag: 'a', type: 'link', text: 'Orders' } }]),
    /More than one control/,
  );
  assert.deepEqual(browser.actions(), ['analyze']);
});
for (const action of ['double_click', 'click_coordinates']) {
  it('stops after a lost ' + action + ' acknowledgement even with sign-in recovery', async () => {
    answer = (a, p) => (a === action ? { ok: false, error: 'Connection lost' } : response(a, p));
    await assert.rejects(replay([{ action, x: 5, y: 7 }], { checkpoint: async () => true, autoHeal: true }), {
      status: 409,
    });
    assert.deepEqual(browser.actions(), [action]);
  });
}

it('never sends another click on an uncertain result', async () => {
  answer = (a, p) => (a === 'click' ? { ok: false, error: 'Native agent frame is detached' } : response(a, p));
  await assert.rejects(
    replay([click], { checkpoint: async () => true, autoHeal: true }),
    /Click could not be confirmed/,
  );
  assert.deepEqual(browser.actions(), ['run_script', 'click']);
});
it('a final navigation must settle and a timeout cannot repeat the action', async () => {
  answer = (a, p) =>
    a === 'run_script' && p.script.includes('document.readyState') ? ok({ value: { met: false } }) : response(a, p);
  await assert.rejects(replay(), /did not settle after step 1/);
  assert.deepEqual(browser.actions(), ['run_script', 'click', 'run_script']);
});
/** The quiet-network flag of the readiness script sent after the last step. */
const finalIdle = () => JSON.parse(browser.calls.at(-1).params.script.match(/const w = (\{.*?\});/)[1]).idle;
it('waits for the starting page before the first action, once per replay', async () => {
  await replay([click, click]);
  assert.equal(startWaits, 1);
});
it('a starting-page wait that times out does not stop the replay', async () => {
  startFails = true;
  const result = await replay();
  assert.equal(result.steps, 1);
  assert.deepEqual(browser.actions(), ['run_script', 'click', 'run_script']);
});
it('does not wait for a starting page the first step leaves', async () => {
  await replay([{ action: 'navigate', url: 'https://example.test/next' }, click]);
  assert.equal(startWaits, 0);
});
it('human pacing keeps its own pauses and sends no starting-page wait', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const run = replay([{ action: 'type', text: 'X', el: link }], { pacing: 'human' });
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setImmediate(r));
    mock.timers.tick(3000);
  }
  await run;
  assert.equal(startWaits, 0);
});
it('a final step that landed on a new document waits for its load, not a quiet network', async () => {
  answer = (a, p) => (a === 'click' ? ok({ url: 'https://example.test/orders' }) : response(a, p));
  await replay();
  assert.equal(finalIdle(), false);
});
it('a final step that stayed in its document still waits for a quiet network', async () => {
  await replay();
  assert.equal(finalIdle(), true);
});
it('a stopped replay names its phase and step in the answer and the log, never the page', async () => {
  const warn = mock.method(console, 'warn', () => {});
  answer = (a, p) =>
    a === 'run_script' && p.script.includes('document.readyState') ? ok({ value: { met: false } }) : response(a, p);
  await assert.rejects(replay(), { status: 422, code: 'replay_not_settled', step: 1 });
  answer = (a, p) => (a === 'type' ? { ok: false, error: 'secret page text' } : response(a, p));
  await assert.rejects(replay([{ action: 'type', text: 'X', el: link }]), { code: 'replay_step_failed', step: 1 });
  assert.deepEqual(
    warn.mock.calls.map((c) => c.arguments[0]),
    [
      '[playbooks] replay stopped: replay_not_settled at step 1',
      '[playbooks] replay stopped: replay_step_failed at step 1',
    ],
  );
});
it('reuses unchanged form analysis and clears it between requests', async () => {
  const field = { action: 'type', text: 'X', el: link };
  await replay([field, field]);
  await replay([field]);
  assert.deepEqual(browser.actions(), ['analyze', 'type', 'type', 'analyze', 'type']);
});

for (const action of ['open_tab', 'close_tab']) {
  it(`reacquires the current tab's repeated field after ${action}`, async () => {
    let reads = 0;
    answer = (a, p) => {
      if (a === 'list_tabs')
        return ok({
          tabs: [
            { id: 1, url, active: true },
            { id: 2, url: 'https://other.test' },
          ],
        });
      if (a === 'analyze') return ok({ url, elements: [{ ...link, id: ++reads, visible: true }] });
      return response(a, p);
    };
    const field = { action: 'type', el: link, text: 'X' };
    await replay([field, { action, tabUrl: 'https://other.test' }, field]);
    assert.deepEqual(
      browser.calls.filter((c) => c.action === 'type').map((c) => c.params.selector),
      ['[data-ac-id="1"]', '[data-ac-id="2"]'],
    );
  });
}

/** Simulate a free CDP tab that must become owned in the temporary replay lane. */
function privateTab(after, claimed = true) {
  let handed = false;
  answer = (a, p) => {
    if (a === 'list_tabs') return ok({ tabs: [{ id: 8, active: true, url, yours: handed, ...(handed ? after : {}) }] });
    if (a === 'claim_replay_tab') {
      handed = true;
      return ok({ claimed });
    }
    return response(a, p);
  };
}
it('proves ownership and rechecks the exact page before the first step', async () => {
  privateTab({});
  await replay([click], { expectedUrlHash: hash });
  assert.deepEqual(browser.actions().slice(0, 4), ['list_tabs', 'claim_replay_tab', 'list_tabs', 'run_script']);
  assert.deepEqual(browser.calls[1].params, { tab_id: 8, url_hash: hash });
});
it('does not borrow an unowned tab without a hash', async () => {
  privateTab({});
  await assert.rejects(replay([click], { expectedTabId: 8 }), { status: 409 });
  assert.deepEqual(browser.actions(), ['list_tabs']);
});
it('does not act after a refused ownership transfer', async () => {
  privateTab({}, false);
  await assert.rejects(replay([click], { expectedUrlHash: hash }), { status: 409 });
  assert.deepEqual(browser.actions(), ['list_tabs', 'claim_replay_tab']);
});
for (const changed of [{ id: 9 }, { active: false }, { url: url + 'x' }, { yours: false }, { yours: undefined }]) {
  it(
    'stops after ownership transfer if the recheck fails on ' +
      Object.keys(changed)[0] +
      ' ' +
      String(Object.values(changed)[0]),
    async () => {
      privateTab(changed);
      await assert.rejects(replay([click], { expectedUrlHash: hash }), { status: 409 });
      assert.deepEqual(browser.actions(), ['list_tabs', 'claim_replay_tab', 'list_tabs']);
    },
  );
}

/** Exercise the emitted read-only browser probe against independent DOM and rendered text. */
function styledMenu(innerText: string, textContent: string, textTransform: string, count = 1) {
  const el = {
    localName: 'a',
    innerText,
    textContent,
    getClientRects: () => [{}],
    matches: () => false,
    closest: () => null,
    getAttribute: () => null,
  };
  const document = { querySelectorAll: () => Array(count).fill(el) };
  const window = { __acReplayTarget: () => target.token };
  const style = () => ({ visibility: 'visible', textTransform });
  answer = (a, p) => {
    if (a !== 'run_script' || !p.script.includes('querySelectorAll')) return response(a, p);
    const read = new Function('document', 'window', 'location', 'getComputedStyle', p.script);
    return ok({ value: read(document, window, { href: url }, style) });
  };
}
const menu = { action: 'click', el: { parentId: 'menu-orders', tag: 'a', type: 'link', text: 'Orders' } };
for (const [rendered, style] of [
  ['ORDERS', 'uppercase'],
  ['orders', 'lowercase'],
  ['Orders', 'none'],
]) {
  it('clicks the exact parent-scoped label once with ' + style + ' styling', async () => {
    styledMenu(rendered, ' Orders ', style);
    await replay([menu]);
    assert.deepEqual(browser.actions(), ['run_script', 'click', 'run_script']);
    assert.equal(browser.calls[1].params.selector, target.token);
  });
}

for (const [reason, rendered, source, style] of [
  ['a hidden label', '', 'Orders', 'uppercase'],
  ['a changed source', 'ORDERS', 'orders', 'uppercase'],
  ['a conflicting visible label', 'DELETE', 'Orders', 'uppercase'],
  ['an unexplained case change', 'ORDERS', 'Orders', 'none'],
  ['hidden content in the source', 'ORDERS', 'Orders Delete', 'uppercase'],
]) {
  it('never clicks with ' + reason, async () => {
    styledMenu(rendered, source, style);
    await assert.rejects(replay([menu]), /target changed/);
    assert.deepEqual(browser.actions(), ['run_script']);
  });
}
it('refuses duplicate transformed menu items', async () => {
  styledMenu('ORDERS', 'Orders', 'uppercase', 2);
  await assert.rejects(replay([menu]), /More than one control/);
  assert.deepEqual(browser.actions(), ['run_script']);
});

/** Drive the renderer probe with virtual time and a menu that changes between polls. */
function delayedMenu(states: string[]) {
  let now = 0;
  const seen: string[] = [];
  let state: string;
  const link = {
    localName: 'a',
    innerText: 'Orders',
    textContent: 'Orders',
    getClientRects: () => [{}],
    getAttribute: () => null,
    matches: () => false,
    closest: (selector: string) => (state === 'disabled' && selector === '[aria-disabled="true" i]' ? {} : null),
  };
  const document = {
    querySelectorAll: (selector: string) => {
      state = states.shift() || 'missing';
      seen.push(selector);
      if (state === 'missing') return [];
      return state === 'duplicate' ? [link, link] : [link];
    },
  };
  const window = { __acReplayTarget: () => target.token };
  const style = () => ({ visibility: state === 'hidden' ? 'hidden' : 'visible' });
  const tick = (done: () => void, ms: number) => {
    now += ms;
    done();
  };
  answer = async (a, p) => {
    if (a !== 'run_script' || !p.script.includes('querySelectorAll')) return response(a, p);
    const read = new Function(
      'document',
      'window',
      'location',
      'getComputedStyle',
      'performance',
      'setTimeout',
      p.script,
    );
    return ok({ value: await read(document, window, { href: url }, style, { now: () => now }, tick) });
  };
  return { seen, elapsed: () => now };
}
for (const key of ['parentId', 'parentUi']) {
  it('keeps the exact ' + key + ' through a delayed mount and hidden or disabled states', async () => {
    const f = delayedMenu(['missing', 'hidden', 'disabled', 'ready']);
    const step = { action: 'click', el: { tag: 'a', type: 'link', text: 'Orders', [key]: 'menu-orders' } };
    const result = await replay([step]);
    const attr = key === 'parentId' ? 'id' : 'data-ui-id';
    assert.deepEqual(f.seen, Array(4).fill('[' + attr + '="menu-orders"] > a'));
    assert.deepEqual(browser.actions(), ['run_script', 'click', 'run_script']);
    assert.equal(result.timings.steps[0].analyses, 0);
    assert.ok(f.elapsed() > 0 && f.elapsed() < 1000);
  });
}
it('does not click an identical label from another menu when the parent stays missing', async () => {
  const f = delayedMenu([]);
  await assert.rejects(replay([menu]), { status: 409 });
  assert.ok(f.elapsed() > 0 && f.elapsed() <= 5000);
  assert.deepEqual(browser.actions(), ['run_script']);
});
it('never polls through an ambiguous result', async () => {
  const f = delayedMenu(['missing', 'duplicate', 'ready']);
  await assert.rejects(replay([menu]), /More than one control/);
  assert.equal(f.seen.length, 2);
  assert.deepEqual(browser.actions(), ['run_script']);
});
it('retries only a detached lookup within the original deadline', async () => {
  let first = true;
  answer = (a, p) => {
    if (first) {
      first = false;
      return ok({ error: 'Execution context was destroyed' });
    }
    return response(a, p);
  };
  await replay([menu]);
  assert.deepEqual(browser.actions(), ['run_script', 'run_script', 'click', 'run_script']);
  assert.ok(browser.calls[1].timeout <= browser.calls[0].timeout);
});
it('repeated document swaps have a finite retry limit and no click', async () => {
  answer = () => ({ ok: false, error: 'Native agent frame is detached' });
  await assert.rejects(replay([menu]), { status: 409 });
  assert.deepEqual(browser.actions(), Array(5).fill('run_script'));
});
it('a missing one-use token under a recorded parent cannot become an unscoped click', async () => {
  answer = () => ok({ value: { ...target, token: null } });
  await assert.rejects(replay([menu]), { status: 409 });
  assert.deepEqual(browser.actions(), ['run_script']);
});
it('a lost acknowledgement never reissues even a scoped click', async () => {
  answer = (a, p) => (a === 'click' ? { ok: false, error: 'Native agent frame is detached' } : response(a, p));
  await assert.rejects(replay([menu]), /Click could not be confirmed/);
  assert.deepEqual(browser.actions(), ['run_script', 'click']);
});

for (const optional of [false, true]) {
  it('scoped transport timeout is terminal even with healing and optional=' + optional, async () => {
    answer = () => {
      throw Error('Browser timed out');
    };
    const checkpoint = mock.fn(async () => true);
    await assert.rejects(replay([{ ...menu, optional }], { autoHeal: true, checkpoint }), { status: 409 });
    assert.equal(checkpoint.mock.callCount(), 0);
    assert.deepEqual(browser.actions(), ['run_script']);
  });
}

const textClick = { action: 'click', el: { tag: 'a', type: 'link', text: 'Orders' } };
/** Make the first analysis miss, then replace the DOM before the second analysis. */
function paintLater(states: string[], elements = [{ ...link, visible: true, id: 42 }]) {
  const renderer = delayedMenu(states);
  const run = answer;
  let reads = 0;
  answer = (a, p) => {
    if (a === 'analyze') return ok({ url, elements: reads++ === 0 ? [] : elements });
    return run(a, p);
  };
  return renderer;
}

it('does not poll a text link already available in the first analysis', async () => {
  await replay([textClick]);
  assert.deepEqual(browser.actions(), ['analyze', 'click', 'run_script']);
});

it('wakes on a delayed label and clicks only the fresh analyzer handle once', async () => {
  const renderer = paintLater(['missing', 'hidden', 'disabled', 'ready']);
  const result = await replay([textClick]);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'click', 'run_script']);
  assert.equal(browser.calls[3].params.selector, '[data-ac-id="42"]');
  assert.equal(result.timings.steps[0].analyses, 2);
  assert.equal(renderer.elapsed(), 225);
});

it('does not authorize a duplicate label even when the readiness hint succeeds', async () => {
  paintLater(
    ['duplicate'],
    [1, 2].map((id) => ({ ...link, visible: true, id })),
  );
  await assert.rejects(replay([textClick]), /More than one control/);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze']);
});

for (const state of ['disabled', 'hidden']) {
  it('stops on a persistently ' + state + ' label without dispatch', async () => {
    const renderer = paintLater(Array(100).fill(state), []);
    if (state === 'disabled') {
      const run = answer;
      answer = (a, p) =>
        a === 'analyze' ? ok({ url, elements: [{ ...link, id: 3, visible: true, disabled: true }] }) : run(a, p);
    }
    await assert.rejects(replay([textClick]), /no element matching/);
    assert.ok(renderer.elapsed() > 4000 && renderer.elapsed() <= 4500);
    assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze']);
  });
}
it('keeps a final analysis for a framed link invisible to a top-document hint', async () => {
  paintLater(Array(100).fill('hidden'));
  await replay([textClick]);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'click', 'run_script']);
});
it('never retries after losing the delayed click acknowledgement', async () => {
  paintLater(['ready']);
  const run = answer;
  answer = (a, p) => (a === 'click' ? { ok: false, error: 'lost' } : run(a, p));
  await assert.rejects(replay([textClick]), /Click could not be confirmed/);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'click']);
});
it('bounds stale or replaced labels to five analyses and no click', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  paintLater(['ready'], [{ ...link, id: 3, visible: true, text: 'Other' }]);
  const done = assert.rejects(replay([textClick]), /no element matching/);
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    mock.timers.tick(1000);
  }
  await done;
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'analyze', 'analyze', 'analyze']);
});

it('rechecks the new document when analysis and the subsequent hint both detach', async () => {
  let failures = 2;
  answer = (a, p) => (failures-- > 0 ? { ok: false, error: 'Native agent frame is detached' } : response(a, p));
  await replay([textClick]);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'click', 'run_script']);
});
it('does not treat an unknown probe error as a document change', async () => {
  answer = (a) => (a === 'analyze' ? ok({ url, elements: [] }) : { ok: false, error: 'Disconnected' });
  await assert.rejects(replay([textClick]), /Disconnected/);
  assert.deepEqual(browser.actions(), ['analyze', 'run_script']);
});
it('does not issue a hint for an ambiguous label disambiguated by another handle', async () => {
  const el = { ...textClick.el, name: 'saved-name' };
  answer = (a, p) => (a === 'analyze' ? ok({ url, elements: [{ ...el, id: 2, visible: true }] }) : response(a, p));
  await replay([{ action: 'click', el }]);
  assert.deepEqual(browser.actions(), ['analyze', 'click', 'run_script']);
});
for (const error of ['Execution context was destroyed', 'Render frame was disposed']) {
  it('re-analyzes after a rejected read with ' + error + ' and dispatches once', async () => {
    let requests = 0;
    answer = (a, p) => {
      requests++;
      if (requests === 1) return ok({ url, elements: [] });
      if (requests === 2) return { ok: false, error };
      return response(a, p);
    };
    await replay([textClick]);
    assert.deepEqual(browser.actions(), ['analyze', 'run_script', 'analyze', 'click', 'run_script']);
  });
}
