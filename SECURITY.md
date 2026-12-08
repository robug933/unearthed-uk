# Security policy

## Reporting a security problem

Please report security problems **privately**, through GitHub's
[private vulnerability reporting](https://github.com/unearthed-report/uk/security/advisories/new),
not in a public issue or pull request.

What counts:
- **The website** (unearthed.org.uk) and the **API** (api.unearthed.org.uk): sign-in, the online
  submission form, the lookups, anything that would let someone act as another person, read what
  they shouldn't, or change the data without review.
- **Photos:** a way to see a photo that was removed, or a photo's location or other metadata that
  should have been stripped.
- **This repository:** a workflow, GitHub App or setting in `infra/` that could be used to change
  `main`, the site or the infrastructure without a reviewed pull request.

Please include what you did, what happened and what you expected, and how to reproduce it. Don't
test against other people's data or accounts, and don't run anything that would put load on the
site or the API.

We'll acknowledge a report within a week, keep you updated while we fix it, and credit you in the
advisory if you'd like. This is a volunteer project with no bug bounty.

## Not security problems

- **Something on the site is wrong, or you're named on it:** that's a correction or a right of
  reply. See the site's *About → Right of reply* page.
- **A dangerous product:** submit it as evidence (see [CONTRIBUTING.md](CONTRIBUTING.md)).
- **Personal information in a photo or report:** use private vulnerability reporting above, so it
  isn't made more public while it's being removed.
