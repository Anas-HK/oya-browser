"""Reconcile only the hosted Oya Browser team's Google Cloud Monitoring resources."""
import argparse
import json
import os
import re
import subprocess
import urllib.error
import urllib.request


def setting(name, pattern):
    """Reject invalid filter inputs before discovery without printing their contents."""
    value = os.environ.get(name)
    if not value:
        raise SystemExit(f"Missing {name}. Load the monitoring secrets.")
    if not re.fullmatch(pattern, value):
        raise SystemExit(f"Invalid {name}. Check the monitoring secret.")
    return value


PROJECT = setting("OYA_GCP_PROJECT", r"[a-z][a-z0-9-]{4,28}[a-z0-9]")
NUMBER = setting("OYA_GCP_PROJECT_NUMBER", r"[0-9]{6,20}")
CLUSTER = setting("OYA_GKE_CLUSTER", r"[a-z][a-z0-9-]{0,38}[a-z0-9]")
LOCATION = setting("OYA_GKE_LOCATION", r"[a-z]+-[a-z]+[0-9]+(?:-[a-z])?")
NAMESPACE = "oya-browser"
NAME = "oya-browser-incidents"
CHANNEL = "Oya Browser · Slack via Pub/Sub"
HEALTH = "Oya Browser · public API health"
METRIC = "oya_browser_provision_failure"
OWNER = "oya-browser-hosted"
CLUSTER_SCOPE = (f'resource.type="k8s_container" AND resource.labels.cluster_name="{CLUSTER}" '
                 f'AND resource.labels.location="{LOCATION}"')
SCOPE = CLUSTER_SCOPE + f' AND resource.labels.namespace_name="{NAMESPACE}"'
WORKER_ERROR = r"^\[sandbox\] (Inventory refresh failed:|delete failed:|Kubernetes worker maintenance failed)"
START_ERROR = (r'^[^ ]+ - [^ ]+ \[[^]]+\] "POST /api/browsers/start([?][^ ]*)? HTTP/[0-9.]+" '
               r'5[0-9]{2} [0-9]+ "[^"]*" "[^"]*" [0-9]+ [0-9.]+ \[oya-browser-server-3100\]')


def expression(pattern):
    """Cloud Logging expects RE2 escapes directly and only embedded quotes need escaping."""
    return '"' + pattern.replace('"', r'\"') + '"'


SERVER_FAILURES = (SCOPE + ' AND resource.labels.container_name="server" AND '
                   f'(textPayload="OYA_HOSTED_LAUNCH_FAILED" OR textPayload =~ {expression(WORKER_ERROR)})')
INGRESS_FAILURES = (CLUSTER_SCOPE + ' AND resource.labels.namespace_name="ingress-nginx" '
                    f'AND resource.labels.container_name="controller" AND textPayload =~ {expression(START_ERROR)}')
FAILURES = f"({SERVER_FAILURES}) OR ({INGRESS_FAILURES})"
CONTAINERS = ' AND resource.labels.container_name=one_of("browser","server","nginx")'
RELAY = {"project": PROJECT, "number": NUMBER, "subscription": f"projects/{PROJECT}/subscriptions/{NAME}"}


def request(path, body=None, method=None, logging=False):
    """Use application operator access in memory, never in command arguments or a file."""
    host = "logging.googleapis.com/v2" if logging else "monitoring.googleapis.com/v3"
    token = subprocess.check_output(["gcloud", "auth", "print-access-token"], text=True, stderr=subprocess.DEVNULL, timeout=30).strip()
    headers = {"Authorization": "Bearer " + token, "Content-Type": "application/json", "X-Goog-User-Project": PROJECT}
    data = json.dumps(body).encode() if body else None
    req = urllib.request.Request(f"https://{host}/{path}", data, headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as result:
            return json.load(result)
    except urllib.error.HTTPError as error:
        raise SystemExit(f"Monitoring request failed (HTTP {error.code}). Check operator access.") from None


def resources(kind, logging=False):
    """Find matching resources beyond the first page so reruns cannot create duplicates."""
    path = f"projects/{PROJECT}/{kind}"
    while path:
        result = request(path, logging=logging)
        yield from result.get(kind, [])
        token = result.get("nextPageToken")
        path = f"projects/{PROJECT}/{kind}?pageToken={token}" if token else None


def ensure(kind, spec):
    """Never reuse a different team's destination or probe."""
    found = [row for row in resources(kind) if row["displayName"] == spec["displayName"]]
    if not found:
        return request(f"projects/{PROJECT}/{kind}", spec)
    row, = found
    if kind == "notificationChannels" and row["labels"] != spec["labels"]:
        raise SystemExit("Unexpected topic")
    if kind == "uptimeCheckConfigs" and row["monitoredResource"] != spec["monitoredResource"]:
        raise SystemExit("Unexpected probe address")
    return row


def signal():
    """Count only recognized failures. No log content is extracted as a label."""
    spec = {"name": METRIC, "filter": FAILURES, "description": "Hosted browser launch or worker failures"}
    existing = next((x for x in resources("metrics", True) if x["name"] == METRIC), None)
    if not existing:
        request(f"projects/{PROJECT}/metrics", spec, logging=True)
    elif existing["filter"] != FAILURES:
        if existing.get("description") != spec["description"]:
            raise SystemExit("Check ownership before changing the existing log metric")
        request(f"projects/{PROJECT}/metrics/{METRIC}", spec, "PUT", logging=True)


def threshold(title, series, align, reduce, period, limit, duration, low=False):
    """Reduce by fleet so a rolling deployment does not create one incident per pod."""
    rule = {"filter": series, "comparison": "COMPARISON_LT" if low else "COMPARISON_GT",
            "duration": duration, "thresholdValue": limit,
            "aggregations": [{"alignmentPeriod": period, "perSeriesAligner": align,
                              "crossSeriesReducer": reduce}]}
    if low:
        rule["evaluationMissingData"] = "EVALUATION_MISSING_DATA_ACTIVE"
    return {"displayName": title, "conditionThreshold": rule}


def conditions(check_id):
    """Probe public reachability and GKE capacity, churn, memory and aggregated launch errors."""
    health = ('resource.type="uptime_url" AND metric.type="monitoring.googleapis.com/uptime_check/check_passed" '
              f'AND metric.labels.check_id="{check_id}"')
    pods = SCOPE + ' AND metric.type="kubernetes.io/container/'
    return {
        "health": threshold("Public browser API unavailable", health, "ALIGN_NEXT_OLDER",
                            "REDUCE_COUNT_FALSE", "60s", 1, "120s"),
        "capacity": threshold("Fewer than two browser containers",
                              pods + 'uptime" AND resource.labels.container_name="browser"',
                              "ALIGN_MAX", "REDUCE_COUNT", "120s", 2, "300s", True),
        "restarts": threshold("Repeated container restarts", pods + 'restart_count"' + CONTAINERS,
                              "ALIGN_DELTA", "REDUCE_SUM", "300s", 1, "0s"),
        "memory": threshold("Sustained non-evictable memory above 90%",
                            pods + 'memory/limit_utilization" AND metric.labels.memory_type="non-evictable"' + CONTAINERS,
                            "ALIGN_MEAN", "REDUCE_MAX", "120s", 0.9, "300s"),
        "failures": threshold("Browser launch or worker failures",
                              CLUSTER_SCOPE + ' AND resource.labels.namespace_name=one_of("oya-browser","ingress-nginx")'
                              f' AND metric.type="logging.googleapis.com/user/{METRIC}"',
                              "ALIGN_SUM", "REDUCE_SUM", "300s", 0, "0s"),
    }


def policy(key, condition, channel, current, enabled):
    """Keep resource identities stable, including condition IDs used to correlate incidents."""
    body = {"displayName": "Oya Browser · " + condition["displayName"], "combiner": "OR",
            "conditions": [condition], "enabled": enabled, "notificationChannels": [channel],
            "userLabels": {"owner": OWNER, "signal": key},
            "alertStrategy": {"autoClose": "1800s", "notificationPrompts": ["OPENED", "CLOSED"]}}
    if not current:
        return request(f"projects/{PROJECT}/alertPolicies", body)
    condition["name"] = current["conditions"][0]["name"]
    return request(current["name"], body, "PATCH")


def prepare():
    """Set up the channel and a JSON health check independently of customer traffic."""
    channel = ensure("notificationChannels", {"type": "pubsub", "displayName": CHANNEL,
                     "labels": {"topic": f"projects/{PROJECT}/topics/{NAME}"}})
    probe = ensure("uptimeCheckConfigs", {"displayName": HEALTH, "timeout": "10s", "period": "60s",
                   "monitoredResource": {"type": "uptime_url", "labels": {"project_id": PROJECT, "host": "oyabrowser.com"}},
                   "httpCheck": {"path": "/api/health", "port": 443, "useSsl": True, "validateSsl": True},
                   "contentMatchers": [{"content": '"status":"ok"'}]})
    signal()
    return channel["name"], probe["name"].split("/")[-1]


def store_config(ids):
    """Write the relay allowlist directly to Secret Manager, without arguments or terminal output."""
    payload = json.dumps({**RELAY, "policies": ids}, separators=(",", ":"))
    subprocess.run(["gcloud", "secrets", "versions", "add", "oya-monitor-config", "--data-file=-"],
                   input=payload, capture_output=True, text=True, check=True, timeout=30,
                   env={**os.environ, "CLOUDSDK_CORE_PROJECT": PROJECT})


def sync(enabled):
    """Only change policies with our explicit owner label. Publish the relay allowlist privately."""
    channel, check = prepare()
    owned = {p["userLabels"]["signal"]: p for p in resources("alertPolicies")
             if p.get("userLabels", {}).get("owner") == OWNER}
    ids = {}
    for key, condition in conditions(check).items():
        saved = policy(key, condition, channel, owned.get(key), enabled)
        ids[saved["name"].split("/")[-1]] = key
    store_config(ids)
    print("Configured monitoring. Deploy the new relay Secret version.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["enable", "stage"])
    try:
        sync(parser.parse_args().mode == "enable")
    except (OSError, KeyError, TypeError, IndexError, ValueError, subprocess.SubprocessError):
        raise SystemExit("Invalid monitoring configuration. Check operator access and retry.") from None
