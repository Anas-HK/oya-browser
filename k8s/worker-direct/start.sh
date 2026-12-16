#!/bin/sh
# Compare the projected leaf to a real TLS handshake. A successful signal alone cannot confirm a reload.
set -eu
config=/etc/worker/nginx.conf
interval=${CERT_CHECK_SECONDS:-60}
host=worker.oyabrowser.com

# curl prefixes PEMs with "Cert:". Compare just the first certificate, independent of chain formatting.
leaf() {
    awk '/-----BEGIN CERTIFICATE-----/ {body=1; next}
         /-----END CERTIFICATE-----/ {exit}
         body {gsub(/[[:space:]]/,""); printf "%s", $0}'
}

# This loopback-only probe authenticates by exact comparison against the mounted certificate below.
served_leaf() {
    chain=$(curl --silent --insecure --noproxy '*' --max-time 3 --resolve "$host:8443:127.0.0.1" \
        --output /dev/null --write-out '%{certs}' "https://$host:8443/") || return 1
    printf '%s\n' "$chain" | leaf
}

# Retry a rejected or lost HUP on the next check. Old workers continue serving established tunnels.
watch_certificate() {
    while sleep "$interval"; do
        expected=$(leaf </etc/worker-tls/tls.crt) || continue
        actual=$(served_leaf) || continue
        if [ -z "$actual" ] || [ -z "$expected" ]; then
            echo "Worker TLS certificate comparison failed" >&2
        elif [ "$actual" != "$expected" ]; then
            nginx -t -q -c "$config" && nginx -c "$config" -s reload || echo "Worker TLS reload failed" >&2
        fi
    done
}

watch_certificate &
exec nginx -c "$config" -g 'daemon off;'
