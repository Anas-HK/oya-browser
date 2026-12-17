# Hosted Daytona worker DNS

The default worker setup manages one A record for `worker.oyabrowser.com`. Provisioning a dedicated endpoint, managing DNS and activating the server callback are three independent actions. The hosted production overlay enables the callback for new Daytona workers. Terraform still requires explicit opt-in for DNS and the dedicated endpoint is deployed separately. Self-hosted Docker, ECS, Kubernetes and GKE deployments keep their private callbacks.

The optional [hosted CDP listener](../../k8s/cdp-direct/README.md) uses a separate DNS-only record on the same isolated address. Stage it through **Hosted CDP route**. Keep `cdp_enabled=true` on subsequent plans after staging. Roll back ticket issuance with the route switch. The record and both listeners must remain available for outstanding tickets.

## Choose a route

| Mode | Target | Terraform inputs |
|---|---|---|
| Proxied, default | Shared NGINX through Cloudflare | `enabled=true`, `direct=false` |
| Direct, opt-in | Dedicated GKE worker load balancer | `enabled=true`, `direct=true` and `worker_ipv4` |

Shared ingress requires Cloudflare proxying. Direct DNS publishes the worker address publicly and removes Cloudflare edge protections. Use direct mode only with an isolated origin. Check both addresses against the running Services. Terraform rejects equal addresses but cannot prove ownership. Keep the shared address in `ingress_ipv4` in both modes.

## Check the configuration

Use Terraform 1.12 or later in the 1.x series. From a clean checkout in this directory, install the pinned provider and run the mocked plans without cloud credentials or a state backend.

```sh
terraform fmt -recursive -check
terraform init -backend=false -lockfile=readonly
terraform validate
terraform test
```

From the repository root, run `python3 k8s/scripts/test-worker-direct.py` with PyYAML and kubectl. For the loopback-only proxy test, prefetch the two pinned images from `k8s/worker-direct/deployment.yaml` and `k8s/scripts/test-worker-direct.py` with Docker, then run the same command with `--docker`. It uses OpenSSL and synthetic certificates.

## Prepare the endpoints

1. For initial provisioning, apply the [worker ingress and certificate](../../k8s/overlays/prod/worker.yaml) through the full production overlay with the callback patch disabled.
2. Verify `oya-worker-cert` is Ready, its issuer uses DNS-01 for this name and renewal works independently of the public A record. Check origin access restrictions, source IP handling and rate limits.
3. For proxied mode, continue to [Provision DNS](#provision-dns).

### Direct mode only

The [standalone deployment](../../k8s/worker-direct/) creates two NGINX pods and a public TCP load balancer. Budget for the regional address, load balancer, pods and traffic. The normal release workflows leave these resources alone.

1. Confirm the production Kubernetes context and reserve a dedicated regional external IPv4 address in the cluster's project and region. Set `TF_VAR_worker_ipv4` to that address. Retain the reservation across rollouts.
2. Set `TF_VAR_ingress_ipv4` from the shared `ingress-nginx-controller` Service. Reject any overlap. Restrict access according to your worker egress policy before public exposure.
3. Render from the repository root. The placeholder deliberately prevents applying the Service without the reserved address.

```sh
python3 deployments/hosted-worker-dns/render.py | kubectl apply --dry-run=server -f -
```

4. Confirm the dry run contains only the worker ConfigMap, Deployment, PodDisruptionBudget and Service. After approval run `python3 deployments/hosted-worker-dns/render.py | kubectl apply -f -` with the same inputs.
5. Wait for `kubectl -n oya-browser rollout status deployment/worker-direct`. Verify both replicas are ready and the Service has exactly the reserved address.
6. Test with a client-side resolver override limited to the test process. Require trusted TLS for the worker SNI, matching Host and an exact `GET /ws` upgrade. Reject other hosts, ordinary HTTP, query strings, `/api` and `/connect`. Confirm the server refuses unauthenticated first frames.
7. Verify the true peer reaches each proxy through `externalTrafficPolicy: Local`. Check spoofed forwarding headers, per-peer limits and expected Daytona NAT concurrency. Each replica allows 20 starts per second with a burst of 40 and up to 256 concurrent sockets per peer.
8. Verify both replicas serve the renewed certificate. The proxy compares the served leaf certificate with the mounted Secret every minute. On mismatch it validates the pair and retries graceful reload until they match. Readiness verifies the served hostname and public trust. Investigate any stale certificate before switching DNS.

## Provision DNS

1. Verify `TF_VAR_ingress_ipv4` against the shared production load balancer and `TF_VAR_zone_id` against the `oyabrowser.com` zone. Stop if a record already exists outside this Terraform state.
2. Use a restricted, encrypted, versioned GCS bucket for locked remote state. Supply its name as `TF_STATE_BUCKET` and use Google application default credentials. Keep the default workspace and dedicated `oya/hosted-worker-dns` prefix.
3. Inject `CLOUDFLARE_API_TOKEN` with DNS edit access only to this zone. Keep credentials, state, saved plans and the shared origin IP out of logs and source control.
4. Initialize the backend in this directory and save a plan. Set `TF_VAR_direct=false` for proxied DNS. Set it to `true` only after the direct checks above.

```sh
umask 077
terraform init -lockfile=readonly -backend-config="bucket=$TF_STATE_BUCKET"
terraform plan -var='enabled=true' -out=worker.tfplan
```

5. Review the plan for exactly one creation or one in-place update of `cloudflare_dns_record.worker[0]` with the chosen proxy mode and automatic TTL. Reject deletions, replacements or unrelated changes. A DNS change affects reconnects as soon as resolvers refresh, even with the callback patch disabled.
6. After approval, run `terraform apply worker.tfplan`. Delete the saved plan after use. Keep `enabled=true` for subsequent plans while the record is managed. The destroy guard blocks accidental removal.

## Verify and activate

1. Check DNS from the worker region. Verify trusted TLS, hostname matching and WebSocket upgrade on exactly `/ws`. For proxied mode also verify strict origin TLS. Check that `/api` and `/connect` are unavailable on this host.
2. Verify the actual Daytona snapshot contains the worker socket change. Publication can fall back to an older snapshot.
3. Use an isolated test launch with that snapshot and `OYA_WORKER_WS_URL=wss://worker.oyabrowser.com/ws`. Confirm authenticated enrollment, a command, reconnect, an authenticated HTTP request on the original host and cleanup. Verify the ingress receiving the upgrade without logging credentials.
4. Check new and queued customer starts still return their original public URLs. Compare command latency from the same client and worker region against the original route.
5. Verify that `- path: worker-callback.yaml` appears once under `patches` in [the production overlay](../../k8s/overlays/prod/kustomization.yaml). Run `python3 k8s/scripts/test-cloud-config.py` from the repository root with PyYAML and kubectl installed.
6. Drain active connections before replacing the server pod. The full production deployment workflow applies the overlay. A server-only image update skips the callback change. For a callback-only rollout, apply just the reviewed environment change to the live server Deployment. Verify the resource version and pinned image before patching, and reject any other change to the spec.
7. Verify enrollment and customer URLs again. Existing browsers keep their launch settings. Keep `OYA_PUBLIC_WS_URL` reachable for older snapshots, HTTP calls and customer clients.

## Rollback

1. Revert the callback patch reference if active, drain connections and redeploy the full overlay.
2. Verify a new Daytona browser enrolls on `wss://oyabrowser.com/ws` and completes a command.
3. To withdraw the direct route, verify the shared route and certificate, then set `TF_VAR_direct=false`. Review and apply an in-place update with `enabled=true` to restore proxying.
4. Keep the dedicated Service, dual-host deployment, address and TLS in place whenever CDP is staged. Set `cdp_enabled=true` and keep `worker_ipv4` pointed at the isolated address even if the worker record is proxied. Otherwise retain the resources until direct connections drain and verify reconnects on the proxied route.
5. Keep worker DNS, shared ingress and TLS until every browser launched with the override has stopped. Reconnecting workers reuse their original endpoint.
