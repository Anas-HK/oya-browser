/**
 * Every number and fixed choice the benchmark harness runs on, by name: ports,
 * timeouts, the split, and the price table cost is computed from.
 */

/** Dollars per million tokens. Input is billed at the full rate: see README "Known limitations". */
export const PRICES = {
  // Anthropic first-party rates (cache read 0.50, cache write 6.25; the server reports all input as one count).
  'claude-opus-5': { input: 5, output: 25 },
  // Unverified: taken as Gemini 3 Flash's list price. Check https://ai.google.dev/pricing and fix here.
  'gemini-3.8-flash': { input: 0.5, output: 3 },
  // Unverified: GPT-5's list price at the time of writing. Check https://openai.com/api/pricing and fix here.
  'gpt-5': { input: 1.25, output: 10 },
  // Unverified: taken as GPT-5's rate. Check https://openai.com/api/pricing and fix here.
  'gpt-5.2': { input: 1.25, output: 10 },
};

/** Where each model family is served and where its key comes from. */
export const PROVIDERS = {
  claude: {
    llm_provider: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    keyEnv: 'ANTHROPIC_API_KEY',
    keyLooksLike: /^sk-ant-/,
  },
  gemini: {
    llm_provider: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    keyEnv: 'GEMINI_API_KEY',
    keyLooksLike: /^AIza/,
  },
  gpt: {
    llm_provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    keyEnv: 'OPENAI_API_KEY',
    keyLooksLike: /^sk-(?!ant-)/,
  },
};

/** Dotenv files a key is looked for in, in order, before the environment. */
export const KEY_FILES = ['/Users/mk/Dev/oya/agentchrome/.env', '/Users/mk/Dev/oya/oya/.env'];



/** Chrome the harness launches, one fresh profile per task. */
export const CHROME_BIN = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const CHROME_WINDOW = '1280,900';

/** Ports: the local server, and the first Chrome debugging port (one per concurrency slot). */
export const SERVER_PORT = 3290;
export const CHROME_PORT_BASE = 9400;

/** Run defaults, each overridable by a flag. */
export const DEFAULTS = {
  concurrency: 2,
  timeoutMin: 15,
  maxIterations: 60,
  judge: 'gemini-3.8-flash',
  split: 'train',
  browser: 'chrome',
};

/** Fraction of each benchmark in the train split, and the salt of the split hash (change it and every split moves). */
export const TRAIN_FRACTION = 0.3;
export const SPLIT_SALT = 'oya-agent-bench-v1';

/** How long the server and Chrome get to come up, and how often they are polled. */
export const BOOT_TIMEOUT_MS = 60_000;
export const POLL_MS = 250;

/** WebJudge: screenshots scoring at least this (1-5) go to the final judge; at most MAX_IMAGES of them. */
export const WEBJUDGE_SCORE_THRESHOLD = 3;
export const WEBJUDGE_MAX_IMAGES = 50;
/** Judge calls in flight at once, per task. */
export const JUDGE_PARALLEL = 5;
/**
 * Judge output cap. The official WebJudge uses 512, but thinking models (Gemini 3.x)
 * spend that on reasoning and return a cut-off answer, so the cap is higher here.
 */
export const JUDGE_MAX_TOKENS = 4096;
/** BU Bench judge: the last N unique screenshots it sees (judge.py max_images). */
export const BU_MAX_IMAGES = 10;
