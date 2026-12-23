from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
DIST = ROOT / "dist"
XPI_NAME = "Apprehend_1.0.0.xpi"
INCLUDE = ["manifest.json", "bootstrap.js", "prefs.js", "defaults", "content"]
# Fixed ZIP metadata makes the same source tree produce a byte-identical XPI.
REPRODUCIBLE_ZIP_TIMESTAMP = (2020, 1, 1, 0, 0, 0)


def write_file(archive: ZipFile, path: Path, base: Path) -> None:
    info = ZipInfo(path.relative_to(base).as_posix(), date_time=REPRODUCIBLE_ZIP_TIMESTAMP)
    info.compress_type = ZIP_DEFLATED
    info.create_system = 3
    info.external_attr = (0o100644 & 0xFFFF) << 16
    archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)


def add_path(archive: ZipFile, path: Path, base: Path) -> None:
    if path.is_file():
        write_file(archive, path, base)
        return
    for child in sorted(path.rglob("*")):
        if child.is_file():
            write_file(archive, child, base)


def validate_manifest() -> None:
    import json
    manifest = json.loads((ROOT / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("version") != "1.0.0":
        raise SystemExit("manifest.json version must be 1.0.0")
    if manifest.get("name") != "Apprehend":
        raise SystemExit("manifest.json name must be Apprehend")
    popup_page = (ROOT / "content" / "popup.xhtml").read_text(encoding="utf-8")
    preferences_page = (ROOT / "content" / "preferences.xhtml").read_text(encoding="utf-8")
    if "<title>Apprehend 1.0</title>" not in popup_page:
        raise SystemExit("Standalone window title must be Apprehend 1.0")
    if "<html:h2>Apprehend 1.0 设置</html:h2>" not in preferences_page:
        raise SystemExit("Preference pane heading must identify Apprehend 1.0")
    if 'label: "Apprehend 1.0"' not in main_source:
        raise SystemExit("Zotero preference category must be labelled Apprehend 1.0")
    zotero = manifest.get("applications", {}).get("zotero", {})
    if zotero.get("id") != "zotero-local-ai-dictionary@openai.local":
        raise SystemExit("The existing add-on ID must remain unchanged for in-place upgrades")
    required = ("id", "update_url", "strict_min_version", "strict_max_version")
    missing = [key for key in required if not zotero.get(key)]
    if missing:
        raise SystemExit(f"manifest.json missing required applications.zotero fields: {', '.join(missing)}")
    if not zotero["update_url"].startswith("https://"):
        raise SystemExit("applications.zotero.update_url must use HTTPS")
    main_source = (ROOT / "content" / "main.js").read_text(encoding="utf-8")
    if 'data-zlai-copy-all' not in main_source or '@mozilla.org/widget/clipboardhelper;1' not in main_source:
        raise SystemExit("Reader result must include a working Copy All action backed by Zotero's clipboard helper")
    if '-moz-user-select:text' not in main_source or 'user-select:text' not in main_source:
        raise SystemExit("Reader dictionary and AI result text must remain selectable for native Ctrl+C")
    if 'data-zlai-result-text' not in main_source or 'field.readOnly = true' not in main_source:
        raise SystemExit("Reader result body must use a native read-only textarea for partial selection and Ctrl+C")
    if 'event.stopPropagation()' not in main_source or '"mousedown"' not in main_source:
        raise SystemExit("Reader result textarea must isolate mouse-selection gestures from PDF Reader popup handlers")
    if 'data-zlai-copy-selection' in main_source:
        raise SystemExit("Do not add a separate Copy Selected button; native selection and Ctrl+C are required")
    if 'flex-wrap:nowrap' not in main_source:
        raise SystemExit("Standalone Apprehend window must keep all five action buttons in one compact horizontal toolbar")
    for required in ('FLOATING_WINDOW_DEFAULT_WIDTH = 560', 'FLOATING_WINDOW_DEFAULT_HEIGHT = 360', 'FLOATING_WINDOW_MIN_WIDTH = 320', 'FLOATING_WINDOW_MIN_HEIGHT = 180', 'getSelectionPopupScreenRect', 'getFloatingWindowPlacement', 'rightSpace', 'leftSpace', 'readerBrowser.getBoundingClientRect()', '"side-" + side', 'eventDocument.querySelector(".selection-popup")', 'popupWindow.moveTo(placement.left, placement.top)', 'Math.max(FLOATING_WINDOW_MIN_WIDTH', 'Math.max(FLOATING_WINDOW_MIN_HEIGHT'):
        if required not in main_source:
            raise SystemExit(f"Compact non-overlapping window placement is missing: {required}")
    popup_styles = (ROOT / "content" / "popup.css").read_text(encoding="utf-8")
    if "min-width: 320px" not in popup_styles or "min-height: 80px" not in popup_styles:
        raise SystemExit("Standalone window must permit a narrow side-by-side width and toolbar-only height")
    for required in ('openFloatingSelectionWindow', 'chrome://zotero-local-ai-dictionary/content/popup.xhtml', 'dialog=no', 'resizable=yes', 'popupWindow.resizeTo(nextWidth, nextHeight)', 'host.replaceChildren(root)'):
        if required not in main_source:
            raise SystemExit(f"Reader selection tools must open in an independent resizable window: missing {required}")
    for required in ('event, reuseOwnerWindow, currentWidth, FLOATING_WINDOW_IDLE_HEIGHT', 'repositioned reused selection window',
                     'FLOATING_WINDOW_IDLE_HEIGHT = 116', 'copyRow.style.display = "none"', 'expandWindowForResult()',
                     'resultPanel.style.display = "flex"'):
        if required not in main_source:
            raise SystemExit(f"Selection window must stay collapsed until an action is pressed: missing {required}")
    popup_page = (ROOT / "content" / "popup.xhtml").read_text(encoding="utf-8")
    popup_script = (ROOT / "content" / "popup-window.js").read_text(encoding="utf-8")
    if 'id="zlai-popup-host"' not in popup_page or 'window.arguments' not in popup_script:
        raise SystemExit("Standalone popup document must provide a host and consume the launch arguments")
    if 'append(root)' in main_source:
        raise SystemExit("Do not inject the full result UI into Zotero's shared selection popup")
    if 'max-height:190px' in main_source or 'max-height:150px' in main_source:
        raise SystemExit("Standalone result textarea must not retain the old fixed maximum height")
    preferences = (ROOT / "content" / "preferences.xhtml").read_text(encoding="utf-8")
    if "translationUrl" in preferences or "summaryUrl" in preferences:
        raise SystemExit("Local translation/summary preferences must use executable and GGUF paths, not API URLs")
    if 'onload="ZoteroLocalAIDictionaryPreferences.init(window)"' not in preferences:
        raise SystemExit("Preference pane root must initialize after its XHTML fragment is inserted")
    preference_script = (ROOT / "content" / "preferences.js").read_text(encoding="utf-8")
    if "ZoteroLocalAIDictionaryPreferences = { init }" not in preference_script:
        raise SystemExit("Preference script must expose the window-level pane initializer")
    main_source = (ROOT / "content" / "main.js").read_text(encoding="utf-8")
    for required in ("translationExePath", "translationGGUFPath", "summaryExePath", "summaryGGUFPath"):
        if required not in main_source:
            raise SystemExit(f"Missing local model path preference: {required}")
    for required in ("freeDictionaryLookup", "wiktionaryDefinitionFallback", "formatWiktionaryDefinitionPayload", "normalizeDictionaryHeadword", "formatFreeDictionaryEntry", "latestDictionaryLookupSequence", "formatMWDefinitionTree", "sim_list", "syn_list", "cleanMWMarkup", "supplementalExamples", "entry.quotes"):
        if required not in main_source:
            raise SystemExit(f"Missing 0.1.15 dictionary feature: {required}")
    if "https://api.dictionaryapi.dev/api/v2/entries/en/" not in main_source:
        raise SystemExit("The Free button must use the same Free Dictionary API endpoint as zotero-pdf-translate")
    free_formatter = main_source[main_source.index("function formatFreeDictionaryEntry"):main_source.index("async function wiktionaryDefinitionFallback")]
    for forbidden in ("来源：Wiktionary", "许可：", "数据接口：", "CC BY-SA 3.0"):
        if forbidden in free_formatter:
            raise SystemExit(f"Free Dict result must not display attribution/interface field: {forbidden}")
    if 'free: "Free Dict（Wiktionary）"' in main_source:
        raise SystemExit("Free Dict action label must not append a Wiktionary source tag")
    if 'doc.createElement("iframe")' in main_source:
        raise SystemExit("The Free Dictionary action must render structured API text, not embed a website")
    if "entry.word" not in main_source or "词头校验失败" not in main_source:
        raise SystemExit("The Free Dictionary response must be checked against the requested headword")
    if "/api/rest_v1/page/definition/" not in main_source:
        raise SystemExit("The Free Dictionary 404 fallback must use Wiktionary official definition endpoint")
    if "dictionaryapi.com 连通性" in main_source:
        raise SystemExit("Generic request errors must not incorrectly point all services at dictionaryapi.com")
    if '"Free Dict"' not in main_source or 'free: "Free Dict' not in main_source:
        raise SystemExit("Reader action must be labelled Free Dict")
    for theme_id in ('one-dark-pro', 'dracula-official', 'github-theme'):
        if theme_id not in main_source:
            raise SystemExit(f"Missing UI theme palette: {theme_id}")
    if 'zlai-theme' not in preferences or any(label not in preferences for label in ('One Dark Pro', 'Dracula Official', 'GitHub Theme')):
        raise SystemExit("Preference pane must expose all three theme choices")
    preference_css = (ROOT / "content" / "preferences.css").read_text(encoding="utf-8")
    if '#zlai-pref-root[data-theme="github-theme"]' not in preference_css:
        raise SystemExit("GitHub Theme settings palette is missing")
    preference_css = (ROOT / "content" / "preferences.css").read_text(encoding="utf-8")
    if "margin: 4px auto" not in preference_css:
        raise SystemExit("All preference pane buttons must be centered")
    if "flex-wrap:nowrap" not in main_source or "text-align:center" not in main_source:
        raise SystemExit("Reader popup actions must share one horizontal row with centered labels")
    for required in ('websiteButton.textContent = "官网释义"', 'resultHeader.className = "zlai-result-header"',
                     'justify-content:flex-end', '"border:0"', '"background:none", "opacity:0"', '"resize:none"'):
        if required not in main_source:
            raise SystemExit(f"Result area polish is missing: {required}")
    if "查看官网 Recent Examples on the Web" in main_source:
        raise SystemExit("The old Merriam-Webster website button label must be removed")
    for required in ('field.addEventListener("contextmenu"', 'field.addEventListener(type, (event) => {', 'rightClickSelection', 'readSelectedFieldText()', 'copyTextToClipboard(selectedText)'):
        if required not in main_source:
            raise SystemExit(f"Direct right-click copy behavior is missing: {required}")
    if "注：API 不包含官网的" in main_source or "官网页面可查看完整词条及更多例句" in main_source:
        raise SystemExit("The removed Merriam-Webster API explanatory note must not return")
    if "entry.quotes" not in main_source or "entry.suppl.examples" not in main_source:
        raise SystemExit("Merriam-Webster parser must read the documented quotations and supplemental examples fields")
    if "youdaoAppKey" in (ROOT / "prefs.js").read_text(encoding="utf-8"):
        raise SystemExit("Obsolete Youdao API credential defaults must be removed")
    if "const DEFAULT_REQUEST_TIMEOUT_MS = 20000;" not in main_source:
        raise SystemExit("Ordinary web/API requests must retain the 20-second default timeout")
    if "const LOCAL_TRANSLATION_TIMEOUT_MS = 180000;" not in main_source:
        raise SystemExit("Local translation requests must allow 180 seconds")
    if "const LOCAL_SUMMARY_TIMEOUT_MS = 300000;" not in main_source:
        raise SystemExit("Local summary requests must allow 300 seconds")
    if "timeout: requestTimeoutMs" not in main_source:
        raise SystemExit("requestJSON must apply the selected per-request timeout")
    if "请求超时（" not in main_source or "模型可能仍在加载或生成" not in main_source:
        raise SystemExit("Local model request timeouts must have an actionable diagnostic")


def validate_bootstrap_sandbox() -> None:
    bootstrap = (ROOT / "bootstrap.js").read_text(encoding="utf-8")
    if "console: console" in bootstrap or "console.log" in bootstrap:
        raise SystemExit("bootstrap.js must not depend on a global console binding")
    for required in ("function install(", "function startup(", "function shutdown(", "function uninstall(", "enqueueLifecycle", "ADDON_UPGRADE", "preserveModels"):
        if required not in bootstrap:
            raise SystemExit(f"Missing restartless lifecycle support: {required}")
    main_source = (ROOT / "content" / "main.js").read_text(encoding="utf-8")
    if "__zoteroLocalAIDictionaryRuntimeV1" not in main_source:
        raise SystemExit("Managed llama.cpp handles must survive restartless plugin upgrades")
    if "preserving managed llama.cpp processes across restartless upgrade" not in main_source:
        raise SystemExit("Upgrade shutdown must preserve managed llama.cpp processes")


def main() -> None:
    validate_manifest()
    validate_bootstrap_sandbox()
    DIST.mkdir(exist_ok=True)
    xpi_path = DIST / XPI_NAME
    with ZipFile(xpi_path, "w", ZIP_DEFLATED) as archive:
        for item in INCLUDE:
            add_path(archive, ROOT / item, ROOT)
    print(xpi_path)


if __name__ == "__main__":
    main()
