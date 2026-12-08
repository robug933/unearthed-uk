# GitHub Apps

Unearthed uses two GitHub Apps. Each has its own key and permissions, so a leak or a mistake in one
can't do the other's job.

| App | What it's for | Key reaches |
|---|---|---|
| [Submission App](submission-app.md) (`unearthed-report`) | website sign-in and submissions, listing checks, photo moves, `/verify`, the "Review rules" check | the API Worker, and jobs on `main` (`submission-worker` environment) |
| [Infra App](infra-app.md) (Unearthed infra) | applying the repository's settings from `infra/` | jobs on `main` (`infra` environment) |

Neither can push to `main`. Neither is used by any other repository.

Each page is that App's **Homepage URL** in its GitHub settings, so anyone who sees the App on a
pull request can find out what it is.
