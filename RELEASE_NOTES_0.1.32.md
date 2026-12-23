# Z_LAD 0.1.32 — Collapsed Until an Action Is Pressed

## Changes

- Opens the standalone Z_LAD window in a compact 116 px toolbar-only state. The lower result panel and Copy All row are hidden before an action is pressed.
- Clicking any of the five actions expands the window and shows a pending indicator while the dictionary or local AI request runs.
- Shows the result panel and Copy All row only when a result or error message is ready.
- Selecting new text collapses the lower area again, leaving only the status line and action buttons until the next click.
- Retains the last expanded result height when possible, while recalculating the window position around the native Zotero selection popup.
- Preserves the existing add-on ID, preference keys, themes, API settings, dictionary providers, local model paths, ports, and prompts.

## Validation

- Smoke tests verify the initial toolbar-only height, hidden result/Copy All regions before interaction, expansion after a button click, result visibility after completion, and re-collapse on the next text selection.
- The complete test suite, XPI build, and reproducible-build comparison run in GitHub Actions.
- A live Windows Zotero interaction check is still required to confirm final window sizing and placement on the user's monitor.
