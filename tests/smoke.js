const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const manifest = JSON.parse(fs.readFileSync(require('path').join(__dirname, '..', 'manifest.json'), 'utf8'));
assert.strictEqual(manifest.version, '1.0.0');
assert.strictEqual(manifest.name, 'Apprehend', 'Zotero installed add-on display name must be Apprehend');
assert.strictEqual(manifest.applications.zotero.id, 'zotero-local-ai-dictionary@openai.local', 'Branding rename must preserve the existing add-on ID');
assert.strictEqual(manifest.applications.zotero.strict_min_version, '7.0');
assert.strictEqual(manifest.applications.zotero.strict_max_version, '10.0.*');
assert.strictEqual(typeof manifest.applications.zotero.update_url, 'string');
const mainSource = fs.readFileSync(require('path').join(__dirname, '..', 'content', 'main.js'), 'utf8');
const popupSource = fs.readFileSync(require('path').join(__dirname, '..', 'content', 'popup-window.js'), 'utf8');
const popupDocument = fs.readFileSync(require('path').join(__dirname, '..', 'content', 'popup.xhtml'), 'utf8');
assert(mainSource.includes('label: "Apprehend 1.0"'), 'Zotero settings category must be labelled Apprehend 1.0');
const popupStyles = fs.readFileSync(require('path').join(__dirname, '..', 'content', 'popup.css'), 'utf8');
assert(popupDocument.includes('<title>Apprehend 1.0</title>'), 'Floating window title must be Apprehend 1.0');
assert(popupDocument.includes('popup-window.js') && popupDocument.includes('zlai-popup-host'), 'Standalone window document must load its bootstrap script and expose the plugin host');
assert(popupSource.includes('window.arguments') && popupSource.includes('args.onReady(window)'), 'Standalone window must pass its chrome window back to the plugin');
assert(popupStyles.includes('min-width: 320px') && popupStyles.includes('min-height: 80px'), 'Standalone window must allow toolbar-only collapsed dimensions');
assert(mainSource.includes('https://www.youdao.com/w/'), 'Youdao must use the no-key web dictionary endpoint');
assert(!mainSource.includes('https://openapi.youdao.com/v2/dict'), 'Youdao button must not require Zhiyun API keys');
assert(mainSource.includes('当前任务是【总结】，不是翻译'), 'Summary prompt must explicitly request summarization');
assert(mainSource.includes('const DEFAULT_REQUEST_TIMEOUT_MS = 20000;'), 'Ordinary service requests must keep the 20-second default timeout');
assert(mainSource.includes('const LOCAL_TRANSLATION_TIMEOUT_MS = 180000;'), 'Local translation must use a 180-second timeout');
assert(mainSource.includes('const LOCAL_SUMMARY_TIMEOUT_MS = 300000;'), 'Local summary must use a 300-second timeout');
assert(mainSource.includes('模型可能仍在加载或生成'), 'Local model timeout errors must explain that inference may still be running');
assert(mainSource.includes('llama.cpp OpenAI-compatible completion route is /v1/completions'), 'PLaMo must use llama.cpp OpenAI completions route');
assert(mainSource.includes('logo.alt = ""'), 'Merriam-Webster logo must not expose wrapped alt text if its image fails');
assert(mainSource.includes('logo.onerror = () => { logo.style.display = "none"; }'), 'Failed Merriam-Webster logo must be hidden instead of showing a broken-image placeholder');
assert(mainSource.includes('websiteButton.textContent = "官网释义"'), 'Merriam-Webster website action must use the shorter 官网释义 label');
assert(!mainSource.includes('查看官网 Recent Examples on the Web'), 'The old long Merriam-Webster website button label must be removed');
assert(mainSource.includes('"background:none", "opacity:0"'), 'The visible diagonal resize marker must be removed while keeping its resize hit zone');
assert(!mainSource.includes('logo.alt = "Merriam-Webster"'), 'Merriam-Webster name must not appear as broken image alt text');
assert(mainSource.includes('startModel: startModelService'), 'Local model start API should be exposed to settings');
assert(mainSource.includes('https://api.dictionaryapi.dev/api/v2/entries/en/'), 'Free button must follow the zotero-pdf-translate FreeDictionaryAPI endpoint');
assert(mainSource.includes('词头校验失败'), 'Free button must reject mismatched API headwords');
assert(!mainSource.includes('doc.createElement("iframe")'), 'Free button must render a structured dictionary result, not an embedded web page');
assert(manifest.applications.zotero.update_url.startsWith('https://'));

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.value = '';
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.readOnly = false;
    this.rows = 0;
    this.wrap = '';
    this.spellcheck = true;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] || null; }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, cb) { this.listeners[type] = cb; }
  removeEventListener(type, cb) { if (!cb || this.listeners[type] === cb) delete this.listeners[type]; }
  getBoundingClientRect() { return { width: this.offsetWidth || 520, height: this.offsetHeight || 180 }; }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (selector === 'button[data-zlai-action]' && child.tagName === 'button' && child.attributes['data-zlai-action']) found.push(child);
        if (selector === 'button[data-zlai-copy-all]' && child.tagName === 'button' && child.attributes['data-zlai-copy-all']) found.push(child);
        if (selector === 'textarea[data-zlai-result-text]' && child.tagName === 'textarea' && child.attributes['data-zlai-result-text']) found.push(child);
        if (selector === '[data-zlai-resize]' && child.attributes['data-zlai-resize']) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  replaceChildren(...children) { this.children = children; }
}

const readerHandlers = new Map();
const prefs = {};
const clipboardWrites = [];
const launchedUrls = [];
const context = {
  crypto: globalThis.crypto,
  Components: {
    classes: {
      "@mozilla.org/widget/clipboardhelper;1": {
        getService() {
          return { copyString(value) { clipboardWrites.push(String(value)); } };
        },
      },
    },
    interfaces: { nsIClipboardHelper: {} },
  },
  TextEncoder,
  URLSearchParams,
  rootURI: 'file:///addon/',
  Zotero: {
    initializationPromise: Promise.resolve(),
    uiReadyPromise: new Promise(() => {}), // Must not block plugin startup
    Reader: {
      registerEventListener(type, handler, pluginID) { readerHandlers.set(type, handler); assert(['renderTextSelectionPopup', 'renderToolbar'].includes(type)); assert(pluginID.includes('zotero-local-ai-dictionary')); },
      unregisterEventListener(type) { readerHandlers.delete(type); },
    },
    PreferencePanes: { async register() { return true; }, unregister() {} },
    Prefs: { get(key) { return prefs[key]; }, set(key, value) { prefs[key] = value; } },
    debug() {},
    launchURL(url) { launchedUrls.push(String(url)); },
    HTTP: { async request(method, url, options) {
      if (url.endsWith('/health')) return { status: 200, response: { status: 'ok' } };
      if (url.includes('www.youdao.com/w/')) return { status: 200, response: '<div id="phrsListTab"><div>英 [ˈwɜːd]</div><div>n. 词语；单词</div></div><div id="webTrans" class="trans-wrapper trans-tab">' };
      if (url.includes('dictionaryapi.dev/api/v2/entries/en/')) return { status: 200, response: JSON.stringify([{ word: 'word', phonetic: '/wɜːrd/', meanings: [{ partOfSpeech: 'noun', definitions: [{ definition: 'a unit of language' }] }] }]) };
      if (url.includes('dictionaryapi.com')) return { status: 200, response: JSON.stringify([{
        meta: { id: 'word:1', stems: ['word'] },
        hwi: { hw: 'word' },
        fl: 'noun',
        shortdef: ['a unit of language'],
        def: [],
      }]) };
      if (url.includes('/v1/completions')) return { status: 200, response: { choices: [{ text: '这是译文。' }] } };
      if (url.includes('/chat/completions')) return { status: 200, response: { choices: [{ message: { content: '这是摘要。' } }] } };
      throw new Error('Unexpected URL in smoke test: ' + url);
    } },
  },
};
vm.runInNewContext(fs.readFileSync(require('path').join(__dirname, '..', 'content/main.js'), 'utf8'), context);
(async () => {
  await Promise.race([context.LocalAIDictionary.startup(), new Promise((_, reject) => setTimeout(() => reject(new Error('startup blocked on uiReadyPromise')), 500))]);
  assert.strictEqual(typeof readerHandlers.get('renderTextSelectionPopup'), 'function');
  assert.strictEqual(typeof readerHandlers.get('renderToolbar'), 'function');
  const appended = [];
  const popupWindow = new FakeElement('window');
  popupWindow.outerWidth = 560;
  popupWindow.outerHeight = 360;
  popupWindow.closed = false;
  popupWindow.resizeCalls = [];
  popupWindow.positionCalls = [];
  popupWindow.moveTo = (left, top) => { popupWindow.screenX = left; popupWindow.screenY = top; popupWindow.positionCalls.push([left, top]); };
  popupWindow.resizeTo = (width, height) => {
    popupWindow.outerWidth = width;
    popupWindow.outerHeight = height;
    popupWindow.resizeCalls.push([width, height]);
  };
  popupWindow.focus = () => { popupWindow.focused = true; };
  popupWindow.close = () => { popupWindow.closed = true; };
  const popupHost = new FakeElement('div');
  const popupDoc = {
    createElement: (tag) => new FakeElement(tag),
    defaultView: popupWindow,
    getElementById(id) { return id === 'zlai-popup-host' ? popupHost : null; },
  };
  popupWindow.document = popupDoc;
  let openDialogCalls = 0;
  let openDialogArguments = null;
  let nativePopupRect = { left: 480, top: 280, right: 740, bottom: 330 };
  const nativeSelectionPopup = {
    ownerDocument: null,
    getBoundingClientRect() { return nativePopupRect; },
  };
  const readerWindow = {
    document: {
      createElement: (tag) => new FakeElement(tag),
      querySelector(selector) { return selector === '.selection-popup' ? nativeSelectionPopup : null; },
    },
  };
  nativeSelectionPopup.ownerDocument = { defaultView: readerWindow };
  const readerFrame = {
    contentWindow: readerWindow,
    clientLeft: 0,
    clientTop: 0,
    getBoundingClientRect() { return { left: 40, top: 70, right: 1240, bottom: 870 }; },
  };
  const parentWindow = {
    mozInnerScreenX: 100,
    mozInnerScreenY: 60,
    screen: { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1080 },
    openDialog(url, name, features, args) {
      openDialogCalls++;
      openDialogArguments = { url, name, features, args };
      assert(url.endsWith('/popup.xhtml'), 'Reader selection should open the add-on standalone XHTML window');
      assert(features.includes('dialog=no') && features.includes('resizable=yes'), 'Floating window must be non-modal and natively resizable');
      popupWindow.closed = false;
      args.wrappedJSObject.onReady(popupWindow);
      return popupWindow;
    },
  };
  const doc = readerWindow.document;
  readerHandlers.get('renderTextSelectionPopup')({
    params: { annotation: { text: 'word' } },
    reader: { _window: parentWindow, _iframeWindow: readerWindow, _iframe: readerFrame },
    doc, append: (node) => appended.push(node),
  });
  assert.strictEqual(appended.length, 0, 'Apprehend must not insert its full UI into Zotero shared selection popup');
  assert.strictEqual(openDialogCalls, 1, 'The selection event must open one independent floating window');
  assert(openDialogArguments.features.includes('width=560') && openDialogArguments.features.includes('height=116'), 'Standalone window must initially open in compact toolbar-only height');
  assert(openDialogArguments.features.includes('left=892') && openDialogArguments.features.includes('top=377'), 'Compact toolbar-only window must be positioned beside the native selection popup');
  assert.deepStrictEqual(popupWindow.positionCalls[0], [892, 377], 'The compact toolbar-only window should use the translated Reader iframe offset');
  assert.strictEqual(popupWindow.outerWidth, 560, 'The standalone window should start at the compact width');
  assert.strictEqual(popupWindow.outerHeight, 116, 'The standalone window should start collapsed to the toolbar-only height');
  assert(popupStyles.includes('min-height: 80px'), 'The popup document must allow a compact toolbar-only outer height');
  assert(popupWindow.screenX >= 100 + 40 + 740 + 12, 'The independent window must start to the right of the native Zotero selection popup');
  assert(mainSource.includes('eventDocument.querySelector(".selection-popup")'), 'Placement must measure the native popup in the Reader event document');
  assert(mainSource.includes('readerBrowser.getBoundingClientRect()'), 'Placement must translate Reader iframe coordinates through Zotero browser bounds');
  assert(popupWindow.focused, 'The standalone window should be focused when a selection is made');
  assert(popupHost.children.length === 1, 'The independent window host should contain the Apprehend interface');
  const popupRoot = popupHost.children[0];
  const buttons = popupRoot.querySelectorAll('button[data-zlai-action]');
  assert.deepStrictEqual(buttons.map((b) => b.textContent), ['有道', 'Free Dict', '韦氏', '段落翻译', '段落总结']);
  assert(buttons.every(button => button.attributes.style.includes("text-align:center")), 'Every reader action button should center its label');
  assert(popupRoot.attributes.style.includes("#282c34"), 'Default standalone panel should use One Dark Pro colors');
  assert(popupRoot.attributes.style.includes('height:100%') && popupRoot.attributes.style.includes('width:100%'), 'Apprehend UI must fill the resizable standalone window');
  const actionRows = popupRoot.children.filter(child =>
    child.children && child.children.some(node => node.attributes && node.attributes['data-zlai-action'])
  );
  assert.strictEqual(actionRows.length, 1, 'All five actions must share one toolbar row');
  const actionRow = actionRows[0];
  assert.strictEqual(popupRoot.children[1], actionRow, 'The five-action toolbar must be placed above the output panel');
  assert(actionRow.attributes.style.includes('flex-wrap:nowrap'), 'The action toolbar must stay horizontal rather than stacking into rows');
  assert(actionRow.children.every(button => button.attributes.style.includes('white-space:nowrap')), 'Action labels must remain on one line');

  const initialResultPanel = popupRoot.children.find(child => child.className === 'zlai-result');
  const initialCopyRow = popupRoot.children.find(child => child.children && child.children.some(node => node.attributes && node.attributes['data-zlai-copy-all']));
  assert(initialResultPanel.attributes.style.includes('display:none'), 'The lower result panel must remain hidden before an action button is pressed');
  assert(initialCopyRow.attributes.style.includes('display:none'), 'The Copy All row must remain hidden before an action button is pressed');
  assert.strictEqual(popupWindow.outerHeight, 116, 'No lower output area should occupy window space before a button is pressed');
  const copyAllButtons = popupRoot.querySelectorAll('button[data-zlai-copy-all]');
  assert.strictEqual(copyAllButtons.length, 1, 'The result popup should add exactly one Copy All button');
  assert.strictEqual(copyAllButtons[0].textContent, '复制全部');
  assert(!popupRoot.querySelectorAll('button[data-zlai-copy-selection]').length, 'No copy-selected button should be added');
  const freeButton = buttons.find(button => button.attributes['data-zlai-action'] === 'free');
  freeButton.listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.strictEqual(popupWindow.outerHeight, 360, 'Clicking an action button should expand the lower result area');
  assert.deepStrictEqual(popupWindow.positionCalls[1], [892, 255], 'The window should move vertically when expanded after the action click');
  const pendingPanel = popupRoot.children.find(child => child.className === 'zlai-result');
  assert(pendingPanel.children.some(child => String(child.textContent || '').includes('正在查询')), 'The expanded lower area should show a pending message while the action runs');
  await new Promise(resolve => setTimeout(resolve, 0));
  const resultPanel = popupRoot.children.find(child => child.className === 'zlai-result');
  assert(!resultPanel.children.some(child => String(child.textContent || '').includes('正在查询')), 'The pending message should be removed when the actual result is displayed');
  const resultFrame = resultPanel.children.find(child => child.className === 'zlai-result-frame');
  const resultText = resultPanel.querySelectorAll('textarea[data-zlai-result-text]')[0];
  assert(resultText && resultText.tagName === 'textarea', 'Dictionary result body must use a native textarea control');
  assert(resultText.readOnly && resultText.attributes.readonly === 'readonly', 'Result textarea must be read-only but focusable/selectable');
  assert(resultText.value.includes('a unit of language'), 'Dictionary result text should be placed in the textarea value');
  assert.strictEqual(resultText.wrap, 'soft', 'Result textarea should wrap long lines');
  assert.strictEqual(resultText.rows, 5, 'Result textarea should use a shorter default height');
  assert(resultFrame && resultFrame.attributes['data-zlai-result-frame'], 'Result text must sit inside a dedicated resizable frame');
  assert(resultFrame.attributes.style.includes('height:100%'), 'Result frame must expand with the standalone window content area');
  assert(resultText.attributes.style.includes('width:100%') && resultText.attributes.style.includes('height:100%'), 'Result textarea must fill the resize frame');
  assert(resultText.attributes.style.includes('resize:none'), 'The result field must not show the native diagonal resize marker');
  assert(resultText.attributes.style.includes('border:0') && resultText.attributes.style.includes('outline:none') && resultText.attributes.style.includes('box-shadow:none'), 'The result field must not show a border or focus outline');
  assert(!resultPanel.attributes.style.includes('border:1px solid'), 'The result panel must not draw an outline around the output area');
  assert(mainSource.includes('popupWindow.resizeTo(nextWidth, nextHeight)'), 'Visible resize handles must resize the native standalone window');
  assert(mainSource.includes('getFloatingWindowPlacement') && mainSource.includes('rightSpace') && mainSource.includes('leftSpace'), 'Initial placement must choose the available space to the right or left of Zotero selection popup');
  assert(mainSource.includes('FLOATING_WINDOW_MIN_WIDTH = 320') && mainSource.includes('FLOATING_WINDOW_MIN_HEIGHT = 180'), 'Resize minimums must match the compact side-by-side window size');
  assert(mainSource.includes('popupWindow.moveTo(placement.left, placement.top)'), 'The standalone window must apply the calculated desktop position');
  assert(mainSource.includes('dialog=no') && mainSource.includes('resizable=yes'), 'The selection tool window must be non-modal and OS-resizable');
  assert.strictEqual(resultText.spellcheck, false, 'Result textarea should not show spellcheck marks');
  assert(resultText.attributes['aria-label'].includes('Ctrl+C'), 'Result textarea should explain partial copy behavior to assistive technology');
  assert(resultText.attributes.style.includes('-moz-user-select:text') && resultText.attributes.style.includes('user-select:text'), 'Result textarea should explicitly allow native text selection');
  assert.deepStrictEqual(['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'].filter(type => typeof resultText.listeners[type] === 'function').length, 7, 'Selection gestures and right-click copy must be handled on the textarea');
  let mouseDownPropagationStopped = false;
  resultText.listeners.mousedown({ stopPropagation() { mouseDownPropagationStopped = true; } });
  assert(mouseDownPropagationStopped, 'Textarea mouse selection gestures should not bubble into PDF Reader selection handlers');
  const rightClickText = 'unit';
  resultText.selectionStart = resultText.value.indexOf(rightClickText);
  resultText.selectionEnd = resultText.selectionStart + rightClickText.length;
  let rightMouseDownPropagationStopped = false;
  resultText.listeners.pointerdown({
    button: 2,
    stopPropagation() {},
  });
  resultText.listeners.mousedown({
    button: 2,
    stopPropagation() { rightMouseDownPropagationStopped = true; },
  });
  assert(rightMouseDownPropagationStopped, 'Right mouse down must remain isolated from PDF Reader popup handlers');
  // Simulate Firefox moving the textarea caret as part of the right-click
  // default action before it dispatches contextmenu.
  resultText.selectionStart = resultText.selectionEnd;
  let contextMenuPrevented = false;
  let contextMenuPropagationStopped = false;
  resultText.listeners.contextmenu({
    preventDefault() { contextMenuPrevented = true; },
    stopPropagation() { contextMenuPropagationStopped = true; },
  });
  assert(contextMenuPrevented && contextMenuPropagationStopped, 'Right-click must copy directly without showing a context menu or reaching PDF Reader handlers');
  assert.strictEqual(clipboardWrites[0], rightClickText, 'Right-click must copy the pre-click selected substring even after the textarea selection collapses');
  assert(popupRoot.children[0].textContent.includes('已复制选中内容'), 'Right-click copy should report success in the status line');
  resultText.selectionStart = 0;
  resultText.selectionEnd = 0;
  let emptyRightClickPrevented = false;
  resultText.listeners.contextmenu({
    preventDefault() { emptyRightClickPrevented = true; },
    stopPropagation() {},
  });
  assert(emptyRightClickPrevented, 'Right-click should not open a context menu when no text is selected');
  assert.strictEqual(clipboardWrites.length, 1, 'Right-click with no selection must not change the clipboard');
  assert(popupRoot.children[0].textContent.includes('请先选中要复制的文字'), 'Right-click without a selection should explain how to use it');
  assert.strictEqual(resultPanel.attributes.style.includes('overflow:visible'), true, 'Result wrapper must not clip the user-resized frame');
  assert.strictEqual(resultPanel.attributes.style.includes('max-height:190px'), false, 'Result wrapper must not impose the old fixed maximum height');
  assert.strictEqual(resultPanel.querySelectorAll('[data-zlai-resize]').length, 3, 'Invisible resize hit zones must remain available on the right edge, bottom edge, and lower-right corner');
  assert(resultPanel.querySelectorAll('[data-zlai-resize]').every(handle =>
    handle.attributes.style.includes('opacity:0') &&
    !handle.attributes.style.includes('linear-gradient')
  ), 'Resize hit zones must not draw blue rails or the diagonal // marker');
  const rightHandle = resultPanel.querySelectorAll('[data-zlai-resize]').find(handle => handle.attributes['data-zlai-resize'] === 'right');
  const bottomHandle = resultPanel.querySelectorAll('[data-zlai-resize]').find(handle => handle.attributes['data-zlai-resize'] === 'bottom');
  let resizeDownPrevented = false;
  rightHandle.listeners.mousedown({ button: 0, clientX: 100, clientY: 50, preventDefault() { resizeDownPrevented = true; }, stopPropagation() {} });
  assert(resizeDownPrevented, 'Resize drag should prevent selection while starting');
  popupWindow.listeners.mousemove({ clientX: 180, clientY: 50, preventDefault() {} });
  assert.strictEqual(popupWindow.outerWidth, 640, 'Dragging the right edge 80px must resize the native window width by 80px');
  popupWindow.listeners.mouseup({});
  assert.strictEqual(popupWindow.listeners.mousemove, undefined, 'Horizontal drag listeners must be removed after release');
  bottomHandle.listeners.mousedown({ button: 0, clientX: 20, clientY: 100, preventDefault() {}, stopPropagation() {} });
  popupWindow.listeners.mousemove({ clientX: 20, clientY: 175, preventDefault() {} });
  assert.strictEqual(popupWindow.outerHeight, 435, 'Dragging the bottom edge 75px must resize the native window height by 75px');
  popupWindow.listeners.mouseup({});
  assert.strictEqual(popupWindow.listeners.mousemove, undefined, 'Vertical drag listeners must be removed after release');
  const copyRow = popupRoot.children.find(child => child.children && child.children.includes(copyAllButtons[0]));
  assert.notStrictEqual(copyRow, actionRow, 'Copy All must not share the five-action toolbar');
  assert.strictEqual(popupRoot.children[2], resultPanel, 'The result panel must sit between the two button rows');
  assert.strictEqual(popupRoot.children[3], copyRow, 'Copy All must be placed in a separate row below the output');
  assert(copyRow.attributes.style.includes('justify-content:center'), 'Copy All should be centered in its own row');
  assert.strictEqual(copyAllButtons[0].style.display, 'inline-block', 'Copy All should appear after output is rendered');
  assert.strictEqual(copyRow.style.display, 'flex', 'The lower Copy All row should appear only after the action returns a result');

  copyAllButtons[0].listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.strictEqual(clipboardWrites.length, 2, 'Copy All should write one additional clipboard payload after right-click copy');
  assert.strictEqual(clipboardWrites[1], resultText.value, 'Copy All should copy only the output body, not the logo or auxiliary UI');
  assert(popupRoot.children[0].textContent.includes('已复制全部内容'), 'Copy feedback should be shown in the status line');
  // The Merriam-Webster website action belongs in a compact top-right header.
  prefs['extensions.zotero.localAIDictionary.mwDictionaryKey'] = 'smoke-test-key';
  const mwButton = buttons.find(button => button.attributes['data-zlai-action'] === 'mw');
  mwButton.listeners.click({ preventDefault() {}, stopPropagation() {} });
  await new Promise(resolve => setTimeout(resolve, 0));
  const mwResultPanel = popupRoot.children.find(child => child.className === 'zlai-result');
  const mwHeader = mwResultPanel.children.find(child => child.className === 'zlai-result-header');
  assert(mwHeader && mwHeader.attributes.style.includes('justify-content:flex-end'), 'Merriam-Webster website action must be in a right-aligned result header');
  assert.strictEqual(mwHeader.children[0].textContent, '官网释义', 'Merriam-Webster website action must be labeled 官网释义');
  assert(mwHeader.children[0].attributes.style.includes('background:transparent') && mwHeader.children[0].attributes.style.includes('border:0'), 'Merriam-Webster website action should be a compact, borderless text-style control');
  mwHeader.children[0].listeners.click({ preventDefault() {}, stopPropagation() {} });
  assert.deepStrictEqual(launchedUrls, ['https://www.merriam-webster.com/dictionary/word'], '官网释义 must open the current selected word on Merriam-Webster');

  // A new selection can move Zotero's native popup. The already-open Apprehend
  // window must be repositioned beside this new popup rather than left at the
  // coordinates from the first selection.
  nativePopupRect = { left: 300, top: 380, right: 560, bottom: 430 };
  readerHandlers.get('renderTextSelectionPopup')({
    params: { text: 'Second selected text.' },
    reader: { _window: parentWindow, _iframeWindow: readerWindow, _iframe: readerFrame }, doc,
  });
  assert.strictEqual(openDialogCalls, 1, 'A second selection must reuse the existing standalone window instead of opening duplicates');
  assert.deepStrictEqual(popupWindow.positionCalls[3], [712, 477], 'A reused Apprehend window must return to its compact height beside the native popup at its new location');
  assert.strictEqual(popupWindow.outerWidth, 640, 'Repositioning must preserve the user-resized window width when it fits');
  assert.strictEqual(popupWindow.outerHeight, 116, 'A new selection should collapse the lower result area again until another action button is pressed');
  assert(popupHost.children[0].children[2].attributes.style.includes('display:none'), 'The lower result panel should be hidden again for a new selection');
  assert.strictEqual(
    popupHost.children[0].children[0].textContent,
    "已读取选区：" + "Second selected text.".length + " 个字符",
    'The standalone window should refresh its selection status for the latest text'
  );
  const toolbarNodes = [];
  readerHandlers.get('renderToolbar')({ doc, append: (node) => toolbarNodes.push(node) });
  assert.strictEqual(toolbarNodes.length, 1);
  assert.strictEqual(toolbarNodes[0].textContent, 'AI词典已加载');
  prefs['extensions.zotero.localAIDictionary.theme'] = 'dracula-official';
  readerHandlers.get('renderTextSelectionPopup')({ params: { text: 'Theme preview' }, reader: { _window: parentWindow }, doc });
  assert(popupHost.children[0].attributes.style.includes('#282a36'), 'Dracula Official preference should change standalone window palette');
  prefs['extensions.zotero.localAIDictionary.theme'] = 'github-theme';
  readerHandlers.get('renderTextSelectionPopup')({ params: { text: 'GitHub theme preview' }, reader: { _window: parentWindow }, doc });
  assert(popupHost.children[0].attributes['data-zlai-theme'] === 'github-theme', 'GitHub Theme should be selected by stored preference');
  assert(popupHost.children[0].attributes.style.includes('#0d1117'), 'GitHub Theme should apply GitHub dark background to standalone window');
  assert(popupHost.children[0].attributes.style.includes('#2f81f7'), 'GitHub Theme should apply GitHub blue accent to standalone window');
  // When the native popup is near the right screen edge, the Z_LAD window
  // must switch to its left side rather than falling back to an overlapping position.
  popupWindow.closed = true;
  nativePopupRect = { left: 1250, top: 300, right: 1510, bottom: 350 };
  readerHandlers.get('renderTextSelectionPopup')({
    params: { text: 'Left-side placement test' },
    reader: { _window: parentWindow, _iframeWindow: readerWindow, _iframe: readerFrame },
    doc, append: (node) => appended.push(node),
  });
  assert.strictEqual(openDialogCalls, 2, 'A closed standalone window should be recreated for a new selection');
  assert(openDialogArguments.features.includes('left=818'), 'When the right side is narrow, place Z_LAD to the left of the native popup');
  assert(popupWindow.screenX + popupWindow.outerWidth <= 100 + 40 + 1250 - 12, 'Left-side placement must leave a gap and not overlap the native popup');

  await context.LocalAIDictionary.shutdown();
  assert.strictEqual(popupWindow.closed, true, 'Plugin shutdown must close the standalone selection window');
  console.log('Smoke test passed: independent floating window, resize handles, actions, and Copy All.');
})().catch((error) => { console.error(error); process.exit(1); });

