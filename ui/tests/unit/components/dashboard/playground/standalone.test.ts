/** Run the copied Node module using the installed Oya SDK and a hermetic fetch transport. */
import { spawnSync } from 'node:child_process';
import { expect, it } from 'vitest';
import { STARTER } from '@/components/dashboard/playground/constants';
import { standaloneExample } from '@/components/dashboard/playground/standalone';

const transport = `let previous;
if (process.env.STARTING === 'stalled') {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = ms => timeout(ms === 35000 ? 75 : ms);
}
globalThis.WebSocket = class {
  constructor() { queueMicrotask(() => this.onopen()); }
  send() { this.onmessage({data:JSON.stringify({id:1,result:{product:'Oya/native',protocolVersion:'1.3'}})}); }
  close() {}
};
globalThis.fetch = async (url, init) => {
  const path = new URL(url).pathname;
  const body = JSON.parse(init?.body || '{}');
  if (path === '/api/browsers/start' && process.env.STARTING === 'dropped') {
    const nonce = new Headers(init.headers).get('idempotency-key');
    if (!previous) { previous = nonce; throw Error('Lost response'); }
    if (previous !== nonce) throw Error('Duplicate allocation');
    return Response.json({id:'cloud',provider:'oya-cloud',status:'ready'});
  }
  if (path === '/api/browsers/cloud' && ['cdp','stalled'].includes(process.env.STARTING)) return Response.json({id:'cloud', provider:'oya-cloud', cdpUrl:'wss://example.test/connect?browser=cloud&ticket=fixture',status:'ready'});
  if (path.endsWith('/runs') && body.playbook?.steps) return Response.json({id:'job'});
  if (path === '/api/runs/job') return Response.json({id:'job',status:'running'});
  init.signal?.throwIfAborted();
  if (path === '/api/browsers/start' && body.provider === 'oya-cloud') return Response.json({ id:'cloud', provider:'oya-cloud', status:process.env.STARTING === 'yes' ? 'starting' : 'ready' });
  if (path === '/api/control/sessions/cloud/stop') { console.log('cleaned up'); return Response.json({ok:true, sandboxRemoved:true}); }
  if (body.action === 'open_tab') return Response.json({ok:true,data:{tab_id:7}});
  if (body.action === 'list_tabs') return Response.json({ok:true,data:{tabs:[{id:7,active:true,title:'SDK test',url:'https://example.test/'}]}});
  throw Error('Unexpected request ' + path);
};`;
function run(source: string, starting = '') {
  return spawnSync(
    process.execPath,
    ['--input-type=module', '--import', 'data:text/javascript,' + encodeURIComponent(transport), '-'],
    {
      env: { NODE_ENV: 'test', STARTING: starting, OYA_API_KEY: 'unit-test' },
      input: standaloneExample(source, 'https://example.test'),
      encoding: 'utf8',
      timeout: 5000,
    },
  );
}
it('runs the complete copied module with the real SDK, including edits and mixed tab id types', () => {
  const result = run(STARTER + '\nconsole.log("edited");');
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split('\n')).toEqual(['SDK test', 'edited', 'cleaned up']);
});
it('ends the cloud session even if the edited code fails', () => {
  const result = run('const tab = await browser.openTab("invalid");');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Enter an HTTP or HTTPS URL');
  expect(result.stdout.trim()).toBe('cleaned up');
});

it('cleans up an accepted session when SDK readiness lookup fails', () => {
  const result = run(STARTER, 'yes');
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('Unexpected request');
  expect(result.stdout.trim()).toBe('cleaned up');
});

it('projects native tab records to the same string identifiers and fields as the hosted runner', () => {
  const result = run('const tabs = await browser.tabs();\nconsole.log(tabs);');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain("id: '7'");
  expect(result.stdout).not.toContain('active');
});
it('refuses to wait on a tab the example did not open', () => {
  const result = run("const tab = await waitForTab('7');");
  expect(result.status).toBe(1);
  expect(result.stderr).toContain('returned by browser.openTab in this run');
  expect(result.stdout.trim()).toBe('cleaned up');
});

it('reports unsupported editor code before offering a Node module', () => {
  expect(() => standaloneExample('const values = process.env;', 'https://example.test')).toThrow(/Line 1/);
});

it('recovers the same allocation after losing the start reply', () => {
  const result = run(STARTER, 'dropped');
  expect(result.status).toBe(0);
  expect(result.stdout.trim().split('\n')).toEqual(['SDK test', 'cleaned up']);
});

it('prints the selected fields from the copied CDP program', () => {
  const result = run(
    'const version = await cdp.version(); console.log(version.product, version.protocolVersion);',
    'cdp',
  );
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('Oya/native 1.3');
});
it('stops a copied playbook browser when its replay stalls', () => {
  const result = run('await playbook.navigate("https://example.test");', 'stalled');
  expect(result.stderr).toContain('The run timed out.');
  expect(result.stdout).toContain('cleaned up');
});
