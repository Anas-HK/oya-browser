#!/usr/bin/env python3
"""Check CORS ownership and routing cookies after both Kubernetes overlays render."""
from pathlib import Path
import subprocess
import yaml

ROOT = Path(__file__).resolve().parents[2]
for environment in ("dev", "prod"):
    rendered = subprocess.check_output(
        ["kubectl", "kustomize", str(ROOT / "k8s/overlays" / environment)], text=True
    )
    resources = list(yaml.safe_load_all(rendered))
    ingress = next(doc for doc in resources
                   if doc.get("kind") == "Ingress" and doc["metadata"]["name"] == "oya-browser")
    annotations = ingress["metadata"]["annotations"]
    assert not any("cors" in key for key in annotations), f"{environment}: Express owns CORS"
    for key, expected in {"affinity": "cookie", "session-cookie-name": "oya-browser-route",
                          "session-cookie-max-age": "10800", "session-cookie-secure": "true",
                          "session-cookie-samesite": "Lax"}.items():
        assert annotations.get(f"nginx.ingress.kubernetes.io/{key}") == expected, f"{environment}: {key}"
    if environment == "prod":
        server = next(doc for doc in resources
                      if doc.get("kind") == "Deployment" and doc["metadata"]["name"] == "server")
        containers = server["spec"]["template"]["spec"]["containers"]
        env = next(c["env"] for c in containers if c["name"] == "server")
        assert [v.get("value") for v in env if v["name"] == "RB2B_ID"] == [""], "prod: disable visitor identification"
    print(f"PASS {environment}: application CORS and secure routing cookie")
