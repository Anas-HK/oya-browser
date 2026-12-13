"""play(): fetches a playbook's generated Playwright code and runs it on a page, here in the caller's process.

The server only stores and renders the code; nothing replays on its side. Given the caller's own Playwright page
the steps run on it, which is the only way to act on a tab the caller's connection opened (each CDP connection
has private tabs). With no page, play() still asks the server to replay (see AsyncBrowser.play).
"""

import asyncio
import hashlib
from collections.abc import Awaitable, Callable
from typing import Any

from ._constants import (
    AGENT_TIMEOUT_S,
    STATUS_CONFLICT,
    STATUS_NOT_FOUND,
    STATUS_SERVER_ERROR,
    STATUS_UNPROCESSABLE,
)
from ._http import segment
from ._ops import Call
from .errors import OyaError

WRONG_TAB = "The active tab is not the one expected, so nothing was replayed."
NO_CODE = "This Oya server returned no Playwright code for the playbook; it is older than this SDK. Upgrade it."
NO_TAB_ID = "play() runs on a Playwright page, which has no tab id to check: pass expected_url_hash instead."

REDACT_MIN_LENGTH = 3
"""Shorter values are left in an error: blanking every "1" would wreck the message and hide nothing."""

Run = Callable[[Any, dict[str, Any], Any, int], Awaitable[None]]


def code(name: str) -> Call:
    """The playbook with its steps as Playwright for Python."""
    return Call("GET", f"/api/playbooks/{segment(name, 'name')}?language=python")


def refuse_tab_id(expected_tab_id: str | int | None) -> None:
    """A guard that cannot be checked is refused, never skipped: the caller asked not to act on the wrong tab."""
    if expected_tab_id is not None:
        raise ValueError(NO_TAB_ID)


def _loaded(playbook: dict[str, Any]) -> Run:
    """The module's `run`. This executes code the server sent, with this process's rights: trust base_url."""
    source = playbook.get("playwright")
    if not isinstance(source, str):
        raise OyaError(NO_CODE, STATUS_SERVER_ERROR, playbook)
    scope: dict[str, Any] = {}
    exec(compile(source, f"<playbook {playbook.get('name')}>", "exec"), scope)  # noqa: S102
    run: Run = scope["run"]
    return run


def _guard(page: Any, expected_url_hash: str | None) -> None:
    """Stops before the first step when the page is not the one the caller recorded the hash of."""
    if expected_url_hash is None:
        return
    if url_hash(page) != expected_url_hash:
        raise OyaError(WRONG_TAB, STATUS_CONFLICT)


def _without_values(text: str, data: dict[str, Any] | None) -> str:
    """`text` with the run's values blanked: Playwright's error quotes what it used, which may be a secret."""
    typed = (str(v) for v in (data or {}).values() if isinstance(v, str | int | float))
    values = sorted(typed, key=len, reverse=True)
    for value in values:
        if len(value) >= REDACT_MIN_LENGTH:
            text = text.replace(value, "[redacted]")
    return text


class BrokenStep(OyaError):
    """A recorded step that failed: its number and what Playwright said, with the run's values blanked."""

    def __init__(self, step: int, detail: str, total: int) -> None:
        super().__init__(f"Replay broke at step {step} of {total}: {detail}", STATUS_UNPROCESSABLE, {"step": step})
        self.step = step
        self.detail = detail


def _broken(error: BaseException, total: int, data: dict[str, Any] | None) -> BrokenStep | None:
    """The step that broke, named; None for an error raised before any step, which is the caller's to read."""
    step = getattr(error, "oya_step", None)
    if not step:
        return None
    return BrokenStep(step, _without_values((str(error).splitlines() or [type(error).__name__])[0], data), total)


def url_hash(page: Any) -> str:
    """The hash `expected_url_hash` compares against, for the page as it is now."""
    return hashlib.sha256(str(page.url).encode()).hexdigest()


def recover(target: tuple[str, str], broke: BrokenStep, data: dict[str, Any] | None, page: Any, flags: Any) -> Call:
    """Tells the server a step broke on this page: it signs in so the step can be retried, or the agent heals."""
    browser_id, name = target
    path = f"/api/browsers/{segment(browser_id)}/playbooks/{segment(name, 'name')}/recover"
    body = {"step": broke.step, "error": broke.detail, "variables": data or {}, "expectedUrlHash": url_hash(page)}
    return Call("POST", path, {**body, **flags}, AGENT_TIMEOUT_S)


Ask = Callable[[BrokenStep, bool], Awaitable[dict[str, Any]]]


async def recovered(attempt: Callable[[int], Awaitable[dict[str, Any]]], ask: Ask) -> dict[str, Any]:
    """Runs the steps; a broken one goes to the server, and its answer decides what happens next.

    `retry: True` means a stored login signed the session back in, so the step runs again, once. `retry: False`
    means there was nothing to sign in to and healing is off, so the error stands. Anything else is the healed
    result. A server too old to have the route answers 404, and the error stands then too.
    """
    start, retried = 1, False
    while True:
        try:
            return await attempt(start)
        except BrokenStep as broke:
            answer = await _asked(ask, broke, retried)
            if "retry" not in answer:
                return answer
            if answer["retry"] is not True or retried:
                raise
            start, retried = broke.step, True


async def _asked(ask: Ask, broke: BrokenStep, retried: bool) -> dict[str, Any]:
    """The server's answer about a broken step; no answer to give when it does not know the route."""
    try:
        return await ask(broke, retried)
    except OyaError as error:
        if error.status != STATUS_NOT_FOUND:
            raise
        return {"retry": False}


async def on_page(page: Any, playbook: dict[str, Any], data: dict[str, Any] | None, oya: Any, start: int = 1) -> Any:
    """Runs the steps from `start` on `page`; the answer has the shape the server's replay gave."""
    total = len(playbook.get("steps") or [])
    run = _loaded(playbook)
    try:
        await run(page, data or {}, oya, start)
    except Exception as error:
        broken = _broken(error, total, data)
        if broken is None:
            raise
        raise broken from error
    return {"steps": total, "total": total, "fellBack": False, "healed": False}


def guard(page: Any, expected_url_hash: str | None, start: int) -> None:
    """The tab check, on the first attempt only: after a sign-in the page is rightly somewhere else."""
    if start == 1:
        _guard(page, expected_url_hash)


class AsyncLlm:
    """oya.llm for generated code, which awaits answer(); the synchronous client's call is wrapped."""

    def __init__(self, llm: Any) -> None:
        self._llm = llm

    async def answer(self, question: str, values: dict[str, Any] | None = None) -> Any:
        """The text for one free-text field."""
        result = self._llm.answer(question, values)
        return await result if asyncio.iscoroutine(result) else result


class Client:
    """The `oya` argument of a generated module: only what its steps call."""

    def __init__(self, llm: Any) -> None:
        self.llm = AsyncLlm(llm)
