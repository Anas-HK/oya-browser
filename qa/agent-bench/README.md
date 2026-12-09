# agent-bench

Runs public web-agent benchmarks through **Oya's real agent loop** (`runChat`,
reached as `POST /api/browsers/:id/chat`) against a real headful Chrome, saves every
trajectory with per-step screenshots, grades it, and reports success rate, cost and
time per task. Nothing outside this folder is changed.

## How it is wired

```
run.mjs ──spawns──▶ server/ (node src/index.ts, scratch OYA_DATA_DIR, clean env, OYA_AGENT_LOG=1)
   │                   ▲  POST /api/config        (per-key LLM: provider, key, base URL, model)
   │                   │  POST /api/browsers/start {provider:"cdp", wsUrl:"http://127.0.0.1:94xx"}
   │                   │  POST /api/browsers/:id/command navigate   (start URL)
   │                   │  POST /api/browsers/:id/chat               (the task)
   │                   │  POST /api/browsers/:id/command screenshot (after each tool call)
   │                   │  GET  /api/usage                           (tokens)
   └──spawns──▶ Google Chrome --remote-debugging-port=94xx --user-data-dir=<fresh tmp>
```

- **Browser:** plain headful Chrome attached as the `cdp` provider ("Your own Chrome").
  The repo supports this end to end: `providers.ts` resolves the debugging port through
  `/json/version`; `OYA_ALLOW_PRIVATE_TARGETS=true` lets the server dial 127.0.0.1. Every
  task gets a new Chrome process with a throwaway profile, and its own API key (so its
  own persona and token counters). Chosen over the Electron app because it needs no
  enrolment, pairing or build step and gives a clean profile per task in one flag.
- **Server:** the real `server/` from this checkout, started with `env -i`-style
  environment (no `server/.env`, no Supabase, no shell `OYA_API_KEY`), a scratch data
  dir that is deleted at the end, and `API_KEYS=bench-0..bench-N`.
- **Steps and screenshots:** with `OYA_AGENT_LOG=1` the server prints one line per tool
  call (`agent/loop.ts` logCall). The harness reads its stdout, records the step
  (tool, args, start of the result) and takes a JPEG screenshot through the server's own
  `screenshot` command. Plus one before the task and one after the answer.
- **Tokens:** `GET /api/usage` for the task's key, before and after (rollover of the
  hourly bucket is handled). Cost = tokens x `PRICES` in `constants.mjs`.

## Models

| `--model` | provider | base URL | key |
|---|---|---|---|
| `claude-opus-5` (any `claude-*`) | anthropic | `https://api.anthropic.com/v1` | `ANTHROPIC_API_KEY` read from `/Users/mk/Dev/oya/oya/.env` (then the environment) |
| `gemini-3.8-flash` (any `gemini-*`) | gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `GEMINI_API_KEY` from the environment |

Keys are only sent to the local server (`POST /api/config`, sealed in the scratch data
dir that is removed on exit) and to the judge's endpoint; they are never printed or
written to a run. Each run's `config.json` records model, provider, base URL host,
`CHAT_MAX_ITERATIONS`, page format, timeout, concurrency, judge, git commit and whether
`server/` had uncommitted changes.

## Benchmarks

| `--bench` | tasks | start | grader |
|---|---|---|---|
| `online-mind2web` | 300 live-web tasks | task website (HF source) or blank | WebJudge (`graders/webjudge.mjs`) |
| `bu-bench` | BU Bench V1, 100 tasks | blank | browser-use `judge.py` (`graders/bu-judge.mjs`) |
| `webarena-verified` | 167 answer-only retrieve tasks on Magento 7770/7780 | task start URL, logged in | official evaluator (`graders/wav_score.py`) |

- **Online-Mind2Web.** The Hugging Face dataset is gated. With `HF_TOKEN` set (and access
  accepted on the dataset page) the adapter downloads `Online_Mind2Web.json` with each
  task's website and level. Without it, it uses the public GitHub copy of the same 300
  task ids and texts (`human_label.json`), which has no website: the agent starts on a
  blank page and has to find the site. `config.json` / the report say which source was
  used (`taskSource`). To switch, delete `data/online-mind2web.json` and rerun with
  `HF_TOKEN`; the split does not move (it hashes ids).
  **WebJudge** is ported from `src/methods/webjudge_online_mind2web.py` with its prompts
  verbatim: key points, a 1-5 score per screenshot, then a final verdict on the key
  points, the action history and the screenshots scoring >= 3. Differences: the action
  history is Oya's tool calls with the start of each result, the final answer is added as
  the last action, and `max_tokens` is 4096 (upstream 512 truncates a thinking model).
  The judge defaults to `gemini-3.8-flash` (cheap, OpenAI-compatible endpoint). The paper
  and leaderboard use o4-mini / GPT-4.1, so absolute numbers are not comparable to the
  leaderboard until you judge with one of those.
- **BU Bench V1** decrypts `~/Dev/oya/bu-benchmark/BU_Bench_V1.enc` in memory (Fernet,
  as `run_eval.py` does); task text never hits disk except inside run trajectories.
  40 tasks have ground truth, which the judge sees. Upstream judges with gemini-2.5-flash.
- **WebArena-Verified** needs the recorder-bench containers (`webarena-verified-shopping`
  on 7770, `webarena-verified-shopping_admin` on 7780) and `uv` for the evaluator in
  `~/Dev/oya/recorder-bench/webarena-verified`. Login is the site's auto-login header,
  sent once over raw CDP before the agent attaches, which leaves a session cookie in the
  fresh profile. The prompt adds the answer JSON shape. Start the containers with
  `docker start webarena-verified-shopping webarena-verified-shopping_admin` and see the
  recorder-bench README for `env-ctrl init` and resets (retrieve tasks do not mutate
  data, but a previous run's admin grid filters persist server-side).

## Splits

`splits/<bench>.json` holds the fixed split: a task is in `train` when
`sha256("oya-agent-bench-v1:<bench>:<id>")` falls in the first 30% of the hash space.
Ids are sorted, so `--limit N` always takes the same N. Written on first use, then read.
Sizes: online-mind2web 89 train / 211 held-out, bu-bench 31 / 69, webarena-verified 47 / 120.

## Commands

From the repo root:

```sh
# Online-Mind2Web, 30 train tasks
node qa/agent-bench/run.mjs --bench online-mind2web --split train --limit 30 \
  --model gemini-3.8-flash --out runs/om2w-flash-train30
node qa/agent-bench/report.mjs runs/om2w-flash-train30

# same with Claude
node qa/agent-bench/run.mjs --bench online-mind2web --split train --limit 30 \
  --model claude-opus-5 --out runs/om2w-opus-train30

# BU Bench V1
node qa/agent-bench/run.mjs --bench bu-bench --split train --model gemini-3.8-flash --out runs/bu-flash-train

# WebArena-Verified (containers up)
node qa/agent-bench/run.mjs --bench webarena-verified --split train --limit 1 \
  --model gemini-3.8-flash --out runs/wav-flash-smoke
```

Flags: `--split train|heldout|all`, `--limit N`, `--ids a,b`, `--concurrency 2`,
`--timeout-min 15`, `--max-iterations 60` (sets the server's `CHAT_MAX_ITERATIONS`; the
product default is 200), `--page-format markdown|toon|jsonl` (`OYA_PAGE_FORMAT`),
`--judge gemini-...`, `--port 3290`. `--out` is relative to `qa/agent-bench/`.

**Resume:** rerun the same command. A task with `grade.json` is skipped, one with only
`trajectory.json` is graded, one whose setup failed (Chrome or attach) was not saved and
runs again. Resuming with another model, benchmark, loop limit or page format is refused.

## A run on disk

```
runs/<name>/config.json          run config (above) and the task list
runs/<name>/server.log           the server's whole output, one [agent] line per tool call
runs/<name>/<task>/trajectory.json   task, prompt, answer, toolCalls, steps, tokens, wallMs, error
runs/<name>/<task>/step-NNN.jpg      screenshots, in order
runs/<name>/<task>/grade.json        success 0/1, the judge's full record, judge tokens
```

`report.mjs <run> [--json]` prints one row per task, then success with a 95% Wilson
interval, median steps, tokens, agent and judge cost, and wall time.

## Smoke results (2026-09-22, commit b720e64 + uncommitted server/ changes)

- `runs/smoke-om2w`: Online-Mind2Web, first 3 train tasks (GitHub task source, no start
  website), gemini-3.8-flash, WebJudge on gemini-3.8-flash: 3/3 pass (95% CI 43.8% to
  100%), median 30 steps, 421k input tokens per task, agent $0.64 total, judge $0.16,
  median 75 s per task.
- `runs/smoke-bu`: BU Bench V1, first train task: fail (the form needed a file upload the
  agent had no file for), 31 steps, $0.24, 112 s. Checks the adapter and judge end to end.
- WebArena-Verified: not run, the Magento containers were stopped. The grader was
  checked offline on task 0: the right answer scores 1, a wrong one 0.

## Known limitations

- **Cost is an upper bound for Claude.** The server reports cached and uncached input
  as one `prompt_tokens` count (`anthropic-messages.ts` usageOf), so all input is priced
  at $5/M; cache reads are really $0.50/M.
- **The Gemini 3.8 Flash price is a placeholder** (Gemini 3 Flash's $0.50 / $3.00 per M).
  Fix it in `constants.mjs`; reports recompute from tokens.
- **Screenshots are taken after the step, asynchronously.** The agent may already be on
  its next call, so a screenshot can show a slightly later state. Steps are what the
  server logged; `toolCalls` in the trajectory is the authoritative list.
- **After a timeout the server-side loop may keep going** until its guard or
  `CHAT_MAX_ITERATIONS` stops it (the chat route does not abort on disconnect). Its
  tokens after the timeout are not counted; the per-task key keeps them off other tasks.
- **Claude cannot be the judge** (the judge client is OpenAI-compatible only).
- **Online-Mind2Web without `HF_TOKEN`** runs without start websites, which is harder than
  the benchmark as published.
- Live sites change and block bots; plain Chrome has no residential proxy.
- `qa/` is in the root `.gitignore`: add this folder with `git add -f` if it should be kept.
