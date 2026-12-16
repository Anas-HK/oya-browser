# Hosted Daytona worker DNS

This Terraform root manages one proxied A record for `worker.oyabrowser.com`. DNS management and the Daytona callback override both default off. Docker, ECS, Kubernetes and GKE self-hosted deployments need neither step.

Shared ingress requires Cloudflare proxying. Direct DNS requires an isolated worker origin. This route still crosses Cloudflare and the shared NGINX load balancer. Measure latency separately.

## Check the configuration

Use Terraform 1.12 or later in the 1.x series. From a clean checkout in this directory, install the pinned provider and run the mocked plans without cloud credentials or a state backend.

```sh
terraform fmt -recursive -check
terraform init -backend=false -lockfile=readonly
terraform validate
terraform test
```

## Provision DNS

1. Deploy the [worker ingress and certificate](../../k8s/overlays/prod/worker.yaml) through the full production overlay with the callback patch disabled. Check origin access restrictions, source IP handling, rate limits and certificate validation for the proxied host.
2. Verify the assigned public IPv4 of the production NGINX load balancer. Confirm the `oyabrowser.com` zone and check for existing worker records. If any exist, stop and reconcile ownership before planning.
3. Use a restricted, encrypted, versioned GCS bucket for locked remote state. Supply its name as `TF_STATE_BUCKET` and use Google application default credentials. Keep the default workspace and the dedicated `oya/hosted-worker-dns` prefix.
4. Inject `CLOUDFLARE_API_TOKEN` with DNS edit access only to this zone. Supply `TF_VAR_zone_id` and `TF_VAR_ingress_ipv4` through the protected operator environment. Keep credentials, state, saved plans and the origin IP out of logs and source control.
5. Initialize the backend and save a plan in a private working directory.

```sh
umask 077
terraform init -lockfile=readonly -backend-config="bucket=$TF_STATE_BUCKET"
terraform plan -var='enabled=true' -out=worker.tfplan
```

6. Review the plan for exactly one new A record with proxying enabled and automatic TTL. Reject unrelated changes or replacements.
7. After approval, run `terraform apply worker.tfplan`. Delete the saved plan after use. Keep `enabled=true` for subsequent plans while the record is managed. The destroy guard blocks accidental removal.

## Verify and activate

1. Check DNS from the worker region. Verify trusted TLS and hostname matching at the edge and origin, strict origin verification and WebSocket upgrade on exactly `/ws`. Check that `/api` and `/connect` are unavailable on this host.
2. Verify the actual Daytona snapshot contains the worker socket change. Publication can fall back to an older snapshot.
3. Use an isolated test launch with that snapshot and `OYA_WORKER_WS_URL=wss://worker.oyabrowser.com/ws`. Confirm authenticated enrollment, a command, reconnect, an authenticated HTTP request on the original host and cleanup. Verify the ingress receiving the upgrade without logging credentials.
4. Check new and queued customer starts still return their original public URLs. Compare command latency from the same client and worker region against the original route.
5. Uncomment `- path: worker-callback.yaml` under `patches` in [the production overlay](../../k8s/overlays/prod/kustomization.yaml). Run `python3 k8s/scripts/test-cloud-config.py` from the repository root with PyYAML and kubectl installed.
6. Drain active connections before replacing the server pod. Use the full production deployment workflow to apply the overlay. The server-only image update skips this step.
7. Verify enrollment and customer URLs again. Existing browsers keep their launch settings. Keep `OYA_PUBLIC_WS_URL` reachable for older snapshots, HTTP calls and customer clients.

## Rollback

1. Revert the callback patch reference, drain connections and redeploy the full overlay.
2. Verify a new Daytona browser enrolls on `wss://oyabrowser.com/ws` and completes a command.
3. Retain worker DNS, ingress and TLS until all browsers launched with the override have stopped. Reconnecting workers reuse their original endpoint. Keep Terraform enabled during rollback.
