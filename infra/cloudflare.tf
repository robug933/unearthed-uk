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

# The site's own records (envs/*.tfvars). Others in the zone are made by the services that own
# them: Email Routing (MX, SPF, DKIM), the Worker (api.) and R2 (photos.). The DMARC record was
# made by Cloudflare too, and is adopted below so its policy is set here.
locals {
  dns_records = { for r in var.dns_records : "${r.type} ${r.name} ${r.content}" => r }
}

resource "cloudflare_dns_record" "site" {
  for_each = local.dns_records

  zone_id = local.zone_id
  type    = each.value.type
  name    = each.value.name == "@" ? var.zone_name : "${each.value.name}.${var.zone_name}"
  content = each.value.content
  proxied = each.value.proxied
  ttl     = each.value.ttl
  comment = each.value.comment
}

resource "cloudflare_dns_record" "dmarc" {
  count = var.dmarc == null ? 0 : 1

  zone_id = local.zone_id
  type    = "TXT"
  name    = "_dmarc.${var.zone_name}"
  content = "\"${var.dmarc}\""
  ttl     = 1
}

resource "cloudflare_dns_record" "caa" {
  for_each = toset(var.caa_issuers)

  zone_id = local.zone_id
  type    = "CAA"
  name    = var.zone_name
  ttl     = 1
  data = {
    flags = 0
    tag   = "issue"
    value = each.value
  }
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

# The zone's other settings that matter here, so none of them drifts.
locals {
  zone_settings = {
    min_tls_version          = "1.2" # the default allows TLS 1.0
    tls_1_3                  = "on"
    automatic_https_rewrites = "on" # stray http:// links become https://
    # Off: it rewrites email addresses with an injected script, which a strict
    # Content-Security-Policy would block, and our only address is public anyway.
    email_obfuscation = "off"
    rocket_loader     = "off"    # it rewrites the site's scripts
    security_level    = "medium" # Cloudflare's default
    browser_check     = "on"     # Cloudflare's default; our CI requests send a user agent
  }
}

resource "cloudflare_zone_setting" "zone" {
  for_each = local.zone_settings

  zone_id    = local.zone_id
  setting_id = each.key
  value      = each.value
}

# Bot Fight Mode off. It challenged GitHub's runners (Microsoft's network) when the site build
# read photos.<domain>/sizes.json, so every photo was built from its preview, and it can't be
# skipped for any traffic on this plan. What it guarded is covered elsewhere: the site is static
# and cached, and the API has its own limits (worker/src/capacity.ts). The zone's other bot
# settings (managed robots.txt, AI crawlers) are left as they are.
resource "cloudflare_bot_management" "zone" {
  zone_id    = local.zone_id
  fight_mode = false
}

# DNSSEC: signed DNS, so the domain's answers can't be forged. The domain is registered with
# Cloudflare, which adds the DS record at the registry by itself.
resource "cloudflare_zone_dnssec" "zone" {
  zone_id = local.zone_id
  status  = "active"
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
    description = "Cache Site HTML"
    expression  = "(http.host eq \"${var.zone_name}\")"
    action      = "set_cache_settings"
    enabled     = true
    action_parameters = {
      cache = true
      # Long, because each deploy purges the cache (deploy.yml, purge-cache).
      edge_ttl = {
        mode    = "override_origin"
        default = var.site_edge_cache_seconds
      }
      browser_ttl = {
        mode = "respect_origin"
      }
    }
  }]
}

# www.<domain> → <domain>, keeping the path.
resource "cloudflare_ruleset" "redirects" {
  zone_id = local.zone_id
  name    = "default"
  kind    = "zone"
  phase   = "http_request_dynamic_redirect"

  rules = [{
    description = "Redirect from WWW to root [Template]"
    expression  = "(http.request.full_uri wildcard r\"https://www.*\")"
    action      = "redirect"
    enabled     = true
    action_parameters = {
      from_value = {
        status_code           = 301
        preserve_query_string = false
        target_url = {
          # $${1} is Cloudflare's ${1} (the rest of the URL), not an OpenTofu template.
          expression = "wildcard_replace(http.request.full_uri, r\"https://www.*\", r\"https://$${1}\")"
        }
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
  min_tls     = "1.2"
}

# --- AI Gateway: caching and a spending limit in front of Workers AI ----------------------------

resource "cloudflare_ai_gateway" "ai" {
  account_id = var.cloudflare_account_id
  id         = var.ai_gateway.id

  # Answers are kept, so the same listing title isn't sent twice; titles aren't logged.
  cache_ttl                  = var.ai_gateway.cache_seconds
  cache_invalidate_on_update = true
  collect_logs               = false

  rate_limiting_limit     = var.ai_gateway.requests_per_hour
  rate_limiting_interval  = 3600
  rate_limiting_technique = "sliding"

  # Only the Worker (through its binding, already authenticated) can use the gateway.
  authentication = true

  # The daily budget is a gateway policy, which the provider can't manage yet (its spend_limits are
  # the older setting the dashboard calls deprecated). The Infrastructure workflow checks that the
  # policy exists and matches var.ai_gateway.daily_budget_dollars.
}

# --- Email: sending from noreply. ----------------------------------------------------------------

# The Worker's emails (worker/src/email.ts) come from this subdomain. Email Service makes and
# keeps its own DNS records (the cf-bounce. return path, DKIM and a p=reject DMARC policy), like
# Email Routing's, so they aren't listed here. A suppressed address (it bounced or complained) is
# dropped from a send rather than failing it.
resource "cloudflare_email_sending_subdomain" "noreply" {
  zone_id                    = local.zone_id
  name                       = "${var.email_sending_subdomain}.${var.zone_name}"
  drop_suppressed_recipients = true
  preview_enabled            = false
}

# --- Email: receiving at contact@ only -------------------------------------------------------------

# Mail to contact@ goes to the Worker (worker/src/contact.ts), which forwards it to a maintainer
# and replies once a week per sender: anything about a product, listing, seller or report goes
# through the public GitHub forms. Email Routing itself (its MX, SPF and DKIM records) was switched
# on in the dashboard and keeps its own records.
resource "cloudflare_email_routing_address" "contact" {
  account_id = var.cloudflare_account_id
  email      = var.contact_forward_to
}

resource "cloudflare_email_routing_rule" "contact" {
  zone_id  = local.zone_id
  name     = "${var.contact_address}@: the Worker forwards it and replies"
  enabled  = true
  priority = 0
  matchers = [{
    type  = "literal"
    field = "to"
    value = "${var.contact_address}@${var.zone_name}"
  }]
  actions = [{
    type  = "worker"
    value = [var.worker_name]
  }]
}

# No catch-all: mail to any other address bounces, so nobody thinks a guessed address reaches us.
resource "cloudflare_email_routing_catch_all" "zone" {
  zone_id  = local.zone_id
  name     = "Everything else bounces"
  enabled  = false
  matchers = [{ type = "all" }]
  actions  = [{ type = "drop" }]
}
