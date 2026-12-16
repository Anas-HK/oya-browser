"""Publish the operator runtime and an immutable, credential-free private destination through stdin."""
import base64
import ipaddress
import json
import os
import re
import secrets
import subprocess
import sys

APP = "oya-browser"
WORKERS = "oya-browsers"
MODES = {"activate": ("k8s", "1"), "private": ("k8s", "1"), "drain": ("daytona", "0")}
SERVICE_RANGE = ipaddress.ip_network("34.118.224.0/20")


def required(name):
    """Never include a supplied value in diagnostics."""
    if not os.environ.get(name):
        sys.exit(f"Missing {name}. Load the deployment secrets.")
    return os.environ[name]


def kube(*args, payload=None):
    """Do not relay API errors, manifests or verification output to the terminal or job logs."""
    result = subprocess.run(["kubectl", *args], input=payload, text=True, capture_output=True, timeout=30)
    if result.returncode:
        sys.exit("Invalid cluster configuration. Check operator access and retry.")
    return result.stdout.strip()


def verify():
    """Refuse the wrong cluster, registry, image path or mutable tag before reporting any live settings."""
    image = required("OYA_CLOUD_IMAGE")
    repo = required("OYA_WORKER_REPOSITORY")
    if not re.fullmatch(r"[a-z0-9-]+-docker\.pkg\.dev/[a-z][a-z0-9-]+/oya/browser", repo):
        sys.exit("Invalid OYA_WORKER_REPOSITORY. Restore the approved repository.")
    if not re.fullmatch(re.escape(repo) + r"@sha256:[a-f0-9]{64}", image):
        sys.exit("Invalid OYA_CLOUD_IMAGE. Supply the approved digest.")
    expected = required("OYA_GKE_CONTEXT")
    if kube("config", "current-context") != expected:
        sys.exit("Invalid OYA_GKE_CONTEXT. Select the approved kubeconfig.")
    return image


def destination():
    """Bind only the isolated Service and the exact public identity on its worker certificate."""
    spec = json.loads(kube("-n", APP, "get", "service", "worker-direct", "-o", "json"))["spec"]
    ports = [(p["port"], p["targetPort"], p["protocol"]) for p in spec["ports"]]
    ip = ipaddress.ip_address(spec["clusterIP"])
    if spec["selector"] != {"app": "worker-direct"} or ports != [(443, "tls", "TCP")] or ip not in SERVICE_RANGE:
        sys.exit("Invalid worker Service. Restore the isolated listener.")
    cert = json.loads(kube("-n", APP, "get", "certificate", "oya-worker-cert", "-o", "json"))["spec"]
    host = required("OYA_WORKER_HOST")
    if not re.fullmatch(r"[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+", host) or cert["dnsNames"] != [host] or cert["secretName"] != "oya-worker-cert":
        sys.exit("Invalid OYA_WORKER_HOST. Match the worker certificate.")
    return {"OYA_WORKER_WS_URL": f"wss://{host}/ws", "OYA_WORKER_SERVICE_IP": str(ip)}


def publish(namespace, name, values, immutable=False):
    """Use data rather than stringData for server-side apply. Never create a last-applied annotation."""
    data = {key: base64.b64encode(value.encode()).decode() for key, value in values.items()}
    obj = dict(apiVersion="v1", kind="Secret", metadata=dict(name=name, namespace=namespace),
               type="Opaque", immutable=immutable, data=data)
    kube("-n", namespace, "apply", "--server-side", "--field-manager=oya-runtime", "-f", "-", payload=json.dumps(obj))


def configure(mode):
    """Publish the route first so a failed rotation cannot point the controller at a missing destination."""
    image = verify()
    runtime, size = MODES[mode]
    settings = dict(OYA_CLOUD_RUNTIME=runtime, OYA_K8S_NAMESPACE=WORKERS, OYA_CLOUD_IMAGE=image,
                    OYA_K8S_WARM_POOL_SIZE=size, OYA_K8S_WARM_FALLBACK="daytona")
    if mode == "private":
        name = "oya-route-" + secrets.token_hex(16)
        publish(WORKERS, name, destination(), immutable=True)
        settings["OYA_K8S_WORKER_ROUTE_SECRET"] = name
    publish(APP, "oya-worker-runtime", settings)
    print("Configured worker runtime. Restart the server to apply.")


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in MODES:
        sys.exit("Use configure.sh activate, private or drain. Load the image from secrets.")
    try:
        configure(sys.argv[1])
    except (OSError, ValueError, KeyError, IndexError, TypeError, subprocess.SubprocessError):
        sys.exit("Invalid worker configuration. Verify the cluster resources and retry.")
