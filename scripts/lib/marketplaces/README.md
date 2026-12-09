# Marketplace adapters

How Unearthed reads a listing on each marketplace: for the online form's lookup, for
`npm run new:report`, and for the daily check that a listing is still on sale.

There are two layers:

1. **Recognising a link is data.** `data/marketplaces/<id>.yaml` says which domains belong to the
   marketplace, how to find the listing ID in a link, and the clean link for an ID. That's all the
   "Is it already on Unearthed?" check, submissions and the daily check need to know which listing
   a link is. No code.
2. **Reading a listing is code, only where needed.** Every marketplace is read with the generic
   readers ([generic.ts](generic.ts): schema.org JSON-LD, Open Graph tags, the page title). An
   adapter adds only what's particular to one site.

## Files

| File | What it does |
|---|---|
| [index.ts](index.ts) | The registry (`ADAPTERS`, by marketplace ID) and everything callers use: `lookUpListing`, `checkListingStatus`, `extractListingDetails`, `classifyListingPage`, `looksBlocked` |
| [types.ts](types.ts) | `MarketplaceAdapter`, `LookupContext` (who's asking, API keys, where requests are recorded), `LookupEvent`, the outcomes |
| [measure.ts](measure.ts) | `measured()`: times a request and records its outcome |
| [generic.ts](generic.ts) | Readers for any page, and the signs of a blocked or ended page common to many sites |
| [amazon.ts](amazon.ts) | Amazon UK: buy box, product details table, seller profile page |
| [ebay.ts](ebay.ts) | eBay UK: the official Browse API when its keys are set; the page otherwise |
| [unearthed-test.ts](unearthed-test.ts) | The test shop on our own site, `/test-products/<id>/` (src/lib/test-shop.ts), for trying the form and the checks |

## Adding a marketplace

1. Add `data/marketplaces/<id>.yaml` (see the others). Run `npm run worker:data` and the tests.
   Often that's all: the generic readers get the title and price from many sites.
2. If the page needs more, add `<id>.ts` exporting a `MarketplaceAdapter` and list it in `ADAPTERS`
   in [index.ts](index.ts). Everything in an adapter is optional:

   ```ts
   export const example: MarketplaceAdapter = {
     titleSuffix: /\s*\|\s*Example Shop\b.*$/i,        // "Lamp | Example Shop" → "Lamp"
     blocked: [/Please verify you are a human/i],        // a bot check, not the page
     removed: [/This product has been removed/i],        // the listing is gone
     unavailable: [/Currently out of stock/i],           // there, but can't be bought
     readListingPage: (html) => ({ sellerName: … }),     // wins over the generic readers
     sellerPage: { url: (id) => `https://…/seller/${id}`, read: (html) => ({ businessName: … }) },
     api: { enabled: (ctx) => !!ctx.credentials?.example, getListing: async (id, ctx) => … },
   };
   ```

   If only the title needs tidying, a one-line entry in `ADAPTERS` does it (see Etsy).
3. Test it with a saved page: put the HTML in `tests/fixtures/pages/` (remove anything personal,
   such as a "Deliver to" name or postcode) and assert what's read from it, as
   `tests/unit/listing-page.test.ts` does for Amazon. When the marketplace changes its pages, that
   test fails and points at the adapter to fix.

An official API is better than the page when there is one: no blocking, and usually more detail.
Put its keys in `LookupContext['credentials']`, read them in `worker/src/lookups.ts` (Worker
secrets, set by `.github/workflows/deploy.yml`) and `credentialsFromEnv` in [index.ts](index.ts)
(scripts on your computer), and if the API fails for any reason except "no such listing", return
the failure: the page is tried instead.

## Rules

- **Never throw.** A marketplace being down, slow or blocking us is normal. Return a failure, and
  callers carry on: the form asks the person for the details, the daily check skips the listing.
- **Never call a listing removed unless the marketplace says so** (HTTP 404 or 410, a clear
  "ended" message, or the API's "no such listing"). A page we can't read is skipped.
- **Keep only business details.** A seller's published business name, address and registration
  numbers, yes; a contact person's name, email address or phone number, never.
- **Every request goes through `measured()`** with the marketplace, what was fetched (`listing`,
  `seller`, `token`, `archive`) and how (`page`, `api`, `wayback`). In the Worker they're written
  to Workers Analytics Engine (`worker/src/lookups.ts`); `npm run stats:lookups` shows success
  rates and timings, so we can see when a marketplace starts blocking us.
