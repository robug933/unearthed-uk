# Test fixture: a small, complete, published dataset

Fictional data used by the unit tests, the Playwright smoke tests and the link checker
(`DATA_DIR=tests/fixtures/valid`). Every seller, listing and product here is invented.
`tests/fixtures/invalid/<case>/` folders are overlays: each is copied on top of this dataset to
produce one specific validation error.
