<!-- Runbook for the production browser incident channel, separate from enterprise alerting. -->
# Hosted browser alerts

Google Cloud Monitoring in `hosted-project` sends incident opens and closures to the `oya-browser-incidents` Pub/Sub topic. An authenticated push invokes the internal Cloud Run service `oya-monitor-relay` in `us-central1`. It accepts the configured policy IDs and sends fixed text with a Google Cloud incident link. No log payload, customer URL, identity or credential goes to Slack. The relay can scale to zero. Pub/Sub can redeliver a message.

| Signal | Alert |
|---|---|
| Public API | At least two probe locations fail HTTPS or the JSON status check at `oyabrowser.com/api/health` for two minutes |
| Capacity | Fewer than two browser containers reporting uptime for five minutes |
| Restarts | At least two restarts across browser, server or worker proxy containers within five minutes |
| Memory | One of those containers exceeds 90% non-evictable memory for five minutes |
| Provisioning | A browser start returns HTTP 5xx or a recognized launch, inventory, delete or maintenance failure appears in the five-minute log metric |

GKE signals cover `operator-cluster` in namespace `oya-browser`. They measure the hosted infrastructure. Individual workers inside Daytona do not export pod metrics here. The ingress log rule only accepts POST requests to the production browser start route on the hosted server upstream. The fixed single-launch marker requires the corresponding server release. Inventory and deletion failures already have dedicated log messages. Generic batch rejections include customer input and quota errors, so they are excluded.

## Maintenance

Run `python3 -B -m unittest test_policies` and `node --test relay/relay.test.mjs` here. Run `python3 -B policies.py enable` with the production operator identity to reconcile these five policies. Only policies labeled `owner=oya-browser-hosted` are managed. The JSON output is the non-secret allowlist for Cloud Run's `RELAY_CONFIG` variable. If a policy ID changes, update that variable. `stage` disables the managed policies and leaves the probe and message pipeline in place.

Build the relay from `relay/` for Linux amd64. Deploy its immutable image digest with internal ingress, authentication required, and the `oya-monitor-relay` service account. Only that runtime identity needs access to the `oya-monitor-slack` secret. To rotate the webhook, add a version by stdin to Secret Manager and deploy that version as `SLACK_WEBHOOK`. Keep the subscription's OIDC audience equal to the Cloud Run service URL. Only `oya-monitor-push` needs the service invoker role.

## Delivery checks

For an authorized test, publish `{"test":"oya-monitor-delivery-v1"}` to the topic. Look for `monitor test delivered` and HTTP 204 in Cloud Run logs. A 403 indicates the push identity or audience needs inspection. A 400 indicates an unrecognized envelope or policy. A 503 indicates a delivery failure. Check secret version and destination before retrying. Pub/Sub backs off from 15 to 120 seconds with a target of five attempts. The `oya-browser-incidents-dead` subscription retains failed messages for seven days. Inspect metadata first. Never paste the webhook into an incident or command line.
