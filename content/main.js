/* global Zotero, Services, Components, ChromeUtils, crypto, TextEncoder, URL, URLSearchParams */
var LocalAIDictionary = (function () {
  "use strict";

  const ADDON_ID = "zotero-local-ai-dictionary@openai.local";
  const ADDON_REF = "zotero-local-ai-dictionary";
  const PREF_PREFIX = "extensions.zotero.localAIDictionary.";
  const READER_EVENT = "renderTextSelectionPopup";
  const TOOLBAR_EVENT = "renderToolbar";
  // Keep ordinary web/API lookups responsive while allowing local GGUF inference
  // enough time for prompt evaluation and token generation.
  const DEFAULT_REQUEST_TIMEOUT_MS = 20000;
  const LOCAL_TRANSLATION_TIMEOUT_MS = 180000;
  const LOCAL_SUMMARY_TIMEOUT_MS = 300000;
  const readerHandlers = new Map();
  let registeredPreferencePane = false;
  // Keep plugin-launched llama.cpp process handles on the shared Zotero object
  // so a restartless plugin upgrade can unload/reload JS without terminating
  // model servers or losing the handles needed to stop them later.
  const RUNTIME_STATE_KEY = "__zoteroLocalAIDictionaryRuntimeV1";
  const runtimeState = (function () {
    try {
      let state = Zotero[RUNTIME_STATE_KEY];
      if (!state || !state.modelProcesses ||
          typeof state.modelProcesses.get !== "function" ||
          typeof state.modelProcesses.set !== "function") {
        state = { modelProcesses: new Map(), generation: 0 };
        try {
          Object.defineProperty(Zotero, RUNTIME_STATE_KEY, {
            value: state, configurable: true, writable: true, enumerable: false,
          });
        } catch (_) {
          // Zotero's chrome global is mutable in supported builds; fall back
          // to assignment if a cross-compartment wrapper rejects defineProperty.
          Zotero[RUNTIME_STATE_KEY] = state;
        }
      }
      state.generation = (Number(state.generation) || 0) + 1;
      return state;
    } catch (error) {
      logRuntimeStateFailure(error);
      return { modelProcesses: new Map(), generation: 1 };
    }
  })();
  const modelProcesses = runtimeState.modelProcesses;
  let publicAPIExposed = false;
  // A newer dictionary lookup in the same Zotero Reader supersedes older async results.
  let latestDictionaryLookupSequence = 0;

  const PREF_DEFAULTS = {
    theme: "one-dark-pro",
    mwDictionaryKey: "",
    mwThesaurusKey: "",
    // Local Model Launcher-compatible executable/model selections.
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
    summaryPrompt:
      "请用简体中文概括选中的段落，提炼核心观点、关键论据、重要术语和结论。不要逐句翻译，不要复述全文；只保留有信息价值的内容。\n\n",
    // Legacy URL/API-key preferences are intentionally retained for migration only;
    // 0.1.8 no longer reads them for local model requests.
    translationUrl: "",
    translationModel: "",
    translationApiKey: "",
    summaryUrl: "",
    summaryModel: "",
    summaryApiKey: "",
  };

  const THEMES = {
    "one-dark-pro": {
      id: "one-dark-pro", name: "One Dark Pro", background: "#282c34", surface: "#21252b",
      foreground: "#abb2bf", muted: "#7f848e", border: "#3e4451", accent: "#61afef", accentForeground: "#18202a",
    },
    "dracula-official": {
      id: "dracula-official", name: "Dracula Official", background: "#282a36", surface: "#21222c",
      foreground: "#f8f8f2", muted: "#a8a8b3", border: "#44475a", accent: "#bd93f9", accentForeground: "#282a36",
    },
    "github-theme": {
      id: "github-theme", name: "GitHub Theme", background: "#0d1117", surface: "#161b22",
      foreground: "#e6edf3", muted: "#8b949e", border: "#30363d", accent: "#2f81f7", accentForeground: "#ffffff",
    },
  };

  function getTheme() {
    const selected = String(pref("theme") || "one-dark-pro");
    return THEMES[selected] || THEMES["one-dark-pro"];
  }

  function logRuntimeStateFailure(error) {
    try { Zotero.debug("[LocalAIDictionary] shared runtime state unavailable: " + String(error)); }
    catch (_) {}
  }

  function pref(key) {
    try {
      const value = Zotero.Prefs.get(PREF_PREFIX + key, true);
      return value === undefined || value === null ? PREF_DEFAULTS[key] : value;
    } catch (_) {
      return PREF_DEFAULTS[key];
    }
  }

  function log(...args) {
    const message = "[LocalAIDictionary] " + args.map(String).join(" ");
    try { Zotero.debug(message); } catch (_) {}
    try { Services.console.logStringMessage(message); } catch (_) {}
  }

  function exposePublicAPI() {
    if (publicAPIExposed) return;
    Zotero.LocalAIDictionary = {
      startModel: startModelService,
      stopModel: stopModelService,
      getModelStatus: getModelStatus,
      testMWKey: testMerriamWebsterKey,
      pickFile: pickLocalFile,
    };
    publicAPIExposed = true;
  }

  function getModelConfig(kind) {
    const isTranslation = kind === "translation";
    if (!isTranslation && kind !== "summary") throw new Error("未知本地模型类型：" + kind);
    const prefix = isTranslation ? "translation" : "summary";
    const exePath = String(pref(prefix + "ExePath") || "").trim();
    const ggufPath = String(pref(prefix + "GGUFPath") || "").trim();
    const port = Number.parseInt(String(pref(prefix + "Port") || ""), 10);
    const extraArgs = String(pref(prefix + "ExtraArgs") || "").trim();
    if (!exePath) throw new Error((isTranslation ? "段落翻译" : "段落总结") + "：请先选择 llama.exe 或 llama-server.exe。");
    if (!ggufPath) throw new Error((isTranslation ? "段落翻译" : "段落总结") + "：请先选择对应的 GGUF 模型文件。");
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("本地模型端口必须是 1–65535 之间的整数。");
    return { kind, exePath, ggufPath, port, extraArgs, host: "127.0.0.1" };
  }

  async function pickLocalFile(parentWindow, title, kind) {
    if (kind !== "exe" && kind !== "gguf") throw new Error("不支持的文件选择类型：" + kind);
    const filter = kind === "exe"
      ? ["Windows executable (*.exe)", "*.exe"]
      : ["GGUF model (*.gguf)", "*.gguf"];
    // Use Zotero's async FilePicker module (current supported API).
    if (typeof ChromeUtils !== "undefined" && ChromeUtils && typeof ChromeUtils.importESModule === "function") {
      const pickerModule = ChromeUtils.importESModule("chrome://zotero/content/modules/filePicker.mjs");
      const PickerClass = pickerModule && pickerModule.FilePicker;
      if (typeof PickerClass !== "function") throw new Error("Zotero FilePicker 模块未导出 FilePicker 类。");
      const picker = new PickerClass();
      picker.init(parentWindow, title, picker.modeOpen);
      picker.appendFilter(filter[0], filter[1]);
      const result = await picker.show();
      if (result !== picker.returnOK && result !== picker.returnReplace) return null;
      const selected = picker.file;
      const selectedPath = typeof selected === "string" ? selected : (selected && selected.path);
      if (!selectedPath) throw new Error("文件选择器没有返回所选文件路径。");
      return String(selectedPath);
    }
    // Compatibility fallback for environments where the ESM module is absent.
    if (typeof Components !== "undefined" && Components.classes && Components.interfaces) {
      const picker = Components.classes["@mozilla.org/filepicker;1"].createInstance(Components.interfaces.nsIFilePicker);
      picker.init(parentWindow, title, Components.interfaces.nsIFilePicker.modeOpen);
      picker.appendFilter(filter[0], filter[1]);
      const result = await new Promise((resolve, reject) => {
        try { picker.open(resolve); } catch (error) { reject(error); }
      });
      if (result !== Components.interfaces.nsIFilePicker.returnOK && result !== Components.interfaces.nsIFilePicker.returnReplace) return null;
      if (!picker.file || !picker.file.path) throw new Error("文件选择器没有返回所选文件路径。");
      return picker.file.path;
    }
    throw new Error("当前 Zotero 环境没有可用的文件选择器 API。");
  }

  function makeLocalFile(path) {
    const file = Components.classes["@mozilla.org/file/local;1"].createInstance(Components.interfaces.nsIFile);
    file.initWithPath(path);
    if (!file.exists() || !file.isFile()) throw new Error("找不到文件：" + path);
    return file;
  }

  function splitExtraArgs(value) {
    const input = String(value || "").trim();
    if (!input) return [];
    const parts = input.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\S+/g) || [];
    return parts.map(part => {
      if ((part.startsWith('"') && part.endsWith('"')) || (part.startsWith("'") && part.endsWith("'"))) {
        return part.slice(1, -1).replace(/\\(["'])/g, "$1");
      }
      return part;
    }).filter(Boolean);
  }

  function buildLlamaArgv(config, exeFile) {
    const leaf = String(exeFile.leafName || config.exePath.split(/[\\/]/).pop()).toLowerCase();
    let args;
    if (leaf === "llama.exe") args = ["serve", "-m", config.ggufPath];
    else if (leaf === "llama-server.exe") args = ["-m", config.ggufPath];
    else throw new Error("程序文件名必须是 llama.exe 或 llama-server.exe，以便自动选择启动命令。");

    const managed = ["--jinja", "--no-prefill-assistant", "--skip-chat-parsing"];
    const forbidden = new Set(["--host", "--port", "-m", "--model", ...managed].map(x => x.toLowerCase()));
    const extra = splitExtraArgs(config.extraArgs);
    for (const arg of extra) {
      const flag = arg.split("=", 1)[0].toLowerCase();
      if (forbidden.has(flag)) throw new Error("附加参数中不应重复指定由插件管理的参数：" + flag);
    }
    args.push(...managed, "--host", config.host, "--port", String(config.port), ...extra);
    return args;
  }

  async function probeModelServer(port) {
    try {
      const response = await Zotero.HTTP.request("GET", "http://127.0.0.1:" + port + "/health", {
        headers: { Accept: "application/json, text/plain, */*" },
        responseType: "json",
        timeout: 1800,
      });
      const status = Number(response && response.status);
      if (status === 200) return "ready";
      if (status === 503) return "loading";
      return "unavailable";
    } catch (_) {
      return "unavailable";
    }
  }

  async function isModelServerReady(port) {
    return (await probeModelServer(port)) === "ready";
  }

  function isLocalPortAvailable(port) {
    let socket = null;
    try {
      socket = Components.classes["@mozilla.org/network/server-socket;1"].createInstance(Components.interfaces.nsIServerSocket);
      socket.init(port, true, -1);
      socket.close();
      return true;
    } catch (_) {
      try { socket?.close(); } catch (_) {}
      return false;
    }
  }

  function chooseAvailablePort(startPort) {
    const first = Math.max(1, Number(startPort) || 8090);
    for (let port = first; port <= 8199; port++) {
      if (isLocalPortAvailable(port)) return port;
    }
    throw new Error("端口 " + first + "–8199 范围内没有空闲端口。请停止占用端口的服务，或修改端口设置。");
  }

  function getModelStatus(kind) {
    const entry = modelProcesses.get(kind);
    if (!entry) return { state: "stopped", managed: false };
    if (entry.process && !entry.exited) {
      try {
        if (!entry.process.isRunning) entry.exited = true;
      } catch (_) {}
    }
    return {
      state: entry.exited ? "stopped" : entry.state,
      managed: !!entry.managed,
      port: entry.port,
      pid: entry.pid || null,
      error: entry.error || "",
    };
  }

  async function startModelService(kind) {
    const config = getModelConfig(kind);
    const existing = modelProcesses.get(kind);
    if (existing && existing.managed && existing.process && !existing.exited) {
      try {
        if (existing.process.isRunning) {
          if (await isModelServerReady(config.port)) {
            existing.state = "ready";
            return getModelStatus(kind);
          }
          return await waitForModelReady(kind, config.port, 120000);
        }
        existing.exited = true;
      } catch (_) {}
    }
    if (await isModelServerReady(config.port)) {
      modelProcesses.set(kind, {
        process: null, managed: false, exited: false, state: "ready",
        port: config.port, pid: null,
      });
      log(kind + " model: an existing llama.cpp server is already ready on port " + config.port);
      return getModelStatus(kind);
    }

    // If an existing Local Model Launcher process is still loading on the
    // configured port, give its /health endpoint a short grace period before
    // scanning onward. This prevents starting a duplicate model during load.
    if (!isLocalPortAvailable(config.port)) {
      const requestedPort = config.port;
      let probe = await probeModelServer(requestedPort);
      // llama.cpp returns HTTP 503 from /health while its GGUF is loading.
      // Wait for that case, but do not wait on unrelated programs returning
      // 404 or refusing HTTP connections.
      if (probe === "loading") {
        for (let attempt = 0; attempt < 180; attempt++) {
          await new Promise(resolve => setTimeout(resolve, 1000));
          probe = await probeModelServer(requestedPort);
          if (probe !== "loading") break;
        }
      }
      if (probe === "ready") {
        modelProcesses.set(kind, {
          process: null, managed: false, exited: false, state: "ready",
          port: requestedPort, pid: null,
        });
        log(kind + " model: existing server became ready on port " + requestedPort);
        return getModelStatus(kind);
      }
      config.port = chooseAvailablePort(requestedPort + 1);
      const portPref = kind === "translation" ? "translationPort" : "summaryPort";
      Zotero.Prefs.set(PREF_PREFIX + portPref, String(config.port), true);
      log(kind + " model port " + requestedPort + " is occupied; selected free port " + config.port);
    }

    const exeFile = makeLocalFile(config.exePath);
    const modelFile = makeLocalFile(config.ggufPath);
    if (!/\.gguf$/i.test(modelFile.leafName)) throw new Error("模型文件必须是 .gguf：" + config.ggufPath);
    const args = buildLlamaArgv(config, exeFile);
    const process = Components.classes["@mozilla.org/process/util;1"].createInstance(Components.interfaces.nsIProcess);
    process.init(exeFile);
    try { process.startHidden = true; } catch (_) {}

    const entry = {
      process, managed: true, exited: false, state: "starting",
      port: config.port, pid: null, error: "", args,
    };
    const observer = {
      observe(subject, topic, data) {
        entry.exited = true;
        entry.state = "stopped";
        entry.exitValue = subject && subject.exitValue;
        if (topic === "process-failed") entry.error = "llama.cpp 进程启动失败";
        log(kind + " model process exited; topic=" + topic + "; exitValue=" + entry.exitValue);
      },
    };
    modelProcesses.set(kind, entry);
    log(kind + " model launch: " + config.exePath + " " + args.join(" "));
    try {
      process.runAsync(args, args.length, observer, false);
      try { entry.pid = process.pid; } catch (_) {}
    } catch (error) {
      modelProcesses.delete(kind);
      throw new Error("无法启动 llama.cpp：" + errorMessage(error));
    }
    return waitForModelReady(kind, config.port, 180000);
  }

  async function waitForModelReady(kind, port, timeoutMs) {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const entry = modelProcesses.get(kind);
      if (entry && entry.process && !entry.exited) {
        try { if (!entry.process.isRunning) entry.exited = true; } catch (_) {}
      }
      if (entry && entry.exited) {
        throw new Error("llama.cpp 已提前退出。请检查 llama.cpp DLL、GGUF 文件、附加参数和端口配置。退出码：" + (entry.exitValue ?? "未知"));
      }
      if (await isModelServerReady(port)) {
        if (entry) entry.state = "ready";
        log(kind + " model server ready: http://127.0.0.1:" + port);
        return getModelStatus(kind);
      }
      await new Promise(resolve => setTimeout(resolve, 1200));
    }
    const entry = modelProcesses.get(kind);
    throw new Error("等待 llama.cpp 模型加载超时（" + Math.round(timeoutMs / 1000) + " 秒）。请检查模型路径、显存/内存、端口 " + port + " 以及 llama.cpp Runtime Log。");
  }

  function stopModelService(kind) {
    const entry = modelProcesses.get(kind);
    if (!entry) return { state: "stopped", managed: false };
    if (entry.managed && entry.process && !entry.exited) {
      try {
        if (entry.process.isRunning) entry.process.kill();
      } catch (error) {
        log("stop " + kind + " model failed: " + errorMessage(error));
        throw new Error("停止本地模型失败：" + errorMessage(error));
      }
    }
    modelProcesses.delete(kind);
    log(kind + " model stop requested; managed=" + !!entry.managed);
    return { state: entry.managed ? "stopped" : "external", managed: !!entry.managed };
  }

  async function ensureModelRunning(kind) {
    const config = getModelConfig(kind);
    if (await isModelServerReady(config.port)) return config;
    await startModelService(kind);
    return config;
  }

  async function onStartup() {
    // Zotero's bootstrap startup hook is called after Zotero itself has been
    // initialized. Do NOT await uiReadyPromise here: the add-on startup hook
    // can be part of the startup chain that must complete before the UI-ready
    // transition. Waiting here can prevent both the Reader listener and the
    // Settings pane from ever being registered.
    log("startup entered; generation=" + runtimeState.generation + "; registering Reader listeners and Settings pane immediately");
    exposePublicAPI();

    const readerReady = registerReaderHandlers();
    const paneReady = await registerPreferencePane();

    log("startup completed; readerListener=" + readerReady + "; preferencesPane=" + paneReady);
  }

  function registerReaderHandlers() {
    if (!Zotero.Reader || typeof Zotero.Reader.registerEventListener !== "function") {
      log("Reader event API is not available yet; will retry when a main window loads.");
      return false;
    }

    if (!readerHandlers.has(READER_EVENT)) {
      const selectionHandler = renderSelectionPopup;
      try {
        Zotero.Reader.registerEventListener(READER_EVENT, selectionHandler, ADDON_ID);
        readerHandlers.set(READER_EVENT, selectionHandler);
        log("registered Reader event: " + READER_EVENT);
      } catch (error) {
        log("FAILED to register " + READER_EVENT, error && error.stack ? error.stack : errorMessage(error));
      }
    }

    // A separate marker in the reader toolbar makes plugin startup observable.
    // If it appears but the selection popup does not, the failure is isolated
    // to the selection event rather than add-on startup/registration.
    if (!readerHandlers.has(TOOLBAR_EVENT)) {
      const toolbarHandler = renderToolbarMarker;
      try {
        Zotero.Reader.registerEventListener(TOOLBAR_EVENT, toolbarHandler, ADDON_ID);
        readerHandlers.set(TOOLBAR_EVENT, toolbarHandler);
        log("registered Reader event: " + TOOLBAR_EVENT);
      } catch (error) {
        log("FAILED to register " + TOOLBAR_EVENT, error && error.stack ? error.stack : errorMessage(error));
      }
    }

    return readerHandlers.has(READER_EVENT);
  }

  function renderToolbarMarker(event) {
    try {
      const doc = event && event.doc;
      const append = event && event.append;
      if (!doc || typeof append !== "function") {
        log("toolbar event received without doc/append");
        return;
      }
      const marker = doc.createElement("button");
      marker.type = "button";
      marker.textContent = "AI词典已加载";
      marker.setAttribute("type", "button");
      marker.setAttribute("title", "插件已启动。请在 PDF 中选中文字，查看是否出现五个操作按钮。");
      marker.setAttribute("style", [
        "margin-inline:4px", "padding:3px 8px", "border:1px solid #579b70",
        "border-radius:5px", "background:rgba(60,160,95,.12)",
        "color:inherit", "font:12px sans-serif", "cursor:default",
      ].join(";"));
      append(marker);
      log("reader toolbar marker injected");
    } catch (error) {
      log("toolbar marker error", error && error.stack ? error.stack : errorMessage(error));
    }
  }

  function readSelectedText(event, params) {
    const annotation = params.annotation || {};
    let value = params.text || annotation.text || params.selectedText ||
      params.selectionText || params.textContent || "";
    if (!String(value || "").trim()) {
      try {
        const win = event && event.reader && event.reader._iframeWindow;
        if (win && win.getSelection) value = win.getSelection().toString();
      } catch (_) {}
    }
    if (!String(value || "").trim()) {
      try {
        const view = event && event.doc && event.doc.defaultView;
        if (view && view.getSelection) value = view.getSelection().toString();
      } catch (_) {}
    }
    return String(value || "").trim();
  }

  let floatingSelectionWindow = null;
  let floatingSelectionWindowReady = false;
  let floatingSelectionText = "";

  function renderSelectionPopup(event) {
    try {
      const params = (event && event.params) || {};
      const doc = event && event.doc;
      const selectedText = readSelectedText(event, params);
      log("selection event fired; eventKeys=" + Object.keys(event || {}).join(",") +
        "; paramKeys=" + Object.keys(params).join(",") +
        "; textLength=" + selectedText.length);
      if (!doc) {
        log("selection event missing Reader document");
        return;
      }
      openFloatingSelectionWindow(event, selectedText);
    } catch (error) {
      log("selection event window launch failed", error && error.stack ? error.stack : errorMessage(error));
    }
  }

  const FLOATING_WINDOW_DEFAULT_WIDTH = 560;
  const FLOATING_WINDOW_DEFAULT_HEIGHT = 360;
  const FLOATING_WINDOW_IDLE_HEIGHT = 116;
  const FLOATING_WINDOW_MIN_WIDTH = 320;
  const FLOATING_WINDOW_MIN_HEIGHT = 180;
  let floatingSelectionExpandedHeight = FLOATING_WINDOW_DEFAULT_HEIGHT;
  const FLOATING_WINDOW_SCREEN_MARGIN = 12;
  const FLOATING_WINDOW_GAP = 12;

  function getSelectionPopupScreenRect(event, ownerWindow) {
    const reader = event && event.reader;
    const readerWindow = reader && reader._iframeWindow;
    const eventDocument = event && event.doc;
    let popup = null;
    let sourceWindow = null;
    let rect = null;

    // ReaderEvent.doc is the document in which Zotero renders the native
    // SelectionPopup. Prefer it over guessing through the PDF.js document.
    try {
      popup = eventDocument && eventDocument.querySelector(".selection-popup");
    } catch (_) {}
    if (!popup) {
      try {
        popup = readerWindow && readerWindow.document &&
          readerWindow.document.querySelector(".selection-popup");
      } catch (_) {}
    }
    if (popup && typeof popup.getBoundingClientRect === "function") {
      try {
        rect = popup.getBoundingClientRect();
        sourceWindow = popup.ownerDocument && popup.ownerDocument.defaultView;
      } catch (_) {}
    }

    // If the native popup node is unavailable, use the Reader event's
    // selection rectangle as a best-effort anchor rather than the screen center.
    if (!rect) {
      const selectionRect = event && event.params && event.params.rect;
      if (Array.isArray(selectionRect) && selectionRect.length >= 4) {
        rect = {
          left: Number(selectionRect[0]),
          top: Number(selectionRect[1]),
          right: Number(selectionRect[2]),
          bottom: Number(selectionRect[3]),
        };
        sourceWindow = (eventDocument && eventDocument.defaultView) || readerWindow;
      }
    }
    if (!rect) {
      log("native selection popup bounds unavailable; side-by-side placement cannot be guaranteed");
      return null;
    }

    const left = Number(rect.left);
    const top = Number(rect.top);
    const right = Number(rect.right);
    const bottom = Number(rect.bottom);
    if (![left, top, right, bottom].every(Number.isFinite)) return null;

    let offsetX = 0;
    let offsetY = 0;
    if (sourceWindow && sourceWindow !== ownerWindow) {
      // ReaderTab._iframe is the XUL <browser> hosted by Zotero's main
      // window. Using its client rectangle is more reliable than
      // contentWindow.frameElement, which can be unavailable for remote
      // browser frames.
      const readerBrowser = reader && reader._iframe;
      const browserWindow = readerBrowser && readerBrowser.contentWindow;
      if (readerBrowser && typeof readerBrowser.getBoundingClientRect === "function" &&
          (!browserWindow || sourceWindow === browserWindow || sourceWindow === readerWindow)) {
        const browserRect = readerBrowser.getBoundingClientRect();
        offsetX = Number(browserRect.left) + (Number(readerBrowser.clientLeft) || 0);
        offsetY = Number(browserRect.top) + (Number(readerBrowser.clientTop) || 0);
      } else {
        let currentWindow = sourceWindow;
        let depth = 0;
        while (currentWindow && currentWindow !== ownerWindow && depth < 8) {
          let frame = null;
          try { frame = currentWindow.frameElement; } catch (_) {}
          if (!frame || typeof frame.getBoundingClientRect !== "function") {
            const directX = Number(currentWindow.mozInnerScreenX);
            const directY = Number(currentWindow.mozInnerScreenY);
            if (Number.isFinite(directX) && Number.isFinite(directY)) {
              return {
                left: directX + left, top: directY + top,
                right: directX + right, bottom: directY + bottom,
              };
            }
            return null;
          }
          const frameRect = frame.getBoundingClientRect();
          offsetX += Number(frameRect.left) + (Number(frame.clientLeft) || 0);
          offsetY += Number(frameRect.top) + (Number(frame.clientTop) || 0);
          currentWindow = currentWindow.parent;
          depth++;
        }
        if (currentWindow !== ownerWindow) return null;
      }
    }

    let originX = Number(ownerWindow && ownerWindow.mozInnerScreenX);
    let originY = Number(ownerWindow && ownerWindow.mozInnerScreenY);
    if (!Number.isFinite(originX)) {
      const outerWidth = Number(ownerWindow && ownerWindow.outerWidth) || 0;
      const innerWidth = Number(ownerWindow && ownerWindow.innerWidth) || 0;
      originX = (Number(ownerWindow && ownerWindow.screenX) || 0) +
        Math.max(0, (outerWidth - innerWidth) / 2);
    }
    if (!Number.isFinite(originY)) {
      const outerHeight = Number(ownerWindow && ownerWindow.outerHeight) || 0;
      const innerHeight = Number(ownerWindow && ownerWindow.innerHeight) || 0;
      const borderX = Math.max(0,
        ((Number(ownerWindow && ownerWindow.outerWidth) || 0) - (Number(ownerWindow && ownerWindow.innerWidth) || 0)) / 2);
      originY = (Number(ownerWindow && ownerWindow.screenY) || 0) +
        Math.max(0, outerHeight - innerHeight - borderX);
    }

    return {
      left: originX + offsetX + left,
      top: originY + offsetY + top,
      right: originX + offsetX + right,
      bottom: originY + offsetY + bottom,
    };
  }

  function getFloatingWindowPlacement(event, ownerWindow, requestedWidth, requestedHeight) {
    const screen = ownerWindow && ownerWindow.screen || {};
    const availLeft = Number.isFinite(Number(screen.availLeft)) ? Number(screen.availLeft) : 0;
    const availTop = Number.isFinite(Number(screen.availTop)) ? Number(screen.availTop) : 0;
    const availWidth = Number(screen.availWidth) > 0
      ? Number(screen.availWidth) : (Number(ownerWindow && ownerWindow.innerWidth) || 1280);
    const availHeight = Number(screen.availHeight) > 0
      ? Number(screen.availHeight) : (Number(ownerWindow && ownerWindow.innerHeight) || 800);
    const margin = FLOATING_WINDOW_SCREEN_MARGIN;
    const gap = FLOATING_WINDOW_GAP;
    const screenRight = availLeft + availWidth;
    const screenBottom = availTop + availHeight;
    const desiredWidth = Number(requestedWidth) > 0
      ? Math.round(Number(requestedWidth)) : FLOATING_WINDOW_DEFAULT_WIDTH;
    const desiredHeight = Number(requestedHeight) > 0
      ? Math.round(Number(requestedHeight)) : FLOATING_WINDOW_DEFAULT_HEIGHT;
    const height = Math.min(desiredHeight,
      Math.max(FLOATING_WINDOW_MIN_HEIGHT, availHeight - margin * 2));
    const anchor = getSelectionPopupScreenRect(event, ownerWindow);

    if (!anchor) {
      // The event should normally expose .selection-popup. Keep an on-screen
      // emergency placement and emit a diagnostic if Zotero changes its UI.
      const width = Math.min(desiredWidth, Math.max(FLOATING_WINDOW_MIN_WIDTH, availWidth - margin * 2));
      return {
        width, height,
        left: Math.round(screenRight - width - margin),
        top: Math.round(availTop + (availHeight - height) / 2),
        side: "fallback-right-edge",
      };
    }

    // Place the independent window beside the real native popup, aligned to
    // its vertical center. Right is preferred; left is used when right cannot fit.
    const rightLeft = anchor.right + gap;
    const leftRight = anchor.left - gap;
    const rightSpace = Math.max(0, screenRight - margin - rightLeft);
    const leftSpace = Math.max(0, leftRight - (availLeft + margin));
    let side = "right";
    if (rightSpace >= desiredWidth) {
      side = "right";
    } else if (leftSpace >= desiredWidth) {
      side = "left";
    } else {
      side = rightSpace >= leftSpace ? "right" : "left";
    }

    const sideSpace = side === "right" ? rightSpace : leftSpace;
    if (sideSpace >= FLOATING_WINDOW_MIN_WIDTH) {
      const width = Math.min(desiredWidth, sideSpace);
      const anchorCenterY = (anchor.top + anchor.bottom) / 2;
      const minTop = availTop + margin;
      const maxTop = Math.max(minTop, screenBottom - height - margin);
      const top = Math.max(minTop, Math.min(maxTop, anchorCenterY - height / 2));
      const left = side === "right" ? rightLeft : leftRight - width;
      return {
        width,
        height,
        left: Math.round(left),
        top: Math.round(top),
        side: "side-" + side,
      };
    }

    // Very narrow screens may not have enough horizontal space for the
    // minimum usable toolbar. Only then fall back to the clearer vertical side.
    const belowTop = anchor.bottom + gap;
    const aboveBottom = anchor.top - gap;
    const belowSpace = Math.max(0, screenBottom - margin - belowTop);
    const aboveSpace = Math.max(0, aboveBottom - (availTop + margin));
    const verticalSide = belowSpace >= aboveSpace ? "below" : "above";
    const verticalSpace = verticalSide === "below" ? belowSpace : aboveSpace;
    const fallbackHeight = Math.max(FLOATING_WINDOW_MIN_HEIGHT,
      Math.min(height, verticalSpace));
    const width = Math.min(desiredWidth, Math.max(FLOATING_WINDOW_MIN_WIDTH, availWidth - margin * 2));
    const anchorCenterX = (anchor.left + anchor.right) / 2;
    const minLeft = availLeft + margin;
    const maxLeft = screenRight - width - margin;
    const left = Math.max(minLeft, Math.min(maxLeft, anchorCenterX - width / 2));
    const fallbackTop = verticalSide === "below"
      ? belowTop
      : aboveBottom - fallbackHeight;
    const maxVerticalTop = Math.max(availTop + margin, screenBottom - fallbackHeight - margin);
    return {
      width,
      height: fallbackHeight,
      left: Math.round(left),
      top: Math.round(Math.max(availTop + margin, Math.min(maxVerticalTop, fallbackTop))),
      side: "fallback-" + verticalSide,
    };
  }

  function openFloatingSelectionWindow(event, selectedText) {
    floatingSelectionText = String(selectedText || "");
    if (floatingSelectionWindow && !floatingSelectionWindow.closed) {
      if (floatingSelectionWindowReady) {
        // The native SelectionPopup is re-created/repositioned for every text
        // selection. Recalculate its screen bounds every time; keeping the
        // old Z_LAD position is what caused it to cover the native popup after
        // the user selected text elsewhere in the Reader.
        try {
          const reuseOwnerWindow = (event && event.reader && event.reader._window) ||
            (typeof Zotero.getMainWindow === "function" ? Zotero.getMainWindow() : null);
          const currentWidth = Number(floatingSelectionWindow.outerWidth) || FLOATING_WINDOW_DEFAULT_WIDTH;
          const currentHeight = Number(floatingSelectionWindow.outerHeight) || FLOATING_WINDOW_IDLE_HEIGHT;
          // Remember the expanded result height before returning to the compact
          // toolbar-only state for the next text selection.
          if (currentHeight > FLOATING_WINDOW_IDLE_HEIGHT + 8) {
            floatingSelectionExpandedHeight = currentHeight;
          }
          const placement = getFloatingWindowPlacement(
            event, reuseOwnerWindow, currentWidth, FLOATING_WINDOW_IDLE_HEIGHT
          );
          // If Zotero has not exposed a measurable selection popup yet, keep
          // the last known safe position instead of jumping to a guessed edge.
          // Always collapse the result area, even if Zotero temporarily
          // fails to expose the native popup bounds. Only skip movement in
          // that case so the window keeps its last known safe position.
          if (typeof floatingSelectionWindow.resizeTo === "function" &&
              (Math.round(currentWidth) !== placement.width ||
               Math.round(currentHeight) !== placement.height)) {
            floatingSelectionWindow.resizeTo(placement.width, placement.height);
          }
          if (placement.side !== "fallback-right-edge" &&
              typeof floatingSelectionWindow.moveTo === "function") {
            floatingSelectionWindow.moveTo(placement.left, placement.top);
          }
          log("repositioned reused selection window; size=" + placement.width + "x" +
            placement.height + "; position=" + placement.left + "," + placement.top +
            "; placement=" + placement.side);
        } catch (error) {
          log("reposition reused selection window failed", error && error.stack ? error.stack : errorMessage(error));
        }
        renderSelectionPanel(floatingSelectionWindow, floatingSelectionText, event);
      }
      try { floatingSelectionWindow.focus(); } catch (_) {}
      return floatingSelectionWindow;
    }

    const ownerWindow = (event && event.reader && event.reader._window) ||
      (typeof Zotero.getMainWindow === "function" ? Zotero.getMainWindow() : null);
    const popupURL = "chrome://zotero-local-ai-dictionary/content/popup.xhtml";
    const windowName = "zlad-selection-result-window";
    const placement = getFloatingWindowPlacement(
      event, ownerWindow, FLOATING_WINDOW_DEFAULT_WIDTH, FLOATING_WINDOW_IDLE_HEIGHT
    );
    const windowFeatures = "chrome,titlebar,close,resizable=yes,dependent=yes,dialog=no," +
      "width=" + placement.width + ",height=" + placement.height +
      ",left=" + placement.left + ",top=" + placement.top;
    const windowArguments = {
      onReady(popupWindow) {
        floatingSelectionWindow = popupWindow;
        floatingSelectionWindowReady = true;
        try {
          // Apply geometry after the chrome window has loaded so Gecko cannot
          // re-center it over Zotero's native selection popup.
          if (typeof popupWindow.resizeTo === "function") {
            popupWindow.resizeTo(placement.width, placement.height);
          }
          if (typeof popupWindow.moveTo === "function") {
            popupWindow.moveTo(placement.left, placement.top);
          }
          renderSelectionPanel(popupWindow, floatingSelectionText, event);
          popupWindow.focus();
        } catch (error) {
          log("standalone selection window render failed", error && error.stack ? error.stack : errorMessage(error));
        }
      },
      onClose(popupWindow) {
        if (floatingSelectionWindow === popupWindow) {
          floatingSelectionWindow = null;
          floatingSelectionWindowReady = false;
        }
      },
    };
    // WindowWatcher requires wrappedJSObject when arguments cross into a new
    // chrome window. openDialog accepts the same object from a parent window.
    windowArguments.wrappedJSObject = windowArguments;

    let popupWindow;
    if (ownerWindow && typeof ownerWindow.openDialog === "function") {
      popupWindow = ownerWindow.openDialog(popupURL, windowName, windowFeatures, windowArguments);
    } else if (Services && Services.ww && typeof Services.ww.openWindow === "function") {
      popupWindow = Services.ww.openWindow(ownerWindow || null, popupURL, windowName, windowFeatures, windowArguments);
    } else {
      throw new Error("当前 Zotero 环境没有可用的独立窗口服务。");
    }
    if (!floatingSelectionWindow) floatingSelectionWindow = popupWindow;
    try { popupWindow && popupWindow.focus && popupWindow.focus(); } catch (_) {}
    log("opened independent selection window; size=" + placement.width + "x" +
      placement.height + "; position=" + placement.left + "," + placement.top +
      "; placement=" + placement.side);
    return popupWindow;
  }

  function renderSelectionPanel(popupWindow, selectedText, selectionEvent) {
    try {
      const doc = popupWindow && popupWindow.document;
      const host = doc && doc.getElementById("zlai-popup-host");
      if (!doc || !host) throw new Error("独立窗口未提供 #zlai-popup-host 容器。");
      const append = (node) => host.replaceChildren(node);
      const root = doc.createElement("div");
      root.className = "zlai-selection-tools";
      const theme = getTheme();
      root.setAttribute("data-zlai-theme", theme.id);
      root.setAttribute("style", [
        "display:flex", "flex-direction:column", "gap:8px", "padding:10px",
        "width:100%", "height:100%", "min-width:0", "min-height:0",
        "max-width:none", "max-height:none", "font:13px sans-serif",
        "box-sizing:border-box", "border:1px solid " + theme.border,
        "border-radius:9px", "background:" + theme.background,
        "color:" + theme.foreground,
        "--zlai-bg:" + theme.background, "--zlai-surface:" + theme.surface,
        "--zlai-fg:" + theme.foreground, "--zlai-muted:" + theme.muted,
        "--zlai-border:" + theme.border, "--zlai-accent:" + theme.accent,
        "--zlai-accent-fg:" + theme.accentForeground,
      ].join(";"));

      const status = doc.createElement("div");
      status.className = "zlai-status";
      status.setAttribute("style", "font-size:12px;color:" + theme.muted + ";min-height:16px;text-align:center");
      status.textContent = selectedText
        ? "已读取选区：" + selectedText.length + " 个字符"
        : "选区事件已触发，但暂未读取到文字；请查看 Zotero Debug Output 中的 [LocalAIDictionary] 日志。";
      const resultPanel = doc.createElement("div");
      resultPanel.className = "zlai-result";
      resultPanel.setAttribute("style", [
        "display:none", "flex:1 1 auto", "flex-direction:column", "min-height:0",
        "white-space:pre-wrap", "overflow-wrap:anywhere",
        "width:100%", "overflow:visible", "padding:0",
        "border:0", "outline:none", "box-shadow:none", "border-radius:0",
        "background:transparent", "color:" + theme.foreground,
        "-moz-user-select:text", "user-select:text", "cursor:text",
      ].join(";"));
      const resultFrame = doc.createElement("div");
      resultFrame.className = "zlai-result-frame";
      resultFrame.setAttribute("data-zlai-result-frame", "true");
      resultFrame.setAttribute("style", [
        "position:relative", "display:block", "flex:1 1 auto", "width:100%", "height:100%",
        "min-width:0", "min-height:120px", "box-sizing:border-box",
        "overflow:hidden", "border-radius:5px",
      ].join(";"));
      const resizeHandles = createResultResizeHandles(doc, popupWindow, resultFrame, theme);

      function mountResultText(value) {
        const field = makeSelectableResultField(doc, theme, value, (result) => {
          if (result.copied) {
            status.textContent = "已复制选中内容（" + result.text.length + " 个字符）";
          } else if (result.reason === "empty") {
            status.textContent = "请先选中要复制的文字，再按鼠标右键。";
          } else if (result.error) {
            status.textContent = "复制失败：" + safeErrorMessage(result.error);
            log("right-click copy failed: " + safeErrorMessage(result.error));
          }
        });
        resultFrame.replaceChildren(field, ...resizeHandles);
        resultPanel.appendChild(resultFrame);
        return field;
      }

      root.appendChild(status);

      // Keep the five lookup/AI actions in a single row above the result.
      const actionRow = makeButtonRow(doc, root);
      const actionButtons = [
        ["有道", "youdao"],
        ["Free Dict", "free"],
        ["韦氏", "mw"],
        ["段落翻译", "translate"],
        ["段落总结", "summarize"],
      ];
      actionButtons.forEach(([label, action]) => addActionButton(doc, actionRow, label, action));

      root.appendChild(resultPanel);

      // Copy All has its own row below the resizable output and appears only
      // after a result (or an error message) is available.
      const copyRow = doc.createElement("div");
      copyRow.setAttribute("style", "display:none;justify-content:center;align-items:center;width:100%;padding:2px 0;");
      copyRow.style.display = "none";
      root.appendChild(copyRow);

      const copyAllButton = doc.createElement("button");
      copyAllButton.type = "button";
      copyAllButton.textContent = "复制全部";
      copyAllButton.setAttribute("data-zlai-copy-all", "true");
      copyAllButton.setAttribute("aria-label", "复制当前词典或 AI 输出的全部正文");
      copyAllButton.setAttribute("style", [
        "display:none", "flex:0 0 auto", "margin:0", "padding:7px 18px", "min-width:120px",
        "border:1px solid " + theme.accent, "border-radius:6px",
        "background:" + theme.accent, "color:" + theme.accentForeground,
        "font:inherit", "font-size:12px", "white-space:nowrap",
        "cursor:pointer", "text-align:center",
      ].join(";"));
      copyAllButton.style.display = "none";
      copyRow.appendChild(copyAllButton);

      let busy = false;
      let currentResultText = "";
      copyAllButton.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (!currentResultText) return;
        try {
          copyTextToClipboard(currentResultText);
          status.textContent = "已复制全部内容（" + currentResultText.length + " 个字符）";
        } catch (error) {
          status.textContent = "复制失败：" + safeErrorMessage(error);
          log("copy all result failed: " + safeErrorMessage(error));
        }
      });
      const buttons = Array.from(root.querySelectorAll("button[data-zlai-action]"));
      buttons.forEach((button) => { button.disabled = !selectedText; });

      function expandWindowForResult() {
        try {
          const ownerWindow = (selectionEvent && selectionEvent.reader && selectionEvent.reader._window) ||
            (typeof Zotero.getMainWindow === "function" ? Zotero.getMainWindow() : null);
          const currentWidth = Number(popupWindow && popupWindow.outerWidth) || FLOATING_WINDOW_DEFAULT_WIDTH;
          const targetHeight = Math.max(FLOATING_WINDOW_DEFAULT_HEIGHT, floatingSelectionExpandedHeight);
          const placement = getFloatingWindowPlacement(
            selectionEvent, ownerWindow, currentWidth, targetHeight
          );
          if (popupWindow && typeof popupWindow.resizeTo === "function") {
            popupWindow.resizeTo(placement.width, placement.height);
          }
          if (placement.side !== "fallback-right-edge" &&
              popupWindow && typeof popupWindow.moveTo === "function") {
            popupWindow.moveTo(placement.left, placement.top);
          }
          floatingSelectionExpandedHeight = placement.height;
          log("expanded result area after action click; size=" + placement.width + "x" +
            placement.height + "; position=" + placement.left + "," + placement.top +
            "; placement=" + placement.side);
        } catch (error) {
          log("could not expand result area after action click", error && error.stack ? error.stack : errorMessage(error));
        }
      }

      async function runAction(action) {
        if (busy || !selectedText) return;
        const isDictionaryAction = action === "youdao" || action === "free" || action === "mw";
        const lookupSequence = isDictionaryAction ? ++latestDictionaryLookupSequence : 0;
        busy = true;
        buttons.forEach((button) => (button.disabled = true));
        currentResultText = "";
        copyAllButton.style.display = "none";
        copyRow.style.display = "none";
        expandWindowForResult();
        resultPanel.style.display = "flex";
        resultPanel.replaceChildren();
        const pending = doc.createElement("div");
        pending.textContent = actionLabel(action) + "：正在查询…";
        pending.setAttribute("style", "font-size:12px;color:" + theme.muted + ";text-align:center;padding:12px;");
        resultPanel.appendChild(pending);
        status.textContent = actionLabel(action) + "：正在查询…";
        try {
          log("action started: " + action + "; selectedTextLength=" + selectedText.length);
          const result = await performAction(action, selectedText);
          if (isDictionaryAction && lookupSequence !== latestDictionaryLookupSequence) {
            log("discarded stale dictionary response: action=" + action + "; sequence=" + lookupSequence);
            status.textContent = "查询已被更新的选词操作取代。";
            return;
          }
          log("action completed: " + action + "; resultLength=" + String(result || "").length);
          // Remove the pending indicator before attaching the actual result.
          resultPanel.replaceChildren();
          if (action === "mw") {
            const resultHeader = doc.createElement("div");
            resultHeader.className = "zlai-result-header";
            resultHeader.setAttribute("style", "display:flex;flex:0 0 auto;justify-content:flex-end;align-items:center;width:100%;min-height:22px;margin:0 0 4px 0;");

            const websiteButton = doc.createElement("button");
            websiteButton.type = "button";
            websiteButton.textContent = "官网释义";
            websiteButton.setAttribute("data-zlai-mw-web-link", "true");
            websiteButton.setAttribute("aria-label", "打开 Merriam-Webster 官网词条释义");
            websiteButton.setAttribute("style", [
              "display:inline-flex", "align-items:center", "justify-content:center",
              "margin:0", "padding:2px 4px", "max-width:100%",
              "border:0", "outline:none", "box-shadow:none",
              "background:transparent", "color:" + theme.accent,
              "cursor:pointer", "font:inherit", "font-size:11px",
              "white-space:nowrap", "text-align:right",
            ].join(";"));
            websiteButton.addEventListener("click", (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              const entryURL = "https://www.merriam-webster.com/dictionary/" + encodeURIComponent(String(selectedText || "").trim());
              try { Zotero.launchURL(entryURL); }
              catch (openError) { log("could not open Merriam-Webster page: " + safeErrorMessage(openError)); }
            });
            resultHeader.appendChild(websiteButton);
            resultPanel.appendChild(resultHeader);

            const logo = doc.createElement("img");
            logo.src = "https://dictionaryapi.com/images/info/branding-guidelines/MWLogo_LightBG_120x120_2x.png";
            // Merriam-Webster's API brand guidelines require the official logo.
            // Keep the image when it loads, but never show the broken-image alt
            // text as a narrow, vertically wrapped "Merriam-Webster" heading.
            logo.alt = "";
            logo.setAttribute("aria-hidden", "true");
            logo.width = 50;
            logo.height = 50;
            logo.setAttribute("style", "display:block;width:50px;height:50px;object-fit:contain;margin:0 auto 8px auto");
            logo.onerror = () => { logo.style.display = "none"; };
            resultPanel.appendChild(logo);
          }
          currentResultText = String(result || "服务没有返回可显示的内容。");
          const resultText = mountResultText(currentResultText);
          resultPanel.style.display = "flex";
          copyRow.style.display = currentResultText ? "flex" : "none";
          copyAllButton.style.display = currentResultText ? "inline-block" : "none";
          status.textContent = actionLabel(action) + "：完成";
        } catch (error) {
          if (isDictionaryAction && lookupSequence !== latestDictionaryLookupSequence) {
            log("ignored stale dictionary error: action=" + action + "; sequence=" + lookupSequence);
            return;
          }
          log("action failed: " + action + "; " + safeErrorMessage(error));
          currentResultText = "请求失败：" + safeErrorMessage(error);
          resultPanel.replaceChildren();
          mountResultText(currentResultText);
          resultPanel.style.display = "flex";
          copyRow.style.display = currentResultText ? "flex" : "none";
          copyAllButton.style.display = currentResultText ? "inline-block" : "none";
          status.textContent = actionLabel(action) + "：失败";
        } finally {
          busy = false;
          buttons.forEach((button) => (button.disabled = false));
        }
      }
      root.querySelectorAll("button[data-zlai-action]").forEach((button) => {
        button.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          runAction(button.getAttribute("data-zlai-action"));
        });
      });
      host.replaceChildren(root);
      log("standalone selection window rendered; textLength=" + selectedText.length);
    } catch (error) {
      log("standalone selection panel render failed", error && error.stack ? error.stack : errorMessage(error));
    }
  }

  function createResultResizeHandles(doc, popupWindow, frame, theme) {
    const definitions = [
      {
        axis: "x", edge: "right", label: "向右拖动以扩大或缩小独立窗口宽度",
        style: [
          "position:absolute", "z-index:3", "top:8px", "right:0", "bottom:18px",
          "width:16px", "display:flex", "align-items:center", "justify-content:center",
          "cursor:ew-resize", "user-select:none", "touch-action:none",
          "background:transparent", "opacity:0", "border-radius:4px",
        ].join(";"),
      },
      {
        axis: "y", edge: "bottom", label: "向下拖动以扩大或缩小独立窗口高度",
        style: [
          "position:absolute", "z-index:3", "left:8px", "right:18px", "bottom:0",
          "height:16px", "display:flex", "align-items:center", "justify-content:center",
          "cursor:ns-resize", "user-select:none", "touch-action:none",
          "background:transparent", "opacity:0", "border-radius:4px",
        ].join(";"),
      },
      {
        axis: "both", edge: "corner", label: "拖动右下角同时调整窗口宽度和高度",
        style: [
          "position:absolute", "z-index:4", "right:0", "bottom:0",
          "width:20px", "height:20px", "cursor:nwse-resize",
          "user-select:none", "touch-action:none",
          "background:none", "opacity:0",
        ].join(";"),
      },
    ];
    const dragTarget = doc && doc.defaultView &&
      typeof doc.defaultView.addEventListener === "function" ? doc.defaultView : doc;
    return definitions.map((definition) => {
      const handle = doc.createElement("div");
      handle.setAttribute("data-zlai-resize", definition.edge);
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-label", definition.label);
      handle.setAttribute("title", definition.label);
      handle.setAttribute("style", definition.style);
      handle.addEventListener("mousedown", (event) => {
        if (event.button !== undefined && event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const startX = Number(event.clientX) || 0;
        const startY = Number(event.clientY) || 0;
        const startWidth = Math.max(FLOATING_WINDOW_MIN_WIDTH, Number(popupWindow && popupWindow.outerWidth) || FLOATING_WINDOW_DEFAULT_WIDTH);
        const startHeight = Math.max(FLOATING_WINDOW_MIN_HEIGHT, Number(popupWindow && popupWindow.outerHeight) || FLOATING_WINDOW_DEFAULT_HEIGHT);
        let active = true;
        const finish = () => {
          if (!active) return;
          active = false;
          if (dragTarget && typeof dragTarget.removeEventListener === "function") {
            dragTarget.removeEventListener("mousemove", move, true);
            dragTarget.removeEventListener("mouseup", finish, true);
            dragTarget.removeEventListener("blur", finish, true);
          }
        };
        const move = (moveEvent) => {
          if (!active) return;
          const x = Number(moveEvent.clientX);
          const y = Number(moveEvent.clientY);
          let nextWidth = startWidth;
          let nextHeight = startHeight;
          if (definition.axis === "x" || definition.axis === "both") {
            nextWidth = Math.max(FLOATING_WINDOW_MIN_WIDTH, Math.round(startWidth + (Number.isFinite(x) ? x - startX : 0)));
          }
          if (definition.axis === "y" || definition.axis === "both") {
            nextHeight = Math.max(FLOATING_WINDOW_MIN_HEIGHT, Math.round(startHeight + (Number.isFinite(y) ? y - startY : 0)));
          }
          try {
            if (!popupWindow || typeof popupWindow.resizeTo !== "function") {
              throw new Error("独立窗口不支持 resizeTo。");
            }
            popupWindow.resizeTo(nextWidth, nextHeight);
          } catch (error) {
            log("resize standalone result window failed", safeErrorMessage(error));
          }
          if (typeof moveEvent.preventDefault === "function") moveEvent.preventDefault();
        };
        if (dragTarget && typeof dragTarget.addEventListener === "function") {
          dragTarget.addEventListener("mousemove", move, true);
          dragTarget.addEventListener("mouseup", finish, true);
          dragTarget.addEventListener("blur", finish, true);
        }
      });
      return handle;
    });
  }

  function makeSelectableResultField(doc, theme, value, onRightClickCopy) {
    const field = doc.createElement("textarea");
    field.className = "zlai-result-text";
    field.setAttribute("data-zlai-result-text", "true");
    field.setAttribute("aria-label", "词典或 AI 输出正文；可拖选部分文字，按 Ctrl+C 或鼠标右键立即复制");
    field.setAttribute("readonly", "readonly");
    field.setAttribute("aria-readonly", "true");
    field.readOnly = true;
    field.wrap = "soft";
    field.rows = 5;
    field.spellcheck = false;
    field.tabIndex = 0;
    field.value = String(value ?? "");
    field.setAttribute("style", [
      "display:block", "width:100%", "height:100%", "min-width:0", "min-height:110px",
      "max-width:none", "max-height:none", "box-sizing:border-box",
      "padding:8px", "border:0", "outline:none", "box-shadow:none",
      "border-radius:0", "background:" + theme.surface, "color:" + theme.foreground,
      "font:inherit", "line-height:1.45", "resize:none", "overflow:auto",
      "-moz-user-select:text", "user-select:text", "cursor:text",
    ].join(";"));

    // Snapshot the active selection before Firefox applies the secondary-button
    // default action. In native text controls that action may move the caret and
    // collapse selectionStart/selectionEnd before the later contextmenu event.
    let rightClickSelection = null;
    function readSelectedFieldText() {
      const start = Math.max(0, Number(field.selectionStart) || 0);
      const end = Math.max(start, Number(field.selectionEnd) || 0);
      return end > start ? String(field.value || "").slice(start, end) : "";
    }

    // Keep PDF Reader popup handlers from treating text-selection gestures
    // inside the result field as a new PDF text selection or dismiss action.
    // Do not prevent the default behavior for normal selection or Ctrl+C.
    ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick"].forEach((type) => {
      field.addEventListener(type, (event) => {
        if (type === "pointerdown" || type === "mousedown") {
          const button = Number(event.button);
          if (type === "pointerdown") {
            rightClickSelection = button === 2 ? readSelectedFieldText() : null;
          } else if (button === 2 && rightClickSelection === null) {
            // Compatibility fallback for environments without Pointer Events.
            rightClickSelection = readSelectedFieldText();
          } else if (button === 0) {
            rightClickSelection = null;
          }
        }
        event.stopPropagation();
      });
    });

    // In this result field, right-click copies the selected substring directly.
    // Use the pre-click snapshot because the browser may already have collapsed
    // the live textarea selection by the time contextmenu is dispatched.
    field.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      let selectedText = rightClickSelection;
      rightClickSelection = null;
      if (selectedText === null) selectedText = readSelectedFieldText();
      if (!selectedText) {
        if (typeof onRightClickCopy === "function") onRightClickCopy({ copied: false, reason: "empty" });
        return;
      }
      try {
        copyTextToClipboard(selectedText);
        if (typeof onRightClickCopy === "function") onRightClickCopy({ copied: true, text: selectedText });
      } catch (error) {
        if (typeof onRightClickCopy === "function") onRightClickCopy({ copied: false, error });
      }
    });
    return field;
  }

  function makeButtonRow(doc, root) {
    const row = doc.createElement("div");
    row.setAttribute("style", "display:flex;gap:5px;flex-wrap:nowrap;align-items:center;justify-content:space-between;width:100%;overflow-x:auto;padding:2px 0;");
    root.appendChild(row);
    return row;
  }

  function addActionButton(doc, parent, label, action) {
    const button = doc.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.setAttribute("data-zlai-action", action);
    button.setAttribute("style", [
      "flex:1 1 0", "min-width:0", "padding:6px 4px", "border-radius:6px",
      "border:1px solid var(--zlai-border, #888)",
      "background:var(--zlai-surface, rgba(127,127,127,.12))",
      "color:var(--zlai-fg, inherit)", "cursor:pointer", "font:inherit",
      "font-size:11px", "white-space:nowrap", "text-align:center", "margin:0",
    ].join(";"));
    parent.appendChild(button);
  }

  function actionLabel(action) {
    return ({ youdao: "有道", free: "Free Dict", mw: "韦氏", translate: "段落翻译", summarize: "段落总结" })[action] || action;
  }

  async function performAction(action, text) {
    switch (action) {
      case "youdao": return youdaoLookup(text);
      case "free": return freeDictionaryLookup(text);
      case "mw": return merriamWebsterLookup(text);
      case "translate": return translateText(text);
      case "summarize": return summarizeText(text);
      default: throw new Error("未知操作");
    }
  }

  function errorMessage(error) {
    if (typeof error === "string") return error;
    if (error && error.message) return error.message;
    return String(error);
  }

  function safeErrorMessage(error) {
    return errorMessage(error).replace(/([?&](?:key|api_key|appKey|appSecret|secret|sign)=)[^&\s]+/gi, "$1[redacted]");
  }

  function copyTextToClipboard(text) {
    const value = String(text ?? "");
    if (!value) throw new Error("没有可复制的内容。");
    const helper = Components.classes["@mozilla.org/widget/clipboardhelper;1"]
      .getService(Components.interfaces.nsIClipboardHelper);
    helper.copyString(value);
  }

  function safeRequestTarget(url) {
    try {
      const parsed = new URL(url);
      return parsed.origin + parsed.pathname;
    } catch (_) {
      return String(url || "").split("?")[0];
    }
  }

  async function requestJSON(method, url, body, headers, serviceName, acceptedStatuses, timeoutMs) {
    const requestedTimeout = Number(timeoutMs);
    const requestTimeoutMs = Number.isFinite(requestedTimeout) && requestedTimeout > 0
      ? requestedTimeout
      : DEFAULT_REQUEST_TIMEOUT_MS;
    const options = {
      headers: Object.assign({ Accept: "application/json" }, headers || {}),
      // Text mode lets us preserve the API's error body (e.g. an invalid-key
      // message) instead of reducing it to a generic JSON parser exception.
      responseType: "text",
      timeout: requestTimeoutMs,
    };
    if (body !== undefined) {
      options.body = typeof body === "string" ? body : JSON.stringify(body);
      options.headers["Content-Type"] = "application/json; charset=utf-8";
    }
    const label = serviceName || "网络服务";
    log(label + " request: " + method + " " + safeRequestTarget(url));
    let response;
    try {
      response = await Zotero.HTTP.request(method, url, options);
    } catch (error) {
      const detail = safeErrorMessage(error);
      if (/(?:NS_ERROR_NET_TIMEOUT|ETIMEDOUT|timed?\s*out|timeout|超时)/i.test(detail)) {
        const seconds = Math.round(requestTimeoutMs / 1000);
        const isLocalModel = /段落(?:总结|翻译)|本地.*GGUF|本地 Chat Completions/i.test(label);
        const hint = isLocalModel
          ? "模型可能仍在加载或生成；请检查 llama.cpp Runtime Log、上下文与显存，并尝试缩短选区。"
          : "请检查网络连接、代理、防火墙或服务端点。";
        const message = label + " 请求超时（" + seconds + " 秒）。" + hint;
        log(message);
        throw new Error(message);
      }
      // Zotero.HTTP.request may reject its Promise for HTTP 4xx/5xx instead of
      // returning a response object. Preserve the status/body so callers can
      // distinguish an API-level 404 from a transport/network failure.
      const statusMatch = detail.match(/(?:status code|HTTP(?:\/\d+(?:\.\d+)?)?)\s*[:=]?\s*(\d{3})/i);
      const propertyStatus = Number(error && (error.status || error.statusCode || error.httpStatus));
      const rejectedStatus = propertyStatus >= 100 && propertyStatus <= 599
        ? propertyStatus
        : Number(statusMatch && statusMatch[1]);
      const accepted = new Set(Array.isArray(acceptedStatuses) ? acceptedStatuses.map(Number) : []);
      let rejectedBody = error && (error.responseText || error.responseBody || error.body);
      if (!rejectedBody && statusMatch) {
        const afterStatus = detail.slice(statusMatch.index + statusMatch[0].length);
        rejectedBody = afterStatus.replace(/^\s*:\s*/, "").trim();
      }
      if (Number.isFinite(rejectedStatus) && accepted.has(rejectedStatus)) {
        response = { status: rejectedStatus, response: rejectedBody || "" };
        log(label + " request rejected with expected HTTP " + rejectedStatus + "; continuing with response body");
      } else if (Number.isFinite(rejectedStatus) && rejectedStatus >= 400) {
        const bodyText = typeof rejectedBody === "string"
          ? rejectedBody
          : (rejectedBody && typeof rejectedBody === "object" ? JSON.stringify(rejectedBody) : "");
        const compactBody = String(bodyText || "").replace(/\s+/g, " ").slice(0, 400);
        const hint = rejectedStatus === 401 || rejectedStatus === 403
          ? "；通常表示 API Key 无效、产品类型不匹配、Key 未启用或权限/额度受限"
          : rejectedStatus === 404
            ? "；该服务没有找到匹配词条；这不是网络连接失败，也不一定表示 Wiktionary 页面不存在"
            : rejectedStatus === 429
              ? "；可能已达到请求频率或每日额度限制"
              : "";
        const message = label + " HTTP " + rejectedStatus + hint + (compactBody ? "：" + compactBody : "");
        log(message);
        throw new Error(message);
      } else {
        log(label + " request rejected: " + detail);
        throw new Error(label + " 网络请求失败：" + detail + "。请检查网络连接、代理/防火墙或该服务端点是否可访问。");
      }
    }
    const status = response && Number(response.status);
    const raw = response && response.response !== undefined && response.response !== null
      ? response.response
      : (response && response.responseText !== undefined ? response.responseText : "");
    const rawText = typeof raw === "string" ? raw : "";
    const accepted = new Set(Array.isArray(acceptedStatuses) ? acceptedStatuses.map(Number) : []);
    if (!response || !Number.isFinite(status) || ((status < 200 || status >= 300) && !accepted.has(status))) {
      let detail = rawText;
      if (!detail && raw && typeof raw === "object") {
        try { detail = JSON.stringify(raw); } catch (_) { detail = ""; }
      }
      detail = String(detail || "").replace(/\s+/g, " ").slice(0, 400);
      const hint = status === 401 || status === 403
        ? "；通常表示 API Key 无效、产品类型不匹配、Key 未启用或权限/额度受限"
        : status === 404
          ? "；该服务没有找到匹配词条；这不一定表示词条在 Wiktionary 页面不存在，也不是网络连接失败"
          : status === 429
            ? "；可能已达到该 Key 的请求频率或每日额度限制"
            : "";
      const message = label + " HTTP " + (Number.isFinite(status) ? status : "未知状态") + hint + (detail ? "：" + detail : "");
      log(message);
      throw new Error(message);
    }
    let data = raw;
    if (typeof data === "string") {
      try { data = JSON.parse(data); }
      catch (_) { throw new Error(label + " 返回的内容不是有效 JSON。响应开头：" + data.slice(0, 180)); }
    }
    log(label + " response: HTTP " + status);
    return data;
  }

  async function requestText(method, url, headers, serviceName) {
    const label = serviceName || "网页服务";
    log(label + " request: " + method + " " + safeRequestTarget(url));
    let response;
    try {
      response = await Zotero.HTTP.request(method, url, {
        headers: Object.assign({ Accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8" }, headers || {}),
        responseType: "text",
      });
    } catch (error) {
      const detail = safeErrorMessage(error);
      log(label + " request rejected: " + detail);
      throw new Error(label + " 网络请求失败：" + detail);
    }
    const status = response && Number(response.status);
    if (!response || !Number.isFinite(status) || status < 200 || status >= 300) {
      throw new Error(label + " HTTP " + (Number.isFinite(status) ? status : "未知状态"));
    }
    const text = response.response !== undefined && response.response !== null
      ? String(response.response)
      : String(response.responseText || "");
    if (!text) throw new Error(label + " 返回了空内容。");
    log(label + " response: HTTP " + status + "; chars=" + text.length);
    return text;
  }

  function requireEnglishHeadword(text, serviceName) {
    const q = String(text || "").trim();
    if (!q) throw new Error("没有读取到选中文字。");
    if (q.length > 100) throw new Error("词典查询文本过长，请选择单词或短语（100 字符以内）。");
    if (!/[A-Za-z]/.test(q)) throw new Error(serviceName + " 当前仅支持英语词条查询。");
    return q;
  }

  function normalizeDictionaryHeadword(value) {
    return String(value || "")
      .normalize("NFKC")
      .toLocaleLowerCase("en")
      .replace(/[’]/g, "'")
      .replace(/\s+/g, " ")
      .trim();
  }

  function uniqueDictionaryValues(values) {
    const seen = new Set();
    const result = [];
    for (const item of values || []) {
      const value = String(item || "").trim();
      const key = value.toLocaleLowerCase("en");
      if (value && !seen.has(key)) {
        seen.add(key);
        result.push(value);
      }
    }
    return result;
  }

  function formatFreeDictionaryEntry(entry, query) {
    const lines = ["Free Dict", "词头：" + query];
    const phonetics = uniqueDictionaryValues([
      entry.phonetic,
      ...(Array.isArray(entry.phonetics) ? entry.phonetics.map(item => item && item.text) : []),
    ]);
    if (phonetics.length) lines.push("音标：" + phonetics.join(" / "));

    if (entry.origin) lines.push("词源：" + String(entry.origin).trim());

    const allSynonyms = [];
    const allAntonyms = [];
    const meanings = Array.isArray(entry.meanings) ? entry.meanings : [];
    meanings.forEach((meaning, meaningIndex) => {
      const partOfSpeech = String(meaning && meaning.partOfSpeech || "词性未注明").trim();
      lines.push("", "【" + partOfSpeech + "】");
      const definitions = Array.isArray(meaning && meaning.definitions) ? meaning.definitions : [];
      definitions.forEach((definition, definitionIndex) => {
        const body = String(definition && definition.definition || "").trim();
        if (body) lines.push((definitionIndex + 1) + ". " + body);
        const example = String(definition && definition.example || "").trim();
        if (example) lines.push("   例句：" + example);
        if (Array.isArray(definition && definition.synonyms)) allSynonyms.push(...definition.synonyms);
        if (Array.isArray(definition && definition.antonyms)) allAntonyms.push(...definition.antonyms);
      });
      if (Array.isArray(meaning && meaning.synonyms)) allSynonyms.push(...meaning.synonyms);
      if (Array.isArray(meaning && meaning.antonyms)) allAntonyms.push(...meaning.antonyms);
    });

    const synonyms = uniqueDictionaryValues(allSynonyms);
    const antonyms = uniqueDictionaryValues(allAntonyms);
    if (synonyms.length) lines.push("", "同义词：" + synonyms.join(", "));
    if (antonyms.length) lines.push("反义词：" + antonyms.join(", "));

    const meaningful = meanings.some(meaning =>
      Array.isArray(meaning && meaning.definitions) && meaning.definitions.some(definition => String(definition && definition.definition || "").trim())
    );
    if (!meaningful) throw new Error("API 找到了词头“" + query + "”，但没有返回可显示的释义。");
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  function formatWiktionaryDefinitionPayload(payload, query) {
    const englishEntries = payload && Array.isArray(payload.en) ? payload.en.filter(item =>
      !item || !item.language || String(item.language).toLocaleLowerCase("en") === "english"
    ) : [];
    if (!englishEntries.length) {
      throw new Error("Free Dictionary API 未收录“" + query + "”；Wiktionary 官方定义接口也没有返回英语词条。请检查原词条页面： https://en.wiktionary.org/wiki/" + encodeURIComponent(query));
    }

    const lines = [
      "Free Dict",
      "词头：" + query,
      "说明：主词典未收录此词，已切换备用词条查询。",
    ];
    let definitionCount = 0;
    englishEntries.forEach(group => {
      const partOfSpeech = String(group && group.partOfSpeech || "词性未注明").trim();
      lines.push("", "【" + partOfSpeech + "】");
      const definitions = Array.isArray(group && group.definitions) ? group.definitions : [];
      definitions.forEach((item, index) => {
        const body = stripHTML(item && item.definition || "");
        if (!body) return;
        definitionCount++;
        lines.push((index + 1) + ". " + body);
        const tags = uniqueDictionaryValues(Array.isArray(item.rawTags) ? item.rawTags : []);
        if (tags.length) lines.push("   用法标签：" + tags.join(", "));
        const examples = [];
        if (Array.isArray(item.examples)) examples.push(...item.examples);
        if (Array.isArray(item.parsedExamples)) {
          item.parsedExamples.forEach(example => {
            if (typeof example === "string") examples.push(example);
            else if (example && typeof example === "object") {
              if (example.example) examples.push(example.example);
              else if (example.text) examples.push(example.text);
            }
          });
        }
        uniqueDictionaryValues(examples.map(value => stripHTML(value))).forEach(example => {
          if (example) lines.push("   例句：" + example);
        });
      });
    });
    if (!definitionCount) {
      throw new Error("Wiktionary 页面存在，但官方定义接口没有返回可显示的英语释义。词条： https://en.wiktionary.org/wiki/" + encodeURIComponent(query));
    }
    return lines.join("\n").replace(/\n{3,}/g, "\n\n");
  }

  async function wiktionaryDefinitionFallback(query) {
    const endpoint = "https://en.wiktionary.org/api/rest_v1/page/definition/" + encodeURIComponent(query.toLocaleLowerCase("en"));
    log("dictionaryapi.dev returned no definition; fallback to official Wiktionary definition endpoint: " + safeRequestTarget(endpoint));
    const payload = await requestJSON(
      "GET",
      endpoint,
      undefined,
      {
        Accept: "application/json",
        "Api-User-Agent": "ZoteroLocalAIDictionary/0.1.15 (personal dictionary lookup)",
      },
      "Wiktionary 官方定义接口（备用）"
    );
    return formatWiktionaryDefinitionPayload(payload, query);
  }

  async function freeDictionaryLookup(text) {
    const query = requireEnglishHeadword(text, "Free Dictionary API");
    const url = "https://api.dictionaryapi.dev/api/v2/entries/en/" + encodeURIComponent(query.toLocaleLowerCase("en"));
    // dictionaryapi.dev uses HTTP 404 for a missing item in its own extracted
    // dataset. That is not a network failure and does not prove the live
    // Wiktionary page is absent, so preserve the JSON body and use Wiktionary's
    // own structured definition endpoint as a fallback.
    const payload = await requestJSON(
      "GET", url, undefined, { Accept: "application/json" },
      "Free Dictionary API（Wiktionary）", [404]
    );
    if (!Array.isArray(payload)) {
      const noDefinition = payload && String(payload.title || "").toLocaleLowerCase("en").includes("no definitions found");
      if (noDefinition) return wiktionaryDefinitionFallback(query);
      throw new Error("Free Dictionary API 返回了非预期内容。查询词：" + query + (payload && payload.message ? "；" + payload.message : ""));
    }
    if (!payload.length) {
      throw new Error("Free Dictionary API 返回了空词条数组。查询词：" + query);
    }

    const expected = normalizeDictionaryHeadword(query);
    const matchingEntries = payload.filter(entry => normalizeDictionaryHeadword(entry && entry.word) === expected);
    if (!matchingEntries.length) {
      const returned = uniqueDictionaryValues(payload.map(entry => entry && entry.word)).join(", ") || "（未提供词头）";
      throw new Error("词头校验失败：请求“" + query + "”，API 实际返回“" + returned + "”。为避免显示其他单词的释义，已阻止显示。请检查查询结果或 API 数据。 ");
    }

    log("Free Dictionary API headword verified: query=" + query + "; returned=" + matchingEntries.map(entry => entry.word).join(", "));
    return matchingEntries.map(entry => formatFreeDictionaryEntry(entry, query)).join("\n\n--------------------\n\n");
  }

  function normalizeAudioUrl(url) {
    if (url.startsWith("//")) return "https:" + url;
    return url;
  }

  function decodeHTML(value) {
    return String(value || "")
      .replace(/&nbsp;|&#160;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
  }

  function stripHTML(value) {
    return decodeHTML(String(value || "")
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
      .replace(/<br\s*\/?\s*>/gi, "\n")
      .replace(/<\/(?:p|li|div|dd|dt|h[1-6])\s*>/gi, "\n")
      .replace(/<[^>]*>/g, " "))
      .replace(/[\t\f\v ]+/g, " ")
      .replace(/\s+([.,;:!?])/g, "$1")
      .replace(/ *\n */g, "\n")
      .replace(/\n{2,}/g, "\n")
      .trim();
  }

  function extractYoudaoDictionary(html, query) {
    const compact = String(html || "").replace(/\r\n|\r|\n/g, "");
    let block = "";
    const modernMatch = compact.match(/<div\b[^>]*id=["']phrsListTab["'][^>]*>([\s\S]*?)(?=<div\b[^>]*id=["']webTrans["']|$)/i);
    if (modernMatch) block = modernMatch[1];

    // Keep compatibility with the same phrsListTab/webTrans extraction used
    // by windingwind/zotero-pdf-translate's YoudaoDict service.
    if (!block) {
      const legacyMatch = compact.match(/<div id="phrsListTab.*webTrans" class="trans-wrapper trans-tab">/i);
      if (legacyMatch) block = legacyMatch[0];
    }

    let result = stripHTML(block);
    result = result.split("\n").map(line => line.trim()).filter(Boolean).join("\n");
    if (!result || result.length < 2) {
      throw new Error("有道词典网页没有返回可识别的词条。可能是有道页面结构已变化、当前网络拦截了请求，或该词没有词条。可以直接打开 https://www.youdao.com/w/" + encodeURIComponent(query) + "/ 检查。");
    }
    return query + "\n" + result;
  }

  async function youdaoLookup(text) {
    const q = String(text || "").trim();
    if (!q) throw new Error("没有读取到选中文字。");
    if (q.length > 100) throw new Error("有道词典查询文本过长，请选择单词或短语（100 字符以内）。");
    const url = "https://www.youdao.com/w/" + encodeURIComponent(q) + "/";
    const html = await requestText("GET", url, undefined, "有道词典（免密钥网页查询）");
    return extractYoudaoDictionary(html, q);
  }

  async function merriamWebsterLookup(text) {
    const q = requireEnglishHeadword(text, "韦氏词典");
    const dictKey = String(pref("mwDictionaryKey") || "").trim();
    const thesaurusKey = String(pref("mwThesaurusKey") || "").trim();
    if (!dictKey && !thesaurusKey) {
      throw new Error("请填写对应产品的 Merriam-Webster API Key：Collegiate Dictionary 或 Collegiate Thesaurus。两种 Key 不能互相替代。");
    }
    const safeWord = encodeURIComponent(q.toLowerCase());
    const lines = [];
    const errors = [];
    if (dictKey) {
      const url = "https://www.dictionaryapi.com/api/v3/references/collegiate/json/" + safeWord + "?key=" + encodeURIComponent(dictKey);
      try {
        const result = await requestJSON("GET", url, undefined, undefined, "韦氏 Collegiate Dictionary");
        if (lines.length) lines.push("");
        lines.push("【Collegiate Dictionary】");
        lines.push(formatMWDictionary(result));
      } catch (error) {
        errors.push("Dictionary Key 查询失败：" + safeErrorMessage(error));
      }
    }
    if (thesaurusKey) {
      const url = "https://www.dictionaryapi.com/api/v3/references/thesaurus/json/" + safeWord + "?key=" + encodeURIComponent(thesaurusKey);
      try {
        const result = await requestJSON("GET", url, undefined, undefined, "韦氏 Collegiate Thesaurus");
        if (lines.length) lines.push("");
        lines.push("【Collegiate Thesaurus】");
        lines.push(formatMWThesaurus(result));
      } catch (error) {
        errors.push("Thesaurus Key 查询失败：" + safeErrorMessage(error));
      }
    }
    if (errors.length) lines.push("\n【查询错误】\n" + errors.join("\n"));
    if (!lines.some(line => line.includes("【Collegiate"))) {
      throw new Error(errors.join("\n") || "韦氏 API 没有返回词条。");
    }
    return lines.join("\n");
  }

  async function testMerriamWebsterKey(product) {
    const kind = String(product || "").toLowerCase();
    const isDictionary = kind === "dictionary";
    if (!isDictionary && kind !== "thesaurus") throw new Error("未知的韦氏产品类型。");
    const productLabel = isDictionary ? "Collegiate Dictionary" : "Collegiate Thesaurus";
    const keyName = isDictionary ? "mwDictionaryKey" : "mwThesaurusKey";
    const key = String(pref(keyName) || "").trim();
    if (!key) throw new Error("请先填写 " + productLabel + " API Key，并点击“保存设置”。");
    // "complex" is a common headword included in both collegiate products.
    const route = isDictionary ? "collegiate" : "thesaurus";
    const url = "https://www.dictionaryapi.com/api/v3/references/" + route + "/json/complex?key=" + encodeURIComponent(key);
    const result = await requestJSON("GET", url, undefined, undefined, "韦氏 " + productLabel + " Key 验证");
    if (!Array.isArray(result)) throw new Error(productLabel + " 返回格式异常；请检查 API 产品类型和 Key。收到的 JSON 不是词条数组。");
    if (!result.length) throw new Error("Key 已连接，但测试词 complex 返回空数组；请在韦氏官网检查该 Key 对应的产品权限。");
    if (typeof result[0] === "string") {
      return "Key 可用，但 complex 被当作拼写建议查询词返回：" + result.slice(0, 5).join(", ");
    }
    return "验证成功：" + productLabel + " Key 有效，complex 返回 " + result.length + " 条词条。";
  }

  function formatMWDictionary(data) {
    if (!Array.isArray(data) || !data.length) return "没有找到词条。";
    if (typeof data[0] === "string") return "拼写建议：" + data.slice(0, 12).join(", ");
    const lines = [];
    data.filter((x) => x && typeof x === "object").forEach((entry, entryIndex) => {
      const meta = entry.meta || {};
      const headword = flattenMWText((entry.hwi && entry.hwi.hw) || meta.id || "词条");
      lines.push((entryIndex ? "\n" : "") + headword + (entry.hom ? "（同形异义词 " + entry.hom + "）" : ""));
      if (entry.fl) lines.push("词性：" + flattenMWText(entry.fl));
      if (entry.lbs && entry.lbs.length) lines.push("用法标签：" + flattenMWText(entry.lbs));
      if (entry.hwi && entry.hwi.prs) entry.hwi.prs.forEach((pron) => {
        if (pron.ipa || pron.mw) lines.push("音标：" + (pron.ipa || pron.mw));
      });
      if (entry.shortdef && entry.shortdef.length) {
        lines.push("简明释义：");
        entry.shortdef.forEach((definition, i) => lines.push("  " + (i + 1) + ". " + flattenMWText(definition)));
      }
      const detailed = formatMWDefinitionTree(entry.def);
      if (detailed.length) {
        lines.push("详细释义与例句：");
        detailed.forEach((definition) => lines.push("  " + definition));
      }
      if (Array.isArray(entry.syns) && entry.syns.length) {
        entry.syns.forEach((section) => {
          const title = flattenMWText(section && section.pl || "同义词辨析");
          const body = flattenMWText(section && section.pt);
          if (body) lines.push("同义词辨析（" + title + "）：" + body);
          if (section && Array.isArray(section.sarefs) && section.sarefs.length) {
            lines.push("另见同义词条：" + section.sarefs.map(flattenMWText).join(", "));
          }
        });
      }
      if (entry.usages && entry.usages.length) entry.usages.forEach((section) => {
        const body = flattenMWText(section && section.pt);
        if (body) lines.push("用法说明：" + (section.pl ? flattenMWText(section.pl) + "：" : "") + body);
      });
      if (entry.et) lines.push("词源：" + flattenMWText(entry.et));
      if (entry.date) lines.push("首次使用：" + flattenMWText(entry.date));
      // The Collegiate JSON API exposes supplemental examples and a separate
      // quotations collection. These are not the website-only "Recent
      // Examples on the Web" feed, which is not documented as an API field.
      const supplementalExamples = entry.suppl && Array.isArray(entry.suppl.examples)
        ? entry.suppl.examples : [];
      if (supplementalExamples.length) {
        lines.push("补充例句（API suppl.examples）：");
        supplementalExamples.forEach((example) => {
          const text = flattenMWText(example && (example.t !== undefined ? example.t : example));
          if (text) lines.push("  • " + text);
        });
      }
      if (Array.isArray(entry.quotes) && entry.quotes.length) {
        lines.push("出版物引文与出处（API quotes）：");
        entry.quotes.forEach((quote) => {
          if (!quote) return;
          const text = flattenMWText(quote.t !== undefined ? quote.t : quote);
          if (!text) return;
          const aq = quote.aq || {};
          const attribution = [];
          if (aq.auth) attribution.push(flattenMWText(aq.auth));
          if (aq.source) attribution.push(flattenMWText(aq.source));
          if (aq.aqdate) attribution.push(flattenMWText(aq.aqdate));
          const subsource = aq.subsource;
          if (subsource) {
            if (subsource.source) attribution.push(flattenMWText(subsource.source));
            if (subsource.aqdate) attribution.push(flattenMWText(subsource.aqdate));
          }
          lines.push("  • " + text + (attribution.length ? " — " + attribution.join(", ") : ""));
        });
      }
    });
    return lines.join("\n") || "没有可显示的释义。";
  }

  function formatMWThesaurus(data) {
    if (!Array.isArray(data) || !data.length) return "没有找到词条。";
    if (typeof data[0] === "string") return "拼写建议：" + data.slice(0, 12).join(", ");
    const lines = [];
    data.filter((x) => x && typeof x === "object").forEach((entry, entryIndex) => {
      const meta = entry.meta || {};
      lines.push((entryIndex ? "\n" : "") + flattenMWText((entry.hwi && entry.hwi.hw) || meta.id || "词条"));
      if (entry.fl) lines.push("词性：" + flattenMWText(entry.fl));
      if (entry.shortdef && entry.shortdef.length) {
        lines.push("简明释义：");
        entry.shortdef.forEach((definition, i) => lines.push("  " + (i + 1) + ". " + flattenMWText(definition)));
      }
      const senses = collectMWThesaurusSenses(entry.def);
      const aggregate = { synonyms: [], similar: [], related: [], phrases: [], nearAntonyms: [], antonyms: [], opposites: [] };
      senses.forEach((sense) => {
        const prefix = sense.sn ? "词义 " + flattenMWText(sense.sn) + "：" : "词义：";
        const definition = flattenMWText(sense.dt);
        if (definition) lines.push(prefix + definition);
        [
          ["syn_list", "同义词", "synonyms"],
          ["sim_list", "近义词", "similar"],
          ["rel_list", "相关词", "related"],
          ["phrase_list", "同义短语", "phrases"],
          ["near_list", "近义反义词", "nearAntonyms"],
          ["ant_list", "反义词", "antonyms"],
          ["opp_list", "反义词与近反义词", "opposites"],
        ].forEach(([key, label, bucket]) => {
          const groups = formatMWWordGroups(sense[key]);
          if (groups.length) {
            lines.push(prefix + label + "：" + groups.join("\n    "));
            aggregate[bucket].push(...groups);
          }
        });
      });
      // meta.syns / meta.ants are index lists aggregating the entry's terms.
      // Use them to supplement, not replace, the sense-specific groups above.
      const seenSynonyms = new Set(aggregate.synonyms.concat(aggregate.similar).join(", ").split(", ").filter(Boolean).map(x => x.toLowerCase()));
      const metaSynonyms = formatMWWordGroups(meta.syns).map(group => group.split(", ").filter(word => {
        const key = word.toLowerCase();
        if (seenSynonyms.has(key)) return false;
        seenSynonyms.add(key);
        return true;
      }).join(", ")).filter(Boolean);
      if (metaSynonyms.length) lines.push("词条索引补充同义词：" + metaSynonyms.join("\n    "));
      const seenAntonyms = new Set(aggregate.antonyms.concat(aggregate.opposites).join(", ").split(", ").filter(Boolean).map(x => x.toLowerCase()));
      const metaAntonyms = formatMWWordGroups(meta.ants).map(group => group.split(", ").filter(word => {
        const key = word.toLowerCase();
        if (seenAntonyms.has(key)) return false;
        seenAntonyms.add(key);
        return true;
      }).join(", ")).filter(Boolean);
      if (metaAntonyms.length) lines.push("词条索引补充反义词：" + metaAntonyms.join("\n    "));
    });
    return lines.join("\n") || "没有可显示的同义词或反义词。";
  }

  function collectMWThesaurusSenses(node) {
    const senses = [];
    const seen = new Set();
    const listKeys = ["syn_list", "sim_list", "rel_list", "phrase_list", "near_list", "ant_list", "opp_list"];
    function visit(value) {
      if (!value) return;
      if (Array.isArray(value)) {
        if (value[0] === "sense" && value[1] && typeof value[1] === "object") {
          visit(value[1]);
          return;
        }
        if (value[0] === "bs" && value[1] && value[1].sense) {
          visit(value[1].sense);
          return;
        }
        value.forEach(visit);
        return;
      }
      if (typeof value !== "object") return;
      if ((value.sn || value.dt) && listKeys.some(key => Array.isArray(value[key]))) {
        if (!seen.has(value)) { seen.add(value); senses.push(value); }
      }
      Object.keys(value).forEach(key => {
        if (key === "meta" || key === "hwi" || key === "shortdef" || key === "syn_list" || key === "sim_list" || key === "rel_list" || key === "phrase_list" || key === "near_list" || key === "ant_list" || key === "opp_list" || key === "dt") return;
        visit(value[key]);
      });
    }
    visit(node);
    return senses;
  }

  function formatMWWordGroups(groups) {
    if (!Array.isArray(groups)) return [];
    return groups.map(group => {
      const words = (Array.isArray(group) ? group : [group]).map(item => {
        if (typeof item === "string") return flattenMWText(item);
        if (!item || typeof item !== "object" || !item.wd) return "";
        const word = flattenMWText(item.wd);
        const label = item.wsls && item.wsls.wsl ? "（" + flattenMWText(item.wsls.wsl) + "）" : "";
        return word + label;
      }).filter(Boolean);
      return Array.from(new Set(words)).join(", ");
    }).filter(Boolean);
  }

  function formatMWDefinitionTree(definitionTree) {
    const definitions = [];
    const seen = new Set();
    function addSense(sense) {
      if (!sense || typeof sense !== "object") return;
      const detail = flattenMWText(sense.dt || sense.sen && sense.sen.dt || "");
      if (detail) {
        const label = sense.sn ? flattenMWText(sense.sn) + " " : "";
        const bnote = sense.bnote ? flattenMWText(sense.bnote) + " " : "";
        const rendered = label + bnote + detail;
        if (!seen.has(rendered)) { seen.add(rendered); definitions.push(rendered); }
      }
      if (sense.sdsense) walk(sense.sdsense);
      if (sense.pseq) walk(sense.pseq);
      if (sense.sseq) walk(sense.sseq);
    }
    function walk(value) {
      if (!value) return;
      if (Array.isArray(value)) {
        if (value[0] === "sense" && value[1] && typeof value[1] === "object") {
          addSense(value[1]);
          return;
        }
        if (value[0] === "bs" && value[1] && value[1].sense) {
          addSense(value[1].sense);
          return;
        }
        value.forEach(walk);
        return;
      }
      if (typeof value !== "object") return;
      if (value.sn && (value.dt || value.sen)) {
        addSense(value);
        return;
      }
      Object.keys(value).forEach(key => {
        if (key !== "meta" && key !== "hwi" && key !== "shortdef" && key !== "et") walk(value[key]);
      });
    }
    walk(definitionTree);
    return definitions;
  }

  function flattenMWText(value) {
    if (typeof value === "string") return cleanMWMarkup(value);
    if (Array.isArray(value)) {
      // M-W encodes content as tagged tuples such as ["text", ...] and ["vis", ...].
      // Never emit the tuple's structural token (e.g. the literal word "vis").
      if (typeof value[0] === "string" && value.length >= 2 && ["text", "vis", "vimw", "wsgram", "snote", "uns", "ri", "ca", "et", "sdsense", "pseq", "bs", "sense"].includes(value[0])) {
        const token = value[0];
        const payload = value[1];
        if (token === "text") return flattenMWText(payload);
        if (token === "vis" || token === "vimw") {
          const examples = (Array.isArray(payload) ? payload : [payload]).map(item => {
            if (!item) return "";
            const example = item.t ? flattenMWText(item.t) : flattenMWText(item);
            const attribution = item.aq && (item.aq.source || item.aq.auth)
              ? "（" + flattenMWText(item.aq.source || item.aq.auth) + "）" : "";
            return example ? example + attribution : "";
          }).filter(Boolean);
          return examples.length ? "例句：" + examples.join("；") : "";
        }
        if (token === "wsgram") return "（" + flattenMWText(payload) + "）";
        if (["snote", "uns", "ri", "ca", "et", "sdsense", "pseq", "bs", "sense"].includes(token)) return flattenMWText(payload);
      }
      return value.map(flattenMWText).filter(Boolean).join(" ");
    }
    if (value && typeof value === "object") {
      if (value.t !== undefined) return flattenMWText(value.t);
      const ignored = new Set(["aq", "sound", "audio", "refs", "uuid", "sort", "src", "section"]);
      return Object.keys(value).filter(key => !ignored.has(key)).map(key => flattenMWText(value[key])).filter(Boolean).join(" ");
    }
    return "";
  }

  function cleanMWMarkup(value) {
    return String(value || "")
      .replace(/\{bc\}\s*/g, ": ")
      .replace(/\{ldquo\}/g, "“").replace(/\{rdquo\}/g, "”")
      .replace(/\{lsquo\}/g, "‘").replace(/\{rsquo\}/g, "’")
      .replace(/\{amp\}/g, "&").replace(/\{commat\}/g, "@")
      .replace(/\{p_br\}/g, "\n")
      .replace(/\{(?:a_link|d_link|et_link|i_link|mat|sx|dxt)\|([^|}]+)(?:\|[^}]*)?\}/g, "$1")
      .replace(/\{(?:it|b|sc|sup|inf|wi|phrase|qword|parahw|gloss|bit|itsc|rom|qword)\}/g, "")
      .replace(/\{\/(?:it|b|sc|sup|inf|wi|phrase|qword|parahw|gloss|bit|itsc|rom)\}/g, "")
      .replace(/\{[^{}]*\}/g, "")
      .replace(/[ \t]+/g, " ")
      .replace(/\s+([,.;:!?])/g, "$1")
      .trim();
  }

  async function translateText(text) {
    const target = String(pref("translationTarget") || "zh").trim();
    const config = await ensureModelRunning("translation");
    const base = "http://127.0.0.1:" + config.port;
    const mode = String(pref("translationMode") || "plamo_pfml3");
    if (mode === "plamo_pfml3") {
      const prompt = "<|plamo:tag|>dataset<|plamo:msg|>translation" +
        "<|plamo:tag|>input<|plamo:msg|>" + text +
        "<|plamo:tag|>output<|plamo:key|>lang<|plamo:val|>" + target + "<|plamo:msg|>";
      const payload = {
        model: "local-model",
        prompt,
        temperature: 0,
        max_tokens: 4096,
        stop: ["<|plamo:tag|>", "<|plamo:bos|>"],
        stream: false,
      };
      // llama.cpp OpenAI-compatible completion route is /v1/completions.
      // /completions is not the endpoint exposed by llama-server.
      const data = await requestJSON(
        "POST", base + "/v1/completions", payload, undefined,
        "段落翻译（本地 PLaMo GGUF）", undefined, LOCAL_TRANSLATION_TIMEOUT_MS
      );
      const choice = data && data.choices && data.choices[0];
      let answer = choice && (choice.text || choice.content || (choice.message && choice.message.content));
      if (!answer && data) answer = data.content || data.response || data.completion;
      if (Array.isArray(answer)) answer = answer.map(part => typeof part === "string" ? part : part.text || "").join("");
      if (!answer) throw new Error("llama.cpp 已启动，但 /v1/completions 没有返回可识别的译文。请确认选择的是 PLaMo 翻译 GGUF，并检查服务日志。");
      return String(answer).replace(/<\|plamo:(?:tag|bos)\|>[\s\S]*$/g, "").trim();
    }
    return openAIChat(base + "/v1/chat/completions", "local-model", "", [
      { role: "system", content: "你是一名严谨的学术翻译助手。将用户提供的文本翻译成" + target + "。忠实原意，保持术语、专有名词、数字、公式、引用标记和段落结构；只输出译文，不要添加解释。" },
      { role: "user", content: text },
    ], 4096, "段落翻译（本地 GGUF Chat）", LOCAL_TRANSLATION_TIMEOUT_MS);
  }

  async function summarizeText(text) {
    const customPrompt = String(pref("summaryPrompt") || "").trim();
    const config = await ensureModelRunning("summary");
    const base = "http://127.0.0.1:" + config.port;
    const systemPrompt = [
      "你是一名学术阅读助手。当前任务是【总结】，不是翻译。",
      "请用简体中文概括用户选中的内容，提炼中心论点、关键论据、重要概念及结论。",
      "不要逐句翻译，不要按原文顺序逐句复述，不要输出全文译文。",
      "根据内容长度使用简洁分点；保留重要术语、数字、公式和引用，不添加原文没有的信息。",
      customPrompt,
    ].filter(Boolean).join("\n\n");
    return openAIChat(base + "/v1/chat/completions", "local-model", "", [
      { role: "system", content: systemPrompt },
      { role: "user", content: "请总结以下选中文本：\n\n" + text },
    ], 2048, "段落总结（本地通用 GGUF）", LOCAL_SUMMARY_TIMEOUT_MS);
  }

  async function openAIChat(url, model, apiKey, messages, maxTokens, serviceName, timeoutMs) {
    const headers = {};
    if (apiKey) headers.Authorization = "Bearer " + apiKey;
    const payload = {
      model: model || "local-model",
      messages: messages,
      temperature: 0.2,
      max_tokens: maxTokens,
      stream: false,
    };
    const data = await requestJSON(
      "POST", url, payload, headers, serviceName || "本地 Chat Completions",
      undefined, timeoutMs
    );
    const choice = data && data.choices && data.choices[0];
    let answer = choice && choice.message && choice.message.content;
    if (Array.isArray(answer)) answer = answer.map((part) => part.text || "").join("");
    if (!answer && choice) answer = choice.text;
    if (!answer) throw new Error("Chat Completions 接口未返回 choices[0].message.content。");
    return String(answer).trim();
  }

  async function registerPreferencePane() {
    if (registeredPreferencePane) {
      log("preference pane already registered");
      return true;
    }
    if (!Zotero.PreferencePanes || typeof Zotero.PreferencePanes.register !== "function") {
      log("PreferencePanes.register is not available; settings pane cannot be registered");
      return false;
    }

    const root = addonContextRootURI();
    const options = {
      pluginID: ADDON_ID,
      src: root + "content/preferences.xhtml",
      scripts: [root + "content/preferences.js"],
      stylesheets: [root + "content/preferences.css"],
      label: "本地 AI 与词典",
    };
    log("registering preference pane; src=" + options.src);
    try {
      // register() may reject asynchronously when the XHTML or script path
      // cannot be loaded. Await it so startup logs the real failure.
      await Zotero.PreferencePanes.register(options);
      registeredPreferencePane = true;
      log("preference pane registered successfully");
      return true;
    } catch (error) {
      log("preference pane registration failed", error && error.stack ? error.stack : errorMessage(error));
      return false;
    }
  }

  function addonContextRootURI() {
    return typeof rootURI !== "undefined" ? rootURI : "";
  }

  async function onMainWindowLoad(win) {
    log("main window loaded; retrying Reader event registration");
    registerReaderHandlers();
  }
  async function onMainWindowUnload(win) {}

  function closeFloatingSelectionWindow() {
    const popupWindow = floatingSelectionWindow;
    floatingSelectionWindow = null;
    floatingSelectionWindowReady = false;
    floatingSelectionText = "";
    try {
      if (popupWindow && !popupWindow.closed && typeof popupWindow.close === "function") {
        popupWindow.close();
      }
    } catch (error) {
      log("close standalone selection window failed", safeErrorMessage(error));
    }
  }

  async function shutdown(options) {
    closeFloatingSelectionWindow();
    const appShutdown = !!(options && options.appShutdown);
    const preserveModels = !!(options && options.preserveModels) && !appShutdown;
    // During restartless upgrades, keep managed llama.cpp children alive and
    // retain their process handles in Zotero's shared runtime registry. On a
    // real app shutdown, disable, or uninstall, stop only children we launched.
    if (preserveModels) {
      log("preserving managed llama.cpp processes across restartless upgrade");
    } else {
      for (const kind of ["translation", "summary"]) {
        try { stopModelService(kind); } catch (_) {}
      }
      try {
        modelProcesses.clear();
        if (Zotero[RUNTIME_STATE_KEY] === runtimeState) delete Zotero[RUNTIME_STATE_KEY];
      } catch (_) {}
    }
    try {
      if (publicAPIExposed && Zotero.LocalAIDictionary) delete Zotero.LocalAIDictionary;
      publicAPIExposed = false;
    } catch (_) {}
    if (appShutdown) {
      readerHandlers.clear();
      registeredPreferencePane = false;
      return;
    }
    try {
      if (Zotero.Reader && Zotero.Reader.unregisterEventListener) {
        for (const [type, handler] of readerHandlers) {
          Zotero.Reader.unregisterEventListener(type, handler);
        }
      }
    } catch (error) {
      log("unregister reader event failed", errorMessage(error));
    }
    try {
      if (registeredPreferencePane && Zotero.PreferencePanes && Zotero.PreferencePanes.unregister) {
        Zotero.PreferencePanes.unregister(ADDON_ID);
      }
    } catch (_) {}
    readerHandlers.clear();
    registeredPreferencePane = false;
  }

  return {
    startup: onStartup,
    shutdown: shutdown,
    onMainWindowLoad: onMainWindowLoad,
    onMainWindowUnload: onMainWindowUnload,
  };
})();
