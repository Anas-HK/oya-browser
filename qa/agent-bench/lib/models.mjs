/**
 * Model settings for a run: which provider serves a model name, its base URL,
 * and its key. Also the small OpenAI-compatible client the judges call.
 * Keys are read here and only handed to the local server or the judge's endpoint;
 * nothing in this file prints or writes one.
 */
import { readFileSync } from 'node:fs';
import { PROVIDERS, KEY_FILES, PRICES, JUDGE_MAX_TOKENS } from '../constants.mjs';

/** Every value a dotenv file gives a name, in file order (a file may set one twice). */
function dotenvValues(file, name) {
  try {
    const lines = readFileSync(file, 'utf8').split('\n');
    return lines
      .filter((l) => l.replace(/^export\s+/, '').startsWith(`${name}=`))
      .map((l) => l.slice(l.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, ''))
      .filter(Boolean);
  } catch {
    return [];
  }
}

/** The provider family of a model name. */
function familyOf(model) {
  const family = model.split('-')[0];
  if (!Object.hasOwn(PROVIDERS, family))
    throw new Error(`No provider for model "${model}" (${Object.keys(PROVIDERS).join('-*, ')}-*)`);
  return family;
}

/**
 * The key for a family: the environment first, then the dotenv files, so a shell
 * export always wins. A file may hold another provider's key under the same name
 * (the Oya server takes any LLM key as OPENAI_API_KEY), so one that does not look
 * like this provider's is skipped rather than sent.
 */
function keyFor(family) {
  const { keyEnv, keyLooksLike } = PROVIDERS[family];
  const candidates = [process.env[keyEnv], ...KEY_FILES.flatMap((file) => dotenvValues(file, keyEnv))];
  const key = candidates.find((k) => k && (!keyLooksLike || keyLooksLike.test(k)));
  if (!key) throw new Error(`No ${family} key: set ${keyEnv} in the environment or one of ${KEY_FILES.join(', ')}`);
  return key;
}

/** Everything needed to run a model: provider, base URL, key. */
export function modelConfig(model) {
  const family = familyOf(model);
  return { model, ...PROVIDERS[family], apiKey: keyFor(family) };
}

/** Cost in dollars of some tokens on a model; null when the model has no price. */
export function costOf(model, input = 0, output = 0) {
  const p = PRICES[model];
  return p ? (input * p.input + output * p.output) / 1e6 : null;
}

/**
 * One chat completion from an OpenAI-compatible endpoint, as the judges need it:
 * the text and the token counts. Retries rate limits and 5xx a few times.
 */
export async function complete(cfg, messages, { maxTokens = JUDGE_MAX_TOKENS } = {}) {
  const body = { model: cfg.model, messages, temperature: 0, max_tokens: maxTokens };
  if (cfg.llm_provider === 'gemini') body.reasoning_effort = 'low';
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (res.ok) return answerOf(await res.json());
    if (attempt >= 4 || !(res.status === 429 || res.status >= 500))
      throw new Error(`judge ${res.status}: ${(await res.text()).slice(0, 300)}`);
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
}

/** The text and usage of a completion. */
const answerOf = (json) => ({
  text: json.choices?.[0]?.message?.content || '',
  input: json.usage?.prompt_tokens || 0,
  output: json.usage?.completion_tokens || 0,
});

/** The judge's endpoint config. Claude is not offered as a judge: it would need the Anthropic SDK, not this client. */
export function judgeConfig(model) {
  if (familyOf(model) === 'claude') throw new Error('Judge must be a gemini-* model (OpenAI-compatible endpoint)');
  return modelConfig(model);
}
