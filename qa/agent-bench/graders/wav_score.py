"""
Scores one WebArena-Verified task with the official evaluator, as
~/Dev/oya/format-bench/score.py does. Run inside the webarena-verified checkout:
  uv run --project <webarena-verified> python wav_score.py <task_id> <task_dir>
The task dir holds agent_response.json and network.har (empty for answer-only tasks).
Prints one JSON line: {"score": <float>, "error": <str|null>}.
"""
import json
import sys
from pathlib import Path

from webarena_verified.api import WebArenaVerified
from webarena_verified.types.config import WebArenaVerifiedConfig

CONFIG = WebArenaVerifiedConfig(environments={
    "__SHOPPING_ADMIN__": {"urls": ["http://localhost:7780/admin"]},
    "__SHOPPING__": {"urls": ["http://localhost:7770"]},
})


def main():
    task_id, task_dir = int(sys.argv[1]), Path(sys.argv[2])
    try:
        result = WebArenaVerified(config=CONFIG).evaluate_task(
            task_id=task_id, agent_response=task_dir / "agent_response.json", network_trace=task_dir / "network.har")
        print(json.dumps({"score": float(result.score), "error": None}))
    except Exception as e:  # noqa: BLE001 - an answer that will not evaluate is a failed task
        print(json.dumps({"score": 0.0, "error": str(e).splitlines()[0][:300]}))


if __name__ == "__main__":
    main()
