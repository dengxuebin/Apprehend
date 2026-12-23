# Z_LAD 0.1.31 — Reposition on Every Selection

## Changes

- Recalculates the native Zotero `.selection-popup` bounds on every text-selection event, including when the existing Z_LAD window is reused.
- Repositions the existing Z_LAD window to the right or left of the popup's current location, so selecting text elsewhere in the Reader no longer leaves the Z_LAD window covering the native popup.
- Preserves the user's manually resized window dimensions whenever they fit; shrinks the window only when the available side space requires it to prevent overlap.
- If the native popup bounds are temporarily unavailable during a reused-window event, retains the last known safe location instead of moving to a guessed screen edge.
- Adds a regression test for moving the native popup between consecutive selections while reusing a single Z_LAD window.
- Preserves the existing add-on ID, preference keys, theme, API settings, local model paths, ports, prompts, and providers.

## Validation

- Full smoke-test suite verifies that the first selection opens one standalone window and the next selection repositions that same window beside the native popup's new location.
- Build validation verifies the XPI metadata and existing plugin features.
- GitHub Actions builds the XPI and checks that repeated builds are byte-identical.
- A live Windows Zotero interaction check is still required to confirm the exact window-manager behavior on the user's monitor and DPI configuration.
