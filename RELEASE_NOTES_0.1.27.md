# Z_LAD 0.1.27 — Visible Manual Drag Resizing

## Changes

- Add an explicit draggable strip on the right edge: drag left or right to change popup/result width.
- Add an explicit draggable strip on the bottom edge: drag up or down to change result height.
- Add a lower-right corner grip that resizes width and height together.
- Track mouse movement until release, so dragging works even when the cursor leaves the narrow grip.
- Keep the five-action toolbar above the result, Copy All below, and preserve partial text selection / Ctrl+C.

## Validation

The smoke tests simulate mouse-down, mouse-move, and mouse-up for both resize axes and verify popup width and result height changes. The CI workflow builds the XPI, checks reproducibility, and calculates SHA256.

Live confirmation inside Zotero on Windows is still needed for the Reader popup's external clipping and layout behavior.
