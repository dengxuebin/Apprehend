# Z_LAD 0.1.28 — Independent Resizable Selection Window

## Changes

- Stop injecting the large Z_LAD interface into Zotero's shared Reader text-selection popup.
- Open a dedicated, non-modal chrome window when text is selected.
- Reuse the open Z_LAD window for subsequent selections, refreshing its current text instead of creating duplicates.
- Make the floating window OS-resizable and add visible right, bottom, and lower-right drag handles that resize the actual top-level window.
- Let the result text area expand with the window while retaining partial selection, `Ctrl+C`, and the separate **复制全部** button.
- Close the floating window on add-on shutdown or upgrade.

## Validation

Smoke tests mock the Reader event, verify the shared popup receives no large plugin UI, verify one standalone resizable window is opened and reused, simulate right/bottom mouse drags against the top-level window's `resizeTo`, and verify action buttons and Copy All.

The add-on's CI workflow runs the full smoke suite, builds the XPI, checks reproducibility, and records SHA256. A live Zotero Windows check is still needed to confirm window-manager behavior and focus/placement on the user's system.
