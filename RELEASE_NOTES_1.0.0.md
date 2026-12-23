# Apprehend 1.0.0 — Product Rename

## Branding

- The add-on display name in Zotero is now **Apprehend**.
- The independent floating-window title is now **Apprehend 1.0**.
- The Zotero settings category and settings-page heading now use **Apprehend 1.0**.
- Runtime, bootstrap, and settings diagnostics identify the product as Apprehend.

## Upgrade compatibility

- This release upgrades Z_LAD 0.1.36 in place.
- The existing add-on ID, chrome resource namespace, preference keys, saved API keys, local model paths, ports, prompts, themes, and dictionary providers are retained.
- The project is now hosted at `dengxuebin/Apprehend`. The existing add-on ID, preference keys, and update compatibility are retained; the update manifest uses the renamed repository path.

## Functionality

- All Z_LAD 0.1.36 features remain, including the right-click selection snapshot fix, Ctrl+C, Copy All, resizable output, dictionary services, and local GGUF translation and summary.
- No application behavior or model defaults are intentionally changed.

## Validation

- Automated tests verify the new add-on display name, floating-window and settings titles, and unchanged add-on ID.
- Full smoke suite, XPI packaging, and byte-for-byte reproducible-build checks run in GitHub Actions.
- A live Windows Zotero check is still required to confirm the renamed labels in the user's installation.
