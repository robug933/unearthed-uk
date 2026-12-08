#!/usr/bin/env bash
# Run OpenTofu on infra/ from your machine, for one environment (envs/<name>.tfvars):
#   npm run infra -- plan                      production
#   INFRA_ENV=staging npm run infra -- plan    another environment
# Credentials: Cloudflare's from infra/.env (the bootstrap can write it; infra/.env.<name> for
# another environment), GitHub's from `gh`.
set -euo pipefail
cd "$(dirname "$0")"
env_name=${INFRA_ENV:-production}
vars="envs/$env_name.tfvars"
[ -f "$vars" ] || { echo "No $vars."; exit 1; }
creds=.env; [ "$env_name" = production ] || creds=".env.$env_name"
[ -f "$creds" ] || { echo "No infra/$creds: run infra/bootstrap.sh, or see README.md."; exit 1; }
set -a; . "./$creds"; set +a
: "${CLOUDFLARE_API_TOKEN:?missing from infra/$creds}" "${STATE_ACCESS_KEY_ID:?missing from infra/$creds}" "${STATE_SECRET_ACCESS_KEY:?missing from infra/$creds}"
# Where contact@ forwards to: never in git, so it comes from the same file (CONTACT_FORWARD_TO=…).
: "${CONTACT_FORWARD_TO:?missing from infra/$creds (the address contact@ forwards to, as in the infra environment)}"
export TF_VAR_contact_forward_to=$CONTACT_FORWARD_TO

# The account: from the environment's tfvars if it sets one, else the repository variable.
account=$(sed -n 's/^cloudflare_account_id *= *"\(.*\)"/\1/p' "$vars")
export TF_VAR_cloudflare_account_id=${account:-${TF_VAR_cloudflare_account_id:-$(gh variable get CLOUDFLARE_ACCOUNT_ID -R unearthed-report/uk)}}
export CLOUDFLARE_API_TOKEN AWS_ACCESS_KEY_ID=$STATE_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY=$STATE_SECRET_ACCESS_KEY
export AWS_ENDPOINT_URL_S3="https://$TF_VAR_cloudflare_account_id.r2.cloudflarestorage.com"
GITHUB_TOKEN=$(gh auth token)
export GITHUB_TOKEN

# Each environment keeps its own providers and backend settings, and gets its variables.
export TF_DATA_DIR=".terraform/$env_name"
for cmd in init plan apply import refresh console destroy; do
  export "TF_CLI_ARGS_$cmd=-var-file=$vars"
done
# A saved plan already has its variables.
if [ "${1:-}" = apply ] && [ -n "${2:-}" ] && [ -f "${!#}" ]; then unset TF_CLI_ARGS_apply; fi
exec tofu "$@"
