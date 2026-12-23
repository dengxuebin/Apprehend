# Z_LAD 0.1.35 — Direct Right-Click Copy

## Changes

- Selecting part of the result text and right-clicking copies only that selected substring immediately.
- No right-click context menu is displayed in the result text area.
- If no text is selected, the clipboard is unchanged and the status line prompts the user to select text first.
- Standard `Ctrl+C`, the separate **复制全部** button, and all existing settings remain unchanged.

## Validation

- Smoke tests verify right-click copies only the selected substring and suppresses the context menu.
- Smoke tests verify right-click with no selection does not overwrite the clipboard.
- The full suite, XPI build, SHA-256 calculation, and reproducible-build check run in GitHub Actions.
- A live Zotero/Windows check is still required to confirm mouse behavior in the user's local setup.
