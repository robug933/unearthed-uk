---
# Who you told: add an entry under actions: for each report you made, e.g.
#   - { date: 2026-12-08, to: marketplace, organisation: Amazon UK customer service, outcome: declined, quote: 'their reply word for word' }
listing: amazon-uk/B09BJMRLCM
purchased: 2026-12-01
price_gbp: 15.99
markings:
  - CE
submitted: 2026-12-08
submitted_by: "@rossbuggins"
verification: reviewed
photos:
  - file: 01-label-the-ce-mark.jpg
    caption: the ce mark
    kind: label
    sha256: 80f448fa400688094aa72556b57ea561b50e8763c392e0ce0bd760a0e3e25703
  - file: 02-product-plug-without-earth-connection.jpg
    caption: plug without earth connection
    kind: product
    sha256: 4cfe5c1d7533d95525486d5cc6db972853af96c72402e68f3ebaf52ef5c15970
  - file: 03-product-live-wires.jpg
    caption: live wires
    kind: product
    sha256: 720650d5414354aad9658b9b0b81f551b6b3d65e63fdb229ebf8fb0b88023e6a
  - file: 04-product-removing-lamp-holder-by-hand.jpg
    caption: removing lamp holder by hand
    kind: product
    sha256: 7618010cbf5e8f746f99336d96cdacaf7c6ce63ac2cebfb178ea46daca3fe3d1
  - file: 05-product-main-image.jpg
    caption: main image
    kind: product
    sha256: 0e9d276264fb35e8cace2ced1887e3fe2892ff909e90522af91d9e7c1c536fe8
findings:
  - hazard: live-parts-accessible
    description: End of lamp can be removed just by pulling with minimal force
    photos:
      - 03-product-live-wires.jpg
  - hazard: no-earth-connection
    description: No earth connection
    photos:
      - 02-product-plug-without-earth-connection.jpg
  - hazard: parts-turn-and-twist-wiring
    description: Can easily pull and turn the lamp end
    photos:
      - 04-product-removing-lamp-holder-by-hand.jpg
  - hazard: suspect-conformity-marking
    description: ce mark shown on base
    photos:
      - 01-label-the-ce-mark.jpg
actions: []
---

Bought multiples of the lamp. Initial suspicion was based on the cardboard "insulation" within the lamp holder.
