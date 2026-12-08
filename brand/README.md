# Brand

The Unearthed logo, the earth symbol on its own, and social media banners. All made by
`npm run brand` ([scripts/make-brand.ts](../scripts/make-brand.ts)) from the same shapes as
[src/components/Logo.astro](../src/components/Logo.astro) and the site's font (Oswald, bold,
upper case). Change the script and run it again rather than editing the files.

The mark is the earth symbol with its top broken off: a missing earth connection.

Colours: yellow `#ffcc00`, near-black `#151515`, off-white `#f6f4ef`.

## Logo and symbol

| File | What | Use |
|---|---|---|
| `unearthed-logo.svg` / `.png` | Black symbol on the yellow rounded square (the favicon) | The logo anywhere square corners are fine; 2048×2048, transparent corners |
| `unearthed-symbol-yellow-on-black.svg` / `.png` | Yellow symbol on a black square, with room round it | Profile pictures: survives a circular crop |
| `unearthed-symbol-black.svg` / `.png` | The symbol alone, transparent | On light backgrounds |
| `unearthed-symbol-white.svg` / `.png` | The same, white | On dark backgrounds |
| `unearthed-symbol-yellow.svg` / `.png` | The same, yellow | On dark backgrounds |

## Banners

All at twice the size the platforms ask for, so they stay sharp on high-density screens.

| File | Size | Use |
|---|---|---|
| `unearthed-banner-3x1.png` | 3000×1000 | X and Bluesky headers: logo and name |
| `unearthed-banner-3x1-wordmark.png` | 3000×1000 | The same, name only |
| `unearthed-banner-linkedin.png` | 3168×792 | LinkedIn page banner |
| `unearthed-banner-youtube.png` | 2560×1440 | YouTube, plain: logo and name |
| `unearthed-youtube-yellow-t.png` | 2560×1440 | YouTube: the name with its T broken like the earth symbol (in yellow), over faint rows of the name, every other row upside down |
| `unearthed-youtube-white.png` | 2560×1440 | The same with a white T |
| `unearthed-youtube-crop-guides.png` | 2560×1440 | Not for upload: shows what each device crops to |

YouTube shows one image cropped differently per device: TVs show all of it, desktops a 2560×423
strip across the middle, phones the 1546×423 centre. The faint rows stay out of that strip, so
smaller screens see just the name and TVs get the pattern.
