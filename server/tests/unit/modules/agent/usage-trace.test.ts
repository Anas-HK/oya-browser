/**
 * Unit tests for the opt-in per-call usage trace: it says what a request was made of and
 * what it cost, in sizes and counts, and never carries what a page or a person said.
 */
import { describe, it, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { requestShape, traceCall, usageTraced } from '../../../../src/modules/agent/usage-trace.ts';

const SECRET_PAGE = 'page: account 4111 1111 1111 1111';
const messages = [
  { role: 'system', content: 'rules' },
  {
    role: 'user',
    content: [
      { type: 'text', text: 'do it' },
      { type: 'image_url', image_url: { url: 'data:x' } },
    ],
  },
  {
    role: 'assistant',
    content: null,
    tool_calls: [
      { function: { name: 'analyze_page', arguments: '{}' } },
      { function: { name: 'click', arguments: '{"element_id":3}' } },
    ],
  },
  { role: 'tool', content: SECRET_PAGE },
  { role: 'tool', content: 'Error: Element not found' },
];
const tools = ['click', 'analyze_page'].map((name) => ({ type: 'function', function: { name } }));

describe('usage trace', () => {
  afterEach(() => {
    delete process.env.OYA_AGENT_TRACE_USAGE;
    mock.restoreAll();
  });

  it('counts characters per role, tool-call arguments included, and images apart', () => {
    const shape = requestShape(messages, tools);
    assert.deepEqual(shape.chars, { system: 5, user: 5, assistant: 18, tool: SECRET_PAGE.length + 24 });
    assert.equal(shape.images, 1);
    assert.equal(shape.messages, 5);
    assert.deepEqual([shape.tools, shape.toolChars], [2, JSON.stringify(tools).length]);
  });

  it('names the tools the turn before called, how long each answer was and how many were errors', () => {
    const shape = requestShape(messages, tools);
    assert.deepEqual(shape.called, ['analyze_page', 'click']);
    assert.deepEqual(shape.sizes, [SECRET_PAGE.length, 24]);
    assert.equal(shape.errors, 1);
  });

  it('logs a tool name the model made up as unknown, since a page could have fed it the words', () => {
    const made = [
      { role: 'assistant', content: null, tool_calls: [{ function: { name: 'card 4111', arguments: '{}' } }] },
    ];
    assert.deepEqual(requestShape(made, tools).called, ['unknown']);
  });

  it('names more_tools, which is no longer offered by the time its answer is sent', () => {
    const asked = [
      { role: 'assistant', content: null, tool_calls: [{ function: { name: 'more_tools', arguments: '{}' } }] },
    ];
    assert.deepEqual(requestShape(asked, tools).called, ['more_tools']);
  });

  it('says nothing about a turn before when no tool has been called yet', () => {
    assert.equal(requestShape(messages.slice(0, 2), tools).called, undefined);
  });

  it('never carries what a page, a person or a tool call said', () => {
    const line = JSON.stringify(requestShape(messages, tools));
    for (const said of ['4111', 'do it', 'rules', 'element_id', 'not found'])
      assert.doesNotMatch(line, new RegExp(said));
  });

  it('logs nothing unless OYA_AGENT_TRACE_USAGE is on', () => {
    const info = mock.method(console, 'info', () => {});
    assert.equal(usageTraced(), false);
    traceCall(1, {}, { prompt_tokens: 9 }, 5);
    assert.equal(info.mock.callCount(), 0);
  });

  it('logs one line per call with its tokens, the cached ones and the time, zero where a provider reports none', () => {
    process.env.OYA_AGENT_TRACE_USAGE = '1';
    const info = mock.method(console, 'info', () => {});
    traceCall(
      2,
      { messages: 4 },
      { prompt_tokens: 900, completion_tokens: 12, prompt_tokens_details: { cached_tokens: 700 } },
      1500,
    );
    traceCall(3, { messages: 6 }, undefined, 10);
    const lines = info.mock.calls.map((c) => JSON.parse(String(c.arguments[0]).replace('[agent-usage] ', '')));
    assert.deepEqual(lines[0], { step: 2, ms: 1500, input: 900, output: 12, cached: 700, messages: 4 });
    assert.deepEqual(lines[1], { step: 3, ms: 10, input: 0, output: 0, cached: 0, messages: 6 });
  });
});
