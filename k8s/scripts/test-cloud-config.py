#!/usr/bin/env python3
"""Validate cloud wiring in rendered deployments (requires kubectl and PyYAML)."""
from pathlib import Path
from shutil import copytree
import subprocess
from tempfile import TemporaryDirectory
import yaml

ROOT = Path(__file__).resolve().parents[2]

# Keep opt-in worker traffic separate from the legacy API, CDP and browser routes.
WORKER = "worker.oyabrowser.com"


CALLBACK_PATCH = {"path": "worker-callback.yaml"}
CALLBACK = {"name": "OYA_WORKER_WS_URL", "value": f"wss://{WORKER}/ws"}


def render(overlay):
    """Render locally without contacting the cluster."""
    return subprocess.check_output(["kubectl", "kustomize", str(overlay)], text=True)


def normalized(manifest, enabled):
    """Strip only the expected server override so every other rendered field must match."""
    objects = list(yaml.safe_load_all(manifest))
    server, = (d for d in objects if d["kind"] == "Deployment" and d["metadata"]["name"] == "server")
    container, = (c for c in server["spec"]["template"]["spec"]["containers"] if c["name"] == "server")
    env = container["env"]
    assert [e for e in env if e["name"] == CALLBACK["name"]] == ([CALLBACK] if enabled else [])
    if enabled:
        env.remove(CALLBACK)
    return objects


def check_rollout(overlay, manifest):
    """Exercise the opposite patch state in a copy, including rollback after activation."""
    config = yaml.safe_load((overlay / "kustomization.yaml").read_text())
    patches = config["patches"]
    enabled = CALLBACK_PATCH in patches
    assert patches.count(CALLBACK_PATCH) <= 1
    if enabled:
        patches.remove(CALLBACK_PATCH)
    else:
        patches.append(CALLBACK_PATCH)
    with TemporaryDirectory() as directory:
        copytree(ROOT / "k8s/base", Path(directory) / "base")
        alternate = copytree(overlay, Path(directory) / "overlays/prod")
        (alternate / "kustomization.yaml").write_text(yaml.safe_dump(config, sort_keys=False))
        assert normalized(manifest, enabled) == normalized(render(alternate), not enabled)


def check_worker_routes(environment, manifest):
    """Verify the TLS boundary and both sides of the staged rollout in the rendered overlay."""
    objects = {(d["kind"], d["metadata"]["name"]): d for d in yaml.safe_load_all(manifest)}
    server = objects["Deployment", "server"]["spec"]["template"]["spec"]
    container = next(c for c in server["containers"] if c["name"] == "server")
    if environment == "dev":
        assert all(e["name"] != CALLBACK["name"] for e in container["env"])
        assert WORKER not in manifest
        return
    check_rollout(ROOT / "k8s/overlays/prod", manifest)
    ingress = objects["Ingress", "oya-worker"]
    policy = ingress["metadata"]["annotations"]
    assert policy["nginx.ingress.kubernetes.io/ssl-redirect"] == "true"
    assert policy["nginx.ingress.kubernetes.io/proxy-http-version"] == "1.1"
    for timeout in ("read", "send"):
        assert policy[f"nginx.ingress.kubernetes.io/proxy-{timeout}-timeout"] == "3600"
    assert ingress["spec"]["ingressClassName"] == "nginx"
    rule, = ingress["spec"]["rules"]
    assert rule["host"] == WORKER
    path, = rule["http"]["paths"]
    assert (path["path"], path["pathType"]) == ("/ws", "Exact")
    assert path["backend"]["service"] == {"name": "server", "port": {"number": 3100}}
    cert = objects["Certificate", "oya-worker-cert"]["spec"]
    assert cert["dnsNames"] == [WORKER] and cert["secretName"] == "oya-worker-cert"
    assert ingress["spec"]["tls"] == [{"hosts": [WORKER], "secretName": cert["secretName"]}]
    public = objects["Ingress", "oya-browser"]["spec"]
    assert public["tls"][0]["secretName"] != cert["secretName"]
    hosts = {r["host"] for r in public["rules"]}
    assert {"oyabrowser.com", "www.oyabrowser.com", "browser.getoya.ai", "browser.oya.ai"} <= hosts
    assert WORKER not in hosts


def check_private_callbacks():
    """Pin private targets in deployment sources without running cloud provisioners."""
    deployments = ROOT / "deployments"
    docker = yaml.safe_load((deployments / "docker/compose.yaml").read_text())
    env = docker["services"]["control-plane"]["environment"]
    assert env["OYA_CLOUD_RUNTIME"] == "docker" and env["OYA_PUBLIC_WS_URL"] == "ws://control-plane:3100/ws"
    ecs = (deployments / "ecs/template.yaml").read_text()
    assert "Name: OYA_CLOUD_RUNTIME, Value: ecs" in ecs
    assert "Name: OYA_PUBLIC_WS_URL, Value: !Sub 'ws://control.${AWS::StackName}.internal:3100/ws'" in ecs
    k8s = (deployments / "k8s/deploy.sh").read_text()
    assert "OYA_CLOUD_RUNTIME=k8s" in k8s
    assert "OYA_PUBLIC_WS_URL=ws://oya-control-plane.$NAMESPACE.svc.cluster.local:3100/ws" in k8s
    assert "$HERE/../k8s/deploy.sh" in (deployments / "gcloud/deploy.sh").read_text()


# Preserve webhook secrets on server-only updates, switching only the business routing preference.
PREFERENCE = "SLACK_OPS_PREFER_PRODUCT"
HOSTED_DEFAULT = "${{ vars.SLACK_OPS_SEPARATE_SIGNUPS != 'true' }}"


check_private_callbacks()
for environment, host in [
    ("dev", "dev.oyabrowser.com"),
    ("prod", "oyabrowser.com"),
]:
    rendered = render(ROOT / "k8s/overlays" / environment)
    check_worker_routes(environment, rendered)
    server = next(doc for doc in yaml.safe_load_all(rendered)
                  if doc.get("kind") == "Deployment" and doc["metadata"]["name"] == "server")
    container = next(c for c in server["spec"]["template"]["spec"]["containers"] if c["name"] == "server")
    env = {item["name"]: item.get("value") for item in container["env"]}
    assert env.get("OYA_PUBLIC_WS_URL") == f"wss://{host}/ws", f"{environment}: missing public callback"
    assert any(item.get("secretRef", {}).get("name") == "app-secrets" for item in container["envFrom"])

    workflow = yaml.safe_load((ROOT / f".github/workflows/deploy-{environment}.yaml").read_text())
    step = next(s for s in workflow["jobs"]["deploy"]["steps"] if s.get("name") == "Apply secrets")
    if environment == "dev":
        assert PREFERENCE not in step["env"] and PREFERENCE not in step["run"]
    # Both workflows prefer the published browser, then the running snapshot and finally the secret.
    source = "DAYTONA_SNAPSHOT_OVERRIDE" if environment == "dev" else "DAYTONA_SNAPSHOT"
    assert ".outputs.snapshot" in step["env"][source], f"{environment}: no published browser"
    assert "secrets.DAYTONA_SNAPSHOT" in step["env"]["DAYTONA_SNAPSHOT_FALLBACK"]
    assert 'DAYTONA_SNAPSHOT="${DAYTONA_SNAPSHOT:-$DAYTONA_SNAPSHOT_FALLBACK}"' in step["run"]
    if environment == "dev":
        assert 'DAYTONA_SNAPSHOT="$DAYTONA_SNAPSHOT_OVERRIDE"' in step["run"]
    for name in ["DAYTONA_API_KEY", "DAYTONA_SNAPSHOT", "DAYTONA_API_URL", "DAYTONA_TARGET"]:
        if name != "DAYTONA_SNAPSHOT":
            assert "secrets." + name in (step.get("env", {}).get(name) or ""), f"{environment}: {name} not sourced"
        assert f'--from-literal={name}="${{{name}' in step["run"], f"{environment}: {name} not passed to pod secret"
    for name in ["DAYTONA_API_KEY", "DAYTONA_SNAPSHOT"]:
        assert '${' + name + ':?' in step["run"], f"{environment}: missing {name} must fail deployment"

    # app-secrets is rebuilt from this fixed list on every deploy, so a variable
    # absent here can never reach the pod however it is set in the cluster. That
    # is how Slack OAuth shipped dark: the console fell back to asking for a bot
    # token by hand because the server saw no client id. Unlike Daytona these
    # stay optional, a deployment with no Slack app is a supported one.
    # Analytics and ops webhooks are no-ops when unset, so they ship dark the same way.
    for name in ["SLACK_CLIENT_ID", "SLACK_CLIENT_SECRET", "SLACK_SIGNING_SECRET",
                 "POSTHOG_KEY", "POSTHOG_HOST", "SLACK_OPS_WEBHOOK_SIGNUPS", "SLACK_OPS_WEBHOOK_EVENTS",
                 "SLACK_OPS_WEBHOOK_PRODUCT", "SENTRY_DSN",
                 "OYA_RESIDENTIAL_PROXY_URL", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET_KEY"]:
        assert "secrets." + name in (step.get("env", {}).get(name) or ""), f"{environment}: {name} not sourced"
        assert f'--from-literal={name}="${{{name}' in step["run"], f"{environment}: {name} not passed to pod secret"

    # consoleUrl() derives the Slack live-browser links from this when
    # OYA_CONSOLE_URL is unset, so the scheme swap has to land on a real host.
    assert env["OYA_PUBLIC_WS_URL"].startswith("wss://"), f"{environment}: console URL would derive as http"
    print(f"PASS {environment}: public callback, cloud and Slack secrets reach server")

# Both production workflows reconstruct the app secret. Preserve the opt-in reviewer identity on redeploy.
for filename in ("deploy-prod.yaml", "redeploy-prod.yaml"):
    workflow = yaml.safe_load((ROOT / ".github/workflows" / filename).read_text())
    steps = [step for job in workflow["jobs"].values() for step in job.get("steps", [])]
    apply = next(step for step in steps if "kubectl create secret generic app-secrets" in step.get("run", ""))
    assert apply["env"][PREFERENCE] == HOSTED_DEFAULT
    assert f'--from-literal={PREFERENCE}="${{{PREFERENCE}}}"' in apply["run"]
    for key in ("OYA_REVIEWER_USER_ID", "OYA_REVIEWER_PROJECT_ID", "SLACK_OPS_WEBHOOK_SIGNUPS", "SLACK_OPS_WEBHOOK_PRODUCT"):
        assert "secrets." + key in apply["env"][key], f"{filename}: {key} not sourced"
        assert f'--from-literal={key}="${{{key}}}"' in apply["run"], f"{filename}: {key} not passed to pod"

hotfix = yaml.safe_load((ROOT / ".github/workflows/deploy-prod.yaml").read_text())["jobs"]["server-only"]["steps"]
configure = next(i for i, step in enumerate(hotfix) if step.get("name") == "Configure reviewer sign-in for the server rollout")
rollout = next(i for i, step in enumerate(hotfix) if "kubectl patch deployment/server" in step.get("run", ""))
assert hotfix[configure]["env"][PREFERENCE] == HOSTED_DEFAULT
assert f"{PREFERENCE}: env.{PREFERENCE}" in hotfix[configure]["run"]
assert configure < rollout and "--type=merge" in hotfix[configure]["run"]
for key in ("OYA_REVIEWER_USER_ID", "OYA_REVIEWER_PROJECT_ID"):
    assert "secrets." + key in hotfix[configure]["env"][key] and "env." + key in hotfix[configure]["run"]
