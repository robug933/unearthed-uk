# Production: unearthed.org.uk and github.com/unearthed-report/uk.
# Another environment is a copy of this file with its own names (and its own state_key).

state_bucket = "unearthed-tofu-state"
state_key    = "production/infra.tfstate"

github_owner = "unearthed-report"
github_repo  = "uk"

zone_name            = "unearthed.org.uk"
photos_subdomain     = "photos"
public_photos_bucket = "unearthed-public-photos"

submission_app = {
  id        = 6104531
  client_id = "Iv23lizaWuzCMdjFLrID"
}

required_checks = ["Validate data", "Test and build", "Pull request scope"]

merge_queue = {
  merge_method                      = "MERGE"
  grouping_strategy                 = "ALLGREEN"
  max_entries_to_build              = 5
  max_entries_to_merge              = 5
  min_entries_to_merge              = 1
  min_entries_to_merge_wait_minutes = 1
  check_response_timeout_minutes    = 60
}

secret_environments = ["submission-worker", "infra"]

security_headers = {
  "Strict-Transport-Security" = "max-age=31536000"
  "X-Content-Type-Options"    = "nosniff"
  "Referrer-Policy"           = "strict-origin-when-cross-origin"
  "X-Frame-Options"           = "DENY"
  # Scripts aren't restricted: Cloudflare's bot detection adds an inline script that changes on
  # every request, which a hash-based policy would block.
  "Content-Security-Policy" = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'"
  "Permissions-Policy"      = "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
}

site_edge_cache_seconds = 600

ai_gateway = {
  id                   = "unearthed"
  cache_seconds        = 86400
  requests_per_hour    = 600
  daily_budget_dollars = 1
}

# Everything here existed before OpenTofu; these are imported once (imports.tf).
adopt = {
  enabled                        = true
  main_ruleset_id                = 28975683
  submission_branches_ruleset_id = 28975684
  deployment_policy_ids = {
    "submission-worker" = 69956188
    # "infra" is added after the bootstrap makes the environment
  }
}
