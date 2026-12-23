# Z_LAD 0.1.26 — Resizable Result Panel

## Changes

- Move the five dictionary and paragraph-AI actions into one horizontal row above the result.
- Place the single **复制全部** button in its own centered row below the result.
- Allow the native read-only result textarea to be resized horizontally and vertically.
- Remove the old fixed maximum result height so the user can expand long dictionary and AI output.
- Preserve native mouse selection, partial `Ctrl+C`, plain-text Copy All, existing preferences, model paths, ports, prompts, themes, and providers.

## Validation

The automated smoke suite verifies toolbar/result/copy-row order, both resize directions, the absence of the previous maximum-size limits, and the Copy All clipboard payload. The release workflow builds the XPI, checks reproducibility, calculates SHA256, and publishes the tested artifact on `main`.

A live interaction check in the user's Windows Zotero Reader is still required to confirm the resize grip and popup clipping behavior in that environment.
