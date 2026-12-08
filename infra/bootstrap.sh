#!/usr/bin/env bash
# One-time setup for infra/ (README.md): what OpenTofu needs before it can run.
#
#   1. An R2 bucket for OpenTofu's state                      (made here, with wrangler)
#   2. The `infra` GitHub environment: main only, no bypass   (made here, with gh)
#   3. Three credentials, which you make in the dashboards and paste in here. They go straight to
#      the environment's secrets (and, if you like, infra/.env for running OpenTofu yourself).
#   4. A first plan, which should only import what exists.
#
# For one environment, envs/<name>.tfvars: production unless INFRA_ENV says otherwise.
# Safe to run again: it skips what's done and asks before replacing a secret.
# Needs: gh logged in as a repository admin, `npx wrangler login`, and tofu (the dev container).
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
cd "$HERE/.."
ENV_NAME=${INFRA_ENV:-production}
VARS="infra/envs/$ENV_NAME.tfvars"
[ -f "$VARS" ] || { echo "No $VARS: copy envs/production.tfvars and change the names."; exit 1; }
tfvar() { sed -n "s/^$1 *= *\"\(.*\)\"/\1/p" "$VARS"; }
REPO="$(tfvar github_owner)/$(tfvar github_repo)"
BUCKET=$(tfvar state_bucket)
CREDS=infra/.env; [ "$ENV_NAME" = production ] || CREDS="infra/.env.$ENV_NAME"
echo "Environment: $ENV_NAME (repository $REPO, state bucket $BUCKET)"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ask_secret() { # name, prompt
  local value
  if gh secret list -e infra -R "$REPO" --json name -q '.[].name' | grep -qx "$1"; then
    read -r -p "$1 is already set. Replace it? [y/N] " yn
    [[ $yn == [yY]* ]] || return 0
  fi
  read -r -s -p "$2: " value && echo
  [ -n "$value" ] || { echo "Nothing entered; skipped $1."; return 0; }
  printf '%s' "$value" | gh secret set "$1" -e infra -R "$REPO"
  LOCAL["$1"]=$value
}
declare -A LOCAL=()

say "Checking tools"
command -v tofu >/dev/null || { echo "tofu isn't installed (rebuild the dev container)."; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Run: gh auth login"; exit 1; }
[ "$(gh api "repos/$REPO" -q .permissions.admin)" = true ] || { echo "You need to be an admin of $REPO."; exit 1; }
npx wrangler whoami >/dev/null 2>&1 || { echo "Run: npx wrangler login"; exit 1; }
gh variable get CLOUDFLARE_ACCOUNT_ID -R "$REPO" >/dev/null || { echo "Set the repository variable CLOUDFLARE_ACCOUNT_ID first (worker/README.md)."; exit 1; }

say "1. The state bucket ($BUCKET)"
if out=$(npx wrangler r2 bucket create "$BUCKET" 2>&1); then echo "Created."
elif grep -qi 'already exists' <<<"$out"; then echo "Already there."
else echo "$out"; exit 1; fi

say "2. The infra environment"
gh api -X PUT "repos/$REPO/environments/infra" --input - >/dev/null <<'JSON'
{ "can_admins_bypass": false, "deployment_branch_policy": { "protected_branches": false, "custom_branch_policies": true } }
JSON
if ! gh api "repos/$REPO/environments/infra/deployment-branch-policies" -q '.branch_policies[].name' | grep -qx main; then
  gh api -X POST "repos/$REPO/environments/infra/deployment-branch-policies" -f name=main -f type=branch >/dev/null
fi
echo "Ready: only jobs on main can use it, and admins can't bypass that."
policy=$(gh api "repos/$REPO/environments/infra/deployment-branch-policies" -q '.branch_policies[] | select(.name == "main") | .id')
if ! grep -q "\"infra\" *= *$policy" "$VARS"; then
  echo "Add this to adopt.deployment_policy_ids in $VARS so OpenTofu adopts it:  \"infra\" = $policy"
fi

say "3a. A Cloudflare API token for OpenTofu"
cat <<EOF
Dashboard → My Profile → API Tokens → Create Token → Custom token. Name it "Unearthed infra".
  Account (your account):  AI Gateway: Edit · Workers R2 Storage: Edit
  Zone (unearthed.org.uk): Zone: Read · Zone Settings: Edit · DNS: Edit
                           Transform Rules: Edit · Cache Rules: Edit
                           Single Redirect: Edit
If a plan later says a permission is missing, add it to the token; nothing else changes.
EOF
ask_secret CLOUDFLARE_API_TOKEN "Paste the token"

say "3b. An R2 key for the state bucket only"
cat <<EOF
Dashboard → R2 → Manage API tokens → Create Account API token. Name it "Unearthed infra state".
  Permissions: Object Read & Write · Specify bucket: $BUCKET only.
It shows an Access Key ID and a Secret Access Key.
EOF
ask_secret STATE_ACCESS_KEY_ID "Paste the Access Key ID"
ask_secret STATE_SECRET_ACCESS_KEY "Paste the Secret Access Key"

say "3c. A GitHub App for OpenTofu"
cat <<EOF
github.com/organizations/${REPO%%/*}/settings/apps/new. Name it "Unearthed infra".
  Homepage: https://github.com/$REPO · Webhook: untick Active.
  Repository permissions: Administration, Pages, Variables, Issues: Read and write.
  Organization permissions: Members: Read and write (for teams). Nothing else.
  Where can it be installed: Only on this account. Create it, then:
  - note the Client ID; "Generate a private key" (a .pem file downloads)
  - Install App → only the "${REPO#*/}" repository.
EOF
read -r -p "The App's Client ID: " client_id
[ -n "$client_id" ] && gh variable set INFRA_APP_CLIENT_ID -e infra -R "$REPO" --body "$client_id"
read -r -p "Path to the downloaded .pem (it's deleted afterwards): " pem
if [ -n "$pem" ]; then
  pem=${pem/#\~/$HOME}
  gh secret set INFRA_APP_PRIVATE_KEY -e infra -R "$REPO" <"$pem" && rm -f -- "$pem" && echo "Stored, and the file removed."
fi

if [ ${#LOCAL[@]} -gt 0 ]; then
  read -r -p "Also keep the Cloudflare credentials in $CREDS (git-ignored) to run OpenTofu yourself? [y/N] " yn
  if [[ $yn == [yY]* ]]; then
    umask 077
    for k in "${!LOCAL[@]}"; do
      grep -v "^$k=" "$CREDS" 2>/dev/null >"$CREDS.tmp" || true
      printf '%s=%q\n' "$k" "${LOCAL[$k]}" >>"$CREDS.tmp"
      mv "$CREDS.tmp" "$CREDS"
    done
    echo "Saved to $CREDS."
  fi
fi

say "4. A first plan"
if [ -f "$CREDS" ]; then
  export INFRA_ENV=$ENV_NAME
  bash infra/tofu.sh init -input=false && bash infra/tofu.sh plan
  echo "It should only import (\"N to import, 0 to add, 0 to destroy\"). Merging infra/ applies it."
else
  echo "Skipped (no $CREDS). Run Actions → Infrastructure → Run workflow, or merge a change to infra/."
fi
