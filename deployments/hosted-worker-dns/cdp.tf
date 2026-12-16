# Separate opt-in for the CDP listener. Rollback changes the ticket issuer and retains this record.
variable "cdp_enabled" {
  description = "Stage the dedicated CDP hostname after checking its TLS listener on the worker load balancer."
  type        = bool
  default     = false
  nullable    = false

  validation {
    condition     = !var.cdp_enabled || var.enabled
    error_message = "CDP requires the managed hosted zone and an isolated address."
  }
}

resource "cloudflare_dns_record" "cdp" {
  count = var.cdp_enabled ? 1 : 0

  zone_id = var.zone_id
  name    = "cdp.oyabrowser.com"
  type    = "A"
  content = var.worker_ipv4
  proxied = false
  ttl     = 1

  lifecycle {
    prevent_destroy = true
  }
}
