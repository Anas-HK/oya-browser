#!/usr/bin/env python3
"""Render both deployments and exercise runtime switching against a fake kubectl."""
import ipaddress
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
    refs = [e["valueFrom"]["configMapKeyRef"] for e in server["env"] if "configMapKeyRef" in e.get("valueFrom", {})]
    if environment == "dev":
        assert spec.get("serviceAccountName") != ACCOUNT and not refs
        return
    assert docs["ServiceAccount", ACCOUNT]["metadata"]["namespace"] == "oya-browser"
    assert spec["serviceAccountName"] == ACCOUNT
    assert {"secretRef": {"name": "app-secrets"}} in server["envFrom"]
    assert len(refs) == 5 and all(r["optional"] and r["name"] == "oya-worker-runtime" for r in refs)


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
    dns, public = policy["egress"]
    assert dns["to"][0]["podSelector"]["matchLabels"]["k8s-app"] == "kube-dns"
    assert {p["port"] for p in dns["ports"]} == {53}
    excluded = [ipaddress.ip_network(c) for c in public["to"][0]["ipBlock"]["except"]]
    for ip in ["10.20.0.1", "34.118.224.1", "169.254.169.254", "172.17.0.1", "192.168.0.1"]:
        assert any(ipaddress.ip_address(ip) in net for net in excluded)


def check_activation():
    """A mutable tag must fail before a cluster call, and rollback retains the image."""
    with tempfile.TemporaryDirectory() as scratch:
        fake = Path(scratch) / "kubectl"
        fake.write_text('#!/bin/sh\ncase "$*" in *"apply -f -"*) cat;; *) echo "$@";; esac\n')
        fake.chmod(0o755)
        image = "us-central1-docker.pkg.dev/hosted-project/oya/browser@sha256:" + "a" * 64
        env = {"PATH": scratch + os.pathsep + os.defpath}
        for mode, runtime, size in [("activate", "k8s", 1), ("drain", "daytona", 0)]:
            out = subprocess.check_output([POOL / "configure.sh", mode, image], env=env, text=True)
            assert f"OYA_CLOUD_RUNTIME={runtime}" in out and f"OYA_K8S_WARM_POOL_SIZE={size}" in out
            assert image in out and "OYA_K8S_WARM_FALLBACK=daytona" in out
        assert subprocess.run([POOL / "configure.sh", "activate", "browser:latest"], env=env).returncode == 2


check_server("dev")
check_server("prod")
check_network(check_boundary())
check_activation()
print("PASS worker namespace, production identity, isolation, activation and drain")
