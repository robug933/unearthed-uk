# Unearthed — notes for Claude

- **The plan is [PLAN.md](PLAN.md)** (approved 2026-12-07). Next step: build phase 1 as described there.
- **Work inside the dev container** ([.devcontainer/](.devcontainer/)), which provides Linux Node 24. On the WSL host, the only `npm` on PATH is the Windows install; don't use it (native modules like sharp break).
- Decisions: scope = electrical products sold to UK buyers (lamps first); name = **Unearthed**; GitHub home **not decided**. `origin` is a private Synology git remote, so GitHub workflows are written but stay inactive until the repo is pushed to GitHub.
- The repo has no commits yet and git defaulted to `master`; make the first commit on `main`.
- Dec 2026 npm registry check: TypeScript 7 (native compiler) is the current release. If `@astrojs/check` or other tooling doesn't support it yet, pin the latest TypeScript that does.
