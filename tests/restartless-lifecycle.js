const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const root = path.resolve(__dirname, '..');
const bootstrapSource = fs.readFileSync(path.join(root, 'bootstrap.js'), 'utf8');
const mainSource = fs.readFileSync(path.join(root, 'content', 'main.js'), 'utf8');
const calls = [];
let chromeDestructCount = 0;
let preferenceRegisterCount = 0;
let preferenceUnregisterCount = 0;
const readerListeners = new Map();
let processKillCount = 0;
const managedProcess = {
  isRunning: true,
  kill() { processKillCount++; this.isRunning = false; },
};
const runtimeKey = '__zoteroLocalAIDictionaryRuntimeV1';
const sharedRuntime = {
  generation: 0,
  modelProcesses: new Map([
    ['translation', {
      process: managedProcess,
      managed: true,
      exited: false,
      state: 'ready',
      port: 8090,
      pid: 12345,
    }],
  ]),
};

const Zotero = {
  [runtimeKey]: sharedRuntime,
  Reader: {
    registerEventListener(type, handler, pluginID) {
      assert(!readerListeners.has(type), 'Reader event should not be registered twice: ' + type);
      readerListeners.set(type, { handler, pluginID });
      calls.push(['reader-register', type]);
    },
    unregisterEventListener(type, handler) {
      const entry = readerListeners.get(type);
      if (entry && (!handler || entry.handler === handler)) readerListeners.delete(type);
      calls.push(['reader-unregister', type]);
    },
  },
  PreferencePanes: {
    async register(options) {
      preferenceRegisterCount++;
      calls.push(['preferences-register', options.pluginID]);
      return true;
    },
    unregister(id) {
      preferenceUnregisterCount++;
      calls.push(['preferences-unregister', id]);
    },
  },
  Prefs: { get() { return undefined; }, set() {} },
  debug() {},
};

const Services = {
  io: { newURI(uri) { return uri; } },
  console: { logStringMessage() {} },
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
            calls.push(['chrome-register', manifestURI, entries]);
            return { destruct() { chromeDestructCount++; calls.push(['chrome-destruct']); } };
          },
        };
      },
    },
  },
  interfaces: { amIAddonManagerStartup: {} },
};

const scope = {
  Zotero,
  Services,
  Components,
  APP_STARTUP: 1,
  APP_SHUTDOWN: 2,
  ADDON_ENABLE: 3,
  ADDON_DISABLE: 4,
  ADDON_INSTALL: 5,
  ADDON_UNINSTALL: 6,
  ADDON_UPGRADE: 7,
  ADDON_DOWNGRADE: 8,
  globalThis: {},
};
scope.globalThis = scope;
vm.runInNewContext(bootstrapSource, scope, { filename: 'bootstrap.js' });

(async () => {
  const rootURIOld = 'jar:file:///zotero-plugin-previous-generation.xpi!/';
  const rootURINew = 'jar:file:///zotero-plugin-next-generation.xpi!/';

  await scope.startup({ id: 'zotero-local-ai-dictionary@openai.local', version: '0.1.18-old-generation', rootURI: rootURIOld }, scope.APP_STARTUP);
  assert.strictEqual(readerListeners.size, 2, 'first startup should register two Reader listeners');
  assert.strictEqual(preferenceRegisterCount, 1, 'first startup should register settings pane');
  assert.strictEqual(Zotero.LocalAIDictionary.getModelStatus('translation').state, 'ready');

  // Zotero signals a bootstrapped update: old generation shuts down, new one starts.
  await scope.shutdown({ id: 'zotero-local-ai-dictionary@openai.local', version: '0.1.18-old-generation' }, scope.ADDON_UPGRADE);
  assert.strictEqual(readerListeners.size, 0, 'upgrade shutdown must unregister old Reader listeners');
  assert.strictEqual(preferenceUnregisterCount, 1, 'upgrade shutdown must unregister the old preferences pane');
  assert.strictEqual(chromeDestructCount, 1, 'upgrade shutdown must unregister the old chrome handle');
  assert.strictEqual(processKillCount, 0, 'restartless upgrade must not stop a running managed llama.cpp child');
  assert.strictEqual(Zotero[runtimeKey], sharedRuntime, 'shared process registry must remain available to the next version');
  assert.strictEqual(sharedRuntime.modelProcesses.get('translation').process, managedProcess);

  await scope.startup({ id: 'zotero-local-ai-dictionary@openai.local', version: '0.1.18-next-generation', rootURI: rootURINew }, scope.ADDON_INSTALL);
  assert.strictEqual(readerListeners.size, 2, 'new generation should re-register Reader listeners exactly once');
  assert.strictEqual(preferenceRegisterCount, 2, 'new generation should register the settings pane again');
  assert.strictEqual(Zotero.LocalAIDictionary.getModelStatus('translation').state, 'ready', 'new generation should adopt previous process handles');
  assert.strictEqual(processKillCount, 0, 'model process must still be running after upgrade');

  // A true disable should terminate only the plugin-managed child and remove the shared registry.
  await scope.shutdown({ id: 'zotero-local-ai-dictionary@openai.local', version: '0.1.18-next-generation' }, scope.ADDON_DISABLE);
  assert.strictEqual(readerListeners.size, 0, 'disable should unregister Reader listeners');
  assert.strictEqual(processKillCount, 1, 'disable should stop plugin-managed llama.cpp child');
  assert.strictEqual(managedProcess.isRunning, false);
  assert.strictEqual(Zotero[runtimeKey], undefined, 'disable should remove the runtime registry after stopping children');
  assert.strictEqual(chromeDestructCount, 2, 'disable should unregister chrome resources');

  console.log('Restartless lifecycle test passed: serialized generation upgrade, no duplicate UI registration, model-process handoff, and disable cleanup.');
})().catch(error => { console.error(error); process.exit(1); });
