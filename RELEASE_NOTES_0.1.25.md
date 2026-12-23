# Release Notes — Zotero Local AI & Dictionary 0.1.25

## Compact result layout

- Shortens the native read-only result textarea to a five-row default (116px) with a bounded maximum height, and limits the surrounding result panel to 190px with internal scrolling.
- Places Youdao, Free Dict, Merriam-Webster, paragraph translation, paragraph summary, and the single **复制全部** button together in one horizontal toolbar immediately below the displayed result.
- Reveals **复制全部** only after a result or error is available; it shares the action toolbar instead of taking a separate row beneath it.
- Reduces popup padding and gaps to keep more of the PDF Reader visible.

## Preserved

- Native read-only textarea, mouse drag selection, and Zotero/Firefox `Ctrl+C`.
- One **复制全部** button and its plain-text-only clipboard payload.
- Existing add-on ID and preference keys.
- One Dark Pro, Dracula Official, and GitHub Theme.
- Youdao, Free Dict, Merriam-Webster Dictionary and Thesaurus.
- Local llama.cpp translation and summary services, configured model paths, ports, prompts, and launch behavior.
- Existing restartless lifecycle behavior and managed model process handling.

## Verification scope

- Automated tests assert one horizontal action toolbar below the result panel, bounded textarea height, Copy All visibility and placement, and the clipboard payload.
- CI runs the full smoke-test suite, builds the XPI, checks byte-for-byte reproducibility, and generates SHA256.
- A live end-to-end UI test inside Zotero on Windows is still required to confirm visual fit in the user's Reader window.
