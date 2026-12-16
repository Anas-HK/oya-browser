# Exercise both modes at the same resource address without contacting Cloudflare.
mock_provider "cloudflare" {}
variables {
  enabled      = true
  zone_id      = "0123456789abcdef0123456789abcdef"
  ingress_ipv4 = "34.99.1.42"
  worker_ipv4  = "34.99.1.43"
  direct       = true
}

run "direct_does_not_enable_dns" {
  command = plan
  variables { enabled = false }
  assert {
    condition     = length(cloudflare_dns_record.worker) == 0
    error_message = "Direct mode cannot turn on DNS management."
  }
}

run "only_dedicated_address_is_direct" {
  command = plan
  assert {
    condition = length(cloudflare_dns_record.worker) == 1 && alltrue([
      for r in cloudflare_dns_record.worker :
      r.name == "worker.oyabrowser.com" && r.zone_id == var.zone_id && r.type == "A" &&
      r.content == var.worker_ipv4 && !r.proxied && r.ttl == 1
    ])
    error_message = "Direct mode may only publish the dedicated worker address."
  }
}

run "restore_shared_proxied" {
  command = plan
  variables { direct = false }
  assert {
    condition     = cloudflare_dns_record.worker[0].content == var.ingress_ipv4 && cloudflare_dns_record.worker[0].proxied
    error_message = "Rollback must restore the shared, proxied record even if the worker address is still set."
  }
}

run "reject_shared_origin" {
  command = plan
  variables { worker_ipv4 = "34.99.1.42" }
  expect_failures = [var.worker_ipv4]
}

run "require_shared_reference" {
  command = plan
  variables { ingress_ipv4 = "" }
  expect_failures = [var.ingress_ipv4]
}

run "require_dedicated_origin" {
  command = plan
  variables { worker_ipv4 = "" }
  expect_failures = [var.worker_ipv4]
}

run "reject_noncanonical_duplicate" {
  command = plan
  variables { worker_ipv4 = "034.099.001.042" }
  expect_failures = [var.worker_ipv4]
}

run "reject_private_origin" {
  command = plan
  variables { worker_ipv4 = "192.168.1.1" }
  expect_failures = [var.worker_ipv4]
}

run "reject_reserved_origin" {
  command = plan
  variables { worker_ipv4 = "203.0.113.1" }
  expect_failures = [var.worker_ipv4]
}
