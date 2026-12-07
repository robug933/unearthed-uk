# Unearthed — notes for Claude

- **The plan is [PLAN.md](PLAN.md)** (approved 2026-12-07). Phase 1 is built; see README.md for commands and layout. Next (agreed 2026-12-07): (A) domain: site on Pages + Worker on api. — done in code; (B) queue-backed submissions with photos in R2 named by SHA-256 and only the hash in git; (C) daily listing checks via Cron with Wayback snapshots; then Email Routing + Web Analytics.
- Versions: Astro 7, Tailwind 4, Zod 4, Vitest 5, Playwright 1.65. TypeScript is pinned to 6.0.3 because `@astrojs/check` 0.9 doesn't support TS 7.
- Astro 7's `astro preview` detaches into the background in non-interactive shells; use `npm run serve` (scripts/serve.ts) to serve `dist/` instead. Playwright uses it.
- The container has no system fonts, so sharp can't render text; `npm run og:image` uses Playwright with inlined fonts.
- **Work inside the dev container** ([.devcontainer/](.devcontainer/)), which provides Linux Node 24. On the WSL host, the only `npm` on PATH is the Windows install; don't use it (native modules like sharp break).
- Decisions: scope = electrical products sold to UK buyers (lamps first); name = **Unearthed**; GitHub home = **github.com/unearthed-report/uk** (remote `upstream`; `origin` is still the private Synology remote). Site: **https://unearthed.org.uk** on GitHub Pages, proxied/cached by Cloudflare (domain registered on Cloudflare). API Worker (worker/) on **https://api.unearthed.org.uk**. Both deployed by `.github/workflows/deploy.yml`. The user chose this over serving the site from the Worker (2026-12-07).
- Web submission (2026-12-07): option B chosen: a Cloudflare Worker + GitHub App (sign in with GitHub, the App opens the PR, commit authored as the user). Code in [worker/](worker/), deployed by `.github/workflows/deploy.yml`; one-time setup in worker/README.md.
- The user's git email is a GitHub noreply address on purpose; don't change it or put their personal email in commits.
- Dec 2026 npm registry check: TypeScript 7 (native compiler) is the current release. If `@astrojs/check` or other tooling doesn't support it yet, pin the latest TypeScript that does.
