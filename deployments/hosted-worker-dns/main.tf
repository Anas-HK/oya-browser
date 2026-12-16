# Hosted Oya only. The isolated callback and optional CDP records never manage the public site or server activation.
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
  non_public = jsondecode(file("${path.module}/networks.json")).non_public
}

variable "direct" {
  description = "Use DNS-only routing to the independently verified worker load balancer."
  type        = bool
  default     = false
  nullable    = false
}

# Both addresses must be canonical public IPv4 so an alternate encoding cannot bypass the comparison.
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

variable "worker_ipv4" {
  description = "Reserved IPv4 assigned to the isolated worker-direct Service. Never use the shared load balancer."
  type        = string
  default     = ""
  nullable    = false
  sensitive   = true

  validation {
    condition = !var.enabled || (!var.direct && !var.cdp_enabled) || (var.worker_ipv4 != var.ingress_ipv4 && try(
      cidrhost("${var.worker_ipv4}/32", 0) == var.worker_ipv4 &&
      can(cidrnetmask("${var.worker_ipv4}/32")) &&
      alltrue([for network in local.non_public :
        cidrhost(format("%s/%s", var.worker_ipv4, split("/", network)[1]), 0) != split("/", network)[0]
      ]),
      false
    ))
    error_message = "Direct mode requires a verified public worker IPv4 address distinct from the shared ingress."
  }
}

resource "cloudflare_dns_record" "worker" {
  count = var.enabled ? 1 : 0

  zone_id = var.zone_id
  name    = "worker.oyabrowser.com"
  type    = "A"
  content = var.direct ? var.worker_ipv4 : var.ingress_ipv4
  # Shared ingress requires Cloudflare proxying. Direct DNS requires an isolated worker origin.
  proxied = !var.direct
  ttl     = 1

  # Disabling a launch override must never take an existing worker's reconnect route offline.
  lifecycle {
    prevent_destroy = true
  }
}
