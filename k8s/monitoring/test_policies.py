"""Offline tests of the resources managed by the hosted monitoring installer."""
import re
import unittest
from unittest.mock import patch
FIXTURE = {"OYA_GCP_PROJECT": "sample-project", "OYA_GCP_PROJECT_NUMBER": "123456789",
           "OYA_GKE_CLUSTER": "cluster-example", "OYA_GKE_LOCATION": "us-test1"}
with patch.dict("os.environ", FIXTURE):
    import policies


class Policies(unittest.TestCase):
    """Protect service ownership, signal selection and alert delivery during maintenance."""

    def test_cluster_scope(self):
        """Every infrastructure condition requires both cluster and namespace."""
        rules = policies.conditions("test-id")
        self.assertIn('check_id="test-id"', rules.pop("health")["conditionThreshold"]["filter"])
        failures = rules.pop("failures")["conditionThreshold"]["filter"]
        self.assertIn(policies.CLUSTER_SCOPE, failures)
        self.assertIn('one_of("oya-browser","ingress-nginx")', failures)
        for condition in rules.values():
            self.assertIn(policies.SCOPE, condition["conditionThreshold"]["filter"])
        self.assertIn(policies.SCOPE, policies.FAILURES)
        self.assertIn("OYA_HOSTED_LAUNCH_FAILED", policies.FAILURES)

    def test_signal_ignores_request_validation(self):
        """Batch rejections include quota and bad requests. Count only fixed provider signals."""
        matcher = policies.WORKER_ERROR
        for failure in ["quota exceeded", "a cloud browser setting must not contain a newline"]:
            self.assertIsNone(re.search(matcher, "[sandbox] 1/1 failed: " + failure))
        self.assertRegex("[sandbox] delete failed: provider timeout", matcher)
        self.assertIn('textPayload="OYA_HOSTED_LAUNCH_FAILED"', policies.FAILURES)

    def test_ingress_rejects_client_errors_and_other_services(self):
        """Validate status and server identity before counting any request as a failure."""
        row = '127.0.0.1 - - [date] "POST /api/browsers/start HTTP/1.1" 502 91 "-" "sdk" 24 0.6 [oya-browser-server-3100]'
        self.assertRegex(row, policies.START_ERROR)
        for status in ("201", "422", "429"):
            self.assertNotRegex(row.replace("502", status), policies.START_ERROR)
        self.assertNotRegex(row.replace("oya-browser-server", "enterprise"), policies.START_ERROR)

    def test_enterprise_untouched(self):
        """Neither discovery nor updates can redirect enterprise alerts."""
        existing = [{"name": "other", "displayName": "Enterprise"}]
        with patch.object(policies, "prepare", return_value=("channel", "check")), \
             patch.object(policies, "resources", return_value=existing), \
             patch.object(policies, "request", return_value={"name": "test/123"}) as req, \
             patch.object(policies, "store_config"), patch("builtins.print"):
            policies.sync(True)
        self.assertEqual(req.call_count, 5)
        for call in req.call_args_list:
            path, body = call.args
            self.assertEqual(path, "projects/sample-project/alertPolicies")
            self.assertEqual(body["notificationChannels"], ["channel"])
            self.assertEqual(body["alertStrategy"]["notificationPrompts"], ["OPENED", "CLOSED"])

    def test_config_uses_secret_stdin(self):
        """Neither process arguments nor stdout may expose the project's identity."""
        with patch.object(policies.subprocess, "run") as run, patch("builtins.print") as log:
            policies.store_config({"123": "health"})
        self.assertIn(policies.PROJECT, run.call_args.kwargs["input"])
        self.assertNotIn(policies.PROJECT, str(run.call_args.args))
        self.assertIn("--data-file=-", run.call_args.args[0])
        log.assert_not_called()

    def test_rejects_missing_and_malformed_inputs(self):
        """A bad scope cannot select other clusters or leak its content."""
        for raw in ["", 'fixture" OR "']:
            with patch.dict("os.environ", {"INPUT": raw}), self.assertRaises(SystemExit) as failure:
                policies.setting("INPUT", "[a-z]+")
            self.assertNotIn("fixture", str(failure.exception))

    def test_existing_condition_keeps_identity(self):
        """Reconfiguring a signal should preserve incident correlation."""
        row = {"name": "policy", "conditions": [{"name": "condition"}]}
        with patch.object(policies, "request") as req:
            policies.policy("health", {"displayName": "Health"}, "channel", row, False)
        self.assertEqual(req.call_args.args[1]["conditions"][0]["name"], "condition")
        self.assertFalse(req.call_args.args[1]["enabled"])


if __name__ == "__main__":
    unittest.main()
