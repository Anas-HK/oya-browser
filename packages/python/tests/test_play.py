"""play(): the playbook's Playwright code is fetched and run here, on the caller's page; the server replays nothing."""

import hashlib
import json

import httpx
import pytest

from oya_browser import AsyncBrowser, Browser, OyaError
from oya_browser._config import Origin
from oya_browser._http import AsyncHttp, Http

BASE = "https://oya.test"
GET = ("GET", "/api/playbooks/menu")
CODE = """
async def run(page, vars=None, oya=None, start=1):
    vars = {**(vars or {})}
    step = 0
    try:
        step = 1
        if start <= 1:
            await page.click("a")
        step = 2
        if start <= 2:
            await page.fill("b", str(vars["dish"]))
    except Exception as error:
        error.oya_step = step
        raise
"""
PLAYBOOK = {"name": "menu", "steps": [{}, {}], "playwright": CODE}


class Page:
    """A Playwright page that records what was done to it; `breaks` names the call that fails."""

    def __init__(self, url="https://shop.test/admin", breaks=None):
        self.url, self.breaks, self.calls = url, breaks, []

    async def click(self, target):
        self.calls.append(("click", target))

    async def fill(self, target, text):
        if self.breaks == "fill":
            raise TimeoutError("Timeout 10000ms exceeded.\nCall log: waiting for b")
        self.calls.append(("fill", target, text))


def async_browser(f, **info):
    client = httpx.AsyncClient(base_url=BASE, transport=httpx.MockTransport(f))
    return AsyncBrowser(AsyncHttp(Origin("k", BASE), client), {"id": "b1", **info})


def sync_browser(f):
    http = Http(Origin("k", BASE), httpx.Client(base_url=BASE, transport=httpx.MockTransport(f)))
    return Browser(http, {"id": "b1"})


async def test_play_runs_the_fetched_code_on_the_callers_page_and_never_asks_the_server_to_replay(fake):
    f, page = fake({GET: PLAYBOOK}), Page()
    result = await async_browser(f).play("menu", {"dish": "soup"}, page=page, pacing="performance")
    assert page.calls == [("click", "a"), ("fill", "b", "soup")]
    assert result == {"steps": 2, "total": 2, "fellBack": False, "healed": False, "pacing": "performance"}
    assert [(m, p) for m, p, *_ in f.calls] == [GET]


async def test_play_asks_for_python_code(fake):
    seen = []
    f = fake({GET: lambda request: seen.append(request.url.query) or PLAYBOOK})
    await async_browser(f).play("menu", {"dish": "x"}, page=Page())
    assert seen == [b"language=python"]


async def test_a_page_other_than_the_expected_one_is_refused_before_any_step(fake):
    page = Page()
    with pytest.raises(OyaError, match="not the one expected, so nothing was replayed") as e:
        await async_browser(fake({GET: PLAYBOOK})).play("menu", page=page, expected_url_hash="0" * 64)
    assert (e.value.status, page.calls) == (409, [])


async def test_the_expected_page_is_replayed(fake):
    page = Page()
    digest = hashlib.sha256(page.url.encode()).hexdigest()
    await async_browser(fake({GET: PLAYBOOK})).play("menu", {"dish": "x"}, page=page, expected_url_hash=digest)
    assert len(page.calls) == 2


async def test_a_broken_step_is_named_with_playwrights_error_as_its_cause(fake):
    page = Page(breaks="fill")
    with pytest.raises(OyaError, match=r"^Replay broke at step 2 of 2: Timeout 10000ms exceeded\.$") as e:
        await async_browser(fake({GET: PLAYBOOK})).play("menu", {"dish": "x"}, page=page, auto_heal=False)
    assert (e.value.status, e.value.body) == (422, {"step": 2})
    assert isinstance(e.value.__cause__, TimeoutError)


async def test_an_error_before_the_first_step_reaches_the_caller_as_it_was_raised(fake):
    missing = 'async def run(page, vars, oya, start):\n    raise ValueError("Missing variables: dish")\n'
    page = Page()
    with pytest.raises(ValueError, match="Missing variables: dish"):
        await async_browser(fake({GET: {**PLAYBOOK, "playwright": missing}})).play("menu", page=page)
    assert page.calls == []


async def test_a_tab_id_guard_is_refused_rather_than_skipped(fake):
    f = fake({GET: PLAYBOOK})
    with pytest.raises(ValueError, match="pass expected_url_hash instead"):
        await async_browser(f).play("menu", page=Page(), expected_tab_id=7)
    assert f.calls == []


async def test_a_server_too_old_to_send_code_is_named(fake):
    with pytest.raises(OyaError, match="returned no Playwright code"):
        await async_browser(fake({GET: {"name": "menu", "steps": []}})).play("menu", page=Page())


async def test_a_model_written_field_is_answered_through_this_clients_llm(fake):
    asks = 'async def run(page, vars, oya, start):\n    await page.fill("n", await oya.llm.answer("Why?", vars))\n'
    f = fake({GET: {**PLAYBOOK, "playwright": asks}, ("POST", "/api/playbooks/answer"): {"answer": "Because"}})
    page = Page()
    await async_browser(f).play("menu", {"a": 1}, page=page)
    assert page.calls == [("fill", "n", "Because")]


async def test_without_a_page_the_server_replays_as_it_always_has(fake):
    f = fake({("POST", "/api/browsers/b1/playbooks/menu/play"): {"steps": 2, "total": 2, "fellBack": False}})
    assert (await async_browser(f).play("menu", {"dish": "x"}))["steps"] == 2
    assert f.calls[0][2] == {"variables": {"dish": "x"}, "autoHeal": True}


def test_the_synchronous_browser_is_unchanged(fake):
    f = fake({("POST", "/api/browsers/b1/playbooks/menu/play"): {"steps": 2, "total": 2, "fellBack": False}})
    assert sync_browser(f).play("menu")["total"] == 2


async def test_a_broken_steps_error_never_repeats_a_value_the_caller_passed(fake):
    leaks = (
        "async def run(page, vars=None, oya=None, start=1):\n"
        "    error = TimeoutError('goto https://x.test/?token=' + vars['token'] + ' timed out')\n"
        "    error.oya_step = 1\n"
        "    raise error\n"
    )
    f = fake({GET: {**PLAYBOOK, "playwright": leaks}})
    with pytest.raises(OyaError) as e:
        await async_browser(f).play("menu", {"token": "s3cret-value", "n": 1}, page=Page(), auto_heal=False)
    assert str(e.value) == "Replay broke at step 1 of 2: goto https://x.test/?token=[redacted] timed out"


RECOVER = ("POST", "/api/browsers/b1/playbooks/menu/recover")


async def test_a_broken_step_is_handed_to_the_agent_on_the_same_page(fake):
    healed = {"steps": 1, "total": 2, "fellBack": True, "healed": True, "text": "done"}
    f = fake({GET: PLAYBOOK, RECOVER: healed})
    page = Page(breaks="fill")
    assert await async_browser(f).play("menu", {"dish": "secret-soup"}, page=page) == healed
    assert f.calls[1][2] == {
        "step": 2,
        "error": "Timeout 10000ms exceeded.",
        "variables": {"dish": "secret-soup"},
        "expectedUrlHash": hashlib.sha256(page.url.encode()).hexdigest(),
        "autoHeal": True,
        "retried": False,
    }


async def test_after_a_sign_in_the_broken_step_alone_is_run_again_once(fake):
    page = Page(breaks="fill")

    def signed_in(_request):
        page.breaks = None
        return {"retry": True}

    f = fake({GET: PLAYBOOK, RECOVER: signed_in})
    result = await async_browser(f).play("menu", {"dish": "soup"}, page=page)
    assert result["fellBack"] is False
    assert page.calls == [("click", "a"), ("fill", "b", "soup")]


async def test_a_step_that_breaks_again_after_the_retry_is_healed_not_retried_twice(fake):
    healed = {"steps": 1, "total": 2, "fellBack": True, "healed": True}
    f = fake({GET: PLAYBOOK, RECOVER: lambda r: healed if json.loads(r.content)["retried"] else {"retry": True}})
    assert await async_browser(f).play("menu", {"dish": "x"}, page=Page(breaks="fill")) == healed
    assert [c[2]["retried"] for c in f.calls[1:]] == [False, True]


async def test_with_healing_off_a_broken_step_sends_nothing_to_the_server(fake):
    f = fake({GET: PLAYBOOK, RECOVER: {"retry": True}})
    with pytest.raises(OyaError, match="step 2 of 2"):
        await async_browser(f).play("menu", {"dish": "secret"}, page=Page(breaks="fill"), auto_heal=False)
    assert [(m, p) for m, p, *_ in f.calls] == [GET]


async def test_a_server_without_the_route_leaves_the_broken_step_error_standing(fake):
    with pytest.raises(OyaError, match="step 2 of 2") as e:
        await async_browser(fake({GET: PLAYBOOK})).play("menu", {"dish": "x"}, page=Page(breaks="fill"))
    assert e.value.status == 422
