# The review App (Unearthed review)

A GitHub App that does one thing: posts the required **Review rules** check, which says who must
approve a pull request before it can merge ([worker/src/review-rules.ts](../../worker/src/review-rules.ts)).

It's separate from the [submission App](submission-app.md) so that the key used for submissions,
listing checks and photo moves can't pass its own pull requests (or anyone's): the `main`
ruleset pins "Review rules" to this App, and this App's key is only in the API Worker.

| | |
|---|---|
| Name | Unearthed review (`unearthed-review`) |
| App ID | `6124693` (in [infra/envs/production.tfvars](../../infra/envs/production.tfvars), `review_app`) |
| Settings | organisation settings → Developer settings → GitHub Apps → Unearthed review |
| Installed on | `unearthed-report/uk` only |
| Homepage URL | this page |

## How it works

GitHub sends the App's webhook to the Worker at `https://api.unearthed.org.uk/api/github/webhook`
when a pull request is opened, pushed to, reopened, marked ready or moved to another base; when
a review is submitted, edited or dismissed; and when the merge queue makes a group. Each delivery
is signed with the webhook secret, and the Worker drops anything unsigned. It then reads the pull
request, its reviews and `.github/CODEOWNERS` from GitHub and posts the check. The hourly cron
checks every open pull request again, in case a delivery was missed.

When a pull request from a web submission's branch (`submission/<id>`, in this repository) is
closed, the same webhook settles the submission straight away: its status page shows merged or
closed, the submitter gets their email, and the time the review took is logged. Only if the pull
request number matches the submission's (a fork can use the same branch name). The hourly cron
still checks open submissions, in case this delivery was missed. Nothing more is needed in the
App's settings: `closed` is a **Pull request** event.

When a pull request that `/verify` uploaded photos for (labelled `verified`, or on a `verified/`
branch in this repository) closes without merging, the webhook reads the photo hashes from its
report.md files and schedules them for deletion a week later, as for a rejected web submission
(worker/src/cleanup.ts, under the id `pr-<number>`). Reopening it cancels that. Photos a published
report, a submission in progress or an open `verified` pull request uses are kept.

## Permissions, and why

| Permission | Access | Needed for |
|---|---|---|
| Checks | read and write | posting "Review rules" |
| Pull requests | read | the pull request, its reviews and changed files |
| Contents | read | `.github/CODEOWNERS` on the base branch, and comparing commits |
| Merge queues | read | the `merge_group` webhook |
| Members (organisation) | read | which team a reviewer is in |
| Metadata | read | always included |

Webhook events: **Pull request**, **Pull request review**, **Merge group**.

Other settings: no callback URL, no user authorization, "Only on this account" can install it.

## What it needs

| Name | Where | Set by |
|---|---|---|
| `REVIEW_APP_ID` | the Worker (secret) | `npx wrangler secret put REVIEW_APP_ID --config worker/wrangler.jsonc` |
| `REVIEW_APP_PRIVATE_KEY` | the Worker (secret) | `npx wrangler secret put REVIEW_APP_PRIVATE_KEY --config worker/wrangler.jsonc < key.pem` |
| `REVIEW_WEBHOOK_SECRET` | the Worker (secret), and the App's webhook settings | `npx wrangler secret put REVIEW_WEBHOOK_SECRET --config worker/wrangler.jsonc` |

These are deliberately **not** GitHub secrets: deploys add their own secrets to the Worker and
keep these. Delete the `.pem` once it's stored.

## Setting it up

1. Organisation settings → Developer settings → GitHub Apps → **New GitHub App**:
   - Name: Unearthed review. Homepage URL: this page.
   - Webhook: active. URL: `https://api.unearthed.org.uk/api/github/webhook`. Secret: a long random
     string (`openssl rand -hex 32`); keep it for step 3.
   - Permissions and events: as above. "Only on this account".
2. Create it, note the **App ID** and **slug**, generate a **private key**, and install it on
   `unearthed-report/uk` only.
3. Set the three Worker secrets (table above).
4. Put the ID and slug in `review_app` in [infra/envs/production.tfvars](../../infra/envs/production.tfvars).
   Once that's applied, only this App's "Review rules" counts.
5. Take **Checks** and **Members** off the submission App (its settings, then accept on the
   installation), so its key can't post the check at all.

## Looking after it

- **Rotating the key or the webhook secret:** generate a new one in the App's settings, set the
  Worker secret, then delete the old key (for the webhook secret, save it in the App's settings
  straight after setting it on the Worker).
- **A check is missing:** the App's settings → Advanced → Recent deliveries shows each webhook
  and the Worker's answer; **Redeliver** sends it again. Otherwise the hourly cron catches up with
  pull requests. A merge queue group whose check never came times out after an hour and leaves the
  queue; add the pull request again.
- **If it misbehaves:** suspend the installation. "Review rules" stops arriving, so nothing can
  merge until it's back, or until you set `review_rules_required = false` in infra/ and merge that
  with the admin bypass.
