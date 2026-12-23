# Z_LAD 0.1.29 — Compact Window and Non-Overlapping Placement

## Changes

- Reduces the initial independent selection window from 760×620 to 560×360.
- Locates Zotero's native Reader `.selection-popup` and converts its bounds to desktop screen coordinates.
- Places the Z_LAD window 12 px below the native popup when sufficient space is available; otherwise places it above.
- Keeps the Z_LAD window within the available screen area and reduces its initial height on shorter displays rather than covering the native popup.
- Uses the public Reader selection rectangle as a fallback anchor if the native popup element cannot be queried.
- Reuses an existing Z_LAD window without resetting a user's manually adjusted size or position.
- Preserves the add-on ID, stored preferences, theme, local model paths, ports, prompts, and dictionary integrations.

## Validation

The smoke test verifies compact initial dimensions, screen-relative placement below the native popup, a clear vertical gap, and post-load window geometry application. The build validation also checks that both above/below placement paths and the popup CSS minimum height are present.

A live Zotero Windows check is still required to validate screen-coordinate conversion across the user's display arrangement and native window manager.
