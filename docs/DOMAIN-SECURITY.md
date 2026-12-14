# Domain security rollout

Record current values, owners and DNS TTLs before editing. Change one control at a time. Keep private keys, report contents and customer addresses out of change logs.

## HTTP and ingress

1. Run `python3 k8s/scripts/test-ingress.py` with kubectl and PyYAML installed. Deploy the server, console and matching ingress through the normal dev and production workflows. Check the rendered ingress after rollout. A server-only rollout leaves old ingress rules in place.
2. Express owns CORS. By default browser clients can use bearer tokens from any origin on the API, MCP, OAuth and discovery routes. To restrict them, set `OYA_CORS_ORIGINS` on every replica to a comma-separated list of exact origins including scheme and any nonstandard port. Inventory browser integrations first. Keep cookies out of cross-origin requests.
3. After all replicas update, check an allowed browser client's preflight and actual request. Expect one allowed origin, support for Authorization on preflight and no `Access-Control-Allow-Credentials`. With an allowlist, also check that an unlisted origin gets no allowed origin, including on OAuth metadata and token errors. Check that cached responses vary by Origin.
4. Verify that the home page and console omit CORS and that both API and HTML responses omit `X-Powered-By`. Check that the affinity cookie has Secure and SameSite=Lax. Confirm same-origin sign-in, refresh, live view and MCP reconnection. If a client fails, check its exact origin and any cached edge headers. Roll back the application and ingress together if needed.

## Fleet and privacy checks

- Confirm that the ingress overwrites the trusted client address header. For direct deployments set `OYA_TRUSTED_PROXY_HOPS=0` and leave `OYA_CLIENT_IP_HEADER` unset. Verify challenge throttling in a sandbox with synthetic addresses. Each replica starts with its own full bucket on restart. Use a shared edge rule if you need one fleet-wide budget. Monitor 429s for users behind a common gateway before tuning the limit.
- Use a full production rollout to replace the app secret and apply the empty `RB2B_ID` override. Check a fresh public page for absence of RB2B and LiveIntent requests, including after navigating to the dashboard. Keep the override during rollback. Self-hosted installations can still opt in. Verify both health URLs return status, browser count and uptime without version.
- Inventory the owners, listeners and actual WAF policies for both enterprise hosts. DNS alone cannot establish which controls are active. Apply rate limits and managed WAF rules in monitor mode at each load balancer, including the AWS ALB. Check API traffic, OAuth callbacks, browser connections and long-lived streams before enforcing. Revert blocking rules to monitor mode if legitimate calls fail. If using a CDN, restrict direct origin access once the proxied paths work. Retire the AWS alias only after checking client configurations, certificates, callback registrations and access logs. Keep its prior DNS target available for rollback.
- On the deployments serving `getoya.ai` and `oya.dev`, check HTTPS and dependencies first. Set nosniff, frame denial, a strict referrer policy and HSTS on HTTPS hosts. Test a site-specific CSP in report-only mode before enforcement. Verify redirects and error responses too. Revert a breaking policy at the host that owns it. Cached HSTS persists until expiry or a successful HTTPS response with max-age zero.
- Keep `oya.ai` registered with renewal monitoring. Provision a valid apex certificate before redirecting public web traffic to `https://oyabrowser.com/`. Start with a temporary redirect and verify it before making it permanent. Preserve mail records and existing browser subdomains. Restore the prior apex settings if verification fails.
- Verify hosted Availity, Carelon and RadMD sign-in, asset loading and handoffs after rolling out the portal image. Inline controls still require inline scripts and styles. Keep diagnostic restrictions enabled. Inventory sandbox egress, demo traffic, developer access, health checks and webhooks before allowlisting mock or dev hosts. Test in dev first and keep the old ingress policy for rollback.

## TLS at the public edge

Check legacy client usage for every proxied hostname, including custom hostname overrides. Raise the [Cloudflare minimum TLS version](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/minimum-tls/) to at least 1.2 without lowering any stricter setting. Check other TLS terminators separately. Confirm TLS 1.2 and 1.3 work and older versions fail on the affected hosts. Monitor connection failures. If a required client breaks, restore the recorded setting temporarily and schedule its upgrade.

## Mail authentication

1. Inventory every sender using the domain, including Workspace, transactional and support services. Check real message headers for alignment with the visible From domain. Verify each provider's DKIM selector and enable signing with the provider-issued public record. Keep a single SPF record per sending domain covering legitimate senders.
2. Provision a monitored aggregate report mailbox. If there is no DMARC policy, publish a TXT record at `_dmarc.oyabrowser.com` with `v=DMARC1; p=none; rua=mailto:REPORT_MAILBOX`, replacing the placeholder first. Preserve any stronger policy. Confirm public resolution and report delivery.
3. Follow the [staged rollout](https://knowledge.workspace.google.com/admin/security/recommended-dmarc-rollout). Review a full sending cycle, including infrequent sources and subdomains. Fix alignment gaps before moving to quarantine and then reject. Consider SPF hard fail separately after verifying all senders. Monitor delivery, bounces and reports after each change. Restore the prior policy if legitimate mail fails.

## DNSSEC and certificate issuance

- Confirm the authoritative provider and registrar. Enable signing first, verify signatures and publish the matching DS at the registrar if required. Verify the chain through a validating resolver, including web and mail records. To unwind, remove the parent DS and wait for cached DS records to expire **before** disabling signing.
- Inventory certificate issuers for the edge, origin, wildcard certificates and delegated services. Confirm provider renewal requirements before adding CAA. Verify effective records on each affected hostname and test renewal. Restore the previous records if a required issuer is blocked.
- Review HTTPS coverage across all subdomains before considering HSTS preload. Evaluate CSP reporting with a redacted, rate-limited collector and review analytics data flows separately.
