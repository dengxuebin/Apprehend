const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');
const prefsMarkup = fs.readFileSync(path.join(__dirname, '..', 'content', 'preferences.xhtml'), 'utf8');
const prefsCss = fs.readFileSync(path.join(__dirname, '..', 'content', 'preferences.css'), 'utf8');
assert(prefsMarkup.includes('<html:h2>Apprehend 1.0 设置</html:h2>'), 'Preference pane heading must be Apprehend 1.0');
assert(prefsMarkup.includes('One Dark Pro') && prefsMarkup.includes('Dracula Official') && prefsMarkup.includes('GitHub Theme'), 'All three themes must be selectable');
assert(prefsMarkup.includes('value="github-theme"'), 'GitHub Theme option must have a stable preference value');
assert(prefsCss.includes('#zlai-pref-root[data-theme="github-theme"]'), 'GitHub Theme settings palette must be defined');
assert(!prefsMarkup.includes('有道词典（免 API Key）') && !prefsMarkup.includes('Youdao App Key'), 'Obsolete pre-Collegiate Youdao settings text should be removed');
assert(prefsCss.includes('justify-content: center') || prefsCss.includes('justify-content:center'), 'Settings action containers should center their buttons');
assert(prefsCss.includes('margin: 4px auto'), 'Preference buttons should be horizontally centered');

class FakeElement {
  constructor(id) { this.id = id; this.value = ''; this.textContent = ''; this.style = {}; this.disabled = false; this.listeners = {}; }
  addEventListener(type, callback) { this.listeners[type] = callback; }
  setAttribute(name, value) { this.attributes = this.attributes || {}; this.attributes[name] = String(value); }
}

const ids = [
  'zlai-pref-root', 'zlai-theme', 'zlai-mw-dict','zlai-mw-thes','zlai-trans-exe','zlai-trans-gguf','zlai-trans-port','zlai-trans-args','zlai-trans-mode','zlai-trans-target',
  'zlai-summary-exe','zlai-summary-gguf','zlai-summary-port','zlai-summary-args','zlai-summary-prompt',
  'zlai-save','zlai-reset','zlai-browse-trans-exe','zlai-browse-trans-gguf','zlai-browse-summary-exe','zlai-browse-summary-gguf',
  'zlai-test-mw-dict','zlai-test-mw-thes','zlai-mw-dict-status','zlai-mw-thes-status','zlai-pref-status',
  'zlai-start-translation','zlai-stop-translation','zlai-start-summary','zlai-stop-summary','zlai-trans-status','zlai-summary-status'
];
const elements = {};
const document = { readyState: 'complete', getElementById(id) { return elements[id] || null; } };
const saved = {};
const calls = [];
const Zotero = {
  Prefs: {
    get(key) { return saved[key]; },
    set(key, value) { saved[key] = value; },
  },
  debug(message) { calls.push(message); },
  LocalAIDictionary: {
    async pickFile(owner, title, kind) {
      calls.push({ owner, title, kind });
      return kind === 'exe' ? 'D:\\software\\llama.exe' : 'D:\\models\\selected.gguf';
    },
    async testMWKey(product) { calls.push('test:' + product); return '验证成功：' + product; },
  },
};
const window = { document };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'content', 'preferences.js'), 'utf8'), { window, Zotero }, { filename: 'content/preferences.js' });

(async () => {
  // The preference script is loaded before Zotero inserts the fragment.
  assert(window.ZoteroLocalAIDictionaryPreferences, 'window-level initializer should be exposed');
  assert.strictEqual(elements['zlai-browse-trans-exe'], undefined, 'controls are not in the DOM at script-load time');

  // Simulate Zotero inserting the XHTML fragment and firing the root onload.
  for (const id of ids) elements[id] = new FakeElement(id);
  window.ZoteroLocalAIDictionaryPreferences.init(window);
  assert(elements['zlai-pref-status'].textContent.includes('设置页已加载'), 'root onload should initialize the pane');
  assert.strictEqual(elements['zlai-theme'].value, 'one-dark-pro', 'One Dark Pro should be the default theme');
  assert.strictEqual(elements['zlai-pref-root'].attributes['data-theme'], 'one-dark-pro', 'The settings pane should apply the selected theme');
  elements['zlai-theme'].value = 'dracula-official';
  elements['zlai-theme'].listeners.change();
  assert.strictEqual(elements['zlai-pref-root'].attributes['data-theme'], 'dracula-official', 'Theme change should update the settings pane live');
  assert.strictEqual(saved['extensions.zotero.localAIDictionary.theme'], 'dracula-official', 'Theme choice should be persisted immediately');
  elements['zlai-theme'].value = 'github-theme';
  elements['zlai-theme'].listeners.change();
  assert.strictEqual(elements['zlai-pref-root'].attributes['data-theme'], 'github-theme', 'GitHub Theme should update the settings pane live');
  assert.strictEqual(saved['extensions.zotero.localAIDictionary.theme'], 'github-theme', 'GitHub Theme choice should be persisted immediately');
  assert.strictEqual(typeof elements['zlai-browse-trans-exe'].listeners.click, 'function', 'browse click must be bound after fragment insertion');

  await elements['zlai-browse-trans-exe'].listeners.click({ preventDefault() {} });
  assert.strictEqual(elements['zlai-trans-exe'].value, 'D:\\software\\llama.exe', 'Browse should send the chosen path to the matching field');
  await elements['zlai-browse-summary-gguf'].listeners.click({ preventDefault() {} });
  assert.strictEqual(elements['zlai-summary-gguf'].value, 'D:\\models\\selected.gguf');
  await elements['zlai-test-mw-dict'].listeners.click({ preventDefault() {} });
  assert(elements['zlai-mw-dict-status'].textContent.includes('验证成功'));
  assert(saved['extensions.zotero.localAIDictionary.mwDictionaryKey'] === '', 'Saving should persist current key field values before testing');
  assert(calls.includes('test:dictionary'));
  console.log('Preferences smoke test passed: delayed pane insertion, root onload initialization, browse paths, and MW test action.');
})().catch(error => { console.error(error); process.exit(1); });
