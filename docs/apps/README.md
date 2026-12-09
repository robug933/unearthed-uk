# GitHub Apps

Unearthed uses three GitHub Apps and one OAuth App. Each has its own key and permissions, so a leak
or a mistake in one can't do another's job.

| App | What it's for | Key reaches |
|---|---|---|
| [Submission App](submission-app.md) (`unearthed-report`, private) | website submissions, listing checks, photo moves, `/verify` | the API Worker, and jobs on `main` (`submission-worker` and `photo-storage` environments) |
| [Review App](review-app.md) (`unearthed-review`) | the required "Review rules" check, from its webhooks | the API Worker only |
| [Infra App](infra-app.md) (Unearthed infra) | applying the repository's settings from `infra/` | jobs on `main` (`infra` environment) |
| [Sign-in app](signin-app.md) (OAuth App, Unearthed sign-in) | "Sign in with GitHub": reads who signed in, nothing else | the API Worker only |

None can push to `main`. None is used by any other repository.

Each page is that App's **Homepage URL** in its GitHub settings, so anyone who sees the App on a
pull request can find out what it is.
