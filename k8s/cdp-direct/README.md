<!-- Operate the isolated client listener without interrupting the browser callback or public gateway. -->
# Hosted CDP route

Clients normally attach over the hostname used for the API. Hosted installations can send newly issued browser tickets to `cdp.oyabrowser.com`. The API, the existing `/connect` endpoint and all existing tickets remain available. The `worker.oyabrowser.com/ws` callback is for browser enrollment. GKE pool workers continue using their private callback.

The two public socket hostnames share the existing isolated load balancer. Each has its own TLS certificate, request and connection limits, and accepted path. The CDP listener admits only a WebSocket upgrade with the canonical ticket and browser query. Oya still redeems the single-use credential, checks ownership and enforces control changes. Keep access logging disabled. Never paste a connection URL into tickets or logs.

Worker readiness checks the worker certificate alone. NGINX reads the optional CDP certificate at each new CDP handshake from a fixed path. A missing, mismatched or expired CDP credential can stop new CDP attachments. Workers can still enroll and reconnect. Probe both hostnames independently when monitoring renewals.

## Stage without changing customers

1. Confirm the [worker listener](../../deployments/hosted-worker-dns/README.md) is already managed in direct mode with its address reserved. Use the existing protected Terraform state. The production environment needs `TF_STATE_BUCKET`, `CLOUDFLARE_ZONE_ID` and a zone-scoped DNS edit token in `CLOUDFLARE_API_TOKEN`. Keep all three in the secret store. The cluster issuer must support DNS-01 for this name.
2. Run **Hosted CDP route** on main with **stage**. It verifies the current Service and public worker record and permits only an unchanged worker and a new or unchanged CDP record in the Terraform plan. Kubernetes issues the second certificate and rolls out the listener. The overlay cannot create a Service or change the existing address. Trusted TLS and denial probes must pass before Terraform publishes DNS.
3. If staging fails, inspect the certificate conditions, rollout and DNS state. Correct the failed prerequisite and retry **stage**. Staging never changes the ticket switch. Keep the worker deployment on the dual-host overlay once staged.
4. Release the server through the production workflow. The optional ConfigMap projection is read for each fresh ticket. Only the exact value `direct` selects the dedicated hostname. An absent or unreadable projection keeps the original host.

## Verify and activate

Use a disposable account and a fresh browser on a verified ready standby. Obtain two single-use tickets for the same browser through the SDK. Keep the first URL intact. For the second, change just the authority to the dedicated hostname in memory. Keep TLS verification enabled. Alternate the two connections and measure WebSocket ping, browser version and blank-page evaluations. Confirm a consumed ticket is refused, reconnect with a fresh ticket and stop the test browser. Do not use an existing customer's session.

If verification passes, select **activate** and confirm the comparison in **Hosted CDP route**. The workflow checks the listener, DNS and server projection again and changes only the route ConfigMap. Wait for Kubernetes to project the value, then check a new start, browser detail and idempotent replay. Old sockets retain their current destination.

Rerun six matched rounds on the hosted fixture. For every Oya trial verify the ready worker before timing and match its subsequent claim to the test session. Keep misses and failures separate. Record handover, first page, script, median and p95 command latency, calls above 60 ms, and cleanup. Use the issued URL unchanged.

## Recover

Choose **rollback** in the same workflow. This restores legacy issuance independently of Cloudflare and listener health. Verify after projection with a fresh ticket. Keep both listeners, certificates and DNS records for open connections and outstanding tickets. A failed deployment or ambiguous response warrants checking the actual ConfigMap before retrying. Route updates compare the resource identity and revision.
