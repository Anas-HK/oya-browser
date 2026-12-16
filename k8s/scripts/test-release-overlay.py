#!/usr/bin/env python3
"""Render production retries locally. A changed Secret must reach exactly its consumers in one apply."""
import os
from pathlib import Path
from shutil import copytree
import subprocess
import tempfile

import yaml

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "k8s/scripts/release-overlay.mjs"
WORKFLOW = yaml.safe_load((ROOT / ".github/workflows/deploy-prod.yaml").read_text())
ENV = {k: v for k, v in WORKFLOW["env"].items() if k.startswith("IMAGE_") or k == "NAMESPACE"}
TAG = "v1.2.3"
IMAGES = {"server": "IMAGE_SERVER", "browser": "IMAGE_BROWSER", "portal-mocks": "IMAGE_PORTAL_MOCKS"}


def render(base, app="revision-a", portals="revision-b", fail=False):
    """Only the runner's temporary receipt files and its public image settings enter the renderer."""
    with tempfile.TemporaryDirectory(dir=base) as target:
        root = Path(target)
        overlay = root / "k8s/overlays"
        overlay.mkdir(parents=True)
        copytree(ROOT / "k8s/base", root / "k8s/base")
        copytree(ROOT / "k8s/overlays/prod", overlay / "prod")
        (root / "app-revision").write_text(app)
        (root / "portals-revision").write_text(portals)
        env = dict(ENV, PATH=os.environ["PATH"], RUNNER_TEMP=target, GITHUB_REF_NAME=TAG)
        result = subprocess.run(["node", SCRIPT], env=env, cwd=root, capture_output=True)
        if fail:
            assert result.returncode and not (overlay / "release").exists()
            return
        assert result.returncode == 0 and not result.stdout
        manifest = subprocess.check_output(["kubectl", "kustomize", overlay / "release"], text=True)
        assert app not in manifest and portals not in manifest
        return {d["metadata"]["name"]: d["spec"]["template"] for d in yaml.safe_load_all(manifest)
                if d["kind"] == "Deployment"}


def check():
    """The same tag and settings are a no-op. Changes replace only the workloads reading those values."""
    with tempfile.TemporaryDirectory() as directory:
        initial = render(directory)
        assert initial.keys() == IMAGES.keys()
        assert render(directory) == initial
        for name, key in IMAGES.items():
            spec = initial[name]["spec"]
            assert spec["containers"][0]["image"] == ENV[key] + ":" + TAG
        for params, affected in [({"app": "app-change"}, {"server", "browser"}),
                                 ({"portals": "mock-change"}, {"portal-mocks"})]:
            retry = render(directory, **params)
            assert {name for name in initial if initial[name] != retry[name]} == affected
        render(directory, app="", fail=True)
        render(directory, portals="", fail=True)


check()
print("PASS pinned Kubernetes images, same-tag retries, changed Secret consumers and absent receipts")
