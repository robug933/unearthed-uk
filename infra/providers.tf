# Cloudflare: CLOUDFLARE_API_TOKEN from the environment (the infra token, README.md).
provider "cloudflare" {}

# GitHub: GITHUB_TOKEN from the environment (the infra App's token in Actions; `gh auth token` locally).
provider "github" {
  owner = var.github_owner
}
