#!/usr/bin/env bash
# Publish only a verified worker digest and mode. The operator controls the separate rolling restart.
set -euo pipefail
image=${2:?supply a verified browser image pinned by digest}
[[ "$image" =~ ^us-central1-docker\.pkg\.dev/hosted-project/oya/browser@sha256:[a-f0-9]{64}$ ]] || exit 2
case "${1:-}" in
  activate) runtime=k8s; size=1 ;;
  drain) runtime=daytona; size=0 ;;
  *) echo "Expected activate or drain" >&2; exit 2 ;;
esac
ctx=operator-context
kubectl --context="$ctx" -n oya-browser create configmap oya-worker-runtime \
  --from-literal=OYA_CLOUD_RUNTIME="$runtime" \
  --from-literal=OYA_K8S_NAMESPACE=oya-browsers \
  --from-literal=OYA_CLOUD_IMAGE="$image" \
  --from-literal=OYA_K8S_WARM_POOL_SIZE="$size" \
  --from-literal=OYA_K8S_WARM_FALLBACK=daytona \
  --dry-run=client -o yaml | kubectl --context="$ctx" apply -f -
