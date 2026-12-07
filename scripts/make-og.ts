/**
 * npm run og:image  →  public/og.png (1200×630), the site-wide social preview image.
 *
 * Rendered with Playwright's Chromium so it can use the same self-hosted fonts as the site.
 * Run it again after changing the wording or design; the output is committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

// Inline the fonts: a page made with setContent() can't load file:// URLs.
const font = (pkg: string, file: string) =>
  `data:font/woff2;base64,${fs.readFileSync(path.resolve('node_modules/@fontsource-variable', pkg, 'files', file)).toString('base64')}`;

const html = `<!doctype html><html><head><style>
@font-face { font-family: Oswald; src: url(${font('oswald', 'oswald-latin-wght-normal.woff2')}); font-weight: 200 700; }
@font-face { font-family: Inter; src: url(${font('inter', 'inter-latin-wght-normal.woff2')}); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1200px; height: 630px; background: #151515; color: #f6f4ef; font-family: Inter; position: relative; overflow: hidden; }
.stripes { position: absolute; left: 0; right: 0; height: 28px; background: repeating-linear-gradient(-45deg, #ffcc00 0 22px, #151515 22px 44px); }
.top { top: 0 } .bottom { bottom: 0 }
.wrap { position: absolute; inset: 28px 0; padding: 64px 80px; display: flex; flex-direction: column; justify-content: center; }
.brand { display: flex; align-items: center; gap: 20px; font-family: Oswald; font-weight: 700; font-size: 44px; letter-spacing: .04em; text-transform: uppercase; }
h1 { font-family: Oswald; font-weight: 700; font-size: 104px; line-height: 1.02; text-transform: uppercase; margin-top: 36px; }
h1 span { background: #ffcc00; color: #151515; padding: 4px 14px 0; display: inline-block; margin-top: 10px; }
p { margin-top: 30px; font-size: 30px; color: #c9c7c0; }
</style></head><body>
<div class="stripes top"></div>
<div class="wrap">
  <div class="brand"><svg width="60" height="60" viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="#ffcc00"/><g stroke="#151515" stroke-width="3" stroke-linecap="square" fill="none"><path d="M16 5v4"/><path d="M16 12.5v4.5"/><path d="M7 17h18"/><path d="M10 21.5h12"/><path d="M13 26h6"/></g></svg>Unearthed</div>
  <h1>Reported as dangerous.<br><span>Still on sale.</span></h1>
  <p>Evidence of unsafe electricals sold online to UK buyers.</p>
</div>
<div class="stripes bottom"></div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'public/og.png', type: 'png' });
await browser.close();
console.log('Wrote public/og.png');
