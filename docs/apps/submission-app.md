# The submission App (`unearthed-report`)

A GitHub App that does everything Unearthed does on GitHub on someone's behalf: website submissions,
the daily listing checks, photo moves, the `/verify` command and the "Review rules" check.

| | |
|---|---|
| Name and slug | `unearthed-report`; its pull requests are by `unearthed-report[bot]` |
| App ID / Client ID | `6104531` / `Iv23lizaWuzCMdjFLrID` (in [infra/envs/production.tfvars](../../infra/envs/production.tfvars), `submission_app`) |
| Settings | organisation settings → Developer settings → GitHub Apps → `unearthed-report` |
| Installed on | `unearthed-report/uk` only |
| Homepage URL | this page |

## What it does

| What | Where | How it uses the App |
|---|---|---|
| **Sign in with GitHub** on the website | [worker/src/index.ts](../../worker/src/index.ts) (`/auth/*`) | OAuth as the App. The user's token is used once, to read who they are, then thrown away. |
| **Website submissions** | [worker/src/jobs.ts](../../worker/src/jobs.ts), [submission.ts](../../worker/src/submission.ts) | Creates a `submission/<id>` branch, commits the report with the person as co-author, opens the pull request. Opens a "Web submission … failed" issue if it gives up. |
| **Submission progress** | [worker/src/tracking.ts](../../worker/src/tracking.ts) | Reads the pull requests' state hourly, and lists a person's own pull requests. |
| **Daily listing checks** | [worker/src/checks.ts](../../worker/src/checks.ts) | Opens a `checks/<date>` pull request and switches on auto-merge, so it merges itself once CI passes. Opens an issue if it can't read listing pages. |
| **Photo moves** | [.github/workflows/photos.yml](../../.github/workflows/photos.yml) | After a merge, replaces full-size photos in git with previews, on a `photos/<run>` pull request that merges itself. |
| **`/verify` command** | [.github/workflows/verify.yml](../../.github/workflows/verify.yml) | Commits the verification level to a submission's `report.md`, so CI runs again. |
| **"Review rules" check** | [worker/src/review-rules.ts](../../worker/src/review-rules.ts) | Posts the required check that says who must approve a pull request. It reads team membership to decide. |

## Permissions, and why

| Permission | Access | Needed for |
|---|---|---|
| Contents | read and write | submission, `checks/` and `photos/` branches and commits; reading data and `CODEOWNERS` |
| Pull requests | read and write | opening pull requests, auto-merge, reading reviews and changed files |
| Issues | read and write | the "failed" and listing-check issues |
| Checks | read and write | posting "Review rules" |
| Members (organisation) | read | which team a reviewer is in, for "Review rules" |
| Metadata | read | always included |

Other settings:
- **Callback URL:** `https://api.unearthed.org.uk/auth/callback`.
- **Request user authorization during installation:** off.
- **Webhook:** inactive. Nothing is pushed to the Worker; workflows and the hourly cron ask it instead.

The Worker asks GitHub for tokens limited to what each job needs:
- **Submissions, listing checks and photo moves:** contents, pull requests and issues.
- **"Review rules":** checks, pull requests (read), contents (read) and members (read).

A permission the App hasn't been granted only breaks the job that asks for it.

## What it can't do

Enforced by rulesets in [infra/github.tf](../../infra/github.tf), not by trust:
- **It can't push to `main`.** It isn't on the main ruleset's bypass list, so its changes go through pull requests and the merge queue like everyone else's.
- **Its commits are signed by GitHub.** It commits through the API (`createCommitOnBranch`, or the contents API for `/verify`), never with `git push`, because `main` requires signed commits.
- **Its pull requests may only change evidence data.** *Pull request scope* fails any App pull request that touches code ([scripts/lib/pr-scope.ts](../../scripts/lib/pr-scope.ts)).
- **Only it may create `submission/`, `checks/` and `photos/` branches** (the "App branches" ruleset). Only it, maintainers and admins may push to `checks/` and `photos/` (the "who pushes" ruleset).
- **It can't change the repository's settings.** That's the [infra App](infra-app.md).
- **Only maintainers' and the App's own self-merging pull requests skip review.** Website submissions still need a code owner's approval ("Review rules").

## What it needs

| Name | Kind | Where | Used by |
|---|---|---|---|
| `SUBMIT_APP_ID`, `SUBMIT_APP_CLIENT_ID`, `SUBMIT_APP_SLUG` | variables | repository (set by infra/) | deploy, photos, verify, CI's scope check |
| `SUBMIT_APP_PRIVATE_KEY` | secret | `submission-worker` and `photo-storage` environments | the Worker (deployed as `GITHUB_APP_PRIVATE_KEY`) and verify; photos |
| `SUBMIT_APP_CLIENT_SECRET` | secret | `submission-worker` environment | the Worker's sign-in (`GITHUB_CLIENT_SECRET`) |

Environment secrets only reach jobs on `main`. See [worker/README.md](../../worker/README.md), "One-time setup".

## Looking after it

- **Rotating the private key or client secret:**
  1. Generate a new one in the App's settings.
  2. Set it with `gh secret set SUBMIT_APP_PRIVATE_KEY --env submission-worker < key.pem`, and the
     same in `photo-storage`.
  3. Let a deploy run, by merging anything or running *Deploy* by hand.
  4. Delete the old one.
- **Adding a permission:**
  1. Save it in the App's settings.
  2. **Accept it on the installation:** organisation settings → GitHub Apps → `unearthed-report` → Review request. It doesn't take effect until you accept it.
  3. Update the table above and `REVIEW_PERMISSIONS` / `SUBMISSION_PERMISSIONS` in [worker/src](../../worker/src) if the Worker asks for it.
- **If it misbehaves:** suspend the installation (organisation settings → GitHub Apps → Suspend). Submissions then fail and show the "send it through GitHub's form" fallback. Listing checks, photo moves and `/verify` stop. "Review rules" stops arriving, so nothing can merge until you set `review_rules_required = false` in infra/ and merge that with the admin bypass.
