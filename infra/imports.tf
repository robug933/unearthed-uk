# Adopting what existed before OpenTofu managed it, when var.adopt.enabled (envs/*.tfvars). An
# import is a no-op once the resource is in the state, so these stay; a new environment skips them.

locals {
  adopt = var.adopt.enabled ? toset(["adopt"]) : toset([])
}

# --- GitHub -------------------------------------------------------------------------------------

import {
  for_each = local.adopt
  to       = github_repository.site
  id       = var.github_repo
}

import {
  for_each = local.adopt
  to       = github_repository_pages.site
  id       = var.github_repo
}

import {
  for_each = local.adopt
  to       = github_repository_vulnerability_alerts.site
  id       = var.github_repo
}

import {
  for_each = local.adopt
  to       = github_repository_dependabot_security_updates.site
  id       = var.github_repo
}

import {
  for_each = var.adopt.main_ruleset_id != null ? local.adopt : toset([])
  to       = github_repository_ruleset.main
  id       = "${var.github_repo}:${var.adopt.main_ruleset_id}"
}

import {
  for_each = var.adopt.submission_branches_ruleset_id != null ? local.adopt : toset([])
  to       = github_repository_ruleset.submission_branches
  id       = "${var.github_repo}:${var.adopt.submission_branches_ruleset_id}"
}

# Environments that exist (the bootstrap makes infra), and their branch policies: the ones listed in
# adopt.deployment_policy_ids. Any other environment is created.
import {
  for_each = var.adopt.enabled ? toset(keys(var.adopt.deployment_policy_ids)) : toset([])
  to       = github_repository_environment.secrets[each.key]
  id       = "${var.github_repo}:${each.key}"
}

import {
  for_each = var.adopt.enabled ? var.adopt.deployment_policy_ids : {}
  to       = github_repository_environment_deployment_policy.secrets_main[each.key]
  id       = "${var.github_repo}:${each.key}:${each.value}"
}

import {
  for_each = var.adopt.enabled ? toset(var.adopt.actions_variables) : toset([])
  to       = github_actions_variable.repo[each.key]
  id       = "${var.github_repo}:${each.key}"
}

import {
  for_each = local.adopt
  to       = github_issue_label.submission
  id       = "${var.github_repo}:submission"
}

# --- Cloudflare ---------------------------------------------------------------------------------

data "cloudflare_dns_records" "zone" {
  zone_id   = local.zone_id
  max_items = 1000
}

data "cloudflare_rulesets" "zone" {
  zone_id = local.zone_id
}

locals {
  zone_rulesets = { for r in data.cloudflare_rulesets.zone.rulesets : r.phase => r.id if r.kind == "zone" }
}

import {
  for_each = var.adopt.enabled ? {
    for r in data.cloudflare_dns_records.zone.result : "${r.type} ${r.name == var.zone_name ? "@" : trimsuffix(r.name, ".${var.zone_name}")} ${r.content}" => r.id
    if contains(keys(local.dns_records), "${r.type} ${r.name == var.zone_name ? "@" : trimsuffix(r.name, ".${var.zone_name}")} ${r.content}")
  } : {}
  to = cloudflare_dns_record.site[each.key]
  id = "${local.zone_id}/${each.value}"
}

# The DMARC record Cloudflare made, found by name: its content is what changes.
import {
  for_each = var.adopt.enabled && var.dmarc != null ? {
    for r in data.cloudflare_dns_records.zone.result : r.id => r.id if r.type == "TXT" && r.name == "_dmarc.${var.zone_name}"
  } : {}
  to = cloudflare_dns_record.dmarc[0]
  id = "${local.zone_id}/${each.value}"
}

import {
  for_each = local.adopt
  to       = cloudflare_zone_setting.ssl
  id       = "${local.zone_id}/ssl"
}

import {
  for_each = local.adopt
  to       = cloudflare_zone_setting.always_use_https
  id       = "${local.zone_id}/always_use_https"
}

import {
  for_each = var.adopt.enabled ? { for p, id in local.zone_rulesets : p => id if p == "http_response_headers_transform" } : {}
  to       = cloudflare_ruleset.response_headers
  id       = "zones/${local.zone_id}/${each.value}"
}

import {
  for_each = var.adopt.enabled ? { for p, id in local.zone_rulesets : p => id if p == "http_request_cache_settings" } : {}
  to       = cloudflare_ruleset.cache
  id       = "zones/${local.zone_id}/${each.value}"
}

import {
  for_each = var.adopt.enabled ? { for p, id in local.zone_rulesets : p => id if p == "http_request_dynamic_redirect" } : {}
  to       = cloudflare_ruleset.redirects
  id       = "zones/${local.zone_id}/${each.value}"
}

import {
  for_each = local.adopt
  to       = cloudflare_r2_custom_domain.photos
  id       = "${var.cloudflare_account_id}/${var.public_photos_bucket}/${local.photos_host}"
}

import {
  for_each = local.adopt
  to       = cloudflare_ai_gateway.ai
  id       = "${var.cloudflare_account_id}/${var.ai_gateway.id}"
}

# The sending subdomain was set up in the dashboard; its ID comes from the zone's list.
data "cloudflare_email_sending_subdomains" "zone" {
  zone_id = local.zone_id
}

import {
  for_each = var.adopt.enabled ? {
    for s in data.cloudflare_email_sending_subdomains.zone.result : s.name => s.id
    if s.name == "${var.email_sending_subdomain}.${var.zone_name}"
  } : {}
  to = cloudflare_email_sending_subdomain.noreply
  id = "${local.zone_id}/${each.value}"
}

# Email Routing as set up in the dashboard: the destination address (found by matching the secret,
# so its value never appears in a plan), any existing contact@ rule, and the zone's catch-all.
data "cloudflare_email_routing_addresses" "account" {
  account_id = var.cloudflare_account_id
}

data "cloudflare_email_routing_rules" "zone" {
  zone_id = local.zone_id
}

import {
  # nonsensitive: the map holds only the address's ID, under a fixed key.
  for_each = var.adopt.enabled ? nonsensitive({
    for a in data.cloudflare_email_routing_addresses.account.result : "contact" => a.id
    if lower(a.email) == lower(var.contact_forward_to)
  }) : {}
  to = cloudflare_email_routing_address.contact
  id = "${var.cloudflare_account_id}/${each.value}"
}

import {
  for_each = var.adopt.enabled ? {
    for r in data.cloudflare_email_routing_rules.zone.result : "contact" => r.id...
    if length([for m in r.matchers : m if m.type == "literal" && lower(m.value) == "${var.contact_address}@${var.zone_name}"]) > 0
  } : {}
  to = cloudflare_email_routing_rule.contact
  id = "${local.zone_id}/${each.value[0]}"
}

import {
  for_each = local.adopt
  to       = cloudflare_email_routing_catch_all.zone
  id       = local.zone_id
}
