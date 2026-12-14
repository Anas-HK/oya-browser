#!/usr/bin/env node
/**
 * Runs the MoveGB assistant evals against hosted assistants through the public test-message API, the same path the
 * console's tester uses (private "test" channel: never reaches WhatsApp). Each case gets a fresh contact, so history
 * starts empty. Writes results/<stamp>.json and .md, and exits 1 when any check fails.
 *
 *   OYA_PROJECT_KEY=...  node qa/assistant-evals/run.mjs [case-id ...]
 *
 * Env: OYA_API_URL (default https://oyabrowser.com/api). Optional LLM judge for `rubric` checks, any
 * OpenAI-compatible endpoint: JUDGE_BASE_URL, JUDGE_API_KEY, JUDGE_MODEL. Without it, rubrics are listed for review.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from './cases.mjs';

/** Where the hosted API lives. */
const API = process.env.OYA_API_URL || 'https://oyabrowser.com/api';
/** The MoveGB project's key, from the console's project settings. */
const KEY = process.env.OYA_PROJECT_KEY;
/** How long one reply may take: the server's own reply deadline plus queueing. */
const REPLY_TIMEOUT_MS = 240_000;
/** Gap between polls for a reply. */
const POLL_MS = 2_000;
/** Worker states that mean the reply is not ready yet. */
const PENDING = new Set(['queued', 'running', 'pending']);
/** Results land next to this script. */
const OUT = join(dirname(fileURLToPath(import.meta.url)), 'results');

/** Longest one HTTP call may take before it is tried again. */
const CALL_TIMEOUT_MS = 30_000;
/** How many times a hung or dropped call is tried. Sends carry a message id, so a repeat is the same message. */
const CALL_TRIES = 4;
/** Lowest HTTP status that means the server failed rather than refused: tried again like a dropped call. */
const SERVER_ERROR = 500;
/** fetch that tries again after a hung connection or a server error, so one bad moment cannot end a whole run. */
async function patient(url, init) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { ...init, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
      if (res.status < SERVER_ERROR || attempt >= CALL_TRIES) return res;
    } catch (error) {
      if (attempt >= CALL_TRIES) throw error;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
}
/** One authenticated JSON call to the assistants API. */
async function api(path, init = {}) {
  const res = await patient(API + path, {
    ...init,
    headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Error(`${init.method || 'GET'} ${path} → ${res.status} ${JSON.stringify(body)}`);
  return body;
}
/** Send one contact message and wait for its saved reply. */
async function send(assistantId, contact, text, n) {
  const path = `/assistants/${assistantId}`;
  const receipt = await api(path + '/test-messages', {
    method: 'POST',
    body: JSON.stringify({ contact, messageId: `${contact}-${n}`, text }),
  });
  const deadline = Date.now() + REPLY_TIMEOUT_MS;
  let turn = receipt;
  while (PENDING.has(turn.state) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, POLL_MS));
    turn = await api(`${path}/messages/${receipt.id}`);
  }
  return {
    state: turn.state,
    reply: turn.reply ?? '',
    error: turn.error,
    trace: turn.state === 'completed' ? undefined : turn.trace,
  };
}
/** Deterministic checks for one reply; each failure is a readable line. */
function ruleFailures(check, reply) {
  const fails = [];
  for (const re of check.must ?? []) if (!re.test(reply)) fails.push(`missing ${re}`);
  for (const re of check.mustNot ?? []) if (re.test(reply)) fails.push(`must not match ${re}`);
  const links = reply.match(/https?:\/\/\S+/g)?.length ?? 0;
  if (check.urls && links < check.urls) fails.push(`expected ≥${check.urls} links, got ${links}`);
  return fails;
}
/** Ask the optional judge whether the reply meets the rubric; null when no judge is configured. */
async function judge(rubric, transcript) {
  const { JUDGE_BASE_URL: base, JUDGE_API_KEY: key, JUDGE_MODEL: model } = process.env;
  if (!rubric || !base || !key || !model) return null;
  const rules =
    'Judge only whether the last assistant reply meets the criterion. Extra questions, caveats or detail are not failures. Where the criterion gives alternatives joined by "or", meeting one is enough. Do not add requirements of your own.';
  const prompt = `${rules}\n\nCriterion: ${rubric}\n\nConversation (last assistant reply is under test):\n${transcript}\n\nAnswer PASS or FAIL on the first line, then one sentence why.`;
  const res = await patient(base.replace(/\/$/, '') + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, temperature: 0, messages: [{ role: 'user', content: prompt }] }),
  });
  const text = (await res.json()).choices?.[0]?.message?.content?.trim() ?? 'FAIL\njudge returned nothing';
  return { pass: /^PASS/i.test(text), why: text.split('\n').slice(1).join(' ').trim() };
}
/** Run one case turn by turn on a fresh contact. */
async function runCase(c, ids, stamp) {
  const id = ids.get(c.assistant);
  if (!id) return { ...c, error: `No assistant named "${c.assistant}" in this project`, turns: [] };
  const contact = `eval-${c.id}-${stamp}`;
  const turns = [];
  let transcript = '';
  for (const [n, t] of c.turns.entries()) {
    const out = await send(id, contact, t.text, n);
    transcript += `Contact: ${t.text}\nAssistant: ${out.reply}\n`;
    const fails = out.state === 'completed' ? ruleFailures(t, out.reply) : [`turn ${out.state}: ${out.error ?? ''}`];
    turns.push({
      text: t.text,
      ...out,
      fails,
      rubric: t.rubric,
      judged: out.state === 'completed' ? await judge(t.rubric, transcript) : null,
    });
  }
  return { ...c, turns };
}
/** A case passes when no rule failed and the judge passed every rubric; an unjudged rubric is not a pass. */
const passed = (r) => !r.error && r.turns.every((t) => !t.fails.length && (!t.rubric || t.judged?.pass === true));
/** A case that cannot pass until Move supplies something is reported as blocked, not as the assistant failing. */
const verdict = (r) => (passed(r) ? 'PASS' : r.blocked ? 'BLOCKED' : 'FAIL');
/** Human-readable report with the full transcript of every case. */
function markdown(results) {
  const lines = [`# Assistant evals ${new Date().toISOString()}`, ''];
  for (const r of results) {
    lines.push(`## ${verdict(r)} · ${r.id} (${r.assistant})`, `_${r.source}_`, '');
    if (r.blocked && !passed(r)) lines.push(`**Blocked:** ${r.blocked}`, '');
    if (r.error) lines.push(`**Error:** ${r.error}`, '');
    for (const t of r.turns) {
      lines.push(`**Contact:** ${t.text}`, '', `**Assistant:** ${t.reply || '_(no reply)_'}`, '');
      for (const f of t.fails) lines.push(`- ❌ ${f}`);
      if (t.rubric)
        lines.push(
          `- ${t.judged ? (t.judged.pass ? '✅' : '❌') + ' judge: ' + t.judged.why : '👀 review'}: ${t.rubric}`,
        );
      lines.push('');
    }
  }
  return lines.join('\n');
}
/** Entry point. */
async function main() {
  if (!KEY) throw Error('Set OYA_PROJECT_KEY to the MoveGB project key (console → Settings → project key).');
  const wanted = process.argv.slice(2);
  const cases = wanted.length ? CASES.filter((c) => wanted.includes(c.id)) : CASES;
  const { assistants } = await api('/assistants');
  const ids = new Map(assistants.map((a) => [a.name, a.id]));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const results = [];
  for (const c of cases) {
    const r = await runCase(c, ids, stamp);
    console.log(`${verdict(r)}  ${c.id}${!passed(r) && c.blocked ? '  (' + c.blocked + ')' : ''}`);
    results.push(r);
  }
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, stamp + '.json'),
    JSON.stringify(results, (_k, v) => (v instanceof RegExp ? String(v) : v), 2),
  );
  writeFileSync(join(OUT, stamp + '.md'), markdown(results));
  const blocked = results.filter((r) => verdict(r) === 'BLOCKED').length;
  const failed = results.filter((r) => verdict(r) === 'FAIL').length;
  console.log(
    `\n${results.filter(passed).length}/${results.length} passed, ${failed} failed, ${blocked} blocked on Move inputs · report: ${join(OUT, stamp + '.md')}`,
  );
  process.exitCode = failed ? 1 : 0;
}
await main();
