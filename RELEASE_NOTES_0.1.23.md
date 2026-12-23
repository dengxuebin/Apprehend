# Release Notes — Zotero Local AI & Dictionary 0.1.23

## Selectable output and Copy All

- Dictionary results (Youdao, Free Dict, Merriam-Webster) and local AI translation/summary output are explicitly selectable with the mouse.
- Users can copy any selected portion with Zotero/Firefox's native `Ctrl+C`; the plugin does not intercept or replace the shortcut.
- Adds one **复制全部** button beneath the currently displayed result. It copies the complete plain-text result body for the current dictionary or AI action.
- The Copy All payload excludes decorative logos, explanatory notes, and auxiliary website-link controls.
- Copy All uses Zotero/Firefox's `nsIClipboardHelper` system clipboard service and reports success or failure in the existing result status line.
- Preference-pane explanatory text, labels, hints, and status messages are also selectable.

## Preserved

- Existing add-on ID and preference keys.
- One Dark Pro, Dracula Official, and GitHub Theme.
- Youdao, Free Dict, Merriam-Webster Dictionary and Thesaurus.
- Local llama.cpp translation and summary services, configured model paths, ports, prompts, and launch behavior.
- Existing restartless lifecycle behavior and managed model process handling.

## Verification

- Smoke tests cover native text-selectable styling, presence of exactly one Copy All button, absence of a separate Copy Selected button, and Copy All clipboard payload boundaries.
- Build validation checks that the versioned source includes the native clipboard helper and selectable result text.
- GitHub Actions passed the full smoke-test suite, XPI build, and reproducible-build check; the installable XPI and verified SHA256 are published in `releases/`.
- A live end-to-end interaction test inside Zotero on Windows was not performed during release preparation and is recommended after installation.
