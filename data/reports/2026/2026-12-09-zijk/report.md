---
# Who you told: add an entry under actions: for each report you made, e.g.
#   - { date: 2026-12-09, to: marketplace, organisation: Amazon UK customer service, outcome: declined, quote: 'their reply word for word' }
listing: amazon-uk/B07M67WML5
purchased: 2026-12-01
price_gbp: 45.99
markings: []
submitted: 2026-12-09
submitted_by: "@rossbuggins"
verification: reviewed
photos:
  - file: 01-product-the-product.jpg
    caption: the product
    kind: product
    sha256: 7afd945f5f09cdcce1defce3316469c63d5af4ec8235afbc211ea65e0359bfc4
  - file: 02-product-double-insulation-mark.jpg
    caption: double insulation mark
    kind: product
    sha256: 6e849a0676af96789b1e31985b33868a226066aa5349bc2e065fe74c8d3665bf
  - file: 03-product-core-running-through-metal.jpg
    caption: core running through metal
    kind: product
    sha256: 9bb6dde6ab1970d4dc4667261c139683aeb2a20e4c881f490db4448658e004a5
  - file: 04-product-unscrew-by-hand.jpg
    caption: unscrew by hand
    kind: product
    sha256: 90e628ca1bc43dd47cfc936129d60e71523250de49e162a57b52f8eaad1f9f63
  - file: 05-plug-no-earth.jpg
    caption: no earth
    kind: plug
    sha256: 670083a2ca40fff35b97149788a9047d25dbf68d97ed15919e8395966932f26d
findings:
  - hazard: cable-abrasion-risk
    description: single insulated flex over sharp metal
    photos:
      - 03-product-core-running-through-metal.jpg
  - hazard: class-ii-not-double-insulated
    description: shows double insulated when not
    photos:
      - 02-product-double-insulation-mark.jpg
  - hazard: no-earth-connection
    description: no earth
    photos:
      - 05-plug-no-earth.jpg
  - hazard: parts-turn-and-twist-wiring
    description: can unscrew twisting flex inside
    photos:
      - 04-product-unscrew-by-hand.jpg
actions: []
---

looks nice, but appears that it might not be safe
