# Release Notes — Zotero Local AI & Dictionary 0.1.22

## GitHub Theme

- Added **GitHub Theme** (GitHub Dark-inspired palette) as a third selectable interface theme.
- Applies consistently to the Zotero preference pane and PDF text-selection popup, including result panels, borders, muted text, and blue accent colors.
- Preserved **One Dark Pro** and **Dracula Official**. Existing theme selection is retained; new installs continue to default to One Dark Pro.
- Theme changes preview immediately and save to the existing Zotero preference key.

## Preserved from 0.1.21

- Local paragraph translation requests allow 180 seconds.
- Local paragraph summary requests allow 300 seconds.
- Ordinary dictionary/API JSON requests retain the 20-second timeout.
- Existing Free Dict, Merriam-Webster, local GGUF launcher, model paths, ports, prompts, and restartless lifecycle behavior remain unchanged.

## Verification

- `npm run test:smoke` validates all three theme choices, live theme persistence, reader popup palette selection, and existing service behavior.
- `python build.py` validates manifest metadata, theme CSS/runtime palettes, local model timeout behavior, and XPI structure.
- No live Zotero Windows runtime test is claimed.
