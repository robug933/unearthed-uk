---
# Photos: copy them into photos/ in this folder, run
#   npm run images:normalise -- data/reports/2026/2026-12-07-9j43/photos
# and list each one under photos: with a caption, e.g.
#   - { file: 03-plug-opened.jpg, caption: The plug opened. Nothing is connected to the earth terminal., kind: plug }
# Then add the file names to each finding's photos: list.
# Who you told: add an entry under actions: for each report you made, e.g.
#   - { date: 2026-12-07, to: marketplace, organisation: Amazon UK customer service, outcome: declined, quote: 'their reply word for word' }
listing: amazon-uk/B07M67WML5
purchased: 2026-12-01
markings:
  - CE
submitted: 2026-12-07
submitted_by: anonymous
verification: reviewed
photos:
  - { file: photo1.jpg, caption: Plug and cable showing no earth conductor., kind: plug }
findings:
  - hazard: no-earth-connection
    description: " what you saw or measured, in plain facts."
    photos: [photo1.jpg]
  - hazard: suspect-conformity-marking
    description: "what you saw or measured, in plain facts."
    photos: [photo1.jpg]
  - hazard: listing-misleading
    description: "what you saw or measured, in plain facts."
    photos: [photo1.jpg]
actions: []
---

 In your own words: what you bought, what you found, and what happened when you reported it.
Stick to facts you can show. See the evidence standard: /guides/evidence-standard/
