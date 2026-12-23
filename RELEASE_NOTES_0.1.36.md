# Z_LAD 0.1.36 — Fix Right-Click Copy in Firefox/Zotero

## Changes

- Captures the selected substring during right-button `pointerdown` / `mousedown`, before Firefox can move the caret and collapse the textarea selection.
- Copies that saved substring when `contextmenu` is dispatched; no native or custom context menu is shown.
- If no text was selected when the right-click began, the clipboard remains unchanged and the status line explains that text must be selected first.
- Keeps `Ctrl+C`, **复制全部**, window layout, themes, local model configuration, dictionary providers, and all saved preferences unchanged.

## Regression coverage

- The smoke test now simulates the Firefox event sequence: right-button press captures the selection, the live textarea selection collapses, and the later context-menu event must still copy the original selected substring.
- The existing empty-selection, context-menu suppression, status feedback, and Copy All tests remain in place.

## Validation scope

- Full automated smoke-test suite, XPI packaging, and byte-for-byte reproducible-build checks run in GitHub Actions.
- A live mouse interaction check inside Zotero on Windows is still required to confirm behavior in the user's desktop environment.
