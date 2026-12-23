# Apprehend 1.0

**App version: 1.0 · Add-on version: 1.0.0** · Zotero 7–10 · Restartless plugin

Apprehend brings dictionary lookup, local GGUF paragraph translation and summarization, and selectable interface themes to the Zotero PDF reader selection workflow. It is the renamed continuation of Z_LAD.

## Features

- **Dictionaries:** Youdao webpage lookup, The Free Dictionary, and separate Merriam-Webster Collegiate Dictionary / Collegiate Thesaurus integrations.
- **Local AI:** llama.cpp `llama.exe` / `llama-server.exe` with separate GGUF models and ports for paragraph translation and paragraph summary.
- **Themes:** One Dark Pro, Dracula Official, and **GitHub Theme** (GitHub Dark-inspired). The selected theme is applied to the preferences pane and independent selection window.
- **Copying results:** Dictionary and AI output is shown in a native read-only text area that can be resized horizontally and vertically. Click the text, drag to select part of it, and press `Ctrl+C`; five action buttons sit above the result and **复制全部** sits below it in an independent floating window. The compact window initially shows only the five action buttons and status line; the lower result area stays hidden until an action button is pressed. It then expands to show the result, and collapses again on the next text selection. The output area has a borderless appearance, and the Merriam-Webster **官网释义** link sits at its upper-right corner.
- **Existing settings preserved:** upgrades retain the add-on ID, preference keys, API keys, local model paths, ports, and model parameters.

## Apprehend 1.0 — Product rename

- The add-on display name in Zotero is now **Apprehend**.
- The independent floating-window title, settings category, and settings-page heading now use **Apprehend 1.0**.
- This release upgrades Z_LAD 0.1.36 in place: the internal add-on ID, chrome resource namespace, preference keys, saved API keys, themes, model paths, ports, prompts, and providers remain unchanged.
- The project is now hosted at `dengxuebin/Apprehend`. The existing add-on ID and preference keys remain unchanged; the update manifest uses the renamed repository path.

## 0.1.36 — Fix Right-Click Copy in Firefox/Zotero

- Captures the selected text on right-button `pointerdown` / `mousedown`, before Firefox can move the caret and collapse the textarea selection.
- Copies the captured substring when the subsequent `contextmenu` event arrives; the context menu remains suppressed.
- If there was no selection at the start of the right-click, the clipboard remains unchanged and the status line prompts the user to select text first.
- Keeps standard `Ctrl+C`, the separate **复制全部** button, the five-button toolbar, and all saved preferences unchanged.

## 0.1.35 — Direct Right-Click Copy

- Introduced direct right-click copying of the selected substring without opening a context menu.
- This release's implementation read the live selection too late on some Firefox/Zotero interactions; the 0.1.36 fix snapshots it before the browser's default right-click action.

## 0.1.34 — Remove the Merriam-Webster API Note

- Removes the explanatory note below Merriam-Webster results about the API's “Recent Examples on the Web” coverage.
- Keeps the **官网释义** link in the result area's upper-right corner; it still opens the current selected headword on Merriam-Webster.
- Preserves the dictionary and thesaurus content, supplemental API examples and quotations, result layout, copy/selection behavior, themes, providers, local models, and saved preferences.

## 0.1.33 — Clean Result Area and Merriam-Webster Website Link

- Removes the result panel and textarea border/outline so the output reads as a clean text area without a blue frame.
- Removes the visible blue resize rails and the lower-right diagonal `//` grip mark while retaining invisible edge drag zones for manual window resizing.
- Moves the Merriam-Webster website link into the upper-right corner of the result area and renames it **官网释义**.
- Keeps the official link opening the current selected headword on Merriam-Webster.
- Preserves the result copy action, selection/Ctrl+C behavior, hidden-until-click layout, themes, providers, models, and all saved preferences.

## 0.1.32 — Collapsed Until an Action Is Pressed

- Opens the Apprehend window at a compact toolbar-only height (116 px); the lower result panel and Copy All row are hidden before an action is pressed.
- Clicking one of the five action buttons expands the window and displays a pending state while the lookup or local model action runs.
- Shows the result area and Copy All row only after a result or error is ready.
- Selecting new text collapses the lower result area again and returns the window to the compact toolbar-only state.
- Retains the existing expanded height between actions when possible, while still recalculating placement beside Zotero's native selection popup.
- Preserves existing dictionaries, local model paths, ports, prompts, themes, API settings, and preference keys.

## 0.1.31 — Reposition on Every Selection

- Recalculates the native `.selection-popup` screen bounds every time text is selected, including when the existing Apprehend window is reused.
- Moves the already-open Apprehend window beside the popup's new location instead of leaving it at the position from the first selection.
- Preserves the user's current window size whenever that size fits; reduces it only when the available side space requires it to avoid overlap.
- If Zotero has not exposed measurable popup bounds for a reused window, keeps the last known safe position rather than jumping to a guessed screen edge.
- Adds a regression test that moves the native popup between consecutive selections and verifies that Apprehend follows it without opening a duplicate window.

## 0.1.30 — Side-by-Side Selection Window

- Places the independent Apprehend window beside Zotero's native selection popup: right side is preferred, with automatic left-side placement when the right side cannot fit.
- Reads the actual `.selection-popup` element from the Reader event document and translates its bounds through the Reader browser element in the owning Zotero window.
- Keeps a 12 px horizontal gap and aligns the two windows vertically; prevents coordinate calculations from assuming the PDF.js document and Zotero Reader UI share the same origin.
- Uses a 560×360 initial window, with a 320 px minimum width so the side-by-side layout can fit on narrower displays.
- Only falls back to above/below placement when neither horizontal side has enough space for the minimum toolbar width.
- Preserves user-resized window dimensions, themes, model paths, ports, prompts, providers, and all existing preferences.

## 0.1.29 — Compact Window and Non-Overlapping Placement

- Reduces the initial independent window size from 760×620 to 560×360 while retaining native resizing.
- Reads the visible Zotero `.selection-popup` bounds and positions the Apprehend window vertically below it when space is available, otherwise above it.
- Keeps a 12 px gap and clamps the window to the available screen area; on shorter displays, reduces its initial height instead of covering the native popup.
- Reuses the user's manually resized/moved window on later selections without resetting its dimensions or position.
- Preserves the selected theme, model paths, ports, prompts, dictionary providers, and all existing preferences.

## 0.1.28 — Independent Resizable Selection Window

- Stops injecting the full five-button/result interface into Zotero's shared, width-constrained text-selection popup.
- Opens a dedicated non-modal Apprehend chrome window when text is selected; repeated selections refresh the existing window instead of opening duplicates.
- Makes the independent window natively resizable and provides visible right-edge, bottom-edge, and lower-right drag handles that call the window's resize API.
- The result area fills the available window space and remains selectable with `Ctrl+C`; **复制全部** stays in its own row below.
- Closes the floating window when the add-on is disabled, uninstalled, or upgraded.

## 0.1.27 — Visible Manual Drag Resizing

- Adds a visible draggable strip along the result frame's right edge. Drag it left or right to shrink or widen the entire popup and result field.
- Adds a visible draggable strip along the result frame's bottom edge. Drag it up or down to reduce or increase the result height.
- Adds a lower-right corner grip that changes width and height together.
- Uses explicit mouse `mousedown` / `mousemove` / `mouseup` tracking rather than relying on Firefox's small native textarea resize corner.
- Keeps the five action buttons above the result and **复制全部** in its own row below.

## 0.1.26 — Resizable Result and Separated Controls

- Places the five dictionary and paragraph-AI actions in one horizontal toolbar above the result.
- Moves **复制全部** into its own centered row below the result, appearing only after output is available.
- Makes the native read-only result textarea resizable both horizontally and vertically, with no fixed maximum height or width.
- Keeps mouse selection, partial `Ctrl+C`, plain-text Copy All, existing preferences, local model settings, themes, and dictionary providers.

## 0.1.25 — Compact Result Layout

- Shortens the result text area and bounds the result panel so the controls remain within the PDF Reader popup.
- Places Youdao, Free Dict, Merriam-Webster, paragraph translation, paragraph summary, and the single **复制全部** button in one horizontal toolbar beneath the displayed result.
- Keeps the Copy All button hidden until a result is available, then reveals it beside the five actions rather than in a separate row.
- Preserves native read-only textarea selection, drag selection, `Ctrl+C`, existing settings, models, themes, and providers.

## 0.1.24 — Native Selectable Output Field

- Renders dictionary and AI output in a native, focusable, read-only `textarea` instead of a styled `div`, so users can click the result, drag-select a portion, and use the standard `Ctrl+C` shortcut.
- Keeps selection gestures inside the result field from bubbling into PDF Reader popup handlers, without cancelling the browser's native selection or copy behavior.
- Preserves the single **复制全部** button and its plain-text-only clipboard payload.
- Keeps previous settings, model paths, ports, prompts, dictionary providers, and themes unchanged.

## 0.1.23 — Selectable Output and Copy All

- Makes dictionary and AI result bodies explicitly selectable with the native text-selection behavior; partial selections copy with `Ctrl+C`.
- Adds exactly one **复制全部** button after a result is displayed. It copies only the complete result body, excluding logos, explanatory notes, and auxiliary links.
- Uses Zotero/Firefox `nsIClipboardHelper` for the system clipboard; no custom `Ctrl+C` handler is installed.
- Keeps the three existing themes, local llama.cpp services, model paths, ports, prompts, and existing preference keys.

## 0.1.22 — GitHub Theme

- Adds GitHub Theme as a third selectable interface theme.
- Applies the palette consistently to the Zotero preferences pane and PDF selection popup, including result panels, borders, muted text, and accents.
- Preserves One Dark Pro and Dracula Official. Existing users keep their saved theme; new installations continue to default to One Dark Pro.
- Theme changes preview immediately and persist using the existing Zotero preference key.
- Carries forward 0.1.21 local inference timeouts: paragraph translation 180 seconds, paragraph summary 300 seconds, ordinary JSON API calls 20 seconds.

## Install

1. Download `Apprehend_1.0.0.xpi` from the `releases/` folder or the GitHub Releases page.
2. In Zotero, open **Tools → Plugins**.
3. Open the gear menu and choose **Install Add-on From File…**.
4. Select the XPI and restart Zotero.
5. Open **Edit → Settings → Apprehend 1.0 → Interface Theme** and choose **GitHub Theme**.

The 0.1.30 XPI keeps the same add-on ID and preference keys and can be installed over 0.1.24 or earlier versions. Existing model paths, ports, prompts, API settings, and theme preferences are retained. The root `updates.json` lists the latest release first, so Zotero can use the existing update manifest URL to check for updates.

## Local model setup

Configure the llama.cpp executable and GGUF model separately for paragraph translation and paragraph summary in the add-on preferences. The services use separate local ports. New installations start with blank executable/model paths; use the Browse buttons to choose files and let Zotero store valid absolute paths. Existing installations retain their saved paths when upgrading.

## Build from source

Requirements: Python 3, Node.js, and a Zotero plugin development environment.

```bash
npm run test:smoke
python build.py
```

The build script creates `dist/Apprehend_1.0.0.xpi` and runs package-level validation.

## Project layout

- `bootstrap.js`, `manifest.json`, `prefs.js`: add-on bootstrap and metadata.
- `content/`: reader popup, preferences UI, styling, dictionary and local-model logic.
- `defaults/`: default Zotero preferences.
- `tests/`: automated smoke tests.
- `releases/`: installable XPI and versioned release/source archives.
- `RELEASE_NOTES_1.0.0.md`: this release's changes and validation scope.

## Validation scope

GitHub Actions runs the full smoke-test suite, XPI build, and byte-for-byte reproducibility check for 1.0.0. Automated tests verify the read-only textarea, compact bounded result area, toolbar placement, standalone window behavior, toolbar-only collapsed state before action, expansion after button click, repositioning after consecutive selections, native window resizing, and the separate Copy All row and payload. A live end-to-end interaction test inside Zotero on Windows is still required to confirm final layout and mouse-drag selection in the user's actual Reader window.

## License

MIT. See [LICENSE](LICENSE).
