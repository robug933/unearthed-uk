---
listing: amazon-uk/B01I3MQ1PY
purchased: 2026-12-01
price_gbp: 15.99
markings:
  - CE
submitted: 2026-12-07
submitted_by: "@rossbuggins"
verification: reviewed
photos:
  - file: 01-plug-plug-without-earth-connection.jpg
    caption: plug without earth connection
    kind: plug
    sha256: 874dc3da9dcb42e51de770156f02a0e0bf48e43ed82a12fdb5a80a4d14f46c6c
  - file: 02-product-flex-running-through-metal-that.jpg
    caption: flex running through metal, that just unscrews
    kind: product
    sha256: 79b55ef1291f80f0074969c431e09589c0095cbeceb4011dcbfe9f9855cd3369
  - file: 03-label-markings-that-are-not-true.jpg
    caption: markings that are not true
    kind: label
    sha256: c36e294a90aa64e1d8f66437ec54727fd9bdd184572d67413f47593e30c80fd1
  - file: 04-product-the-whole-product.jpg
    caption: the whole product
    kind: product
    sha256: 26ef4908e6e4a794aa721d71d5edf780ecf62e6b486ac21e38ce0172a475a99e
findings:
  - hazard: cable-abrasion-risk
    description: 2 core flex runs through metal holes without grommets.
    photos:
      - 02-product-flex-running-through-metal-that.jpg
  - hazard: live-parts-accessible
    description: You can unscrew the end, likely damaging the flex
    photos:
      - 02-product-flex-running-through-metal-that.jpg
  - hazard: class-ii-not-double-insulated
    description: Claims double insulated
    photos:
      - 03-label-markings-that-are-not-true.jpg
  - hazard: no-cord-anchorage
    description: can pull at the cord, and it pulls through
    photos:
      - 02-product-flex-running-through-metal-that.jpg
  - hazard: no-earth-connection
    description: earth pin not connected to anything
    photos:
      - 01-plug-plug-without-earth-connection.jpg
      - 04-product-the-whole-product.jpg
  - hazard: suspect-conformity-marking
    description: CE mark on the lamp label when clearly isn't
    photos:
      - 03-label-markings-that-are-not-true.jpg
actions:
  - date: 2026-12-05
    to: marketplace
    organisation: Amazon Marketplace
    outcome: declined
    quote: Not going to remove at this time
---

Bought, tested metal body for continuity to earth, non found. checked plug, found no earth.
