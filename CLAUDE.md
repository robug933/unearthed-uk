# Unearthed — notes for Claude

- **The plan is [PLAN.md](PLAN.md)** (approved 2026-12-07). Phase 1 is built; see README.md for commands and layout. Next: real data for the three draft lamps, then phase 2 once the GitHub home is decided.
- Versions: Astro 7, Tailwind 4, Zod 4, Vitest 5, Playwright 1.65. TypeScript is pinned to 6.0.3 because `@astrojs/check` 0.9 doesn't support TS 7.
- Astro 7's `astro preview` detaches into the background in non-interactive shells; use `npm run serve` (scripts/serve.ts) to serve `dist/` instead. Playwright uses it.
- The container has no system fonts, so sharp can't render text; `npm run og:image` uses Playwright with inlined fonts.
- **Work inside the dev container** ([.devcontainer/](.devcontainer/)), which provides Linux Node 24. On the WSL host, the only `npm` on PATH is the Windows install; don't use it (native modules like sharp break).
- Decisions: scope = electrical products sold to UK buyers (lamps first); name = **Unearthed**; GitHub home **not decided**. `origin` is a private Synology git remote, so GitHub workflows are written but stay inactive until the repo is pushed to GitHub.
- The repo has no commits yet and git defaulted to `master`; make the first commit on `main`.
- Dec 2026 npm registry check: TypeScript 7 (native compiler) is the current release. If `@astrojs/check` or other tooling doesn't support it yet, pin the latest TypeScript that does.
