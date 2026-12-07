import { describe, expect, it } from 'vitest';
import { decodeHtml, extractListingDetails, guessModelCodes, looksBlocked } from '../../scripts/lib/listing-page.ts';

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
