const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const mainSource = fs.readFileSync(path.join(root, 'content', 'main.js'), 'utf8');
let registeredChrome = null;
const registeredReaderListeners = new Map();
let preferencePane = null;

const Zotero = {
  initializationPromise: Promise.resolve(),
  uiReadyPromise: new Promise(() => {}),
  Reader: {
    registerEventListener(type, handler, pluginID) {
      registeredReaderListeners.set(type, { type, handler, pluginID });
    },
    unregisterEventListener(type) { registeredReaderListeners.delete(type); },
  },
  PreferencePanes: {
    async register(options) { preferencePane = options; return true; },
    unregister() {},
  },
  Prefs: { get() { return undefined; }, set() {} },
  debug() {},
};
const Services = {
  io: { newURI(uri) { return uri; } },
  scriptloader: {
    loadSubScriptWithOptions(uri, options) {
      assert(uri.endsWith('/content/main.js'));
      assert.strictEqual(options.allowUnsafeURL, true);
      vm.runInNewContext(mainSource, options.target, { filename: 'content/main.js' });
    },
  },
};
const Components = {
  classes: {
    '@mozilla.org/addons/addon-manager-startup;1': {
      getService() {
        return {
          registerChrome(manifestURI, entries) {
            registeredChrome = { manifestURI, entries };
            return { destruct() {} };
          },
        };
      },
    },
  },
  interfaces: { amIAddonManagerStartup: {} },
};

const scope = {
  Zotero, Services, Components,
  APP_SHUTDOWN: 2,
  globalThis: {},
};
vm.runInNewContext(fs.readFileSync(path.join(root, 'bootstrap.js'), 'utf8'), scope, { filename: 'bootstrap.js' });

(async () => {
  const rootURI = 'jar:file:///mock/addon.xpi!/';
  await scope.startup({
    id: 'zotero-local-ai-dictionary@openai.local',
    version: '0.1.9',
    rootURI,
  }, 1);
  assert(registeredChrome, 'registerChrome should be called');
  assert.strictEqual(JSON.stringify(registeredChrome.entries), JSON.stringify([['content', 'zotero-local-ai-dictionary', 'content/']]));
  assert(registeredReaderListeners.has('renderTextSelectionPopup'), 'Reader selection listener should be registered');
  assert(registeredReaderListeners.has('renderToolbar'), 'Reader toolbar listener should be registered');
  assert.strictEqual(registeredReaderListeners.get('renderTextSelectionPopup').pluginID, 'zotero-local-ai-dictionary@openai.local');
  assert(preferencePane && preferencePane.src === rootURI + 'content/preferences.xhtml');
  console.log('Bootstrap smoke test passed: JAR-safe main loader, chrome path, Reader listeners and preference pane register.');
})().catch((error) => { console.error(error); process.exit(1); });
