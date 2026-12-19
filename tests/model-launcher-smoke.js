const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'content', 'main.js'), 'utf8');
const prefs = {
  'extensions.zotero.localAIDictionary.translationExePath': 'D:\\software\\llama-vulkan-x64\\llama.exe',
  'extensions.zotero.localAIDictionary.translationGGUFPath': 'D:\\models\\plamo-translate.gguf',
  'extensions.zotero.localAIDictionary.translationPort': '8090',
  'extensions.zotero.localAIDictionary.translationExtraArgs': '',
  'extensions.zotero.localAIDictionary.translationMode': 'plamo_pfml3',
  'extensions.zotero.localAIDictionary.summaryExePath': 'D:\\software\\llama-vulkan-x64\\llama-server.exe',
  'extensions.zotero.localAIDictionary.summaryGGUFPath': 'D:\\models\\summary.gguf',
  'extensions.zotero.localAIDictionary.summaryPort': '8091',
  'extensions.zotero.localAIDictionary.summaryExtraArgs': '--ctx-size 8192',
};
const startedPorts = new Set();
const processes = [];
const readerHandlers = new Map();

function fakeFile(pathValue) {
  return {
    path: pathValue,
    leafName: pathValue.split(/[\\/]/).pop(),
    exists: () => true,
    isFile: () => true,
  };
}

const Components = {
  classes: {
    '@mozilla.org/file/local;1': {
      createInstance() { return { initWithPath(p) { Object.assign(this, fakeFile(p)); } }; },
    },
    '@mozilla.org/network/server-socket;1': {
      createInstance() { return { init(port) { if (startedPorts.has(port)) throw new Error('in use'); this.port = port; }, close() {} }; },
    },
    '@mozilla.org/process/util;1': {
      createInstance() {
        const proc = {
          isRunning: false,
          init(file) { this.file = file; },
          runAsync(args, count, observer) {
            this.args = args.slice(0, count);
            this.isRunning = true;
            this.observer = observer;
            const portIndex = args.indexOf('--port');
            this.port = Number(args[portIndex + 1]);
            startedPorts.add(this.port);
          },
          kill() {
            this.isRunning = false;
            startedPorts.delete(this.port);
          },
        };
        processes.push(proc);
        return proc;
      },
    },
  },
  interfaces: { nsIFile: {}, nsIProcess: {}, nsIServerSocket: {} },
};

const Zotero = {
  Reader: {
    registerEventListener(type, handler) { readerHandlers.set(type, handler); },
    unregisterEventListener(type) { readerHandlers.delete(type); },
  },
  PreferencePanes: { async register() { return true; }, unregister() {} },
  Prefs: {
    get(key) { return Object.prototype.hasOwnProperty.call(prefs, key) ? prefs[key] : undefined; },
    set(key, value) { prefs[key] = value; },
  },
  debug() {},
  HTTP: {
    async request(method, url) {
      if (url.endsWith('/health')) {
        const port = Number(new URL(url).port);
        return startedPorts.has(port)
          ? { status: 200, response: { status: 'ok' } }
          : { status: 503, response: { status: 'loading' } };
      }
      throw new Error('Unexpected HTTP request: ' + method + ' ' + url);
    },
  },
};
const Services = { console: { logStringMessage() {} } };
const pickerCalls = [];
class FakeFilePicker {
  constructor() { this.modeOpen = 0; this.returnOK = 0; this.returnReplace = 1; this.file = 'D:\\models\\selected.gguf'; }
  init(parent, title, mode) { pickerCalls.push({ parent, title, mode }); }
  appendFilter(label, pattern) { this.filter = [label, pattern]; }
  async show() { return this.returnOK; }
}
const ChromeUtils = { importESModule(uri) { assert(uri.endsWith('/filePicker.mjs')); return { FilePicker: FakeFilePicker }; } };
const context = { Zotero, Services, Components, ChromeUtils, setTimeout, clearTimeout, URL, Date };
vm.runInNewContext(mainSource, context, { filename: 'content/main.js' });

(async () => {
  await context.LocalAIDictionary.startup();
  assert.strictEqual(typeof Zotero.LocalAIDictionary.startModel, 'function');
  const selectedPath = await Zotero.LocalAIDictionary.pickFile({}, 'Select a GGUF', 'gguf');
  assert.strictEqual(selectedPath, 'D:\\models\\selected.gguf');
  assert.strictEqual(pickerCalls.length, 1, 'FilePicker module should be instantiated from the privileged add-on scope');

  const translation = await Zotero.LocalAIDictionary.startModel('translation');
  assert.strictEqual(translation.state, 'ready');
  assert.strictEqual(translation.port, 8090);
  assert.strictEqual(JSON.stringify(processes[0].args), JSON.stringify([
    'serve', '-m', 'D:\\models\\plamo-translate.gguf',
    '--jinja', '--no-prefill-assistant', '--skip-chat-parsing',
    '--host', '127.0.0.1', '--port', '8090',
  ]));

  const summary = await Zotero.LocalAIDictionary.startModel('summary');
  assert.strictEqual(summary.state, 'ready');
  assert.strictEqual(summary.port, 8091);
  assert.strictEqual(JSON.stringify(processes[1].args), JSON.stringify([
    '-m', 'D:\\models\\summary.gguf',
    '--jinja', '--no-prefill-assistant', '--skip-chat-parsing',
    '--host', '127.0.0.1', '--port', '8091', '--ctx-size', '8192',
  ]));

  const stopTranslation = Zotero.LocalAIDictionary.stopModel('translation');
  assert.strictEqual(stopTranslation.managed, true);
  assert.strictEqual(processes[0].isRunning, false);
  await context.LocalAIDictionary.shutdown();
  assert.strictEqual(processes[1].isRunning, false, 'shutdown should terminate only plugin-managed servers');
  console.log('Model launcher smoke test passed: llama.exe serve, llama-server.exe, GGUF paths, managed flags, ports, stop and shutdown.');
})().catch(error => { console.error(error); process.exit(1); });
