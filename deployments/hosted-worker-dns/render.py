#!/usr/bin/env python3
"""Render the standalone worker Service only after validating both addresses without logging either input."""
from ipaddress import IPv4Address, IPv4Network
import json
import os
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
DEPLOYMENT = HERE.parents[1] / "k8s/worker-direct"
PLACEHOLDER = "REPLACE_WITH_RESERVED_IPV4"
EXCLUDED = [IPv4Network(cidr) for cidr in json.loads((HERE / "networks.json").read_text())["non_public"]]


def public_address(name):
    """Match Terraform's canonical IPv4 validation even on older Python interpreters."""
    raw = os.environ[name]
    address = IPv4Address(raw)
    if str(address) != raw or any(address in network for network in EXCLUDED):
        raise ValueError
    return address


def main():
    """Buffer the complete manifest so a failed Kustomize cannot feed partial input to kubectl."""
    try:
        shared = public_address("TF_VAR_ingress_ipv4")
        worker = public_address("TF_VAR_worker_ipv4")
        if shared == worker:
            raise ValueError
    except (KeyError, ValueError):
        sys.exit("Direct mode requires a verified public worker IPv4 address distinct from the shared ingress.")
    result = subprocess.run(["kubectl", "kustomize", DEPLOYMENT], stdout=subprocess.PIPE, text=True)
    if result.returncode or result.stdout.count(PLACEHOLDER) != 1:
        sys.exit("Cannot render the standalone worker Service. Check the deployment files.")
    sys.stdout.write(result.stdout.replace(PLACEHOLDER, str(worker)))


if __name__ == "__main__":
    main()
