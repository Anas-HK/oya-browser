<!-- Production runbook for single-use GKE browser workers with Daytona overflow. -->
# Hosted browser rollout

## Automatic upgrades

Full production tags refresh an enabled Kubernetes reserve after the normal deployment succeeds. The production release identity needs Artifact Registry read and upload access on the existing worker repository. Scope that grant to the one repository. The deploy job uses its existing GKE credentials and the build job’s digest. No additional long-lived key is needed.

1. The job checks the existing runtime Secret. Absent pools, disabled pools and server-only deployments skip refresh.
2. The job mirrors the exact Linux amd64 manifest to the configured project, verifies its digest and boots an isolated worker. The probe has no customer credentials, cannot receive assignments and checks the socket and any configured private TLS route.
3. The job waits for a single ready server and for terminating predecessors to exit. It conditionally updates only `OYA_CLOUD_IMAGE`. Kubernetes projects that key into the server’s read-only volume. The controller reads the current digest on each refill, claim and cold launch. No server restart is needed for image updates. The controller retires idle workers through its normal version checks and replenishes the configured reserve. Claimed browsers keep their assignment. The private callback, pool size and fallback settings stay in place.
4. **Refresh warm browser image** reports the release and verified idle count. Repeating the same release checks readiness again. The workflow fails if a probe, rollout or readiness check fails. The next full release removes expired, unassigned probes left by an interrupted job.

Keep the production server autoscaler at one replica. Overlapping controllers can receive a Secret update at different times and retire each other’s workers. The release refuses multiple desired server replicas. Worker concurrency is independent of the server replica count. The mount must cover the entire directory because a `subPath` mount would keep the old image. An unavailable or invalid projection blocks new work and leaves cleanup available.

After a failed rollout, the job restores the prior image and verifies recovery while it still owns the configuration. A concurrent change stops recovery. Review that change before retrying. If a runner is forcibly terminated or reports an unconfirmed update, inspect the runtime Secret revision and server rollout privately before rerunning the full deployment.

## Initial setup and explicit mode changes

Use a dedicated, read-only kubeconfig with the approved context selected. Supply `OYA_GKE_CONTEXT`, `OYA_WORKER_REPOSITORY` and the fully qualified digest in `OYA_CLOUD_IMAGE` from an operator secret store. Never pass them as arguments or enable shell tracing. Limit access to pods and pod events because Kubernetes must see the pull reference. Restrict Secret reads and pod exec access to trusted operators.

For an existing installation, publish the current mode and digest with the new script **before** applying the overlay. Confirm the runtime Secret exists without printing its contents. The old ConfigMap has the same name and a different resource type. Remove that ConfigMap after all old server replicas have drained and the rollback window closes. Old commits, forks and clones may retain identifiers. Rotate any exposed credentials.

1. **Prepare** the dedicated namespace with `kubectl apply -k k8s/warm-pool` in the production cluster. Confirm Calico enforcement, cluster DNS selectors and the service IP range. The GKE node identity needs Artifact Registry read access. Mirror the released Linux browser image to the project's `oya/browser` repository, verify its digest and retain the previous digest for rollback. The production overlay keeps Daytona as the default until the runtime Secret exists.
2. **Install the server identity and references** through a full production deployment. A server-only release skips the overlay. Use the full overlay to migrate from ConfigMap references. Wait for the rollout, then verify `serviceAccountName` is `oya-pool-controller`, the original `app-secrets` reference remains and all six optional `oya-worker-runtime` references and the read-only worker image volume are present before activation. Changes to the runtime, pool size or callback still require a server rollout.
3. **Verify** the server image includes the pinned client. In an isolated control plane with its own data, exercise a ready worker and a simultaneous pool miss. Confirm separate browser IDs, authenticated CDP, replacement, inventory and deletion on the original provider. Check DNS and public enrollment, private network isolation, no worker API token and no controller access to other namespaces.
4. **Activate** with `k8s/warm-pool/configure.sh activate` using the verified digest. Run `kubectl -n oya-browser rollout restart deploy/server` and wait for rollout status. Check that one idle browser becomes ready. Run an authenticated browser command, stop the browser, then confirm replacement and cleanup. Keep explicit runtime overrides and existing customer URLs intact.
5. **Roll back** with `k8s/warm-pool/configure.sh drain` and the same restart. This uses Daytona for new hosted starts and drains unassigned pods. Keep the worker namespace, operator credentials, configuration and permissions until every assigned worker exits. Never delete the namespace as a drain mechanism.

For an out-of-band change to the repository or callback, drain the previous reserve first. Routine tagged upgrades use the automatic path above. Keep the server and worker versions compatible through each rollout. Runtime selection is per new session. GKE assignment errors with an uncertain outcome do not launch a second browser on Daytona.


## Private worker callback

Require a browser build with private worker lookup support. Load `OYA_WORKER_HOST` from the operator secret store. Apply the network policy, then run `configure.sh private` and restart the server as in step 4. The script verifies the Service and certificate name, then writes a versioned destination Secret before updating the runtime Secret. Public SDK, HTTP and Daytona URLs stay unchanged.

If a check fails, verify the selected cluster, digest and certificate, then retry the same mode. If the Service changes, repeat private configuration and restart the server. Old idle workers are retired on rotation. Run `configure.sh activate` and restart to return to public callbacks. Keep the previous listener, egress rule and destination Secrets until all assigned pods using them exit. Remove unreferenced versions, including any left by an interrupted publish.
