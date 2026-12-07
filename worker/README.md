# The Unearthed API Worker

A Cloudflare Worker on **https://api.unearthed.org.uk** that handles GitHub sign-in and online
submissions. The site itself is static, served by GitHub Pages on **https://unearthed.org.uk**
(proxied and cached by Cloudflare). Both deploy from [deploy.yml](../.github/workflows/deploy.yml).

**Submit evidence online** (`/guides/submit/online/`): people sign in with GitHub, fill in one form,
and the Worker opens a pull request with the same files `npm run new:report` writes. The pull
request's CI checks it like any other.

- **Sign-in:** GitHub's OAuth flow through a GitHub App. The user's token is used once to read
  who they are, then thrown away. The site holds a 2-hour signed session token (sessionStorage,
  sent as `Authorization: Bearer`), so there are no third-party cookies.
- **Pull requests:** opened by the App (installation token) on a `submission/<report-id>` branch.
  The commit is authored as the user (`<id>+<login>@users.noreply.github.com`), so it counts as
  their contribution. Nobody needs a fork.
- **Photos:** shrunk and re-encoded to JPEG in the browser (which drops EXIF/GPS). The Worker
  strips metadata segments again, and rejects anything that isn't a JPEG or is over 1 MB.
- **Listing lookup:** like `new:report`, it reads the listing page for the title, seller and
  price. Marketplaces often block it; the form then asks for the details.
- **Limits:** 12 photos per submission; 5 submissions per GitHub account per day (`DAILY_LIMIT`);
  20 an hour overall (`HOURLY_LIMIT`), to stay clear of GitHub's content-creation limits. The page
  asks `GET /api/status` before people start, and points them to the GitHub issue form (with a
  "Copy my answers" button) when GitHub is limiting or failing.

Code: [src/index.ts](src/index.ts) (routes), [src/submission.ts](src/submission.ts) (form → files),
[src/github.ts](src/github.ts) (App auth, git data API). It reuses `src/lib/schema.ts`,
`src/lib/marketplaces.ts`, `scripts/lib/scaffold.ts` and `scripts/lib/listing-page.ts`. Marketplace
rules and hazards are bundled from `data/` as `src/generated/data.json` (`npm run worker:data`;
a unit test fails if it's out of date). Tests: `tests/unit/worker.test.ts` and
`tests/e2e/submit-online.spec.ts`.

## One-time setup

1. **Cloudflare**: the account with the `unearthed.org.uk` zone, on the Workers Paid plan. Create an
   API token (My Profile → API Tokens) from the **Edit Cloudflare Workers** template, then add:
   *Account → Workers R2 Storage: Edit*, *Account → Queues: Edit* (for what's coming next) and
   *Zone → DNS: Edit* for `unearthed.org.uk` (so the deploy can create `api.unearthed.org.uk`).
   Note the Account ID.

   For the site: in the `unearthed.org.uk` DNS, the apex points at GitHub Pages
   (CNAME `unearthed-report.github.io`, proxied). SSL/TLS mode **Full**, and **Always Use HTTPS** on.
   Optional: a Cache Rule (hostname equals `unearthed.org.uk` → eligible for cache, edge TTL
   10 minutes) so pages are cached at Cloudflare too.

2. **GitHub App** (organisation settings → Developer settings → GitHub Apps):
   - Callback URL: `https://api.unearthed.org.uk/auth/callback`
   - Request user authorization during installation: off. Webhook: inactive.
   - Repository permissions: Contents, Pull requests, Issues: **read and write**. Nothing else.
   - Installed on this repository only. Note the App ID and Client ID; generate a client secret
     and a private key.

3. **Repository settings** → Secrets and variables → Actions:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `CLOUDFLARE_ACCOUNT_ID` | the account ID (this switches deploys on) |
   | Variable | `SUBMIT_APP_ID` | the App ID |
   | Variable | `SUBMIT_APP_CLIENT_ID` | the Client ID |
   | Variable | `SITE_URL`, `API_URL` | optional; default `https://unearthed.org.uk` and `https://api.unearthed.org.uk` |
   | Secret | `CLOUDFLARE_API_TOKEN` | the Cloudflare API token |
   | Secret | `SUBMIT_APP_CLIENT_SECRET` | the client secret |
   | Secret | `SUBMIT_APP_PRIVATE_KEY` | the whole `.pem` file |
   | Secret | `SUBMIT_SESSION_SECRET` | `openssl rand -base64 48` |

4. A **`submission`** label in the repository.

5. **GitHub Pages**: Settings → Pages → Source: GitHub Actions; custom domain `unearthed.org.uk`.

6. **Actions → Deploy → Run workflow.** It validates the data, builds and publishes the site, and
   deploys the Worker. The first Worker deploy creates `api.unearthed.org.uk` (DNS record and
   certificate) and the KV namespace for the limits. After that, every push to `main` deploys both;
   the daily run refreshes only the site.

## Running it locally

1. Create a second GitHub App for development with the callback
   `http://localhost:8787/auth/callback`, installed on a test repository.
2. Copy `worker/.dev.vars.example` to `worker/.dev.vars` and fill it in. Set `GITHUB_REPO`,
   `GITHUB_APP_ID` and `GITHUB_CLIENT_ID` in `wrangler.jsonc`'s `vars` (or pass `--var`).
3. `npm run worker:dev` (serves on http://localhost:8787).
4. In another terminal: `SUBMIT_API=http://localhost:8787 npm run dev`, and open
   http://localhost:4321/guides/submit/online/
