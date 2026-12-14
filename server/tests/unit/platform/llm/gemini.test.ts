/** Native Gemini diagnostics serialize an explicit output limit and retain caller cancellation. */
import { afterEach, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { fromGemini, gemini } from '../../../../src/platform/llm/gemini.ts';
afterEach(() => mock.restoreAll());
it('propagates diagnostic limits to the native Gemini request', async () => {
  const abort = new AbortController();
  let sent: any;
  mock.method(globalThis, 'fetch', async (_url, init) => {
    sent = init;
    return { ok: true, json: async () => ({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }) } as any;
  });
  await gemini.send({
    baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google',
    apiKey: 'synthetic-key',
    model: 'catalog-model',
    messages: [{ role: 'user', content: 'Reply with OK only.' }],
    signal: abort.signal,
    maxTokens: 73,
  });
  assert.deepEqual(JSON.parse(sent.body).generationConfig, { maxOutputTokens: 73 });
  abort.abort();
  assert.equal(sent.signal.aborted, true);
});
it('sends an OpenAI-style audio part to native Gemini as inline audio data', async () => {
  const { toGemini } = await import('../../../../src/platform/llm/gemini.ts');
  const content = [
    { type: 'text', text: 'Transcribe.' },
    { type: 'input_audio', input_audio: { data: 'UklGRg==', format: 'wav' } },
  ];
  const body = toGemini({ messages: [{ role: 'user', content }] as any });
  assert.deepEqual(body.contents[0].parts, [
    { text: 'Transcribe.' },
    { inlineData: { mimeType: 'audio/wav', data: 'UklGRg==' } },
  ]);
});
it('reports cached prompt tokens where OpenAI does, as part of the prompt count, and nothing when Gemini reports none', () => {
  const usageMetadata = {
    promptTokenCount: 900,
    cachedContentTokenCount: 700,
    candidatesTokenCount: 10,
    thoughtsTokenCount: 5,
  };
  assert.deepEqual(fromGemini({ candidates: [], usageMetadata }).usage, {
    prompt_tokens: 900,
    completion_tokens: 15,
    prompt_tokens_details: { cached_tokens: 700 },
  });
  assert.deepEqual(fromGemini({ candidates: [] }).usage, { prompt_tokens: 0, completion_tokens: 0 });
});
