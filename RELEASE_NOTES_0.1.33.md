# Z_LAD 0.1.33 — Clean Result Area and Merriam-Webster Website Link

## Changes

- Removes the visible outline from the result panel and the native result textarea, including focus outline and box shadow.
- Removes the blue visible right/bottom resize rails and the diagonal lower-right `//` resize marker. Invisible hit zones retain manual edge and corner drag-resizing behavior.
- Removes the native textarea resize grip so the diagonal marker does not reappear.
- Places the Merriam-Webster website control in a right-aligned header at the top of the result area.
- Renames the control to **官网释义** and keeps it opening the current selected word's Merriam-Webster entry.
- Retains the explanatory note that the Collegiate API does not include the website-only “Recent Examples on the Web” feed.
- Preserves all existing add-on IDs, preference keys, API settings, dictionary providers, local model paths, ports, prompts, themes, and selection/copy behavior.

## Validation

- Smoke tests verify borderless output, invisible resize affordances with functioning drag events, and the Merriam-Webster link's top-right placement, label, and destination URL.
- GitHub Actions runs the full smoke-test suite, XPI build, and byte-identical reproducibility check.
- A live Zotero interaction check is still required to verify the final visual appearance on the user's Windows setup.
