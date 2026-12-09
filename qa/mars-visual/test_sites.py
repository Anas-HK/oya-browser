"""Hermetic checks for sites.py's harness fixes: stale-screenshot retry, free Oya port, stop-what-you-started, lock.
Run: python3 -m unittest test_sites (from qa/mars-visual). No browser, no network."""
import os, socket, tempfile, unittest

import sites


class Retry(unittest.TestCase):
    def test_retryable_stale_error_is_retried_until_a_result(self):
        replies = [{"error": {"code": "stale_revision", "retryable": True}}] * 3 + [{"result": {"path": "x.png"}}]
        self.assertEqual(sites.retry(lambda op, p: replies.pop(0), "page.screenshot", {}, wait=0), {"path": "x.png"})

    def test_a_non_retryable_refusal_fails_at_once(self):
        calls = []
        with self.assertRaises(sites.Stale):
            sites.retry(lambda op, p: calls.append(1) or {"error": {"code": "blocked", "retryable": False}}, "op", {}, wait=0)
        self.assertEqual(len(calls), 1)

    def test_an_unsupported_scroll_fails_loudly_instead_of_scoring_unscrolled_screens(self):
        reply = {"error": {"code": "unsupported_feature", "message": "Unknown native window operation.", "retryable": False}}
        with self.assertRaises(sites.Stale):
            sites.retry(lambda op, p: reply, "window.human", {"action": "scroll"}, tries=1)

    def test_retries_are_bounded(self):
        with self.assertRaises(sites.Stale):
            sites.retry(lambda op, p: {"error": {"retryable": True}}, "op", {}, tries=4, wait=0)

    def test_screenshot_reinspects_so_each_try_uses_the_current_revision(self):
        class M:
            rev = 0
            def call(self, op, p):
                if op == "window.inspect":
                    self.rev += 1
                    return {"result": {"page": {"page_id": "p", "revision": self.rev, "layout_generation": 1}}}
                ok = p["expected_revision"] >= 3
                return {"result": {"rev": p["expected_revision"]}} if ok else {"error": {"code": "stale", "retryable": True}}
        sites.time.sleep, sleep = (lambda s: None), sites.time.sleep
        try:
            self.assertEqual(sites.mars_shot(M()), {"rev": 3})
        finally:
            sites.time.sleep = sleep


class Instances(unittest.TestCase):
    def test_free_port_skips_a_port_someone_holds(self):
        held = socket.socket()
        held.bind(("127.0.0.1", 0))
        held.listen()
        try:
            port = sites.free_port()
            self.assertNotEqual(port, held.getsockname()[1])
            socket.socket().bind(("127.0.0.1", port))
        finally:
            held.close()

    def test_the_started_instance_is_stopped_when_the_body_fails(self):
        closed = []

        class B:
            def close(self):
                closed.append(self)
        with self.assertRaises(RuntimeError):
            with sites.started(B):
                raise RuntimeError("front door never answered")
        self.assertEqual(len(closed), 1)

    def test_window_lock_is_given_back_on_failure(self):
        path = os.path.join(tempfile.mkdtemp(), "lock")
        with self.assertRaises(ValueError):
            with sites.window_lock(path):
                self.assertTrue(os.path.isdir(path))
                raise ValueError
        self.assertFalse(os.path.exists(path))


if __name__ == "__main__":
    unittest.main()
