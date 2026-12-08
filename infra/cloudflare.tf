# Cloudflare around the Worker: the site's DNS and zone settings, its response headers and cache
# rule, the photos domain and the AI Gateway.
#
# Not managed here: the Worker and what it binds to (its KV namespaces, R2 buckets, queues, rate
# limiters, the api. domain), which `wrangler deploy` makes from worker/wrangler.jsonc; and the
# bucket holding this configuration's own state, which the bootstrap makes (README.md).

data "cloudflare_zone" "site" {
  filter = {
    name = var.zone_name
  }
}

locals {
  zone_id = data.cloudflare_zone.site.zone_id
}

# --- The site: GitHub Pages behind Cloudflare ---------------------------------------------------

resource "cloudflare_dns_record" "site" {
  zone_id = local.zone_id
  name    = var.zone_name
  type    = "CNAME"
  content = "${var.github_owner}.github.io"
  proxied = true
  ttl     = 1
}

# "Full", not "Full (strict)": behind the proxy GitHub serves its *.github.io certificate, which
# strict mode rejects (error 526). Visitors still get Cloudflare's certificate, HTTPS only.
resource "cloudflare_zone_setting" "ssl" {
  zone_id    = local.zone_id
  setting_id = "ssl"
  value      = "full"
}

resource "cloudflare_zone_setting" "always_use_https" {
  zone_id    = local.zone_id
  setting_id = "always_use_https"
  value      = "on"
}

resource "cloudflare_ruleset" "response_headers" {
  zone_id = local.zone_id
  name    = "default"
  kind    = "zone"
  phase   = "http_response_headers_transform"

  rules = [{
    description = "Site security headers"
    expression  = "(http.host in {\"${var.zone_name}\" \"${local.photos_host}\"})"
    action      = "rewrite"
    enabled     = true
    action_parameters = {
      headers = { for name, value in var.security_headers : name => {
        operation = "set"
        value     = value
      } }
    }
  }]
}

resource "cloudflare_ruleset" "cache" {
  zone_id = local.zone_id
  name    = "default"
  kind    = "zone"
  phase   = "http_request_cache_settings"

  rules = [{
    description = "Cache the site"
    expression  = "(http.host eq \"${var.zone_name}\")"
    action      = "set_cache_settings"
    enabled     = true
    action_parameters = {
      cache = true
      edge_ttl = {
        mode    = "override_origin"
        default = var.site_edge_cache_seconds
      }
    }
  }]
}

# --- Photos: the public R2 bucket on its own domain ---------------------------------------------

resource "cloudflare_r2_custom_domain" "photos" {
  account_id  = var.cloudflare_account_id
  bucket_name = var.public_photos_bucket
  domain      = local.photos_host
  zone_id     = local.zone_id
  enabled     = true
}

# --- AI Gateway: caching and a spending limit in front of Workers AI ----------------------------

resource "cloudflare_ai_gateway" "ai" {
  account_id = var.cloudflare_account_id
  id         = var.ai_gateway.id

  # Answers are kept, so the same listing title isn't sent twice; titles aren't logged.
  cache_ttl                  = var.ai_gateway.cache_seconds
  cache_invalidate_on_update = false
  collect_logs               = false

  rate_limiting_limit    = var.ai_gateway.requests_per_hour
  rate_limiting_interval = 3600

  # Only the Worker (through its binding, already authenticated) can use the gateway.
  authentication = true

  # Past the budget, calls fail and the site carries on without suggestions.
  spend_limits = {
    enabled = true
    rules = [{
      limit_type = "cost"
      limit      = var.ai_gateway.daily_budget_dollars
      window     = 86400
    }]
  }
}
