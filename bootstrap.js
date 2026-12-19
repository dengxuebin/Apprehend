/* Zotero bootstrapped add-on entry point.
 * The add-on is restartless: Zotero calls startup/shutdown when it is
 * installed, upgraded, enabled, disabled, or removed while Zotero is running.
 * Keep bootstrap operations serialized so an upgrade cannot leave two active
 * copies of Reader listeners or the preference pane.
 */
var chromeHandle = null;
var addonContext = null;
var activePluginVersion = null;
var lifecycleQueue = Promise.resolve();

function addonLog(message) {
  try { Zotero.debug("[LocalAIDictionary][bootstrap] " + message); }
  catch (_) {}
}

function reasonConstant(name, fallback) {
  try {
    if (typeof globalThis !== "undefined" && typeof globalThis[name] === "number") {
      return globalThis[name];
    }
  } catch (_) {}
  try {
    if (typeof this !== "undefined" && typeof this[name] === "number") return this[name];
  } catch (_) {}
  return fallback;
}

function reasonName(reason) {
  var names = [
    ["APP_STARTUP", 1], ["APP_SHUTDOWN", 2],
    ["ADDON_ENABLE", 3], ["ADDON_DISABLE", 4],
    ["ADDON_INSTALL", 5], ["ADDON_UNINSTALL", 6],
    ["ADDON_UPGRADE", 7], ["ADDON_DOWNGRADE", 8],
  ];
  for (var i = 0; i < names.length; i++) {
    if (reason === reasonConstant(names[i][0], names[i][1])) return names[i][0];
  }
  return "UNKNOWN(" + reason + ")";
}

function isUpgradeReason(reason) {
  return reason === reasonConstant("ADDON_UPGRADE", 7) ||
    reason === reasonConstant("ADDON_DOWNGRADE", 8);
}

function enqueueLifecycle(label, operation) {
  var task = lifecycleQueue.then(operation, operation);
  lifecycleQueue = task.catch(function (error) {
    addonLog(label + " failed: " + (error && error.stack || error));
  });
  return task;
}

function install(data, reason) {
  addonLog("install hook; version=" + (data && data.version) + "; reason=" + reasonName(reason));
  // Do not clear preferences here. Zotero calls install during upgrades too.
  // Persistent settings belong to Zotero.Prefs and survive restartless updates.
}

function uninstall(data, reason) {
  addonLog("uninstall hook; version=" + (data && data.version) + "; reason=" + reasonName(reason));
  // Deliberately retain preferences so reinstalling the add-on restores the
  // user's API keys, theme, and local GGUF paths.
}

async function loadAddon(data) {
  var id = data.id;
  var version = data.version;
  var rootURI = data.rootURI || (data.resourceURI && data.resourceURI.spec) || "";
  if (!rootURI) throw new Error("Zotero did not provide the add-on rootURI.");

  addonLog("startup; version=" + version + "; reason=" + reasonName(data.reason) + "; rootURI=" + rootURI);

  // A duplicate startup should never register a second copy of the UI.
  if (addonContext && addonContext.LocalAIDictionary) {
    addonLog("startup received while a previous generation is active; unloading previous generation first");
    await unloadAddon({ reason: reasonConstant("ADDON_UPGRADE", 7), forcePreserveModels: true });
  }

  // registerChrome paths are relative to manifest.json, not absolute jar URLs.
  try {
    var aomStartup = Components.classes[
      "@mozilla.org/addons/addon-manager-startup;1"
    ].getService(Components.interfaces.amIAddonManagerStartup);
    var manifestURI = Services.io.newURI(rootURI + "manifest.json");
    chromeHandle = aomStartup.registerChrome(manifestURI, [
      ["content", "zotero-local-ai-dictionary", "content/"],
    ]);
    addonLog("chrome resource registered");
  } catch (error) {
    addonLog("chrome resource registration failed: " + (error && error.stack || error));
  }

  addonContext = {
    Zotero: Zotero,
    Services: Services,
    Components: Components,
    ChromeUtils: (typeof ChromeUtils !== "undefined" ? ChromeUtils : null),
    crypto: globalThis.crypto,
    TextEncoder: globalThis.TextEncoder,
    URL: globalThis.URL,
    URLSearchParams: globalThis.URLSearchParams,
    rootURI: rootURI,
  };
  addonContext._globalThis = addonContext;
  activePluginVersion = version;

  try {
    if (typeof Services.scriptloader.loadSubScriptWithOptions === "function") {
      Services.scriptloader.loadSubScriptWithOptions(
        rootURI + "content/main.js",
        {
          target: addonContext,
          charset: "UTF-8",
          ignoreCache: true,
          allowUnsafeURL: true,
        },
      );
    } else {
      Services.scriptloader.loadSubScript(rootURI + "content/main.js", addonContext, "UTF-8");
    }
    if (!addonContext.LocalAIDictionary) {
      throw new Error("content/main.js loaded but LocalAIDictionary was not exported.");
    }
    await addonContext.LocalAIDictionary.startup();
    addonLog("main module started successfully; version=" + version);
  } catch (error) {
    addonLog("startup failed: " + (error && error.stack || error));
    try { await unloadAddon({ reason: reasonConstant("ADDON_DISABLE", 4), forcePreserveModels: false }); }
    catch (_) {}
    throw error;
  }
}

function startup(data, reason) {
  var startupData = Object.assign({}, data || {}, { reason: reason });
  return enqueueLifecycle("startup", function () { return loadAddon(startupData); });
}

async function unloadAddon(options) {
  var reason = options && typeof options.reason === "number" ? options.reason : -1;
  var appShutdown = reason === reasonConstant("APP_SHUTDOWN", 2);
  var preserveModels = !!(options && options.forcePreserveModels) || (!appShutdown && isUpgradeReason(reason));
  var contextToUnload = addonContext;

  addonLog("shutdown; activeVersion=" + activePluginVersion + "; reason=" + reasonName(reason) +
    "; preserveModels=" + preserveModels);
  try {
    if (contextToUnload && contextToUnload.LocalAIDictionary) {
      await contextToUnload.LocalAIDictionary.shutdown({
        appShutdown: appShutdown,
        preserveModels: preserveModels,
        reason: reasonName(reason),
      });
    }
  } catch (error) {
    addonLog("main module shutdown failed: " + (error && error.stack || error));
  } finally {
    if (!appShutdown && chromeHandle) {
      try { chromeHandle.destruct(); }
      catch (error) { addonLog("chrome unregister failed: " + (error && error.stack || error)); }
    }
    chromeHandle = null;
    addonContext = null;
    activePluginVersion = null;
  }
}

function shutdown(data, reason) {
  return enqueueLifecycle("shutdown", function () {
    return unloadAddon({ reason: reason });
  });
}

function onMainWindowLoad({ window }, reason) {
  return enqueueLifecycle("main window load", async function () {
    if (!addonContext || !addonContext.LocalAIDictionary) return;
    try { await addonContext.LocalAIDictionary.onMainWindowLoad(window); }
    catch (error) { addonLog("main window load failed: " + (error && error.stack || error)); }
  });
}

function onMainWindowUnload({ window }, reason) {
  return enqueueLifecycle("main window unload", async function () {
    if (!addonContext || !addonContext.LocalAIDictionary) return;
    try { await addonContext.LocalAIDictionary.onMainWindowUnload(window); }
    catch (error) { addonLog("main window unload failed: " + (error && error.stack || error)); }
  });
}
