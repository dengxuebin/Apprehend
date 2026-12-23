# Release Notes — Zotero Local AI & Dictionary 0.1.24

## Native selectable result field

- Dictionary results (Youdao, Free Dict, Merriam-Webster) and local AI translation/summary output are now displayed in a native, focusable, read-only `textarea`.
- Users can click inside the result, drag-select a portion, and use Zotero/Firefox's native `Ctrl+C` behavior. The plugin does not intercept or replace the copy shortcut.
- Mouse and pointer gestures are kept inside the result field so the PDF Reader's selection-popup handlers do not mistake result selection for a new PDF text-selection gesture. Default browser selection behavior is not cancelled.
- The single **复制全部** button remains available and copies the complete plain-text body, excluding decorative logos, explanatory notes, and auxiliary website-link controls.
- Error output is also rendered in the same selectable field.

## Preserved

- Existing add-on ID and preference keys.
- One Dark Pro, Dracula Official, and GitHub Theme.
- Youdao, Free Dict, Merriam-Webster Dictionary and Thesaurus.
- Local llama.cpp translation and summary services, configured model paths, ports, prompts, and launch behavior.
- Existing restartless lifecycle behavior and managed model process handling.

## Verification scope

- Automated tests assert that the result is a native read-only textarea, that selection gestures are not cancelled, and that Copy All uses the exact textarea value.
- The build script validates the native textarea implementation; CI runs the full smoke-test suite, builds the XPI, and checks byte-for-byte reproducibility.
- Automated tests cannot simulate real Windows mouse input inside Zotero. A live test in the user's Zotero PDF Reader remains necessary to confirm the final drag-selection and Ctrl+C interaction.
