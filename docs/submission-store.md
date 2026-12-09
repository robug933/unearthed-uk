# Design: web submissions, limits and photos

Status: proposed (2026-12-09). Nothing here is built yet. CLAUDE.md's "Next" list points here.
The account is on Workers Paid ($5 a month), which includes Durable Objects.

## Target architecture

Where the plan ends up, after phase 4. How things are today is in
[architecture.md](architecture.md); as each phase merges, its part of these diagrams moves there.

Green is new, amber changes, grey dashed goes. The PR numbers are the plan's, below.

```mermaid
flowchart LR
  reader(["Reader"])
  webc(["Contributor<br/>on the website"])
  handc(["Contributor<br/>by pull request"])
  reviewer(["Reviewer"])

  subgraph CF["Cloudflare"]
    cache["Edge cache, 30 s<br/>lists, one submission, status<br/>PR 1"]
    worker["API Worker<br/>reads never call GitHub · PR 1<br/>hourly job as a list of jobs · PR 10"]
    store[("SubmissionStore<br/>Durable Object, key-value<br/>records + limit counters<br/>PRs 12–14")]
    kv[("KV<br/>caches, github:pace, watches")]
    kvsub[("KV submission keys<br/>sub: active: user: open:<br/>counters · PR 15")]
    queue[["Queue"]]
    r2priv[("R2 private<br/>jobs, hidden photos")]
    r2pub[("R2 public<br/>full photo by SHA-256<br/>+ sha256-640.webp, -1600.webp<br/>+ sizes.json · PR 3")]
  end

  subgraph GH["GitHub"]
    prs["Pull requests<br/>+ merge queue"]
    verify["/verify: the one accept step<br/>slims hand-made PRs<br/>PRs 5–7"]
    rules["Review rules<br/>accepts a verified replacement<br/>PR 8"]
    validate["Validate data<br/>every photo needs sha256<br/>PR 9"]
    repo[("main<br/>previews only, 512px · PR 2")]
    photos["photos.yml<br/>makes the site's sizes<br/>starts a deploy · PR 3"]
    build["Site build<br/>downloads no photos · PR 4"]
    pages["GitHub Pages"]
  end

  reader --> cache --> worker
  reader -- "images" --> r2pub
  reader --> pages
  webc -- "submit" --> worker
  handc -- "full photos" --> prs
  reviewer -- "/verify" --> verify

  worker -- "reserve, transition, underCap" --> store
  worker --> kv
  worker -.-> kvsub
  worker --> queue --> worker
  worker --> r2priv
  worker -- "full photo at submit" --> r2pub
  worker -- "opens PRs" --> prs

  verify -- "full photos, sha256" --> r2pub
  verify -- "one signed commit<br/>or a replacement PR" --> prs
  prs --> rules
  prs --> validate
  prs -- "merge" --> repo
  repo --> photos -- "missing sizes" --> r2pub
  repo --> build -- "reads sizes.json only" --> r2pub
  build --> pages

  classDef new fill:#d4f4dd,stroke:#2e7d32,color:#000
  classDef changed fill:#fff1c9,stroke:#b8860b,color:#000
  classDef gone fill:#eee,stroke:#999,stroke-dasharray:5 5,color:#666
  class cache,store,verify new
  class worker,r2pub,rules,validate,repo,photos,build,kv changed
  class kvsub gone
```

### A web submission, after phase 4

Compare with today's in [architecture.md](architecture.md#a-web-submission). Limits are checked
and counted in one step before anything is stored, and every state change goes through
`transition`, so the webhook and the hourly check can't both act.

```mermaid
sequenceDiagram
  autonumber
  actor C as Contributor
  participant W as API Worker
  participant S as SubmissionStore
  participant R2 as R2
  participant Q as Queue
  participant GH as GitHub (Submission App)
  participant RA as Review App

  C->>W: POST /api/submit
  W->>S: reserve(limits, record "queued")
  alt over a limit, or already submitted
    S-->>W: { ok: false, reason }
    W-->>C: refused, with the link to GitHub's form
  else
    S-->>W: { ok: true }
    W->>R2: full photos (public), job (private)
    W->>Q: send job
    Note over W,S: if R2 or the queue fails: release(id)
    W-->>C: queued, with a status link
  end
  Q->>W: one job at a time, paced
  W->>GH: branch, signed commit, pull request
  W->>S: transition(queued → open)
  RA->>W: webhook: merged or closed
  W->>GH: did it merge?
  W->>S: transition(open → merged or closed)
  alt returned a record
    W-->>C: optional email, branch deleted
  else null: the hourly check got there first
    Note over W: do nothing
  end
  Note over W,S: Public reads hit the edge cache, then the store. Never GitHub.
```

## Plan: phases and pull requests

Phase 0, then four phases of work. Each pull request is a code pull request to `main` on its own
(data and code never share one), leaves the site working, and updates the docs it affects
(worker/README.md, CONTRIBUTING.md, reviewing.md, the runbook) itself. Pull requests within a phase go in the order
given unless it says otherwise.

### Phase 0: ready

- PR 70 (tracing, metrics, health) merged. Its webhook notices merges straight away, which PR 1
  relies on.
- This document merged, and CLAUDE.md pointing to it.

### Phase 1: quick wins

Independent of each other and of everything later; either order.

| PR | What | Where |
|---|---|---|
| 1 | **Reads stop calling GitHub.** Remove the GitHub refresh from `/api/submissions` and `/api/submissions/<id>`; give the one-submission page and `GET /api/status` a 30-second edge cache (rule 3) | worker/src/index.ts, tracking.ts |
| 2 | **Smaller previews for new photos:** 512px JPEG, quality 68 | scripts/lib/photo-store.ts, src/scripts/submit-online.ts |

### Phase 2: photos out of the site build

| PR | What | Where |
|---|---|---|
| 3 | **The site's sizes made in R2.** After each merge, the *Move photos to R2* workflow makes any missing `<sha256>-<width>.webp`; run it once by hand for the photos already published. *Remove a photo* deletes them too. The site doesn't use them yet | .github/workflows/photos.yml, .github/workflows/remove-photo.yml, scripts/ |
| 4 | **The site uses them.** Image URLs point to R2; width and height come from the preview in git; the build no longer downloads photos (scripts/fetch-photos.ts leaves `build`); a photo not in `sizes.json` falls back to the preview, and photos.yml starts a deploy after making new sizes | src/lib/images.ts, package.json, .github/workflows/photos.yml |

Done when a build downloads no photos.

### Phase 3: `/verify` as the one accept step

| PR | What | Where |
|---|---|---|
| 5 | **Slimming code, shared.** Move the upload, preview and `sha256:` work out of sync-photos.ts into a library both workflows use. No change in behaviour | scripts/lib/ |
| 6 | **`/verify` slims branches in this repository.** Two jobs (no secrets; then secrets); one GitHub-signed commit on top of `main`; force update of the branch; the `verified` label, and re-slimming on later pushes | .github/workflows/verify.yml, a new workflow on pull request pushes, scripts/verify-pr.ts |
| 7 | **`/verify` on forks: the replacement pull request.** `verified/<N>` branch, the original closed with a link, the contributor credited. `verified` joins the App's branch prefixes, so only maintainers and the App can push to those branches | scripts/verify-pr.ts, infra/github.tf (`app_branch_prefixes`) |
| 8 | **"Review rules" accepts a replacement** without a second approval, under the four conditions below, with a test for each failing alone | worker/src/review-rules.ts |
| 9 | **Every photo needs a `sha256`.** A rule in the data validation, which is already the required "Validate data" check, so no infra change. It applies only in the merge queue and on `main`, and only to `data/`. Every photo on `main` has one today (13 of 13) | scripts/lib/validate-data.ts, .github/workflows/ci.yml |

PR 9 goes last: before PRs 6 and 7, hand-made pull requests would have no way through the merge queue. Done
when a hand-made pull request with full photos merges with previews only, through `/verify` and
no second approval.

### Phase 4: the submission store

May wait until after the account move (see "Open questions"); decide when phase 3 is done.

| PR | What | Where |
|---|---|---|
| 10 | **The hourly job as a list of jobs,** each failing on its own | worker/src/index.ts |
| 11 | **`transition` on KV.** Every state change behind it, on today's KV records. No data moves | worker/src/tracking.ts, jobs.ts, cleanup.ts, review-rules.ts |
| 12 | **The object, empty.** `SubmissionStore`, its binding and migration. Nothing calls it | worker/src/, worker/wrangler.jsonc |
| 13 | **Counters into it.** `reserve` and `release` for submit; `underCap` for email, AI and contact replies | worker/src/capacity.ts, email.ts, ai.ts, contact.ts |
| 14 | **Records into it.** Write to both KV and the object, read from the object; a one-off script copies open and recent records from KV | worker/src/tracking.ts, scripts/ |
| 15 | **KV's submission keys removed,** a week or two after PR 14: `active:`, `user:`, `open:`, `photos:`, `cleanup:`, `compact()`, `listRecords` | worker/src/tracking.ts |

Done when no submission state or limit is in KV.

### Details decided for each pull request

So each pull request can be done without stopping to ask.

- **PR 1, cache times:** 30 seconds for the one-submission page and `GET /api/status`, the same
  as the list. A submitter may see "queued" for up to 30 seconds after it changes.
- **PR 2:** the photo move treats anything up to 1.25 × the preview edge as already a preview, so
  at 512px the old 640px previews still count (640 = 512 × 1.25) and aren't processed again.
- **PR 3, the sizes:** WebP at quality 78 (today's `getImage` setting in src/lib/images.ts), at
  640px and 1600px, in the public bucket with the same cache headers as the full photo
  (`PHOTO_CACHE`). The workflow keeps `sizes.json` in the public bucket: the hashes whose sizes
  are all made. *Remove a photo* (remove-photo.yml) deletes `<sha256>-640.webp` and
  `<sha256>-1600.webp` as well, clears their cache, and takes the hash out of `sizes.json`.
- **PR 4, which sizes exist:** the build reads `sizes.json` once from `PHOTOS_URL`. A photo not in
  it, or no file at all (tests, no network), uses the preview from git, as builds do now without
  the full photo.
- **PR 6, the trail:** `/verify` adds the label `verified` to the pull request. A workflow on pull
  request pushes (`pull_request_target`, `synchronize`) re-slims pull requests from this
  repository that carry it, with the same two-job split and never running the pull request's
  code. The bot's reply to `/verify` ends with a hidden marker:
  `<!-- unearthed:verified pr=<N> sha=<head commit verified> by=<login> -->`.
- **PR 7, the replacement:** its description carries the same marker. The commit credits the
  contributor as `Co-authored-by: <login> <<id>+<login>@users.noreply.github.com>`, the form web
  submissions use (worker/src/jobs.ts). The original is closed with a comment linking the
  replacement.
- **PR 8, trusting the marker:** the Worker uses it only to know where to look. It then checks
  #N's comments for the `/verify` comment itself, by `by`, after the commit `sha` was pushed;
  that `by` is in the owning team now; and that #N was closed by the submission App. Each
  condition has its own failing test.
- **PR 9, where the rule applies:** in `merge_group` runs and pushes to `main`, and only to
  `data/` (the test fixtures in tests/fixtures/ have no hashes). On a pull request the check stays
  green, so a contributor waiting for review doesn't see a failure; the merge queue is what
  refuses.
- **PR 12, names:** binding `SUBMISSION_STORE`, class `SubmissionStore`, instance `main`,
  migration tag `v1` with `new_sqlite_classes` (key-value API only), location hint `weur`.
  Tests use an in-memory fake of its storage, like the `memoryKv` helper in tests/unit/helpers.ts:
  the unit tests don't run real Workers.
- **PRs 13 and 14, keeping to the privacy page:** it says records are kept a year after the pull
  request finishes and the limit counts for two days (src/pages/about/privacy.astro). Counters
  get `expiresAt` two days on; `sweep` keeps the year. If the page names where things are kept,
  update it in the same pull request.

### Later, only if volume calls for it

Review before the pull request, and an archive for old previews (see "Scale"); issues instead of
pull requests for new evidence (see "Open questions").

## Why change

The Worker keeps three kinds of thing in Workers KV, and KV suits only one of them:

| What | Example keys | Fits KV? |
|---|---|---|
| Caches, rebuilt now and then | product index, embeddings, health times | yes |
| Submission records, and lists of them | `sub:`, `active:`, `user:`, `open:`, `photos:`, `cleanup:` | badly |
| Counters with a limit | `submit:<user>:<day>`, `global:<hour>`, `email-sent:`, `ai:calls:`, `contact-reply:` | no |

The problems come from two things KV doesn't do:

- **"Change it only if it's still X."** Every write is a read, then a change, then a write, and
  a read can be up to a minute out of date. A submission's state is changed in five places (the
  queue consumer in jobs.ts, `settle` from the hourly check and from the review App's webhook,
  the reopen webhook, and cleanup.ts), and each guards against the others by reading first. Two
  of them can still both act, as the webhook and the hourly check could when both saw the same
  pull request finish. Counters have the same gap: the limit check and the count are separate
  steps.
- **Lists with values.** A KV list returns only keys and their metadata, so each record is copied
  into the metadata of up to four keys, trimmed by `compact()` to fit the 1024-byte limit. Lists
  can lag by up to a minute.

Most of the complexity in tracking.ts comes from working around these.

## The design: one Durable Object, used as a key-value store

A Durable Object is a single instance with its own storage. Its code runs for one request at a
time, like a single-threaded actor: while one request reads and changes storage, no other can
start in between, which is what makes "check the limit, then add one" safe without locks. Each
request takes well under a millisecond inside it (storage is local and cached), and one object
can take about 1,000 requests a second; we'll send it well under one a second. Its storage has a
key-value API (`get`, `put`, `delete`, `list({ prefix })`, `transaction()`) in which every read
sees the latest write. No SQL is used.

One object, `SubmissionStore` (the instance named `main`), holds:

| Key | Value |
|---|---|
| `sub:<id>` | the submission record, as today, plus its photo hashes and cleanup schedule |
| `active:<id>` | `true` while it's queued, waiting, failed or open |
| `user:<githubId>:<id>` | `true` |
| `open:<githubId>:<listing>` | the submission's ID, while it's in progress |
| `count:<name>` | `{ n, expiresAt }`: `submit:<user>:<day>`, `global:<hour>`, `email-sent:<day>`, `ai:calls:<day>`, `contact-reply:<hmac>` |

The record and index keys are named as they are today. Lists read the index keys, then fetch the records in one
`get([...])`, so no metadata copies and no `compact()`. One object is plenty. It's created with a
location hint for western Europe, near the people using it. If it ever weren't enough, the split
is one object per GitHub account (records and daily limits) plus a small global one (the hourly
ceiling); nothing else in this design would change.

What stays where it is:

| What | Where |
|---|---|
| The GitHub write budget (`github:pace`) | KV: only one queue consumer changes it, so there's no race |
| Caches: product index, embeddings, health times | KV |
| Per-IP limits per minute | Rate Limiting bindings |
| Counts for stats | Analytics Engine |
| Photos and saved jobs | R2 |

### Its methods

The Worker calls the object through RPC. Every method runs to completion before the next
request starts, so each is atomic (as long as it keeps rule 6).

```ts
reserve(r: { id; userId; listing; day; hour; dailyLimit; hourlyLimit; record }): { ok: true } | { ok: false; reason: 'account-limit' | 'busy' | 'already-submitted' }
release(id): void                     // reserve, then the submission failed before it was queued
transition(id, from: State[], to: State, set?: Partial<SubmissionRecord>): SubmissionRecord | null
get(id): SubmissionRecord | null
active(): SubmissionRecord[]
mine(userId): SubmissionRecord[]
underCap(name, cap, ttlSeconds): boolean   // add one if under the cap: email, AI, contact replies
sweep(now): { removed: number }       // see "Keeping data no longer than we say"
```

## Rules

### 1. State changes in one place

`transition` is the only way to change a submission's state. It changes the record only if its
state is one of `from`, and returns null otherwise, which means someone else got there first.
The caller then does nothing: no log, no email, no branch delete.

| From | To | Who |
|---|---|---|
| queued, waiting | open | queue consumer, pull request opened |
| queued, waiting | waiting | queue consumer, GitHub said wait |
| queued, waiting | failed | queue consumer, gave up |
| open | merged, closed | `settle`: webhook or hourly check, whichever is first |
| closed | open | reopen webhook, or cleanup noticing a reopen |
| closed | merged | cleanup noticing a merge after a close |

Side effects (the `submission.state` log, `notifySubmitter`, the cleanup schedule, branch
deletes) run only when `transition` returns a record.

### 2. Limits are reserved before any work

Submitting calls `reserve` before storing photos or queueing anything. In one step it checks the
account's day count, the hourly ceiling and `open:<user>:<listing>`; if all pass, it adds one to
both counts and saves the record as `queued`. If any check fails, nothing changes and the person
is told why, as now. If a later step fails (R2 or the queue), `release` marks the record
`failed` and takes one off both counts.

`reserve` is the exact check. The public `GET /api/status` (is online submission open?) is
only a hint for the form, so it keeps a short cache and doesn't reach the object on every call
(rule 3).

### 3. Public reads don't reach the object, or GitHub

The object is for writes and for signed-in people's own pages. Anything public is cached at the
edge first (the Cache API), as `/api/submissions` already is for 30 seconds. With that in front,
the object sees about one public request per data centre per cache period, whatever the traffic.

Public reads never call GitHub. Today they do: on a cache miss, `/api/submissions` refreshes up
to 10 open pull requests from GitHub before answering, and `/api/submissions/<id>` isn't cached
and refreshes its pull request on each view (at most once a minute per submission). Heavy reading
would then spend the App's GitHub API budget, which opening pull requests and the listing checks
also use. That refresh was how merges were noticed; now the review App's webhook settles them at
once and the hourly check is the backstop, so a read shows what's stored. The one-submission page
is cached for a short time too, like the list.

The check at submit time (`inProgressFor`, is your last submission for this listing still open?)
may still ask GitHub: it runs for signed-in people sending something, not for readers.

KV isn't used as a read cache in front of the object: that would be two copies of every record,
one up to a minute behind. If one busy list ever needs it, the object can write a snapshot of the
public list to a single KV key each time a submission changes (one writer, so never wrong, only
a few seconds behind).

### 4. If the object can't be reached

- **Submit:** refuse with the usual message and the link to GitHub's form. Never let a
  submission through uncounted.
- **AI and email caps:** count as "cap reached", so no suggestion and no email. AI must fail
  quietly anyway (CLAUDE.md).
- **Status pages and lists:** an error, as when KV fails today.
- **Hourly job:** each step fails on its own (see below) and shows as late in health.

### 5. Keeping data no longer than we say

KV deleted records itself (TTL). Durable Object storage doesn't, so the hourly job calls
`sweep`, which deletes:

- finished submissions a year after they finished (the privacy page promises this), with their
  `user:` keys;
- counters past `expiresAt`;
- the `active:` key of failed submissions not updated for 30 days (KV did this with a 30-day TTL
  on `active:`); the record keeps its `failed` state.

### 6. No slow work inside the object

The object only reads and changes its own storage. It never calls GitHub, R2, email, AI or
anything else over the network: the Worker does that before or after calling it. A request
waiting on the network inside the object would hold up every request behind it, and could let
another request in part-way, which breaks the "each method is atomic" promise.

So, for example, `settle` asks GitHub whether the pull request merged, then calls `transition`;
and only if that returns a record does the Worker send the email and delete the branch.

The calls a person waits on are few: `reserve` when they submit (it has to be: they need a yes or
no, and photos mustn't be stored first) and their own list of submissions. Everything else
already runs in the background: the queue consumer, the webhooks and the hourly job. So no queue
is needed in front of the object. In CQRS terms the object is the command side; the edge cache,
and the KV snapshot if it's ever needed (rule 3), are the read side.

## The hourly job

Separate from storage, but in the same piece of work: `scheduled` in index.ts becomes a list of
jobs. Each runs in its own `try`, logs its own failure and reports to `recordRuns` only if it
ran. Today, one step that throws stops the rest, health recording included.

## Photos

### What stays as it is

- **A pull request by hand still works without the site or the Worker.** Photos go in
  `photos/` full size (after `npm run images:normalise`, at most 1 MB, no metadata), as
  CONTRIBUTING.md says. What changes is when they're slimmed: at `/verify`, before merge,
  instead of after it (phase 3, below).
- **Web submissions** already arrive slimmed: the full photo goes to R2 at submit, and only the
  preview and hash go in git.
- **The full photo is the evidence.** It's kept as normalised, and never compressed further.
- **The preview stays in git**, as a public record of every photo that anyone can see in the
  repository, without R2 or the site.

### Photos out of the site build (phase 2)

Today every build downloads every full photo (scripts/fetch-photos.ts) and makes the site's
sizes with `getImage`. Build time and the site's size grow with every photo, and a GitHub Pages
site can be at most 1 GB.

Instead, the site's sizes are made **once, when a photo is accepted**, and stored in R2 next to
the full photo:

- `<sha256>.jpg`: the full photo (as now);
- `<sha256>-<width>.webp`: each size the site uses (`SIZES` in src/lib/images.ts: 640px for
  cards and 1600px for the product page).

The *Move photos to R2* workflow already runs after every merge that touches reports, and has
sharp. It makes any missing sizes for every photo in the data, web submissions included. The
Worker can't run sharp, so it doesn't make them.

The site then links to `PHOTOS_URL/<sha256>-<width>.webp` instead of building images. It gets
each photo's width and height, for layout, from the preview in git (same shape), so the build
downloads nothing. The deploy after a merge can run before the sizes are made, so the build
reads `sizes.json` (the hashes whose sizes are made) and uses the preview from git for any
others; the workflow starts
another deploy whenever it made new sizes, so the fallback lasts minutes.

Cloudflare's image resizing at the edge would also work, with nothing stored. It's charged by
the number of different images made beyond a free allowance, and adds a service. Making the
sizes once fits the "tidy up when accepted" step we already have.

### Smaller previews (PR 2)

Previews are now 640px JPEG at quality 72, 36 KB on average in git. Made again from our own full
photos with sharp (the table), they're smaller; the web form's browser encoder makes larger files,
which is why git's average is higher:

| Preview | Average |
|---|---|
| 640px JPEG, quality 72 (today) | 29 KB |
| 512px JPEG, quality 68 | 19 KB |
| 480px JPEG, quality 65 | 16 KB |
| 640px WebP, quality 60 | 19 KB |
| 480px AVIF, quality 45 | 9 KB |
| The full photo, for comparison | 298 KB |

Proposed: **512px JPEG, quality 68**, about a third smaller. JPEG because it's the format
anyone can open, now and later, and GitHub shows it in every view; that matters more for a
public record than the last few KB. The size is set in one place (`PREVIEW` in
scripts/lib/photo-store.ts), and the web form's copy (`PREVIEW_EDGE` and `PREVIEW_QUALITY` in
src/scripts/submit-online.ts) must match it.

Only new photos get the smaller preview. Re-encoding old ones would add a second copy of each
to git's history, so the repository would grow, not shrink.

### `/verify`: one accept step, and hand-made pull requests slimmed by it (phase 3)

Today a hand-made pull request's full photos are replaced by previews only after it merges (the
*Move photos to R2* workflow). The merge commit keeps the contributor's commits, so the full
photos stay in `main`'s history for good, and in every clone.

Instead, `/verify` becomes **the one accept step for every submission**, whichever way it came
in. A reviewer comments it once they're happy, as now. What it does depends on the pull request:

- **A web submission's pull request:** already slim (full photos in R2, previews in git). It
  sets the verification level, as now. Web submissions don't change.
- **A hand-made pull request:** it also slims it before it merges, below.
- **Later, for both:** if full photos are kept private until accepted (see "Open questions"),
  this is where they're made public.

Web submissions stay as they are on purpose: a rejected web submission's photos are deleted from
R2 a week after it closes (cleanup.ts). Putting them in the pull request instead would leave them
on GitHub for good.

For a hand-made pull request, `/verify`:

1. Reads the pull request's report.md and photos.
2. Uploads each full photo to R2 by SHA-256, makes its preview, and sets `sha256:` in
   report.md (the work scripts/sync-photos.ts does today).
3. Builds **one new commit on top of current `main`** with the pull request's changes,
   previews only. The commit is made through GitHub's API, as web submissions' are, so it's
   signed by GitHub, with the contributor as `Co-authored-by`. It also sets the verification
   level, as `/verify` does now.
4. Puts the commit where the branch allows:
   - **A branch in this repository** (maintainers, the App): the branch is moved to the new
     commit (a force update). The pull request carries on, and approvals stay
     (`dismiss_stale_reviews_on_push` is off).
   - **A fork** (most contributors): the bot can't push to it (verify-pr.ts already refuses
     forks for this reason). It puts the commit on its own branch, opens a replacement pull
     request that @-mentions the contributor and links the original, and closes the original
     with "Moved to #N". The replacement looks like a web submission's pull request: opened by
     the App, the contributor credited. It's on a branch named `verified/<original number>`, and
     its description records the commit of the original that was verified.
5. Comments with what it changed (N photos replaced by previews) and links to the full
   photos.

```mermaid
sequenceDiagram
  autonumber
  actor R as Reviewer
  participant PR as Pull request #N
  participant A as verify.yml: job 1 (no secrets)
  participant B as verify.yml: job 2 (R2 + App secrets)
  participant R2 as R2 public
  participant RR as Review rules (Worker)

  R->>PR: comment /verify
  PR->>A: write access checked first
  A->>A: read report.md and photos, check images,<br/>make previews and hashes
  A->>B: bytes only, no PR code
  B->>R2: full photos by SHA-256
  B->>B: one GitHub-signed commit on current main,<br/>previews only, contributor as Co-authored-by
  alt branch in this repository
    B->>PR: force-update the branch, label "verified"
    Note over PR: later pushes are slimmed again
  else fork
    B->>PR: open replacement on verified/N, credit the contributor
    B->>PR: close #N: "Moved to #M"
    PR->>RR: replacement checked: the four conditions
    RR-->>PR: passes without a second approval
  end
  PR->>PR: merge queue, "Validate data" requires sha256 (PR 9)
```

Then the pull request merges through the merge queue as a normal merge commit. The merge method
doesn't change.

Then a clone of the repository has only previews for these submissions: the original commits
aren't reachable from any branch (merged branches are deleted, and forks' branches live in the
fork). GitHub still shows the old commits in the pull request's history, so this keeps the
repository small; it doesn't delete a photo from GitHub (that still needs GitHub Support).

Also:

- **Contributors no longer need to sign commits.** `main` requires signed commits; today a
  hand-made pull request's commits must be signed with the contributor's own key. The bot's
  commit is signed by GitHub.
- **A replacement pull request passes "Review rules" without a second approval.** GitHub's own
  approval rules are off on `main`; "Review rules" (worker/src/review-rules.ts) is the gate, and
  it already lets one kind of App pull request through (the daily listing checks on `checks/`).
  A replacement is a second kind. It passes only if all of these hold:
  1. it's from the submission App, on a `verified/<N>` branch, and every commit on it is the
     App's (only maintainers and the App can push to the App's branches, once PR 7 adds
     `verified`);
  2. pull request #N had `/verify` from a member of the team that owns its files
     (`submission-reviewers` for reports), at the commit the replacement records, and was
     closed by the bot;
  3. every file is the same as #N's at that commit, except that each photo is now a preview and
     report.md differs only in `sha256:` and the verification fields;
  4. each `sha256:` equals the SHA-256 of the photo the reviewer saw. The Worker checks this
     itself: it reads the original photo from GitHub and hashes it, so it doesn't take the
     bot's word.

  If any of these fails, the pull request needs an approval as usual: a mistake costs a click,
  not a bad merge. The one thing it can't prove is that each preview was made from its photo
  (the Worker can't resize images); previews are made by our own workflow, which is trusted.
  This rule lets data merge with no person approving the pull request itself, so it needs tests
  for each condition failing on its own.
- **Pushes after `/verify`.** If someone pushes again to a branch in this repository, the bot
  slims again. A fork's pull request is closed by then.
- **The workflow handles strangers' images with secrets nearby.** verify.yml runs on comments
  from anyone and checks write access before any job that uses secrets. The slimming is split in
  two jobs: one with no secrets reads and checks the images and makes previews and hashes; one
  with the R2 and App secrets only uploads those bytes and makes the commit. Neither runs code
  from the pull request.
- **PR 9 makes it the only way in.** The required "Validate data" check fails if any photo has
  no `sha256`, so a pull request merged without `/verify` (the bot down, a mistake) can't bring
  a full photo in; it waits until `/verify` works again. The post-merge photo move then has
  nothing to move; that part of photos.yml can go once this has run for a while (the workflow
  stays, for the site's sizes).
- **Photos already in history stay.** Removing them would mean rewriting `main`.

## Open questions

- **Phase 4 before or after the account move.** CLAUDE.md puts it after Wrangler environments and
  the account move: each environment gets its own object, and building it in the new account
  means its data never has to be copied between accounts. Confirm when phase 3 is done.
- **Full photos private until merge.** Hand-made pull requests' full photos reach R2 at
  `/verify`, web submissions' at submit. They could go to the private bucket first and be made
  public by the post-merge workflow. Reviewers would then need a way to see them, such as the
  Worker showing them only to signed-in reviewers.
- **Issues instead of pull requests for new evidence.** Considered on 2026-12-09: contributors
  would need no git at all, and rejected submissions would leave no pull request. Not now: it
  changes the review process and the web pipeline (about 5–8 pull requests), and someone would
  have to link each photo to its finding. Worth another look if contributors or reviewer load
  grow.
- **Sending settles through the queue.** With `transition`, the webhook and the hourly check
  can't both act, so this isn't needed for correctness. It would only help if GitHub calls from
  the webhook ever need pacing.

## Scale: what breaks at 100 or 1,000 submissions a day

The store above is about correctness. It isn't what limits growth. Measured on 2026-12-09 from
the repository and recent CI runs; figures marked ~ are estimates.

| Limit | 100 a day | 1,000 a day |
|---|---|---|
| **People to review pull requests** | heavy for volunteers | impossible: one about every 90 seconds, all day |
| **Photos built into the site** (until phase 2). Every build downloads every full photo and makes its resized copies; a GitHub Pages site can be at most 1 GB | builds slow down; ~at the limit within months | ~at the limit within days, and builds take a long time |
| **Previews in git** (36 KB each today, ~19 KB after PR 2; ~3 photos a submission) | ~6 MB a day, ~2 GB a year | ~60 MB a day, ~20 GB a year: past GitHub's recommended repository size within months |
| **The GitHub App's write budget** (400 an hour; photos + 6 per submission) | fine | at the limit: ~1,000 a day with 3 photos, ~500 with 12. The queue backs up, and 1,000 bot pull requests a day may trip GitHub's abuse checks |
| **Merge queue** (~2 minutes of CI, up to 5 at a time, then a deploy per merge) | fine | just about works, but deploys queue up as builds slow down |
| **KV writes** (~20 per submission over its life, before this design) | ~60,000 a month | ~600,000 a month: inside Workers Paid's 1 million, with little room |
| **Hourly ceiling** (`HOURLY_LIMIT`, 200) | fine | fine |

**Reads are fine.** The site is static and cached by Cloudflare. The API's public reads use the
cached product index or cached lists. Even if 100,000 reads a day all got past the cache, that's
about 3 million a month, inside the 10 million Workers requests and 10 million KV reads that
Workers Paid includes. Past the included amounts it's pay per use, not a hard stop.

What the plan already covers: photos out of the site build (phase 2), which fixes build time
and the 1 GB limit, and smaller previews (PR 2), which halves git's growth.

What's left if volume reaches the hundreds a day:

- **Review before the pull request.** A review step in the Worker, so only accepted submissions
  become pull requests, perhaps several in one. A big change, but the only answer to reviewer
  load and GitHub's limits at 1,000 a day.
- **The repository's size.** Previews stay in git on purpose (a public record). At 1,000 a day,
  plan to split old years' previews into an archive repository.
