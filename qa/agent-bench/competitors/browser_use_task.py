"""Run one benchmark task with browser-use, for a like-for-like comparison.

Same task text, same model and same step cap as the Oya run; the trajectory is
written in the harness's own shape (steps, screenshots, answer, tokens) so the
same WebJudge grades both. browser-use drives a real local Chrome, which is how
its own benchmark runs it.

Usage: python browser_use_task.py --task "..." --model gemini-3.8-flash \
    --max-steps 60 --dir <run dir> [--start-url URL] [--chrome /path/to/Chrome]
"""

import argparse
import asyncio
import base64
import json
import os
import time
from pathlib import Path


def parse_args():
    """The task to run and where to write its trajectory."""
    p = argparse.ArgumentParser()
    p.add_argument('--task', required=True)
    p.add_argument('--model', required=True)
    p.add_argument('--dir', required=True)
    p.add_argument('--max-steps', type=int, default=60)
    p.add_argument('--start-url', default=None)
    p.add_argument('--chrome', default=None)
    return p.parse_args()


def save_shots(history, out: Path):
    """Each step's screenshot as step-NNN.jpg; the names the judge reads."""
    names = []
    for i, shot in enumerate(history.screenshots() or []):
        if not shot:
            continue
        name = f'step-{i:03d}.jpg'
        (out / name).write_bytes(base64.b64decode(shot))
        names.append(name)
    return names


def steps_of(history):
    """One entry per action: what it was called and what the page said back."""
    results = history.action_results()
    steps = []
    for i, action in enumerate(history.model_actions()):
        name = next(iter(action), 'action')
        result = results[i] if i < len(results) else None
        text = getattr(result, 'extracted_content', None) or getattr(result, 'error', None) or ''
        steps.append({'name': name, 'args': json.dumps(action.get(name, {}))[:400], 'result': str(text)[:800]})
    return steps


def tokens_of(history):
    """What the run cost in tokens, as the harness records it."""
    usage = getattr(history, 'usage', None)
    if callable(usage):
        usage = usage()
    return {
        'input': getattr(usage, 'total_prompt_tokens', 0) or 0,
        'output': getattr(usage, 'total_completion_tokens', 0) or 0,
    }


def llm_for(model: str):
    """browser-use's client for the model's provider, from the same key the harness uses."""
    if model.startswith('gpt') or model.startswith('o'):
        from browser_use.llm import ChatOpenAI

        return ChatOpenAI(model=model, api_key=os.environ['OPENAI_API_KEY'])
    from browser_use.llm import ChatGoogle

    key = os.environ.get('GEMINI_API_KEY') or os.environ.get('GOOGLE_API_KEY')
    return ChatGoogle(model=model, api_key=key, temperature=0)


async def run(args):
    """Runs browser-use on the task in a local Chrome and answers its trajectory."""
    from browser_use import Agent, Browser

    llm = llm_for(args.model)
    browser = Browser(executable_path=args.chrome, headless=False, is_local=True)
    agent = Agent(task=args.task, llm=llm, browser=browser, use_vision=True)
    started = time.time()
    try:
        history = await agent.run(max_steps=args.max_steps)
    finally:
        await browser.kill()
    out = Path(args.dir)
    out.mkdir(parents=True, exist_ok=True)
    return {
        'answer': {'text': history.final_result() or '', 'failed': not history.is_successful()},
        'steps': steps_of(history),
        'stepCount': len(history.model_actions()),
        'screenshots': save_shots(history, out),
        'tokens': tokens_of(history),
        'wallMs': int((time.time() - started) * 1000),
        'error': None,
    }


def main():
    """Writes the trajectory, or the error that stopped it, as JSON on stdout."""
    args = parse_args()
    task = args.task if not args.start_url else f'{args.task}\n\nStart at {args.start_url}.'
    args.task = task
    try:
        result = asyncio.run(run(args))
    except Exception as err:  # noqa: BLE001 - the harness records why a run failed
        result = {'answer': None, 'steps': [], 'stepCount': 0, 'screenshots': [], 'tokens': {}, 'error': str(err)}
    print('<<<TRAJECTORY>>>' + json.dumps(result))


if __name__ == '__main__':
    main()
