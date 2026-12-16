# Hosted Oya only. This root owns a single proxied callback record, never the public site or the worker switch.
terraform {
  required_version = ">= 1.12.0, < 2.0.0"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "= 5.30.0"
    }
  }

  # Supply the protected state bucket at init. No credentials belong in backend arguments.
  backend "gcs" {
    prefix = "oya/hosted-worker-dns"
  }
}

variable "enabled" {
  description = "Manage the hosted worker DNS record after verifying the shared ingress address."
  type        = bool
  default     = false
  nullable    = false
}

variable "zone_id" {
  description = "Cloudflare zone ID for oyabrowser.com."
  type        = string
  default     = ""
  nullable    = false

  validation {
    condition     = !var.enabled || can(regex("^[0-9a-fA-F]{32}$", var.zone_id))
    error_message = "Supply the 32-character Cloudflare zone ID for oyabrowser.com."
  }
}

locals {
  # Reject private, documentation, multicast and reserved ranges even when syntactically valid.
  non_public = [
    "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16",
    "172.16.0.0/12", "192.0.0.0/24", "192.0.2.0/24", "192.88.99.0/24", "192.168.0.0/16",
    "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4"
  ]
}

variable "ingress_ipv4" {
  description = "Verified public IPv4 of the hosted ingress controller. Keep the shared origin out of logs."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true

  validation {
    condition = !var.enabled || try(
      cidrhost("${var.ingress_ipv4}/32", 0) == var.ingress_ipv4 &&
      can(cidrnetmask("${var.ingress_ipv4}/32")) &&
      alltrue([for network in local.non_public :
        cidrhost(format("%s/%s", var.ingress_ipv4, split("/", network)[1]), 0) != split("/", network)[0]
      ]),
      false
    )
    error_message = "Supply the verified public IPv4 address of the hosted ingress controller."
  }
}

resource "cloudflare_dns_record" "worker" {
  count = var.enabled ? 1 : 0

  zone_id = var.zone_id
  name    = "worker.oyabrowser.com"
  type    = "A"
  content = var.ingress_ipv4
  # Shared ingress requires Cloudflare proxying. Direct DNS requires an isolated worker origin.
  proxied = true
  ttl     = 1

  # Disabling a launch override must never take an existing worker's reconnect route offline.
  lifecycle {
    prevent_destroy = true
  }
}
