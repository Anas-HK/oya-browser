#!/usr/bin/env python3
"""Render both deployments and exercise runtime switching against a fake kubectl."""
import base64
import ipaddress
import json
import os
from pathlib import Path
import subprocess
import tempfile
import yaml

ROOT = Path(__file__).resolve().parents[1]
POOL = ROOT / "warm-pool"
NAMESPACE = "oya-browsers"
ACCOUNT = "oya-pool-controller"


def render(folder):
    """Inspect the same Kustomize output the production workflow applies."""
    docs = subprocess.check_output(["kubectl", "kustomize", str(folder)], text=True)
    return {(d["kind"], d["metadata"]["name"]): d for d in yaml.safe_load_all(docs)}


def check_server(environment):
    """Production alone reads the optional switches, preserving the existing secret reference."""
    docs = render(ROOT / "overlays" / environment)
    spec = docs["Deployment", "server"]["spec"]["template"]["spec"]
    server = next(c for c in spec["containers"] if c["name"] == "server")
    assert 'configMapKeyRef' not in json.dumps([e for e in server['env'] if 'oya-worker-runtime' in str(e)])
    refs = [e["valueFrom"]["secretKeyRef"] for e in server["env"] if 'oya-worker-runtime' in str(e)]
    assert 'worker.example' not in str(docs) and 'fixture-project' not in str(docs)
    flag = {"name": "OYA_K8S_PROJECTED_IMAGE", "value": "1"}
    volumes = [v for v in spec.get("volumes", []) if v["name"] == "worker-image"]
    if environment == "dev":
        assert flag not in server["env"] and not volumes
        assert spec.get("serviceAccountName") != ACCOUNT and not refs
        return
    assert docs["ServiceAccount", ACCOUNT]["metadata"]["namespace"] == "oya-browser"
    assert spec["serviceAccountName"] == ACCOUNT
    assert flag in server["env"]
    assert volumes == [{"name": "worker-image", "secret": {
        "secretName": "oya-worker-runtime", "optional": True,
        "items": [{"key": "OYA_CLOUD_IMAGE", "path": "image"}]}}]
    mounts = [v for v in server["volumeMounts"] if v["name"] == "worker-image"]
    assert mounts == [{"name": "worker-image", "mountPath": "/var/run/oya/worker", "readOnly": True}]
    hpa = docs["HorizontalPodAutoscaler", "server-hpa"]["spec"]
    assert hpa["minReplicas"] == hpa["maxReplicas"] == 1
    assert {"secretRef": {"name": "app-secrets"}} in server["envFrom"]
    assert any(r['key'] == 'OYA_K8S_WORKER_ROUTE_SECRET' for r in refs)
    assert len(refs) == 6 and all(r["optional"] and r["name"] == "oya-worker-runtime" for r in refs)


def check_boundary():
    """Check the dedicated namespace, token, subject and non-readable cold Secret boundary."""
    docs = render(POOL)
    assert docs["ServiceAccount", "default"]["automountServiceAccountToken"] is False
    assert all(d["metadata"]["namespace"] == NAMESPACE for (kind, _), d in docs.items() if kind != "Namespace")
    binding = docs["RoleBinding", "oya-worker-lifecycle"]
    assert binding["subjects"] == [dict(name=ACCOUNT, kind="ServiceAccount", namespace="oya-browser")]
    rules = docs["Role", binding["roleRef"]["name"]]["rules"]
    assert all("*" not in r["resources"] + r["verbs"] for r in rules)
    assert [r["verbs"] for r in rules if "secrets" in r["resources"]] == [["create"]]
    assert not any(kind.startswith("ClusterRole") for kind, _ in docs)
    return docs["NetworkPolicy", "browser-isolation"]["spec"]


def check_network(policy):
    """Allow cluster DNS without opening arbitrary DNS to internal destinations."""
    assert policy["podSelector"] == {} and not policy["ingress"]
    dns, listener, public = policy["egress"]
    assert listener == {"to": [{
        "namespaceSelector": {"matchLabels": {"kubernetes.io/metadata.name": "oya-browser"}},
        "podSelector": {"matchLabels": {"app": "worker-direct"}},
    }], "ports": [{"protocol": "TCP", "port": 8443}]}
    assert dns["to"][0]["podSelector"]["matchLabels"]["k8s-app"] == "kube-dns"
    assert {p["port"] for p in dns["ports"]} == {53}
    excluded = [ipaddress.ip_network(c) for c in public["to"][0]["ipBlock"]["except"]]
    for ip in ["10.20.0.1", "34.118.224.1", "169.254.169.254", "172.17.0.1", "192.168.0.1"]:
        assert any(ipaddress.ip_address(ip) in net for net in excluded)


def fake_kube(scratch):
    """Capture arguments, private stdin and intentionally noisy errors separately."""
    fake = scratch / "kubectl"
    fake.write_text("""#!/bin/sh
echo "$@" >> "$LOG"
case "$*" in
  "config current-context") echo fixture-context;;
  *"get service worker-direct -o json") echo "$SERVICE";;
  *"get certificate oya-worker-cert -o json") echo "$CERT";;
  *"apply --server-side --field-manager=oya-runtime -f -")
    if [ -n "$FAIL" ]; then echo "$SERVICE $OYA_CLOUD_IMAGE" >&2; exit 4; fi
    cat >> "$MARK"; echo >> "$MARK"; echo "$SERVICE";;
  *) exit 3;;
esac
""")
    fake.chmod(0o755)


def fixture(scratch):
    """Use synthetic markers to check both privilege boundaries and leak paths."""
    repo = "test-docker.pkg.dev/fixture-project/oya/browser"
    cert = dict(secretName="oya-worker-cert", dnsNames=["worker.example"])
    return dict(PATH=str(scratch) + os.pathsep + os.defpath,
                LOG=str(scratch / "log"), MARK=str(scratch / "input"),
                OYA_WORKER_REPOSITORY=repo, OYA_CLOUD_IMAGE=repo + "@sha256:" + "a" * 64,
                OYA_GKE_CONTEXT="fixture-context", OYA_WORKER_HOST="worker.example",
                CERT=json.dumps(dict(spec=cert)))


def invoke(env, mode, success):
    """Sensitive values must appear only inside the appropriate Secret payload."""
    mark = Path(env["MARK"])
    mark.unlink(missing_ok=True)
    result = subprocess.run([POOL / "configure.sh", mode], env=env, capture_output=True, text=True)
    assert (result.returncode == 0) == success
    log = Path(env["LOG"])
    output = result.stdout + result.stderr + (log.read_text() if log.exists() else "")
    for marker in ["fixture-context", "fixture-project", "worker.example", "34.118.224.17", "Traceback"]:
        assert marker not in output
    if not success:
        assert not mark.exists()
        return []
    docs = [json.loads(line) for line in mark.read_text().splitlines()]
    for d in docs:
        assert d["kind"] == "Secret"
        d["data"] = {k: base64.b64decode(v).decode() for k, v in d["data"].items()}
    return docs


def check_rotation(env):
    """An independent route version makes rotation and public rollback observable by the warm pool."""
    route, runtime = invoke(env, "private", True)
    assert route["immutable"] and route["metadata"]["namespace"] == NAMESPACE
    assert route["data"] == dict(OYA_WORKER_SERVICE_IP="34.118.224.17", OYA_WORKER_WS_URL="wss://worker.example/ws")
    assert runtime["metadata"] == dict(name="oya-worker-runtime", namespace="oya-browser")
    assert runtime["data"]["OYA_K8S_WORKER_ROUTE_SECRET"] == route["metadata"]["name"]
    assert "OYA_WORKER_SERVICE_IP" not in runtime["data"]
    assert invoke(env, "private", True)[0]["metadata"]["name"] != route["metadata"]["name"]
    for mode, provider, size in [("activate", "k8s", "1"), ("drain", "daytona", "0")]:
        [secret] = invoke(env, mode, True)
        assert secret["data"] == dict(OYA_CLOUD_RUNTIME=provider, OYA_K8S_WARM_POOL_SIZE=size,
                                      OYA_K8S_NAMESPACE=NAMESPACE, OYA_CLOUD_IMAGE=env["OYA_CLOUD_IMAGE"],
                                      OYA_K8S_WARM_FALLBACK="daytona")


def check_activation():
    """Refuse missing secrets, mutable images, incorrect service routes and the wrong context."""
    with tempfile.TemporaryDirectory() as scratch:
        fake_kube(Path(scratch))
        env = fixture(Path(scratch))
        spec = dict(clusterIP="34.118.224.17", selector={"app": "worker-direct"},
                    ports=[dict(protocol="TCP", port=443, targetPort="tls")])
        for bad in [dict(clusterIP="None"), dict(clusterIP="192.0.2.1"), dict(ports=[]),
                    dict(selector={"app": "server"}), dict(ports=[dict(protocol="TCP", port=443, targetPort=3100)])]:
            invoke(dict(env, SERVICE=json.dumps(dict(spec={**spec, **bad}))), "private", False)
        env["SERVICE"] = json.dumps(dict(spec=spec))
        for key in ["OYA_GKE_CONTEXT", "OYA_WORKER_HOST", "OYA_CLOUD_IMAGE", "OYA_WORKER_REPOSITORY"]:
            for value in ["", "wrong"]:
                invoke({**env, key: value}, "private", False)
        invoke(dict(env, FAIL="yes"), "private", False)
        check_rotation(env)


check_server("dev")
check_server("prod")
check_network(check_boundary())
check_activation()
print("PASS worker namespace, secret references, isolation, rotation and drain")
