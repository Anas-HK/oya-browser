/** Offline protocol checks with synthetic incidents and a fake Slack transport. */
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { message, deliver } from './relay.mjs';
const config = { project: 'sample', number: '999', policies: { 42: 'health' }, subscription: 'sub' };
const incident = {
  state: 'open',
  incident_id: '0.test',
  condition: { name: 'projects/sample/alertPolicies/42/conditions/12' },
  summary: 'secret',
  url: 'https://evil.invalid',
};
const envelope = (event) => ({
  subscription: 'sub',
  message: { data: Buffer.from(JSON.stringify(event)).toString('base64') },
});
const render = (fields) => message(envelope({ incident: { ...incident, ...fields } }), config);
const hook = ['https://hooks.slack.com', 'services', 'T1', 'B1', 'synthetic'].join('/');
test('open and recovery use only trusted fields', () => {
  assert.match(render({}), /^ALERT · Hosted browser API unavailable/);
  assert.match(render({ state: 'closed' }), /^RECOVERED/);
  assert.doesNotMatch(render({}), /secret|evil|sample|project=/);
  assert.match(
    render({}),
    /https:\/\/console.cloud.google.com\/monitoring\/alerting\/incidents\/0\.test\|View incident/,
  );
});
test('foreign policies, projects, subscriptions and forged links are refused', () => {
  for (const name of [
    'projects/sample/alertPolicies/43/conditions/12',
    'projects/other/alertPolicies/42/conditions/12',
  ])
    assert.equal(render({ condition: { name } }), undefined);
  assert.equal(render({ state: '<!channel>' }), undefined);
  assert.equal(render({ incident_id: '../../bad' }), undefined);
  assert.equal(message({ ...envelope({ incident }), subscription: 'other' }, config), undefined);
});
test('a labeled test cannot supply its own text', () => {
  const text = message(envelope({ test: 'oya-monitor-delivery-v1', text: 'secret' }), config);
  assert.match(text, /^TEST · Monitoring delivery check/);
  assert.doesNotMatch(text, /secret/);
});
test('an acknowledgement requires Slack success and prohibits redirects', async () => {
  await deliver('fixture', hook, async (_, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(JSON.parse(options.body).text, 'fixture');
    return new Response('ok');
  });
  await assert.rejects(deliver('fixture', hook, async () => new Response('error')));
  await assert.rejects(deliver('fixture', hook, async () => new Response('ok', { status: 429 })));
  await assert.rejects(deliver('fixture', 'https://evil.invalid', async () => new Response('ok')));
});

test('malformed relay secrets fail closed without quoting input on either stream', () => {
  const server = fileURLToPath(new URL('./server.mjs', import.meta.url));
  for (const input of ['private-marker', '{"project":"private-marker"}', 'null', '']) {
    const result = spawnSync(process.execPath, [server], {
      env: { RELAY_CONFIG: input, PORT: '0' },
      timeout: 5000,
      encoding: 'utf8',
    });
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr.trim(), 'Invalid RELAY_CONFIG. Restore the approved Secret version.');
  }
});
