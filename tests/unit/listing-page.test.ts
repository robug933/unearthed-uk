import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeHtml, guessCategory, guessModelCodes, shortTitle } from '../../scripts/lib/listing-page.ts';
import { readSellerPage as extractSellerDetails } from '../../scripts/lib/marketplaces/amazon.ts';
import { extractListingDetails, looksBlocked } from '../../scripts/lib/marketplaces/index.ts';

const amazon = `<html><head><title>Lamp : Amazon.co.uk: Lighting</title></head><body>
<span id="productTitle" class="a-size-large">  Vintage Industrial Lamp &amp; Shade, E27, 40W, T1004  </span>
<span class="a-price"><span class="a-offscreen">£24.99</span></span>
<div tabular-attribute-name="Dispatches from"><span class="a-size-small offer-display-feature-text-message">Long Life Lamp Company</span></div>
<div tabular-attribute-name="Sold by"><span class="a-size-small offer-display-feature-text-message">Long Life Lamp Company</span></div>
<a id="sellerProfileTriggerId" href="/gp/help/seller/at-a-glance.html?ie=UTF8&amp;seller=A1B2C3D4E5F6G7">Long Life Lamp Company</a>
</body></html>`;

describe('listing page reader', () => {
  it('reads an Amazon buy box', () => {
    expect(extractListingDetails(amazon, 'amazon-uk')).toEqual({
      title: 'Vintage Industrial Lamp & Shade, E27, 40W, T1004',
      priceGbp: 24.99,
      sellerName: 'Long Life Lamp Company',
      sellerId: 'A1B2C3D4E5F6G7',
      soldBy: 'third-party',
      fulfilledBy: 'seller',
    });
  });

  it('recognises Amazon selling and shipping itself', () => {
    const html = amazon
      .replace(/Long Life Lamp Company<\/span><\/div>\n<div tabular-attribute-name="Sold by">.*?Long Life Lamp Company/s, 'Amazon</span></div>\n<div tabular-attribute-name="Sold by"><span class="offer-display-feature-text-message">Amazon')
      .replace(/<a id="sellerProfileTriggerId".*?<\/a>/s, '');
    const d = extractListingDetails(html, 'amazon-uk');
    expect(d.soldBy).toBe('marketplace');
    expect(d.fulfilledBy).toBe('marketplace');
    expect(d.sellerName).toBeUndefined();
  });

  it('falls back to JSON-LD, then og:title, then <title>', () => {
    const ld = `<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Desk lamp","offers":{"@type":"Offer","price":"9.50","priceCurrency":"GBP","seller":{"@type":"Organization","name":"Lamps R Us"}}}</script>`;
    expect(extractListingDetails(ld, 'ebay-uk')).toEqual({ title: 'Desk lamp', priceGbp: 9.5, sellerName: 'Lamps R Us' });
    expect(extractListingDetails('<meta property="og:title" content="Lamp &quot;X&quot;">', 'etsy').title).toBe('Lamp "X"');
    expect(extractListingDetails('<title>Brass lamp | eBay</title>', 'ebay-uk').title).toBe('Brass lamp');
  });

  it('spots captcha pages', () => {
    expect(looksBlocked('<form action="/errors/validateCaptcha">')).toBe(true);
    expect(looksBlocked(amazon)).toBe(false);
  });

  it('decodes entities', () => {
    expect(decodeHtml('&pound;5 &#8211; &#x2019;s &amp; &unknown;')).toBe('£5 – ’s & &unknown;');
  });

  it('guesses model codes but skips ratings, sizes and bulb caps', () => {
    expect(guessModelCodes('Vintage Industrial Lamp E27 40W 230V 1.5m 2pcs IP44 GU10 T1004')).toEqual(['T1004']);
    expect(guessModelCodes('LX-200 Desk Lamp (Model ABC123) UK Plug, USB-C')).toEqual(['LX-200', 'ABC123']);
  });
});

describe('listing page reader: details and seller pages', () => {
  it('reads the product details table and the brand byline', () => {
    const html = `<a id="bylineInfo" class="a-link-normal" href="/stores/X">Visit the Luxvista Store</a>
      <table><tr><th class="a-color-secondary a-size-base prodDetSectionEntry">    Model Number   </th>  <td class="a-size-base prodDetAttrValue">    LST-CL-W02-BS   </td></tr>
      <tr><th class="prodDetSectionEntry"> Manufacturer </th><td> Luxvista LED Co., Ltd </td></tr></table>
      <div><span>Dispatches from</span></div><div tabular-attribute-name="Dispatches from&quot;}"> <a href="#"> <span class="a-size-small offer-display-feature-text-message">Amazon</span> </a></div>`;
    expect(extractListingDetails(html, 'amazon-uk')).toMatchObject({
      brand: 'Luxvista',
      modelNumber: 'LST-CL-W02-BS',
      manufacturer: 'Luxvista LED Co., Ltd',
      fulfilledBy: 'marketplace',
    });
  });

  it("reads the seller's business details", () => {
    const html = fs.readFileSync('tests/fixtures/pages/amazon-seller.html', 'utf8');
    expect(extractSellerDetails(html)).toEqual({
      businessName: 'XIAOTU INTERNATIONAL TRADING CO.,LIMITED',
      businessType: 'Privately-owned business',
      vatNumber: 'GB509608088',
      tradeRegisterNumber: '79402699',
      businessAddress: 'RM 162 8/F ETON TOWER 8 HYSAN, AVENUE CAUSEWAY BAY, HONG KONG, 999077, HK',
    });
  });

  it('guesses the category and a short name from the title', () => {
    const t = 'Luxvista E27 Vintage Wooden Table Lamp Base, Industrial Edison Desk Lamp Holder with UK Plug';
    expect(guessCategory(t)).toBe('lamp');
    expect(shortTitle(t)).toBe('Luxvista E27 Vintage Wooden Table Lamp Base');
    expect(guessCategory('4 Gang Extension Lead with USB, 2m')).toBe('extension-lead');
    expect(guessCategory('USB C Charger 20W')).toBe('charger');
  });
});
