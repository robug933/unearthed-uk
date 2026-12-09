# Credentials

Every secret, token and setting Unearthed runs on: where it lives, what uses it, and how to replace
it. No values here, ever.

**Where secrets go:** only in the GitHub environments below, never as repository secrets. Each
environment holds what its jobs need and no more, so a job that runs npm packages next to one token
can't reach the others.
- Repository secrets reach any workflow on any branch.
- Environment secrets reach only jobs that name the environment and run on `main`, and admins can't bypass that ([infra/github.tf](../infra/github.tf)).
- `/verify` calls slim.yml with `secrets: inherit`, which a called workflow needs to see its environments' secrets at all. That's safe only while there are no repository or organisation secrets: one added later would reach every job of slim.yml, including the one that reads the pull request's images.

## `submission-worker` environment

Used by the deploy workflow's `worker` job, and by verify (the App key only). The Worker gets its copies when it deploys.

| Secret | What it is | Rotate |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | Cloudflare token "Unearthed deploy". The **Edit Cloudflare Workers** template, plus Account: Workers R2 Storage Edit, Queues Edit, Workers AI Read; Zone `unearthed.org.uk` only (not All zones): DNS Edit ([worker/README.md](../worker/README.md), steps 1 and 9). No Cache Purge: that's the `cache-purge` token | make a new token, set it, run Deploy, delete the old one |
| `SUBMIT_APP_PRIVATE_KEY` | the submission App's private key (the whole `.pem`) | [submission App](apps/submission-app.md#looking-after-it) |
| `SIGNIN_CLIENT_SECRET` | the [sign-in app](apps/signin-app.md)'s client secret ("Sign in with GitHub") | [sign-in app](apps/signin-app.md#looking-after-it) |
| `SUBMIT_SESSION_SECRET` | signs sign-in sessions, and keys the email links (HMAC) | `openssl rand -base64 48 \| gh secret set SUBMIT_SESSION_SECRET -e submission-worker`, then Deploy. Everyone is signed out, and older unsubscribe links stop working |
| `CONTACT_FORWARD_TO` | the inbox that mail to contact@ is forwarded to | set the new address here **and** in `infra`, then Deploy and merge any `infra/` change |
| `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET` | optional eBay Browse API keys (read-only, public listings) | new keyset at developer.ebay.com, set both, Deploy |

## `photo-storage` environment

Used by the photos workflow (moving full-size photos to R2, proposing the previews, then making the site's sizes) and remove-photo's `remove` job (R2 only).

| Secret | What it is | Rotate |
|---|---|---|
| `CLOUDFLARE_R2_TOKEN` | Cloudflare token "Unearthed photos": Account → Workers R2 Storage: Edit, and nothing else. R2 can't be scoped below the account, so this reaches every bucket in it until Unearthed has its own account | make a new token, set it, run *Move photos to R2* by hand, delete the old one |
| `SUBMIT_APP_PRIVATE_KEY` | the same submission App key as in `submission-worker`, to open the photo-move pull requests | with the one in `submission-worker` ([submission App](apps/submission-app.md#looking-after-it)) |

## `cache-purge` environment

Used by the deploy workflow's `purge-cache` job and remove-photo's `purge` job.

| Secret | What it is | Rotate |
|---|---|---|
| `CLOUDFLARE_CACHE_TOKEN` | Cloudflare token "Unearthed cache": Zone → Zone: Read and Zone → Cache Purge, for `unearthed.org.uk` only | make a new token, set it, run Deploy, delete the old one |

## `github-pages` environment

No secrets: it deploys the site to GitHub Pages (OIDC). `main` only, with no admin bypass, like the others.

## `infra` environment

Used only by the *Infrastructure* workflow. `npm run infra:bootstrap` sets these, and also writes `infra/.env` (git-ignored) for local runs.

| Name | Kind | What it is |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | Cloudflare token "Unearthed infra" (permissions in [infra/README.md](../infra/README.md#bootstrap-once)). A different token from the deploy one |
| `STATE_ACCESS_KEY_ID`, `STATE_SECRET_ACCESS_KEY` | secret | R2 token "Unearthed infra state": Object Read & Write, the state bucket only |
| `INFRA_APP_CLIENT_ID` | variable | the [infra App](apps/infra-app.md)'s client ID |
| `INFRA_APP_PRIVATE_KEY` | secret | the infra App's private key |
| `CONTACT_FORWARD_TO` | secret | as above; the infra needs it to verify the forwarding address |
| `CLOUDFLARE_ACCOUNT_ID` | secret | the Cloudflare account ID. Not secret as such (it's also a repository variable), but set here the public logs show it masked |

Jobs here wait for a maintainer's approval (`approvers` in `infra/envs/production.tfvars`): the Infrastructure workflow's `apply` job only runs once someone has read the plan and approved it.

**Rotate:** make the new credential, run `npm run infra:bootstrap` and answer "replace", then delete the old one.

## `infra-plan` environment

Used by the *Infrastructure* workflow's `plan` job: every plan, and the weekly check that what's live matches `infra/`. The Cloudflare and state credentials can read, not change; the job itself never applies. A plan that needs to change something waits for a maintainer's approval in the `infra` environment, which holds the credentials that can.

| Name | Kind | What it is |
|---|---|---|
| `CLOUDFLARE_API_TOKEN` | secret | Cloudflare token "Unearthed infra (read)": the **Read** version of each permission the infra token has ([infra/README.md](../infra/README.md#bootstrap-once)). Account: AI Gateway Read, Workers R2 Storage Read, Email Sending Read, Email Routing Addresses Read. Zone `unearthed.org.uk`: Zone Read, Zone Settings Read, DNS Read, Bot Management Read, Transform Rules Read, Cache Rules Read, Single Redirect Read, Email Routing Rules Read |
| `STATE_ACCESS_KEY_ID`, `STATE_SECRET_ACCESS_KEY` | secret | R2 token "Unearthed infra state (read)": **Object Read only**, the state bucket only. Plans don't lock the state, so they don't need to write |
| `INFRA_APP_CLIENT_ID` | variable | the same as in `infra` |
| `INFRA_APP_PRIVATE_KEY` | secret | the same key as in `infra`. The workflow asks GitHub for a token that reads, except Administration: GitHub only shows a ruleset's bypass list to a token that can edit it. So the key here is not read-only in itself; the Cloudflare and state credentials are |
| `CONTACT_FORWARD_TO` | secret | the same as in `infra`, exactly (plans compare it, and never show it; a different address shows as a change on every plan) |
| `CLOUDFLARE_ACCOUNT_ID` | secret | the same as in `infra` |

No approval here: this environment can't change anything. `npm run infra:bootstrap` doesn't set it up; set each value with `gh secret set` / `gh variable set` as below.

**Rotate:** make the new credential, set it with `gh secret set <name> --env infra-plan --repo unearthed-report/uk`, then delete the old one.

## Repository variables (not secret)

Set by `infra/` (don't edit by hand): `CLOUDFLARE_ACCOUNT_ID`, `SUBMIT_APP_ID`, `SUBMIT_APP_CLIENT_ID`, `SUBMIT_APP_SLUG`, `PHOTOS_URL`.

Set by hand:

| Variable | Default | Purpose |
|---|---|---|
| `AI_ENABLED`, `EMAIL_ENABLED`, `MIN_ACCOUNT_DAYS`, `DAILY_LIMIT`, `HOURLY_LIMIT` | on, on, 30, 5, 200 | set by infra/ (`worker_settings`); the kill switches are in the [runbook](runbook.md) |
| `SITE_URL`, `API_URL` | `https://unearthed.org.uk`, `https://api.unearthed.org.uk` | only for another environment |
| `CONTACT_EMAIL` | contact@ | set by infra/ (`contact_email`) |
| `CLOUDFLARE_ZONE` | `unearthed.org.uk` | only for another environment |

## Not in GitHub

| What | Where | Notes |
|---|---|---|
| The Worker's own bindings (KV, R2, queues, AI, email) | [worker/wrangler.jsonc](../worker/wrangler.jsonc) | no secrets: bindings, not tokens |
| The AI Gateway | Cloudflare | reached through the `AI` binding. No token; budget in the dashboard ([infra/README.md](../infra/README.md)) |
| The review App's ID, private key and webhook secret | the Worker only (`REVIEW_APP_ID`, `REVIEW_APP_PRIVATE_KEY`, `REVIEW_WEBHOOK_SECRET`), set with `wrangler secret put` | never in GitHub, so no workflow can reach them; deploys keep them ([review App](apps/review-app.md)) |
| Your `wrangler login` | `~/.config/.wrangler` in the dev container | your own Cloudflare session, for local commands only |
| `infra/.env` | your machine, git-ignored | copies of the `infra` secrets (`CLOUDFLARE_API_TOKEN`, `STATE_ACCESS_KEY_ID`, `STATE_SECRET_ACCESS_KEY`, `CONTACT_FORWARD_TO`), for local plans (`npm run infra -- plan`) |

## Rotation schedule

Rotate even when nothing has leaked, so a copy nobody knows about stops working. Put the dates in a calendar.

| Credential | How often | Notes |
|---|---|---|
| Cloudflare tokens (deploy, photos, cache, infra, infra read) | yearly | create each with an **end date** a year ahead (Cloudflare → API Tokens → TTL), so a forgotten one expires by itself |
| R2 state tokens (read and write, read only) | yearly | also take an end date |
| Submission App private key and client secret | yearly | GitHub App keys never expire: only rotating ends them |
| Infra App private key | yearly | set the new key in both `infra` and `infra-plan` |
| Review App private key and webhook secret | yearly | `wrangler secret put` ([review App](apps/review-app.md#looking-after-it)) |
| `SUBMIT_SESSION_SECRET` | yearly, or after anyone who could read it leaves | signs everyone out once |
| eBay keys | when eBay asks, or if leaked | read-only, public data |

When someone leaves the reviewer teams or the maintainers, take them out in `infra/`. Rotate anything they could read: maintainers can read environment secrets' names but not their values, so this means anything they were sent by hand.

## If one leaks

1. **Revoke or rotate it first,** using the "Rotate" column above. Suspend the App first if it's an App key.
2. **Check what it could reach.** The permissions above are the limit.
3. **Look at the audit logs:** GitHub (organisation → Settings → Audit log) and Cloudflare (Manage Account → Audit Log).

GitHub's secret scanning and push protection are on (`infra/`), so a key committed by mistake is usually blocked or reported.
