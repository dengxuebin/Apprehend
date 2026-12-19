const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const path = require('path');
const root = path.resolve(__dirname, '..');
const bootstrap = fs.readFileSync(path.join(root, 'bootstrap.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'content/main.js'), 'utf8');

async function run(modern) {
  const calls = [];
  const Zotero = {
    debug() {},
    Reader: { registerEventListener(type, handler, id) { calls.push(['reader', type, id]); } },
    PreferencePanes: { async register(options) { calls.push(['prefs', options.src]); return 'pane-id'; } },
    Prefs: { get() { return undefined; }, set() {} },
  };
  const Services = {
    io: { newURI(uri) { return uri; } },
    console: { logStringMessage() {} },
    scriptloader: {
      loadSubScriptWithOptions: modern ? (uri, options) => {
        calls.push(['modern-loader', uri, options.allowUnsafeURL, options.target]);
        vm.runInNewContext(main, options.target, { filename: 'content/main.js' });
      } : undefined,
      loadSubScript: (uri, target) => {
        calls.push(['fallback-loader', uri]);
        vm.runInNewContext(main, target, { filename: 'content/main.js' });
      },
    },
  };
  const Components = {
    classes: { '@mozilla.org/addons/addon-manager-startup;1': { getService() { return { registerChrome() { return { destruct() {} }; } }; } } },
    interfaces: { amIAddonManagerStartup: {} },
  };
  const scope = { Zotero, Services, Components, APP_SHUTDOWN: 2, globalThis: {} };
  vm.runInNewContext(bootstrap, scope, { filename: 'bootstrap.js' });
  await scope.startup({ id: 'zotero-local-ai-dictionary@openai.local', version: '0.1.9', rootURI: 'jar:file:///test.xpi!/' }, 1);
  assert(calls.some(c => c[0] === (modern ? 'modern-loader' : 'fallback-loader')));
  assert(calls.some(c => c[0] === 'reader' && c[1] === 'renderTextSelectionPopup'));
  assert(calls.some(c => c[0] === 'prefs'));
  if (modern) assert.strictEqual(calls.find(c => c[0] === 'modern-loader')[2], true);
}
(async () => {
  await run(true);
  await run(false);
  console.log('Loader smoke tests passed (modern JAR-safe path and compatibility fallback).');
})().catch(e => { console.error(e); process.exit(1); });
