#!/usr/bin/env python3
"""Check the opt-in deployment and run its proxy in a loopback-only network with synthetic TLS."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import shutil
import subprocess
import sys
import yaml

ROOT = Path(__file__).resolve().parents[1]
DIRECT = ROOT / "worker-direct"
TEST_IMAGE = "python:3.12-alpine@sha256:bc21b0346f531d55bcf3759f1f03df668fa0f0ba6bb1f5fa50f395f9dd680ea7"


def render(folder):
    """Inspect Kustomize output without any cluster or operator credentials."""
    content = subprocess.check_output(["kubectl", "kustomize", folder], text=True)
    return list(yaml.safe_load_all(content))


def run_renderer(program, shared, worker):
    """Use only synthetic input and verify that failures cannot disclose either address."""
    env = {"PATH": os.environ["PATH"], "TF_VAR_ingress_ipv4": shared, "TF_VAR_worker_ipv4": worker}
    result = subprocess.run([sys.executable, program], env=env, capture_output=True, text=True)
    assert shared.strip() not in result.stderr and worker.strip() not in result.stderr
    return result


def check_renderer():
    """Reject invalid addresses and missing config before any Kubernetes operation."""
    program = ROOT.parent / "deployments/hosted-worker-dns/render.py"
    shared, worker = "34.99.1.42", "34.99.1.43"
    result = run_renderer(program, shared, worker)
    assert result.returncode == 0 and shared not in result.stdout
    service, = (r for r in yaml.safe_load_all(result.stdout) if r["kind"] == "Service")
    assert service["spec"]["loadBalancerIP"] == worker
    for a, b in [(shared + " ", worker), ("10.1.2.3", worker), (shared, "192.88.99.20"), (shared, shared)]:
        result = run_renderer(program, a, b)
        assert result.returncode != 0 and not result.stdout
    with TemporaryDirectory() as directory:
        copy = Path(directory) / "deployments/hosted-worker-dns"
        copy.mkdir(parents=True)
        for source in (program, program.with_name("networks.json")):
            shutil.copyfile(source, copy / source.name)
        result = run_renderer(copy / program.name, shared, worker)
        assert result.returncode != 0 and not result.stdout


def check_resources():
    """A separate load balancer must never select the server or appear in ordinary releases."""
    for env in ("dev", "prod"):
        assert "worker-direct" not in str(render(ROOT / "overlays" / env))
    docs = render(DIRECT)
    assert sorted(d["kind"] for d in docs) == ["ConfigMap", "Deployment", "PodDisruptionBudget", "Service"]
    assert all(d["metadata"]["namespace"] == "oya-browser" for d in docs)
    objects = {d["kind"]: d for d in docs}
    service = objects["Service"]["spec"]
    assert service["type"] == "LoadBalancer" and service["externalTrafficPolicy"] == "Local"
    assert service["loadBalancerIP"] == "REPLACE_WITH_RESERVED_IPV4"
    assert service["ports"] == [dict(name="tls", port=443, targetPort="tls", protocol="TCP")]
    return check_pod(objects, service["selector"])


def check_pod(objects, selector):
    """Exercise the exact mounted config, image and service selector shipped to operators."""
    deployment = objects["Deployment"]["spec"]
    assert deployment["replicas"] == 2 and deployment["strategy"]["rollingUpdate"]["maxUnavailable"] == 0
    template = deployment["template"]
    assert template["metadata"]["labels"] == selector == {"app": "worker-direct"}
    pod = template["spec"]
    assert not pod["automountServiceAccountToken"] and pod["securityContext"]["runAsNonRoot"]
    nginx, = pod["containers"]
    assert nginx["ports"] == [{"containerPort": 8443, "name": "tls"}]
    assert nginx["command"] == ["/bin/sh", "/etc/worker/start.sh"]
    volumes = {v["name"]: v for v in pod["volumes"]}
    assert volumes["tls"]["secret"]["secretName"] == "oya-worker-cert"
    assert volumes["config"]["configMap"]["name"] == objects["ConfigMap"]["metadata"]["name"]
    assert all(m.get("readOnly") and "subPath" not in m for m in nginx["volumeMounts"] if m["name"] != "runtime")
    assert nginx["securityContext"]["readOnlyRootFilesystem"] and "@sha256:" in nginx["image"]
    return nginx["image"], objects["ConfigMap"]["data"], nginx["readinessProbe"]["exec"]["command"]


def certs(directory, host="worker.oyabrowser.com"):
    """Generate two disposable key pairs readable by the non-root proxy in its private mount."""
    for name in ("first", "next"):
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", f"/O={name}/CN={host}", "-keyout", directory / (name + ".key"),
                        "-out", directory / (name + ".crt")], check=True, stderr=subprocess.PIPE)
    for ext in ("key", "crt"):
        shutil.copyfile(directory / ("first." + ext), directory / ("tls." + ext))


def expired_leaf(directory):
    """Create an already expired fixture with its own key, without depending on the machine clock."""
    (directory / "ca.conf").write_text(
        "[ca]\ndefault_ca=test\n[test]\ndatabase=index\nserial=serial\nnew_certs_dir=.\n"
        "default_md=sha256\npolicy=policy\n[policy]\ncommonName=supplied\n")
    (directory / "index").touch()
    (directory / "serial").write_text("01\n")
    subprocess.run(["openssl", "req", "-new", "-key", "first.key", "-subj", "/CN=cdp.oyabrowser.com",
                    "-out", "request.pem"], cwd=directory, check=True)
    subprocess.run(["openssl", "ca", "-config", "ca.conf", "-batch", "-selfsign", "-keyfile", "first.key",
                    "-startdate", "200101000000Z", "-enddate", "200102000000Z", "-in", "request.pem",
                    "-notext", "-out", "expired.crt"], cwd=directory, check=True, stderr=subprocess.PIPE)


def cdp_mounts(directory, listener):
    """Use a different trust leaf and a separate read-only config for the second virtual host."""
    tls, conf = directory / "cdp-tls", directory / "cdp-conf"
    tls.mkdir()
    conf.mkdir()
    certs(tls, "cdp.oyabrowser.com")
    (conf / "listener.conf").write_text(listener)
    expired_leaf(tls)
    # Start with no CDP projection. Even a cold replacement pod must be ready for workers.
    (tls / "tls.crt").unlink()
    (tls / "tls.key").unlink()
    for path in [tls, conf]:
        path.chmod(0o755)
        for entry in path.iterdir():
            entry.chmod(0o644)
    return ["-v", f"{tls}:/etc/cdp-tls:ro", "-v", f"{conf}:/etc/cdp:ro"], ["-v", f"{tls}:/cdp"]


def exercise(image, config, readiness, directory, listener=None):
    """Run a standalone worker or both listeners with the same production image and startup command."""
    """Share only loopback with a fake upstream and TLS client. Neither container has external access."""
    tls = directory / "certs"
    tls.mkdir()
    certs(tls)
    mounted = directory / "config"
    mounted.mkdir()
    for name, content in config.items():
        (mounted / name).write_text(content)
    # Keep the scratch parent private. UID 101 must traverse both read-only mounts under umask 077.
    for mount in (tls, mounted):
        mount.chmod(0o755)
        for fixture in mount.iterdir():
            fixture.chmod(0o644)
    # Simulate a master accepting the first signal but leaving the old certificate active.
    proxy = mounted / "nginx"
    proxy.write_text("""#!/bin/sh
if [ "$3" = "-s" ] && [ "$4" = reload ]; then
    echo signal >>/tmp/signals
    if [ "$(wc -l </tmp/signals)" -eq 1 ]; then exit 0; fi
fi
exec /usr/sbin/nginx "$@"
""")
    proxy.chmod(0o755)
    extra, fixture = cdp_mounts(directory, listener) if listener else ([], [])
    args = ["docker", "run", "--pull=never", "--cap-drop=ALL", "--read-only"]
    container = subprocess.check_output([*args, *extra, "-d", "--network=none", "--add-host=server:127.0.0.1",
        "--user=101:101", "--tmpfs=/tmp", "-v", f"{mounted}:/etc/worker:ro",
        "-v", f"{tls}:/etc/worker-tls:ro", "-e", "CERT_CHECK_SECONDS=1",
        "-e", "PATH=/etc/worker:/usr/sbin:/usr/bin:/sbin:/bin", "--entrypoint=/bin/sh", image, "/etc/worker/start.sh"], text=True).strip()
    try:
        test = Path(__file__).with_name("worker-direct-probe.py")
        subprocess.run([*args, *fixture, "--rm", "--network=container:" + container, "--user", f"{os.getuid()}:{os.getgid()}",
            "-v", f"{tls}:/certs", "-v", f"{test}:/test.py:ro", TEST_IMAGE, "python", "/test.py"],
            check=True, timeout=50)
        assert "--insecure" not in readiness and "-k" not in readiness
        bundle = "/etc/worker-tls/next.crt"
        subprocess.run(["docker", "exec", "-e", "CURL_CA_BUNDLE=" + bundle,
                        container, *readiness], check=True)
        signals = subprocess.check_output(["docker", "exec", container, "cat", "/tmp/signals"], text=True)
        assert signals.splitlines() == ["signal", "signal"], "Reload must retry once and then settle"
    except Exception:
        subprocess.run(["docker", "logs", "--tail", "5", container])
        raise
    finally:
        subprocess.run(["docker", "rm", "-f", container], stdout=subprocess.DEVNULL, check=False)


def check_cdp():
    """Only the opt-in overlay can mount the CDP certificate and the extra listener."""
    docs = render(ROOT / "cdp-direct")
    deploy, = (obj for obj in docs if obj["kind"] == "Deployment")
    pod = deploy["spec"]["template"]["spec"]
    nginx, = pod["containers"]
    volumes = {v["name"]: v for v in pod["volumes"]}
    assert volumes["cdp-tls"]["secret"]["secretName"] == "oya-cdp-cert"
    assert volumes["cdp-tls"]["secret"]["optional"] is True
    assert "cdp.oyabrowser.com" not in str(nginx["readinessProbe"])
    assert all(m.get("readOnly") and "subPath" not in m for m in nginx["volumeMounts"] if m["name"] != "runtime")
    config, = (obj for obj in docs if obj["metadata"]["name"] == volumes["cdp-config"]["configMap"]["name"])
    assert sorted(obj["kind"] for obj in docs) == ["ConfigMap", "ConfigMap", "Deployment"]
    return config["data"]["listener.conf"], nginx["readinessProbe"]["exec"]["command"]


check_renderer()
listener, dual_probe = check_cdp()
image, config, readiness = check_resources()
print("PASS worker-direct isolation, TLS, selector and public port", flush=True)
if "--docker" in sys.argv:
    with TemporaryDirectory() as folder:
        exercise(image, config, readiness, Path(folder))

    with TemporaryDirectory() as folder:
        exercise(image, config, dual_probe, Path(folder), listener)
