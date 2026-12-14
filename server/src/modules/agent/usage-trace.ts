/**
 * An opt-in log line per model call: what the request was made of and what it cost. Sizes,
 * counts and our own tool names only, never content, so a run's tokens can be traced to the
 * part of the conversation that spends them without logging what the person's page said.
 */

import { MORE_TOOLS } from './extra-tools.ts';

/** Whether each model call is traced; off by default, so production logs stay as they are. */
export const usageTraced = () => process.env.OYA_AGENT_TRACE_USAGE === '1';

/** Characters a message carries as text; images are counted apart because they bill per image, not per character. */
function textChars(content): number {
  if (typeof content === 'string') return content.length;
  if (!Array.isArray(content)) return 0;
  return content.reduce((n, part) => n + (typeof part?.text === 'string' ? part.text.length : 0), 0);
}

/** How many images a message shows the model. */
const imagesIn = (content): number => (Array.isArray(content) ? content.filter((part) => part?.image_url).length : 0);

/** Characters of the arguments a turn's tool calls carry: they are sent back on every later request too. */
const argChars = (message): number =>
  (message.tool_calls || []).reduce((n, call) => n + (call?.function?.arguments?.length || 0), 0);

/**
 * The turn before this request: which tools it called, how long each answer was and how many were errors.
 * This is what shows a run reading the same thing three ways, or asking a script for what the page already said.
 */
function lastTurn(messages, offered: Set<string>) {
  const at = messages.findLastIndex((m) => m.role === 'assistant' && m.tool_calls?.length);
  if (at < 0) return {};
  const results = messages.slice(at + 1).filter((m) => m.role === 'tool');
  return {
    // A name the model made up could be words a page fed it, so only our own names are logged.
    called: messages[at].tool_calls.map((call) => (offered.has(call?.function?.name) ? call.function.name : 'unknown')),
    sizes: results.map((m) => textChars(m.content)),
    errors: results.filter((m) => /^Error\b/.test(String(m.content))).length,
  };
}

/** What a request is made of: characters per role, images, the tools offered and their size, and the turn before it. */
export function requestShape(messages, tools) {
  const chars: Record<string, number> = {};
  for (const m of messages) chars[m.role] = (chars[m.role] || 0) + textChars(m.content) + argChars(m);
  const images = messages.reduce((n, m) => n + imagesIn(m.content), 0);
  const offered = { tools: tools.length, toolChars: JSON.stringify(tools).length };
  // more_tools leaves the offer once it is answered, and is ours all the same.
  const names = new Set<string>([MORE_TOOLS.function.name, ...tools.map((tool) => tool?.function?.name)]);
  return { messages: messages.length, chars, images, ...offered, ...lastTurn(messages, names) };
}

/** Logs one call: its place in the run, its tokens (the cached ones are part of the input) and how long the model took. */
export function traceCall(step: number, shape, used, ms: number) {
  if (!usageTraced()) return;
  const tokens = {
    input: used?.prompt_tokens || 0,
    output: used?.completion_tokens || 0,
    cached: used?.prompt_tokens_details?.cached_tokens || 0,
  };
  console.info(`[agent-usage] ${JSON.stringify({ step, ms, ...tokens, ...shape })}`);
}
