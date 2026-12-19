(function () {
  "use strict";
  const PREFIX = "extensions.zotero.localAIDictionary.";
  const DEFAULTS = {
    theme: "one-dark-pro",
    mwDictionaryKey: "",
    mwThesaurusKey: "",
    translationExePath: "D:\\software\\llama-vulkan-x64\\llama.exe",
    translationGGUFPath: "D:\\software\\crispasr-vulkan\\models\\plamo-3-translate-0.8b-Q4_K_M.gguf",
    translationPort: "8090",
    translationExtraArgs: "",
    translationMode: "plamo_pfml3",
    translationTarget: "zh",
    summaryExePath: "D:\\software\\llama-vulkan-x64\\llama.exe",
    summaryGGUFPath: "C:\\Users\\dxb\\AppData\\Local\\hy-mt-browser-host\\models\\mt3-llama-1.0.2.gguf",
    summaryPort: "8091",
    summaryExtraArgs: "",
    summaryPrompt: "请提炼中心论点、关键论据、重要概念及结论。不要逐句翻译，不要按原文顺序逐句复述，不要输出全文译文。保留重要术语、数字、公式和引用，不添加原文没有的信息。\n\n",
  };
  const FIELDS = {
    theme: "zlai-theme",
    mwDictionaryKey: "zlai-mw-dict",
    mwThesaurusKey: "zlai-mw-thes",
    translationExePath: "zlai-trans-exe",
    translationGGUFPath: "zlai-trans-gguf",
    translationPort: "zlai-trans-port",
    translationExtraArgs: "zlai-trans-args",
    translationMode: "zlai-trans-mode",
    translationTarget: "zlai-trans-target",
    summaryExePath: "zlai-summary-exe",
    summaryGGUFPath: "zlai-summary-gguf",
    summaryPort: "zlai-summary-port",
    summaryExtraArgs: "zlai-summary-args",
    summaryPrompt: "zlai-summary-prompt",
  };
  const prefWindow = window;
  const doc = prefWindow.document;
  const $ = (id) => doc.getElementById(id);
  let initialized = false;

  function get(key) {
    try { return Zotero.Prefs.get(PREFIX + key, true); }
    catch (_) { return undefined; }
  }
  function set(key, value) { Zotero.Prefs.set(PREFIX + key, value, true); }

  function init(targetWindow) {
    // Zotero PreferencePanes injects the XHTML fragment after loading the
    // scripts. DOMContentLoaded may already have fired at that point, so the
    // pane root's XUL onload handler calls this function after insertion.
    const activeWindow = targetWindow || prefWindow;
    const activeDocument = activeWindow.document || doc;
    if (initialized) return;
    if (!activeDocument.getElementById("zlai-pref-root")) {
      logPref("preference fragment is not in the DOM yet; waiting for root onload");
      return;
    }
    initialized = true;
    Object.keys(FIELDS).forEach((key) => {
      const element = $(FIELDS[key]);
      if (!element) return;
      const value = get(key);
      element.value = value === undefined || value === null || value === ""
        ? (DEFAULTS[key] || "") : String(value);
    });
    applyTheme(($("zlai-theme") && $("zlai-theme").value) || DEFAULTS.theme);
    $("zlai-theme")?.addEventListener("change", () => {
      const selectedTheme = $("zlai-theme").value || DEFAULTS.theme;
      applyTheme(selectedTheme);
      set("theme", selectedTheme);
      showStatus("主题已切换并保存：" + themeLabel(selectedTheme), false);
    });
    $("zlai-save")?.addEventListener("click", save);
    $("zlai-reset")?.addEventListener("click", reset);
    bindPicker("zlai-browse-trans-exe", "zlai-trans-exe", "选择 llama.exe 或 llama-server.exe", "exe");
    bindPicker("zlai-browse-trans-gguf", "zlai-trans-gguf", "选择段落翻译 GGUF 模型", "gguf");
    bindPicker("zlai-browse-summary-exe", "zlai-summary-exe", "选择 llama.exe 或 llama-server.exe", "exe");
    bindPicker("zlai-browse-summary-gguf", "zlai-summary-gguf", "选择段落总结 GGUF 模型", "gguf");
    bindMWTest("zlai-test-mw-dict", "dictionary", "zlai-mw-dict", "zlai-mw-dict-status");
    bindMWTest("zlai-test-mw-thes", "thesaurus", "zlai-mw-thes", "zlai-mw-thes-status");
    showStatus("设置页已加载。可选择主题、测试韦氏 Key，并使用“浏览”选择本地文件。", false);
    logPref("preference controls initialized after fragment load");
    $("zlai-start-translation")?.addEventListener("click", () => manageModel("translation", true));
    $("zlai-stop-translation")?.addEventListener("click", () => manageModel("translation", false));
    $("zlai-start-summary")?.addEventListener("click", () => manageModel("summary", true));
    $("zlai-stop-summary")?.addEventListener("click", () => manageModel("summary", false));
  }

  function themeLabel(theme) {
    return ({
      "one-dark-pro": "One Dark Pro",
      "dracula-official": "Dracula Official",
      "github-theme": "GitHub Theme",
    })[theme] || "One Dark Pro";
  }

  function applyTheme(theme) {
    const root = $("zlai-pref-root");
    if (!root) return;
    const supported = ["one-dark-pro", "dracula-official", "github-theme"];
    const normalized = supported.includes(theme) ? theme : "one-dark-pro";
    root.setAttribute("data-theme", normalized);
    logPref("applied preference pane theme: " + normalized);
  }

  function bindPicker(buttonID, inputID, title, kind) {
    const button = $(buttonID);
    if (!button) {
      logPref("file picker button not found: " + buttonID);
      return;
    }
    button.addEventListener("click", async (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      const input = $(inputID);
      if (!input) {
        showStatus("找不到路径输入框：" + inputID, true);
        return;
      }
      button.disabled = true;
      showStatus("正在打开系统文件选择器…", false);
      try {
        // Run the privileged picker from the add-on bootstrap scope. The
        // PreferencePanes script itself is not guaranteed to expose Components.
        const api = Zotero.LocalAIDictionary;
        if (!api || typeof api.pickFile !== "function") {
          throw new Error("插件本体尚未提供文件选择接口；请重启 Zotero 后重试。");
        }
        const selectedPath = await api.pickFile(window, title, kind);
        if (!selectedPath) {
          showStatus("已取消文件选择。", false);
          return;
        }
        input.value = String(selectedPath);
        showStatus("已选择文件：" + String(selectedPath), false);
        logPref("file selected for " + inputID + ": " + selectedPath);
      } catch (error) {
        const detail = error && error.message ? error.message : String(error);
        showStatus("文件选择失败：" + detail, true);
        logPref("file picker failed for " + inputID + ": " + detail);
      } finally {
        button.disabled = false;
      }
    });
  }

  function bindMWTest(buttonID, product, inputID, statusID) {
    const button = $(buttonID);
    if (!button) return;
    button.addEventListener("click", async (event) => {
      try { event?.preventDefault?.(); } catch (_) {}
      button.disabled = true;
      const status = $(statusID);
      if (status) status.textContent = "正在验证 API Key…";
      try {
        // Persist the current key and all other edits before testing.
        save();
        const api = Zotero.LocalAIDictionary;
        if (!api || typeof api.testMWKey !== "function") {
          throw new Error("插件本体尚未提供 Key 测试接口；请重启 Zotero 后重试。");
        }
        const result = await api.testMWKey(product);
        if (status) {
          status.textContent = result;
          status.style.color = "#188038";
        }
      } catch (error) {
        const detail = error && error.message ? error.message : String(error);
        if (status) {
          status.textContent = "测试失败：" + detail;
          status.style.color = "#c33";
        }
        showStatus("韦氏 API Key 测试失败：" + detail, true);
      } finally {
        button.disabled = false;
      }
    });
  }

  function logPref(message) {
    try { Zotero.debug("[LocalAIDictionary][preferences] " + message); } catch (_) {}
  }

  function save() {
    try {
      Object.keys(FIELDS).forEach((key) => {
        const element = $(FIELDS[key]);
        if (element) set(key, String(element.value || "").trim());
      });
      showStatus("设置已保存。主题：" + themeLabel(String(get("theme") || DEFAULTS.theme)) + "。", false);
    } catch (error) {
      showStatus("保存失败：" + (error.message || error), true);
      logPref("save failed: " + (error && error.stack ? error.stack : error));
      throw error;
    }
  }

  function reset() {
    Object.keys(DEFAULTS).forEach((key) => {
      const element = $(FIELDS[key]);
      if (element) element.value = DEFAULTS[key];
    });
    applyTheme(DEFAULTS.theme);
    set("theme", DEFAULTS.theme);
    showStatus("已恢复默认路径、端口、启动参数和 One Dark Pro 主题；点击“保存设置”生效。", false);
  }

  async function manageModel(kind, start) {
    save();
    const statusID = kind === "translation" ? "zlai-trans-status" : "zlai-summary-status";
    const label = kind === "translation" ? "翻译模型" : "总结模型";
    const button = $(start ? (kind === "translation" ? "zlai-start-translation" : "zlai-start-summary") : (kind === "translation" ? "zlai-stop-translation" : "zlai-stop-summary"));
    if (button) button.disabled = true;
    try {
      const api = Zotero.LocalAIDictionary;
      if (!api) throw new Error("插件本体 API 尚未初始化；请重启 Zotero 后再试。");
      if (start) {
        $(statusID).textContent = "正在启动并加载 GGUF…";
        const result = await api.startModel(kind);
        const portField = kind === "translation" ? "zlai-trans-port" : "zlai-summary-port";
        if (result.port) $(portField).value = String(result.port);
        $(statusID).textContent = result.state === "ready" ? "运行中 · 127.0.0.1:" + result.port : "启动状态：" + result.state;
      } else {
        const result = api.stopModel(kind);
        $(statusID).textContent = result.managed
          ? "已停止插件启动的模型进程"
          : "此前检测到的是外部服务；未停止它（请在原启动器中停止）";
      }
    } catch (error) {
      $(statusID).textContent = "失败：" + (error.message || error);
      showStatus(label + "启动/停止失败：" + (error.message || error), true);
    } finally {
      if (button) button.disabled = false;
    }
  }

  function showStatus(message, error) {
    const status = $("zlai-pref-status");
    if (!status) return;
    status.textContent = message;
    status.style.color = error ? "#c33" : "inherit";
  }

  // Expose an explicit window-level entry point. The XUL root's onload
  // attribute invokes it after Zotero inserts the preference fragment.
  prefWindow.ZoteroLocalAIDictionaryPreferences = { init };
})();
