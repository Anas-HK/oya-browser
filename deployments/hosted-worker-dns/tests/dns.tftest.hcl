# No network or credentials. Provider calls are mocked and every run is a plan.
mock_provider "cloudflare" {}

run "default_has_no_record" {
  command = plan
  assert {
    condition     = length(cloudflare_dns_record.worker) == 0
    error_message = "A default install must leave hosted DNS alone."
  }
}

run "only_the_protected_worker" {
  command = plan
  variables {
    enabled      = true
    zone_id      = "0123456789abcdef0123456789abcdef"
    ingress_ipv4 = "34.99.1.42"
  }
  assert {
    condition = length(cloudflare_dns_record.worker) == 1 && alltrue([
      for record in cloudflare_dns_record.worker :
      record.name == "worker.oyabrowser.com" && record.zone_id == var.zone_id &&
      record.type == "A" && record.content == var.ingress_ipv4 && record.proxied && record.ttl == 1
    ])
    error_message = "Only the proxied worker record with automatic TTL is permitted."
  }
}

run "enable_requires_both_inputs" {
  command = plan
  variables {
    enabled = true
  }
  expect_failures = [var.zone_id, var.ingress_ipv4]
}

run "invalid_zone_and_hostname" {
  command = plan
  variables {
    enabled      = true
    zone_id      = "oyabrowser.com"
    ingress_ipv4 = "worker.oyabrowser.com"
  }
  expect_failures = [var.zone_id, var.ingress_ipv4]
}

run "private_origin" {
  command = plan
  variables {
    enabled      = true
    zone_id      = "0123456789abcdef0123456789abcdef"
    ingress_ipv4 = "10.20.30.40"
  }
  expect_failures = [var.ingress_ipv4]
}

run "ipv6_is_not_an_a_record" {
  command = plan
  variables {
    enabled      = true
    zone_id      = "0123456789abcdef0123456789abcdef"
    ingress_ipv4 = "2001:db8::1"
  }
  expect_failures = [var.ingress_ipv4]
}

run "documentation_address" {
  command = plan
  variables {
    enabled      = true
    zone_id      = "0123456789abcdef0123456789abcdef"
    ingress_ipv4 = "203.0.113.10"
  }
  expect_failures = [var.ingress_ipv4]
}
