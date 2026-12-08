/**
 * npm run brand  →  brand/: the logo, the earth symbol on its own, and social media banners.
 *
 * Everything is drawn from the same shapes as src/components/Logo.astro and the site's Oswald
 * font. SVGs are written directly; PNGs are rendered with Playwright's Chromium (the container has
 * no system fonts, so text can't go through sharp). See brand/README.md for what each file is for.
 * Run it again after changing the logo or the wording; the output is committed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from '@playwright/test';

const OUT = path.resolve('brand');
const INK = '#151515';
const YELLOW = '#ffcc00';
const PAPER = '#f6f4ef';
/** The earth symbol with its top broken off (Logo.astro). */
const STROKES = '<path d="M16 5v4"/><path d="M16 12.5v4.5"/><path d="M7 17h18"/><path d="M10 21.5h12"/><path d="M13 26h6"/>';
const symbol = (colour: string) => `<g stroke="${colour}" stroke-width="3" stroke-linecap="square" fill="none">${STROKES}</g>`;

const svgs: Record<string, string> = {
  // The logo: black symbol on the yellow rounded square (the same as public/favicon.svg).
  'unearthed-logo.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="${YELLOW}"/>${symbol(INK)}</svg>`,
  // The symbol alone, trimmed to its edges, on a transparent background.
  ...Object.fromEntries(
    (
      [
        ['black', INK],
        ['white', '#ffffff'],
        ['yellow', YELLOW],
      ] as const
    ).map(([name, colour]) => [`unearthed-symbol-${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="4 2.5 24 26">${symbol(colour)}</svg>`]),
  ),
  // Square avatar: the symbol small enough to survive a circular crop.
  'unearthed-symbol-yellow-on-black.svg': `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" fill="${INK}"/><g transform="translate(16 16) scale(0.7) translate(-16 -15.5)">${symbol(YELLOW)}</g></svg>`,
};

const font = (pkg: string, file: string) =>
  `data:font/woff2;base64,${fs.readFileSync(path.resolve('node_modules/@fontsource-variable', pkg, 'files', file)).toString('base64')}`;
const FONT_FACE = `@font-face { font-family: Oswald; src: url(${font('oswald', 'oswald-latin-wght-normal.woff2')}); font-weight: 200 700; }`;

async function shoot(browser: Browser, file: string, width: number, height: number, body: string, css = '') {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(
    `<!doctype html><html><head><style>${FONT_FACE}
* { margin: 0; box-sizing: border-box; }
body { width: ${width}px; height: ${height}px; overflow: hidden; background: transparent; }
${css}</style></head><body>${body}</body></html>`,
    { waitUntil: 'load' },
  );
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: path.join(OUT, file), type: 'png', omitBackground: true });
  await page.close();
}

/** An SVG drawn at `width`×`height` (aspect kept). */
const svgPng = (browser: Browser, svgFile: string, width: number, height: number) =>
  shoot(browser, svgFile.replace(/\.svg$/, '.png'), width, height, svgs[svgFile]!.replace('<svg ', `<svg width="${width}" height="${height}" `), 'svg { display: block; }');

// --- Banners: the word in Oswald, white on black --------------------------------------------------

const BANNER_CSS = `
body { background: ${INK}; display: flex; align-items: center; justify-content: center; }
.brand { display: flex; align-items: center; font-family: Oswald; font-weight: 700; line-height: 1; letter-spacing: .04em; text-transform: uppercase; color: ${PAPER}; }`;
const logoSvg = (px: number) => `<svg width="${px}" height="${px}" viewBox="0 0 32 32"><rect width="32" height="32" rx="4" fill="${YELLOW}"/>${symbol(INK)}</svg>`;
const banner = (size: number, withLogo: boolean) =>
  `<div class="brand" style="font-size:${size}px;gap:${Math.round(size * 0.35)}px">${withLogo ? logoSvg(Math.round(size * 1.05)) : ''}<span style="padding-top:${Math.round(size * 0.04)}px">Unearthed</span></div>`;

/**
 * YouTube: the word with its T broken like the logo's earth line, over faint rows of the word, every
 * other row upside down. YouTube crops one 2560×1440 image differently per device: TVs show it
 * all, desktops a 2560×423 strip, phones the 1546×423 middle. The rows stay out of that strip, so
 * smaller screens see just the word.
 */
function youtube(tColour: string, guides: boolean) {
  const word = () => `<span class="w">UNEAR<span class="t">T</span>HED</span>`;
  const row = (i: number) => `<div class="row${i % 2 ? ' flip' : ''}" style="margin-left:${(i % 2) * -520 - 300}px">${Array.from({ length: 6 }, word).join('')}</div>`;
  const guide = (w: number, colour: string, label: string) => `<div class="guide" style="width:${w}px;color:${colour}"><span>${label}</span></div>`;
  const css = `
body { background: ${INK}; position: relative; font-family: Oswald; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
.bg { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: center; }
.row { white-space: nowrap; font-size: 156px; line-height: 1; height: 160px; flex: none; color: #2b2610; }
.row .w { margin-right: .45em; }
.flip { transform: rotate(180deg); }
.t { position: relative; display: inline-block; }
.t::after { content: ''; position: absolute; left: 0; right: 0; top: 54%; height: .045em; background: ${INK}; }
.band { height: 423px; flex: none; display: flex; align-items: center; justify-content: center; }
.hero { font-size: 290px; line-height: 1; color: ${PAPER}; padding-top: .03em; }
.hero .t { color: ${tColour}; }
.guide { position: absolute; height: 423px; border: 4px dashed; left: 50%; top: 50%; transform: translate(-50%, -50%); }
.guide span { position: absolute; left: 12px; top: 6px; font: 600 28px sans-serif; letter-spacing: 0; text-transform: none; }`;
  const body = `<div class="bg">${[0, 1, 2].map(row).join('')}<div class="band"><div class="hero">${word()}</div></div>${[3, 4, 5].map(row).join('')}</div>${
    guides ? guide(2560, '#3fa9f5', 'desktop (2560×423)') + guide(1855, '#7ed957', 'tablet (1855×423)') + guide(1546, '#ff5a5a', 'phone / safe area (1546×423)') : ''
  }`;
  return { body, css };
}

fs.mkdirSync(OUT, { recursive: true });
for (const [file, svg] of Object.entries(svgs)) fs.writeFileSync(path.join(OUT, file), `${svg}\n`);

const browser = await chromium.launch();
await svgPng(browser, 'unearthed-logo.svg', 2048, 2048);
for (const name of ['black', 'white', 'yellow']) await svgPng(browser, `unearthed-symbol-${name}.svg`, 1890, 2048);
await svgPng(browser, 'unearthed-symbol-yellow-on-black.svg', 2048, 2048);

// At twice the size the platforms ask for, so they stay sharp on high-density screens.
await shoot(browser, 'unearthed-banner-3x1.png', 3000, 1000, banner(300, true), BANNER_CSS); // X, Bluesky: 1500×500
await shoot(browser, 'unearthed-banner-3x1-wordmark.png', 3000, 1000, banner(300, false), BANNER_CSS);
await shoot(browser, 'unearthed-banner-linkedin.png', 3168, 792, banner(230, true), BANNER_CSS); // 1584×396
await shoot(browser, 'unearthed-banner-youtube.png', 2560, 1440, banner(220, true), BANNER_CSS);
for (const [file, t, guides] of [
  ['unearthed-youtube-yellow-t.png', YELLOW, false],
  ['unearthed-youtube-white.png', PAPER, false],
  ['unearthed-youtube-crop-guides.png', YELLOW, true],
] as const) {
  const { body, css } = youtube(t, guides);
  await shoot(browser, file, 2560, 1440, body, css);
}
await browser.close();
console.log(`Wrote ${fs.readdirSync(OUT).length} files to brand/`);
