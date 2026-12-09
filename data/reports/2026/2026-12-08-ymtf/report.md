---
# Who you told: add an entry under actions: for each report you made, e.g.
#   - { date: 2026-12-08, to: marketplace, organisation: Amazon UK customer service, outcome: declined, quote: 'their reply word for word' }
listing: amazon-uk/B0DFGXSD5T
purchased: 2026-12-05
price_gbp: 17.38
markings:
  - CE
submitted: 2026-12-08
submitted_by: "@rossbuggins"
verification: reviewed
photos:
  - file: 01-test-0-34-ohms.jpg
    caption: 0.34 ohms
    kind: test
    sha256: 367e8bd96c0ca07b9816593ca2f12c076655597ef15198fbf3494ff97d2b4ab7
  - file: 02-plug-earth-connected.jpg
    caption: earth connected
    kind: plug
    sha256: 0ba58e26f4ecd2fbab9a4697216659be35fb49d6bd57879633c5742e9b8e1636
  - file: 03-product-ce-mark.jpg
    caption: ce mark
    kind: product
    sha256: 4de65649f8d5e64b20bab41cf3fcf9227960898adcab4b561bb68f31366b290b
  - file: 04-product-solid-build.jpg
    caption: solid build
    kind: product
    sha256: 8a30c22c3af89237c26397e6c5bbaf5d6b45a95c4262a2de343639fb2e60bc4f
findings: []
passed:
  - hazard: no-earth-connection
    description: plug looks ok
    photos:
      - 02-plug-earth-connected.jpg
  - hazard: parts-turn-and-twist-wiring
    description: all appears solid
    photos:
      - 04-product-solid-build.jpg
  - hazard: earth-continuity-fail
    description: 0.34ohm on metal body
    photos:
      - 01-test-0-34-ohms.jpg
actions: []
---

I made the checks listed above and found no problems.
