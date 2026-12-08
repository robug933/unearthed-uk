# Unearthed: public evidence site for dangerous electricals sold online in the UK

> **Status (2026-12-07):** phase 1 built (not yet committed). The site, validator, scaffolder, tests and workflows all work; the three lamps are drafts waiting for real ASINs, sellers, photos and Amazon's replies. Next: fill in the lamp data, then decide the GitHub home (phase 2).

## Context

You bought metal lamps on Amazon UK (T1004, T1013, and a Luxvista wooden lamp with a UK plug). They carry a CE mark but have **no earth**: nothing is connected to the plug's earth pin, yet the metal body can be touched. Amazon's position is "we're a marketplace, it's the seller's problem", and its report-a-problem route has refused too.

**The goal:** a good-looking public site, generated from a GitHub repo, that collects **hard-to-dispute evidence** of dangerous electricals sold by UK online retailers and marketplaces. It names the marketplaces, sellers and listings, and tracks how long each stays on sale after being reported. Members of the public add evidence through pull requests, made easy by a form that turns into a pull request. The same physical product listed in many places (different ASINs, marketplaces or brand names) is grouped into one product.

**Why it can work:**
- Marketplaces do pull listings when credible, organised evidence goes public. Electrical Safety First's 2026 investigations (travel adaptors, outdoor heaters) got listings removed on AliExpress, eBay and others.
- The UK legal gap Amazon is hiding behind is being closed. The Product Regulation and Metrology Act 2025 lets the government put safety duties on online marketplaces. The consultations closed in June 2026, but the secondary legislation is not yet in force. A well-structured public dataset is exactly what campaigners, journalists and the Business & Trade Committee can use.

**Decisions made:**
- Scope is **any electrical product sold to UK buyers**, starting with lamps.
- Working name is **Unearthed**.
- **Where it goes on GitHub is decided later.** Build locally against the Synology remote first. Every GitHub-specific part is written ready to switch on.

---

## Guiding principles (these protect both the site's impact and you)

1. **Credibility is the weapon.** The site should read like a Which?-style investigation, not a rant. Report the facts ("the earth pin had no conductor attached; the metal body showed open circuit to the earth pin") and let the reader get angry. No "scam" or "criminal" language. This goes into the contributor style guide and the PR review checklist.
2. **Every claim is tied to evidence on the page.** Each finding links to the photos that prove it. Unproven findings are not published.
3. **Right of reply and corrections are built in.** Sellers and marketplaces can file a response, which is published next to the report. There is a public corrections log.
   - Under the Defamation Act 2013 (England & Wales), truth, honest opinion and public interest are the defences. Companies must show serious financial loss to sue.
   - This is not legal advice. Before naming small sellers at scale, a one-off check with a media lawyer is worth considering.
4. **Privacy by default.**
   - All photo metadata (EXIF and GPS) is removed automatically. CI fails if any is left.
   - There is redaction guidance for order screenshots.
   - Submitters can be credited as "anonymous". The site warns that the GitHub PR route itself is public.
5. **Safe testing only.** The "how to check" guide covers unplugged tests only: continuity from the earth pin to the metal body, and opening the plug top. There is no live testing, and no dismantling beyond the plug and user-accessible covers.
6. **Data first.** The YAML and Markdown files in the repo are the database. The site, JSON API, CSV and RSS are all generated from them, so anyone (ESF, Which?, journalists) can reuse the data under CC BY 4.0.

---

## Tech stack

| Concern | Choice | Why |
|---|---|---|
| Site generator | **Astro** (current major), TypeScript, static output | Content collections with Zod schemas make the data contract checked at build time. Small JS islands only where needed. |
| Styling | Tailwind CSS v4, self-hosted fonts | Quick to make it look sharp. No CDN, so no tracking. |
| Search and filters | **Pagefind** | Static full-text search plus filters (marketplace, hazard, status, category) with no server. |
| Images | Normalised JPEGs in the repo; Astro/sharp builds responsive WebP versions | Fits GitHub Pages limits (see the image budget below). |
| Photo viewer | PhotoSwipe | Good mobile zoom for evidence photos. |
| Tests | Vitest (validation, metrics, URL parsers); Playwright smoke tests | |
| Hosting | GitHub Pages via `actions/deploy-pages`, on **unearthed.org.uk** behind Cloudflare (proxy and cache); the API Worker on **api.unearthed.org.uk** (see worker/README.md). The base path still comes from an env var, so a build also works under a sub-path such as `org.github.io/unearthed`. | |
| Node / package manager | Node 24 LTS, npm (simplest for contributors) | |

---

## Data model (the core design)

```
Marketplace ─< Seller
     │           │
     └──< Listing >──── Product   (one physical design, many listings/brands)
             │
             └──< Report (one person's purchase + evidence) ──< Finding (hazard code + photos)
                                                            └──< Action (who they told, what was said)
```

- **Marketplace** (`data/marketplaces/amazon-uk.yaml`)
  - Name, type (`marketplace` | `retailer`), country, homepage, where to report a safety issue on it.
  - A **URL parser** that pulls out the listing ID: the ASIN from `/dp/` or `/gp/product/`, the eBay `/itm/` number, the Temu goods ID, and so on.
  - Seed list: Amazon UK, eBay UK, Temu, AliExpress, TikTok Shop, OnBuy, ManoMano, Fruugo, Etsy, Shein, Wish, B&Q Marketplace, Debenhams.
- **Seller** (`data/sellers/amazon-uk/<seller-id>.yaml`)
  - Display name, marketplace seller ID, and the business name and address shown on the listing.
  - Optional `same_as` links to the same business on other marketplaces.
- **Listing** (`data/listings/<marketplace>/<native-id>.yaml`): the file path is the unique key, which gives **hard deduplication**.
  - `product`, `url`, `title_as_listed`, `seller`.
  - **`sold_by` and `fulfilled_by`.** "Fulfilled by Amazon" means Amazon stored and shipped the item, which weakens its "just a marketplace" defence. This is a strong data point to collect.
  - `checks[]`: sightings of whether it is still on sale, each with date, status (`live`/`unavailable`/`removed`), price and an archive.org link.
  - `relisted_from`: catches a listing that was taken down and put back up under a new ID.
- **Product** (`data/products/<slug>.yaml`): the physical design, grouped across listings, marketplaces and brand names.
  - `category` (lamp, charger, heater, adaptor, extension-lead, …).
  - `identifiers`: model codes like `T1004`, brand names, EANs.
  - `hero_photo`.
  - `merged_into` for duplicates. The old URL becomes a redirect page.
- **Report** (`data/reports/<YYYY>/<YYYY-MM-DD-xxxx>/report.md` plus `photos/`): one person's purchase.
  - `listing`, purchase date, price, markings on the product (CE/UKCA/none), `submitted_by`.
  - `findings[]`: a hazard code, a description, and the photos that prove it.
  - `actions[]`: date, who they told (marketplace, seller, Trading Standards via Citizens Advice), reference number, outcome (`declined`/`ignored`/`refunded`/`listing-removed`/`pending`), and a verbatim quote with a screenshot.
  - The Markdown body is the person's own account.
  - `verification` is set by a maintainer: `reviewed` (evidence checked at merge), `corroborated` (two or more independent reports, or reproduced by a maintainer), or `official` (recall, Trading Standards action, or removal citing safety).
- **Hazard taxonomy** (`data/hazards.yaml`, owned by maintainers). Each hazard has a severity of `critical` (shock or fire risk in normal use), `serious` or `compliance`. Each gets its own guide page with the relevant law and a safe way to check for it. Starting set:
  - `no-earth-connection`
  - `earth-continuity-fail`
  - `insulated-earth-pin-on-class-i`
  - `plug-not-bs1363`
  - `fuse-missing-or-wrong`
  - `pin-sleeves-missing`
  - `live-parts-accessible`
  - `no-cord-anchorage`
  - `cable-abrasion-risk` (flex through metal pipe with no bush)
  - `undersized-or-cca-conductors`
  - `overheating`
  - `missing-trader-markings` (no UK importer name or address)
  - `suspect-conformity-marking` (CE/UKCA)
  - `no-safety-instructions`
  - `listing-misleading`
- **Regulations** (`data/regulations.yaml`): Electrical Equipment (Safety) Regulations 2016, Plugs and Sockets etc. (Safety) Regulations 1994, General Product Safety Regulations 2005, BS EN 60598 (luminaires), Consumer Rights Act 2015, and the Product Regulation and Metrology Act 2025. Each entry has a link and a plain-English summary. These are written carefully and cite their sources.

**Handling the same product listed in different places:**
1. Same marketplace and ID means the same file. CI rejects a duplicate and tells the submitter to add their report to the existing listing.
2. A product groups listings by physical design. Validation and the bot suggest likely matches by comparing model-code and brand identifiers, title word overlap, and a perceptual hash of photos. A maintainer confirms the match and sets `merged_into`.
3. Sellers link across products, so you get pages like "this seller has 6 dangerous products".

**Computed at build** (`src/lib/metrics.ts`):
- For each listing: `first_reported`, `last_confirmed_live` and **days on sale since first reported**. The site renders the date in the page and counts up in the browser, so it never goes stale.
- For each marketplace: products, live listings, reports, safety reports it refused, and median days to removal.
- Site-wide counters for the home page.

---

## Repo layout

```
data/                    marketplaces/ sellers/ products/ listings/ reports/ hazards.yaml regulations.yaml
src/content.config.ts    Zod schemas = the data contract (also exported as JSON Schema)
src/lib/                 marketplaces.ts (URL→ID parsers, shared by site/validator/bot), metrics.ts,
                         links.ts (base-path-aware URLs), images.ts (single place to swap image host later)
src/components/          ProductCard, HazardBadge, OnSaleCounter, EvidenceGallery, Timeline,
                         MarketplaceScorecard, StatTile, Callout, Redirect
src/pages/               index, products/[slug], marketplaces/[id], sellers/[mp]/[id], hazards/[code],
                         guides/{check-your-product,own-one,report-it,submit,evidence-standard},
                         about/{methodology,right-of-reply,corrections,privacy,legal},
                         api/v1/*.json.ts, feed.xml.ts, downloads/unearthed.csv.ts
scripts/                 validate.ts, new-report.ts (interactive scaffolder), normalise-images.ts,
                         dedupe-hints.ts, issue-to-pr.ts (phase 2)
tests/                   vitest unit tests + fixtures/{valid,invalid}; playwright smoke
.github/                 ISSUE_TEMPLATE/*.yml, PULL_REQUEST_TEMPLATE.md, workflows/{ci,deploy}.yml
README.md CONTRIBUTING.md CODE_OF_CONDUCT.md LICENSE (MIT, code) LICENSE-CONTENT (CC BY 4.0, data+photos)
```

---

## The site (design direction)

- **Look:**
  - Clean, investigative, mobile-first: off-white and near-black, with one hazard accent (safety yellow and black) used sparingly for warning stripes and badges, and red for "still on sale".
  - A condensed display face for headlines and a neutral sans for body text.
  - Dark mode, WCAG AA throughout.
- **Home page:**
  - Headline counters: products, listings, **listings still on sale after being reported**, and marketplaces.
  - Latest reports.
  - **Marketplace scoreboard.**
  - Two calls to action: "Check your product" and "Submit evidence".
- **Product page** (the page people share):
  - Hero photo and hazard badges.
  - A red "ON SALE: 37 days since first reported" counter.
  - "Seen on" list: each marketplace, listing, seller and status.
  - Evidence gallery with captions linked to findings.
  - Timeline: bought, then reported to the marketplace (with their verbatim reply), then reported to Trading Standards, then still on sale.
  - An "Own one of these?" box.
  - Share links.
- **Marketplace page:** a scorecard with the refused-reports quote wall, live versus removed listings, and median days to removal.
- **Seller page:** every product and listing linked to that seller.
- **Hazard pages:** what the hazard is, why it is dangerous, how to check safely (unplugged), and the relevant law.
- **Guides:**
  - Check your product.
  - Own one? (stop using it, keep it as evidence, refund rights under the Consumer Rights Act, chargeback).
  - Report it (Citizens Advice consumer helpline in England & Wales, Advice Direct Scotland, or your district council in Northern Ireland, which pass it to Trading Standards).
  - Submit evidence.
  - Evidence standard.
- **Machine-readable outputs:**
  - `/api/v1/{stats,products,products/<slug>,listings,listing-index,marketplaces,sellers,hazards}.json`. `listing-index` maps `amazon-uk:B0…` to a product, which a future browser extension can use.
  - Published JSON Schema.
  - `/feed.xml`.
  - `/downloads/unearthed.csv`.
- **Social preview images:** one site-wide image in phase 1, and an auto-generated card per product in phase 2 (photo, hazard and days-on-sale counter) so shares look striking.

---

## Contribution flows

1. **Direct PR (technical users):** run `npm run new:report`, which asks for the listing URL, works out the marketplace and ID, reuses an existing listing or product if there is one, and scaffolds the files. Add photos, then `npm run validate`, then open the PR. The PR template has a checklist: own photos licensed CC BY 4.0, personal info redacted, tested unplugged, statements true.
2. **Issue form → bot PR (everyone else; phase 2, needs GitHub).** A friendly GitHub Issue Form has these fields:
   - marketplace (dropdown) and listing URL
   - product type
   - what's wrong (hazard checkboxes)
   - how you checked
   - photos (drag and drop)
   - what the retailer said
   - Trading Standards reference
   - consent ticks

   An Action then:
   - parses the issue;
   - downloads the attachments;
   - normalises the images (rotates them, strips metadata, resizes to at most 2000px);
   - matches the URL to a listing using the shared parsers, reusing an existing listing or product or creating draft ones;
   - opens a PR and links it back on the issue.

   Maintainers review and merge, and the site rebuilds.
3. **Small update forms:**
   - "Still on sale?" check-in, which adds an entry to the listing's `checks[]`.
   - "Right of reply", for sellers or marketplaces.
   - "Correction".

**Automation security:** issue text is untrusted, so it is never put straight into `run:` steps (it is read from the event JSON in Node). Actions are pinned by SHA with minimal permissions. Fork PRs build with read-only access, and comments are posted by a separate `workflow_run` job.

**Image budget:** GitHub Pages allows about 1 GB of published site.
- Stored photos are about 1600–2000px JPEGs at roughly 250–400 KB, and only two WebP versions are built from each. That allows several hundred reports.
- All image URLs go through `src/lib/images.ts`, so moving photos to Cloudflare R2 later is a one-file change.

---

## Delivery phases

**Where things stand (2026-12-08).**
- **Phase 1:** done, and live at https://unearthed.org.uk.
- **Phase 2:** largely delivered, in a different form than planned:
  - a Cloudflare Worker and GitHub App took the place of the issue-form bot;
  - product matching and the "Is it already on Unearthed?" check took the place of `dedupe-hints.ts`;
  - daily listing checks take Wayback snapshots.
- **Phase 4:** the custom domain is done early. The Worker and GitHub App that its submitter route needs exist too, but submitting online still needs a GitHub sign-in, so the "without a GitHub account" route isn't done.

CLAUDE.md keeps the current list of what's next. The phases below are the original plan.

### Phase 1: launchable MVP (built locally on approval, against the Synology remote)
1. Set up the repo with `main` as the first branch:
   - Astro, TypeScript, Tailwind, Pagefind, Vitest and Playwright.
   - Licences, README, CONTRIBUTING (including the style guide and evidence standard) and Code of Conduct.
2. Zod schemas in `src/content.config.ts`, plus `scripts/validate.ts`. The validator checks:
   - the schema;
   - that every reference resolves (listing→product, report→listing, photo files exist, hazard codes are known);
   - that listing IDs match their filename and are unique;
   - that photos have **no EXIF/GPS** and are under the size limit.
3. Seed data:
   - marketplaces, the hazard taxonomy and the regulations;
   - **your 3 lamps** as products, listings and reports, marked `draft: true` until you supply the real ASINs, sellers, photos and Amazon's replies.
4. All pages listed above, the evidence gallery, the counters, the scoreboard, Pagefind search with filters, the JSON/CSV/RSS outputs and the site-wide social image.
5. The `new:report` scaffolder, the PR template and the issue form YAMLs, ready to use.
6. `ci.yml` (validate, test, build, link check) and `deploy.yml` (Pages). They are inert until the repo is pushed to GitHub.

### Phase 2: easy submissions and duplicate handling (once on GitHub)
- The issue-form-to-PR bot.
- `dedupe-hints.ts`, which posts a "possible match" comment on PRs.
- The "still on sale" and right-of-reply forms.
- archive.org snapshots of new listing URLs taken automatically on merge.
- Per-product social cards.
- Optional PR previews.
- A nightly rebuild.

### Phase 3: pressure tools
- A complaint and report **letter generator**, pre-filled with the listing, hazards, law and evidence links.
- A printable **evidence pack** per product for Trading Standards.
- A press page with stats and data downloads.
- Outreach: Electrical Safety First, Which?, the Business & Trade Committee, and the PRaM Act secondary-legislation process.

### Phase 4: stretch
- A browser extension or bookmarklet that warns when you open a known-dangerous listing, using `listing-index.json`.
- A route for submitters without a GitHub account (a Cloudflare Worker plus a GitHub App).
- Matching photos across marketplaces.
- A custom domain.

---

## Verification (phase 1)

- `npm run validate`:
  - passes on the seed data;
  - fails with clear messages on each file in `tests/fixtures/invalid/` (bad reference, duplicate ID, GPS EXIF photo, unknown hazard).
- `npm test`: Vitest covers the URL parsers (ASIN, eBay and other URL variants), metrics (days on sale, median days to removal) and validation rules.
- `npm run build && npm run preview`, then click through:
  - home, a product, a marketplace, a seller, a hazard, the guides and search;
  - at mobile and desktop widths;
  - in dark and light mode.
- The JSON endpoints are checked against the published schema.
- Build with both `BASE_PATH=/unearthed` and `BASE_PATH=/`, then run the link checker and Playwright smoke tests to prove the links work under both.
- A Lighthouse check aiming for 95+ on accessibility and performance.

---

## What I need from you (it can arrive during the build)

- For each lamp:
  - the listing URL or ASIN, and the seller name and ID (from "Sold by");
  - whether it was "Fulfilled by Amazon";
  - order date and price;
  - photos: as delivered, labels and markings, plug opened showing the empty earth terminal, and the meter showing open circuit from earth pin to metal body (unplugged);
  - screenshots or text of Amazon's refusals.
- **Not code, but worth doing now:**
  - Keep the lamps unplugged as evidence; Trading Standards may want one.
  - Report them through the Citizens Advice consumer helpline (0808 223 1133, or its online form), which passes reports to Trading Standards. The reference number makes your report much stronger.

## Sources
- PRaM Act 2025 and the 2026 consultations: [Cooley](https://products.cooley.com/2026/04/17/uk-product-safety-overhaul-opss-consults-on-core-framework-reforms-and-new-enforcement-toolkit/), [Lewis Silkin](https://www.lewissilkin.com/insights/2026/06/01/uk-government-consults-on-proposals-to-reform-the-uks-general-product-safety-fra-102mzh8?page=799), [HSF Kramer](https://www.hsfkramer.com/ru/notes/tmt/2026-posts/from-passive-host-to-proactive-gatekeeper-online-marketplaces-in-the-spotlight)
- Reporting routes: [GOV.UK reporting product safety issues](https://www.gov.uk/guidance/consumer-products-reporting-product-safety-issues), [Citizens Advice: Trading Standards](https://www.citizensadvice.org.uk/consumer/protection-for-the-consumer/trading-standards/), [ESF: who to report to](https://www.electricalsafetyfirst.org.uk/guidance/your-questions-answered/questions/who-do-i-report-a-unsafe-product-to)
- ESF marketplace investigations: [ITV, July 2026](https://www.itv.com/news/2026-07-28/highly-dangerous-travel-adaptors-found-for-sale-to-uk-consumers), [Express & Star](https://www.expressandstar.com/uk-news/safety-warning-over-outdoor-electric-products-bought-from-online-marketplaces-5772832), [Business & Trade Committee evidence](https://committees.parliament.uk/oralevidence/17844/pdf/)
