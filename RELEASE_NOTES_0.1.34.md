# Z_LAD 0.1.34 — Remove the Merriam-Webster API Note

## Changes

- Removes the explanatory note below Merriam-Webster results about the API's “Recent Examples on the Web” coverage.
- Keeps the **官网释义** link in the upper-right corner of the result area and preserves its current-headword destination.
- Leaves dictionary/thesaurus parsing, supplemental examples, quotations, result layout, copy and selection behavior, themes, providers, local model paths, and saved preferences unchanged.

## Validation

- Smoke tests assert that the removed explanatory note is absent from Merriam-Webster results.
- Smoke tests continue to verify the **官网释义** link label and official-entry URL.
- GitHub Actions runs the full smoke-test suite, XPI build, and byte-identical reproducibility check.
- A live Zotero interaction check is still required to confirm the final visual appearance on the user's Windows setup.
