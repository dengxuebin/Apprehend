# Z_LAD — Zotero Local AI & Dictionary

**Current release: 0.1.22** · Zotero 7–10 · Restartless plugin

Z_LAD adds dictionary lookup, local GGUF paragraph translation and summarization, and selectable interface themes to the Zotero PDF reader selection popup.

## Features

- **Dictionaries:** Youdao webpage lookup, The Free Dictionary, and separate Merriam-Webster Collegiate Dictionary / Collegiate Thesaurus integrations.
- **Local AI:** llama.cpp `llama.exe` / `llama-server.exe` with separate GGUF models and ports for paragraph translation and paragraph summary.
- **Themes:** One Dark Pro, Dracula Official, and the new **GitHub Theme** (GitHub Dark-inspired). The selected theme is applied to the preferences pane and PDF selection popup.
- **Existing settings preserved:** upgrades retain the add-on ID, preference keys, API keys, local model paths, ports, and model parameters.

## 0.1.22 — GitHub Theme

- Adds GitHub Theme as a third selectable interface theme.
- Applies the palette consistently to the Zotero preferences pane and PDF selection popup, including result panels, borders, muted text, and accents.
- Preserves One Dark Pro and Dracula Official. Existing users keep their saved theme; new installations continue to default to One Dark Pro.
- Theme changes preview immediately and persist using the existing Zotero preference key.
- Carries forward 0.1.21 local inference timeouts: paragraph translation 180 seconds, paragraph summary 300 seconds, ordinary JSON API calls 20 seconds.

## Install

1. Download `ZoteroPlugin_0122.xpi` from the `releases/` folder or the GitHub Releases page.
2. In Zotero, open **Tools → Plugins**.
3. Open the gear menu and choose **Install Add-on From File…**.
4. Select the XPI and restart Zotero.
5. Open **Edit → Settings → Local AI & Dictionary → Interface Theme** and choose **GitHub Theme**.

The 0.1.22 XPI keeps the same add-on ID and preference keys and can be installed over 0.1.21. The repository also includes `updates.json`; once this repository is public on the `main` branch, Zotero can use the update manifest URL embedded in the XPI to check for later versions.

## Local model setup

Configure the llama.cpp executable and GGUF model separately for paragraph translation and paragraph summary in the add-on preferences. The services use separate local ports. New installations start with blank executable/model paths; use the Browse buttons to choose files and let Zotero store valid absolute paths. Existing installations retain their saved paths when upgrading.

## Build from source

Requirements: Python 3, Node.js, and a Zotero plugin development environment.

```bash
npm run test:smoke
python build.py
```

The build script creates `dist/ZoteroPlugin_0122.xpi` and runs package-level validation.

## Project layout

- `bootstrap.js`, `manifest.json`, `prefs.js`: add-on bootstrap and metadata.
- `content/`: reader popup, preferences UI, styling, dictionary and local-model logic.
- `defaults/`: default Zotero preferences.
- `tests/`: automated smoke tests.
- `releases/`: installable XPI and versioned release/source archives.
- `RELEASE_NOTES_0.1.22.md`: this release's changes and validation scope.

## Validation scope

Automated smoke tests, manifest checks, package checks, and XPI archive integrity were run for 0.1.22. A live end-to-end test inside the user's Zotero/Windows environment was not performed as part of this release preparation.

## License

MIT. See [LICENSE](LICENSE).
