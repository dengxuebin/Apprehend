# Z_LAD 0.1.30 — Side-by-Side Selection Window

## Changes

- Positions the independent Z_LAD window beside Zotero's native selection popup. The right side is preferred; the left side is used when the right side cannot fit.
- Measures the actual `.selection-popup` element from the Reader event document.
- Translates Reader iframe coordinates through the owning Zotero window's XUL `browser` element bounds, instead of assuming the Reader and top-level windows share the same coordinate origin.
- Keeps a 12 px horizontal gap and vertically aligns the windows.
- Uses a 560×360 initial size and a 320 px minimum width. Narrow screens use a reduced width when possible.
- Falls back to above/below placement only if neither side has enough space for the minimum horizontal toolbar.
- Keeps the existing resizable window, selection/copy behavior, add-on ID, themes, dictionaries, model settings, ports, prompts, and user preferences.

## Validation

Smoke tests cover:
- translating the native popup rectangle through a separate Reader iframe and its parent browser element;
- placing Z_LAD to the right of the native popup without overlap;
- switching to the left side when the right side is too narrow;
- retaining native resize behavior, action buttons, and Copy All.

GitHub Actions will run the full smoke suite, XPI build, reproducibility check, SHA256 calculation, and release publish.

A live Windows Zotero interaction check is still required to verify the exact window-manager coordinates and focus behavior on the user's monitor setup.
