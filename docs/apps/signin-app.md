# The sign-in app (Unearthed sign-in)

An **OAuth App**, not a GitHub App, behind "Sign in with GitHub" on the website. It has no
permissions: it only lets the API Worker read who signed in. It's separate from the
[submission App](submission-app.md) so that one can stay **private** (only usable by its owner);
a private GitHub App's sign-in page is a 404 for everyone else.

| | |
|---|---|
| Client ID | `Ov23lic4Fb1ZuHXpnJ3k` (in [infra/envs/production.tfvars](../../infra/envs/production.tfvars), `signin_app`; the repository variable `SIGNIN_CLIENT_ID`) |
| Client secret | `SIGNIN_CLIENT_SECRET`, in the `submission-worker` environment |
| Settings | organisation settings → Developer settings → OAuth Apps → Unearthed sign-in |
| Homepage URL | this page, like the other apps (https://github.com/unearthed-report/uk/blob/main/docs/apps/signin-app.md) |
| Authorization callback URL | `https://api.unearthed.org.uk/auth/callback` |
| Device flow | off |

## What it does

[worker/src/index.ts](../../worker/src/index.ts) (`/auth/login`, `/auth/callback`) sends the person
to GitHub with no scopes, swaps the code for a token, reads `GET /user` (id, login, name, when the
account was made: all public) and throws the token away. The session is our own, signed with
`SUBMIT_SESSION_SECRET`, so changing this app doesn't sign anyone out.

Everything done on GitHub after that (the pull request, the commit crediting the person, their list
of pull requests) uses the submission App's own installation token, never the person's.

## Looking after it

- **Rotating the client secret:** generate a new one in its settings, set it with
  `gh secret set SIGNIN_CLIENT_SECRET --env submission-worker`, run *Deploy*, then delete the old one.
- **If it's compromised:** revoke all user tokens in its settings (they're thrown away after sign-in
  anyway) and rotate the secret. It can't reach the repository.
