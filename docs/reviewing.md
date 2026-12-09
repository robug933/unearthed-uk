# Reviewing

For members of the `submission-reviewers` and `response-reviewers` teams, and for maintainers. You
approve evidence before it's published. Your approval is what lets a pull request merge.

## What your approval covers

The required **Review rules** check ([worker/src/review-rules.ts](../worker/src/review-rules.ts))
decides whose approval counts, from [.github/CODEOWNERS](../.github/CODEOWNERS):

| Team | Can approve |
|---|---|
| `submission-reviewers` | `data/listings/`, `data/products/`, `data/reports/`, `data/sellers/` |
| `response-reviewers` | `data/responses/`, `data/corrections.yaml` |
| `maintainers` | everything, including code, workflows and `infra/` |

- **Only approvals of the latest commit count.** If someone pushes after you approve, approve again.
- **"Request changes" holds the pull request** until you approve or dismiss your review.
- **A pull request that also touches something outside your folders** still needs a maintainer. The check lists what's missing. "Pull request scope" stops data and code mixing anyway.
- **You can't approve your own pull request.**

**Working on changes yourself:** open pull requests from a fork. Only maintainers and the App may push branches in the repository. You can still push to a website submission's `submission/` branch to fix it up.

## Reviewing a website submission

Submissions arrive as pull requests from `unearthed-report[bot]`, on a `submission/<id>` branch, labelled `submission`. Open the **Files changed** tab and the photos. Check:

1. **Each finding is plainly shown by its photos.** "Plastic earth pin": can you see the pin? If you're unsure, ask the submitter for another photo in a comment.
2. **Each passed check is shown too**, for a "checked: no problems found" report. It must never say or suggest the product is *safe*: only that these checks found nothing wrong on this unit.
3. **The checks were made unplugged,** and nothing was taken apart beyond the plug top and covers meant to be opened.
4. **Nothing private shows.** Look at every photo:
   - names, addresses, order numbers, emails or phone numbers on labels and screenshots;
   - faces, or the inside of someone's home.

   If anything private shows, don't merge it: ask for a new photo, or remove it from the pull request. If a private photo is already published, see [When things go wrong](runbook.md#a-private-photo-is-published).
5. **The words are plain facts.** "The earth pin is plastic" is a fact; "this seller is a crook" isn't. Edit it, or ask the submitter to.
6. **The listing, product and seller are right.** Search the site for the product before accepting a new one. The pull request lists possible matches.
7. **Set the verification level.** Comment on the pull request:
   - `/verify`: **reviewed**. You've checked the evidence.
   - `/verify corroborated <note>`: two or more independent buyers reported it. Maintainers don’t test products.
   - `/verify official <source>`: a recall, Trading Standards action, or removal citing safety.

   The App commits the level to the pull request, and CI runs again.

   On a maintainer's pull request (a branch in this repository) that adds full-size photos, any level but `pending` also **slims** it: the full photos go to R2, and the branch becomes one new commit on top of `main` with previews in their place. The bot replies with links to the full photos and labels it `verified`. Approve that new commit: approvals of earlier ones don't count. If `main` has changed a file the pull request touches, it asks for the branch to be updated first. If anything is pushed after that, comment `/verify` again.
8. **Approve** (Review changes → Approve), and turn on auto-merge. The merge queue merges it once every check passes.

**Not sure?** Leave a comment and don't approve. A maintainer can decide. Never merge something you have doubts about: it's published, under our name, about a real business.

## Reviewing a seller's response or a correction

For `response-reviewers`. These arrive as issues from the correction form; whoever handles one turns it into a pull request, which you review.

- **Publish responses unedited**, as `data/responses/<YYYY-MM-DD-who>.md`, with `about:` listing what they concern.
- **Set `verified_sender: true` only when you've confirmed who sent it,** for example a reply from the seller's own domain.
- **Log every factual correction** in `data/corrections.yaml`, and fix the record it's about.
- **Complaints and change requests come only through the correction form.** `contact@` isn't for anything about products.

## Never

- **Call a product "safe"** or "certified", or suggest Unearthed has tested it.
- **Contact a seller,** or promise a submitter anything on Unearthed's behalf.
- **Approve something you haven't looked at** because the checks are green. The checks only cover the format.
