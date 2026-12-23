(function () {
  "use strict";

  function getLaunchArguments() {
    try {
      const raw = window.arguments && window.arguments.length ? window.arguments[0] : null;
      return raw && raw.wrappedJSObject ? raw.wrappedJSObject : raw;
    } catch (_) {
      return null;
    }
  }

  window.addEventListener("load", function () {
    const args = getLaunchArguments();
    if (args && typeof args.onReady === "function") {
      try {
        args.onReady(window);
      } catch (error) {
        try { console.error("[Apprehend] popup initialization failed", error); } catch (_) {}
      }
    }
  }, { once: true });

  window.addEventListener("unload", function () {
    const args = getLaunchArguments();
    if (args && typeof args.onClose === "function") {
      try { args.onClose(window); } catch (_) {}
    }
  }, { once: true });
})();
