terraform {
  required_version = ">= 1.10"

  required_providers {
    cloudflare = {
      source  = "cloudflare/cloudflare"
      version = "~> 5.30"
    }
    github = {
      source  = "integrations/github"
      version = "~> 6.13"
    }
  }

  # State lives in a private R2 bucket made by the bootstrap (README.md), one file per environment
  # (envs/*.tfvars). The endpoint and keys come from the environment: AWS_ENDPOINT_URL_S3,
  # AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY.
  backend "s3" {
    bucket = var.state_bucket
    key    = var.state_key
    region = "auto"

    use_lockfile                = true
    use_path_style              = true
    skip_credentials_validation = true
    skip_region_validation      = true
    skip_requesting_account_id  = true
    skip_metadata_api_check     = true
    skip_s3_checksum            = true
  }
}
