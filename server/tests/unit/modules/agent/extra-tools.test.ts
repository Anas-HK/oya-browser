/**
 * Unit tests for the browser's own tools coming on demand: with the flag off nothing changes;
 * with it on they are held back behind more_tools, which brings them for the rest of the run.
 */
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ownDataDir } from '../../support/data-dir.ts';

ownDataDir();
const { agentLoop } = await import('../../../../src/modules/agent/loop.ts');
const recorder = await import('../../../../src/modules/agent/recorder.ts');
const { BROWSER_TOOLS, toolsOn } = await import('../../../../src/modules/agent/tools.ts');
const { systemPrompt } = await import('../../../../src/modules/agent/prompt.ts');
const { EXTRA_TOOL_NAMES, LOCKED } = await import('../../../../src/modules/agent/extra-tools.ts');
const { scriptedBrowser, scriptedOyaBrowser, stubLlm, toolReply, textReply } = await import('../../support/agent.ts');

const BROWSER = 'b-extras';
const KEY = 'extras-key';
const LLM = { openaiKey: 'sk-test', baseUrl: 'https://llm.test/v1', model: 'm' };
const ctx = () => ({ browserId: BROWSER, apiKey: KEY, llm: LLM, values: {}, secrets: {}, files: {} }) as any;
const start = () => [
  { role: 'system', content: 's' },
  { role: 'user', content: 'what are my notifications?' },
];
/** The names of the tools one request offered. */
const offered = (request) => request.tools.map((t) => t.function.name);
let browser;

describe('the browser’s own tools on demand', () => {
  beforeEach(async () => {
    // An Oya browser that has not listed its actions, so every tool is its to offer.
    browser = scriptedOyaBrowser(BROWSER, KEY, () => ({ ok: true, data: {} }));
    await recorder.startRun(BROWSER, { steps: [], elements: [] });
  });
  afterEach(() => {
    delete process.env.OYA_AGENT_TOOLS_ON_DEMAND;
    browser.disconnect();
  });

  it('names only tools that exist, so none is held back by a name nothing answers to', () => {
    const names = new Set(BROWSER_TOOLS.map((t) => t.function.name));
    for (const name of EXTRA_TOOL_NAMES) assert.ok(names.has(name), name);
  });

  it('offers every tool, with its guidance and no more_tools, while the flag is off', async () => {
    const llm = stubLlm([textReply('DONE: none')]);
    await agentLoop(ctx(), start());
    const names = offered(llm.requests[0]);
    for (const name of EXTRA_TOOL_NAMES) assert.ok(names.includes(name), name);
    assert.ok(!names.includes('more_tools'));
    assert.match(systemPrompt({}, {}, {}, {}), /BROWSER LIBRARY/);
    assert.doesNotMatch(systemPrompt({}, {}, {}, {}), /more_tools/);
  });

  it('holds them back behind more_tools, offered last, and says so in the prompt in place of their guidance', async () => {
    process.env.OYA_AGENT_TOOLS_ON_DEMAND = '1';
    const llm = stubLlm([textReply('DONE: none')]);
    await agentLoop(ctx(), start());
    const names = offered(llm.requests[0]);
    for (const name of EXTRA_TOOL_NAMES) assert.ok(!names.includes(name), name);
    assert.equal(names.at(-1), 'more_tools');
    assert.ok(names.includes('click') && names.includes('update_plan'));
    assert.match(systemPrompt({}, {}, {}, {}), /come with more_tools/);
    assert.doesNotMatch(systemPrompt({}, {}, {}, {}), /BROWSER LIBRARY/);
  });

  it('brings them for the rest of the run once the model asks, with how to use them, the earlier tools unmoved', async () => {
    process.env.OYA_AGENT_TOOLS_ON_DEMAND = '1';
    const llm = stubLlm([toolReply(['more_tools', {}]), toolReply(['list_notifications', {}]), textReply('DONE: 2')]);
    await agentLoop(ctx(), start());
    const [before, after, later] = llm.requests.map(offered);
    for (const name of EXTRA_TOOL_NAMES) assert.ok(after.includes(name) && later.includes(name), name);
    assert.ok(!after.includes('more_tools'));
    const shared = before.length - 1;
    assert.deepEqual(after.slice(0, shared), before.slice(0, shared), 'the list’s start, which is cached, is the same');
    const told = llm.requests[1].messages.at(-1).content;
    assert.match(told, /list_notifications/);
    assert.match(told, /BROWSER LIBRARY/);
    assert.ok(browser.calls.some((c) => c.action === 'list_notifications'));
  });

  it('refuses one of them called before more_tools, without touching the browser', async () => {
    process.env.OYA_AGENT_TOOLS_ON_DEMAND = '1';
    const llm = stubLlm([toolReply(['clear_history', { confirm: true }]), textReply('FAILED: not offered')]);
    await agentLoop(ctx(), start());
    assert.equal(llm.requests[1].messages.at(-1).content, LOCKED);
    assert.ok(!browser.calls.some((c) => c.action === 'clear_history'));
  });

  it('offers no more_tools to a browser that has none of them', async () => {
    process.env.OYA_AGENT_TOOLS_ON_DEMAND = '1';
    browser.disconnect();
    // A CDP browser lists its actions, and the browser's own features are not among them.
    browser = scriptedBrowser(BROWSER, KEY, () => ({ ok: true, data: {} }));
    const llm = stubLlm([textReply('DONE: none')]);
    await agentLoop(ctx(), start());
    const names = offered(llm.requests[0]);
    assert.ok(names.includes('click'));
    assert.ok(!names.includes('more_tools'));
  });

  it('leaves the tool list other callers read whole, flag on or off', () => {
    const before = toolsOn(null).length;
    process.env.OYA_AGENT_TOOLS_ON_DEMAND = '1';
    assert.equal(toolsOn(null).length, before);
    assert.equal(before, BROWSER_TOOLS.length);
  });
});
