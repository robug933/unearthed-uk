# Submission Worker

A small Cloudflare Worker behind **Submit evidence online** (`/guides/submit/online/`). People sign
in with GitHub, fill in one form, and the Worker opens a pull request with the same files
`npm run new:report` writes. The pull request's CI checks it like any other.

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
- **Limits:** 12 photos per submission. With a `RATE_LIMIT` KV namespace bound, 5 submissions per
  GitHub account per day (`DAILY_LIMIT`).

Code: [src/index.ts](src/index.ts) (routes), [src/submission.ts](src/submission.ts) (form → files),
[src/github.ts](src/github.ts) (App auth, git data API). It reuses `src/lib/schema.ts`,
`src/lib/marketplaces.ts`, `scripts/lib/scaffold.ts` and `scripts/lib/listing-page.ts`. Marketplace
rules and hazards are bundled from `data/` as `src/generated/data.json` (`npm run worker:data`;
a unit test fails if it's out of date). Tests: `tests/unit/worker.test.ts` and
`tests/e2e/submit-online.spec.ts`.

## One-time setup

You need the GitHub repository and a Cloudflare account (the free plan is enough).

1. **Cloudflare.** Note your *Account ID* (dashboard → Workers & Pages, right-hand side) and your
   workers.dev subdomain. Create an API token from the **Edit Cloudflare Workers** template.
   The Worker will live at `https://unearthed-submit.<subdomain>.workers.dev`.

2. **GitHub App.** Organisation settings → Developer settings → GitHub Apps → New GitHub App:
   - Name: e.g. *Unearthed submissions*. Homepage: the site's URL.
   - Callback URL: `https://unearthed-submit.<subdomain>.workers.dev/auth/callback`
   - Leave "Request user authorization (OAuth) during installation" **off**. Webhook: **inactive**.
   - Repository permissions: **Contents: read and write**, **Pull requests: read and write**,
     **Issues: read and write** (for the label). Nothing else; no account permissions.
   - Where can it be installed: **Only on this account**.

   Then: note the *App ID* and *Client ID*, generate a *client secret*, generate a *private key*
   (downloads a `.pem`), and **Install App** on the Unearthed repository only.

3. **Repository settings** → Secrets and variables → Actions:

   | Kind | Name | Value |
   |---|---|---|
   | Variable | `CLOUDFLARE_ACCOUNT_ID` | the account ID (this switches the workflow on) |
   | Variable | `SUBMIT_API` | `https://unearthed-submit.<subdomain>.workers.dev` |
   | Variable | `SUBMIT_APP_ID` | the App ID |
   | Variable | `SUBMIT_APP_CLIENT_ID` | the Client ID |
   | Secret | `CLOUDFLARE_API_TOKEN` | the Cloudflare API token |
   | Secret | `SUBMIT_APP_CLIENT_SECRET` | the client secret |
   | Secret | `SUBMIT_APP_PRIVATE_KEY` | the whole `.pem` file, pasted as is |
   | Secret | `SUBMIT_SESSION_SECRET` | a long random string: `openssl rand -base64 48` |

   Optional: `SUBMIT_PAGE` if the form isn't at `<Pages URL>/guides/submit/online/` (e.g. a
   custom domain set up after Pages).

4. Create a **`submission`** label in the repository (the Worker adds it to each pull request).

5. Run **Actions → Deploy submission Worker → Run workflow**, then **Deploy** (the site), so the
   site is rebuilt with `SUBMIT_API` and shows the form.

After that, the Worker redeploys whenever its code, the marketplaces or the hazards change on `main`.

**Optional daily limit:** `npx wrangler kv namespace create RATE_LIMIT`, then uncomment the
`kv_namespaces` block in [wrangler.jsonc](wrangler.jsonc) with the ID it prints.

## Running it locally

1. Create a second GitHub App (or OAuth callback) for development with the callback
   `http://localhost:8787/auth/callback`, installed on a test repository.
2. Copy `worker/.dev.vars.example` to `worker/.dev.vars` and fill it in. Set `GITHUB_REPO`,
   `GITHUB_APP_ID` and `GITHUB_CLIENT_ID` in `wrangler.jsonc`'s `vars` (or pass `--var`).
3. `npm run worker:dev` (serves on http://localhost:8787).
4. In another terminal: `SUBMIT_API=http://localhost:8787 npm run dev`, and open
   http://localhost:4321/guides/submit/online/
