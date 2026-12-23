const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');

class FakeElement {
  constructor(tag) {
    this.tagName = tag;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
    this.style = {};
    this.textContent = '';
    this.className = '';
    this.disabled = false;
  }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  getAttribute(k) { return this.attributes[k] || null; }
  appendChild(child) { this.children.push(child); return child; }
  addEventListener(type, cb) { this.listeners[type] = cb; }
  querySelectorAll(selector) {
    const found = [];
    const visit = (node) => {
      for (const child of node.children) {
        if (selector === 'button[data-zlai-action]' && child.tagName === 'button' && child.attributes['data-zlai-action']) found.push(child);
        visit(child);
      }
    };
    visit(this);
    return found;
  }
  replaceChildren(...children) { this.children = children; }
}
function allNodes(node, result = []) {
  result.push(node);
  for (const child of node.children || []) allNodes(child, result);
  return result;
}
function nodeText(node) {
  const ownText = node.tagName === 'textarea' ? (node.value || '') : (node.textContent || '');
  return [ownText, ...(node.children || []).map(nodeText)].filter(Boolean).join('\n');
}

const calls = [];
const launchedURLs = [];
let wrongFreeHeadword = false;
let forceSummaryTimeout = false;
const prefs = {
  'extensions.zotero.localAIDictionary.mwDictionaryKey': 'test-dictionary-key',
  'extensions.zotero.localAIDictionary.mwThesaurusKey': 'test-thesaurus-key',
  'extensions.zotero.localAIDictionary.translationExePath': 'D:\\software\\llama-vulkan-x64\\llama.exe',
  'extensions.zotero.localAIDictionary.translationGGUFPath': 'D:\\models\\plamo.gguf',
  'extensions.zotero.localAIDictionary.translationPort': '8090',
  'extensions.zotero.localAIDictionary.summaryExePath': 'D:\\software\\llama-vulkan-x64\\llama.exe',
  'extensions.zotero.localAIDictionary.summaryGGUFPath': 'D:\\models\\summary.gguf',
  'extensions.zotero.localAIDictionary.summaryPort': '8091',
};
const mockYoudao = '<html><div id="phrsListTab"><div>英 [ˈwɜːrd]</div><div>n. 词语；单词</div><div>例句：a word</div></div><div id="webTrans" class="trans-wrapper trans-tab"></div></html>';
const readerHandlers = new Map();
const context = {
  crypto: globalThis.crypto,
  TextEncoder,
  URL,
  URLSearchParams,
  rootURI: 'file:///addon/',
  Zotero: {
    Reader: {
      registerEventListener(type, handler) { readerHandlers.set(type, handler); },
      unregisterEventListener(type) { readerHandlers.delete(type); },
    },
    PreferencePanes: { async register() { return true; }, unregister() {} },
    Prefs: { get(key) { return prefs[key]; }, set(key, value) { prefs[key] = value; } },
    debug() {},
    launchURL(url) { launchedURLs.push(url); },
    HTTP: {
      async request(method, url, options) {
        calls.push({method, url, options});
        if (url.endsWith('/health')) return {status: 200, response: {status:'ok'}};
        if (url.includes('www.youdao.com/w/')) return {status: 200, response: mockYoudao};
        if (url.includes('api.dictionaryapi.dev/api/v2/entries/en/')) {
          const requested = decodeURIComponent(url.split('/').pop()).toLowerCase();
          if (requested === 'neuroscientific') {
            const missing = {title:'No Definitions Found',message:"Sorry pal, we couldn't find definitions for the word you were looking for.",resolution:'You can try the search again at later time or head to the web instead.'};
            // Match Zotero.HTTP.request's real behavior seen on the user's PC:
            // HTTP 404 rejects the Promise with status and response body in its message.
            throw new Error('HTTP GET ' + url + ' failed with status code 404: ' + JSON.stringify(missing));
          }
          if (requested === 'mindfulness') await new Promise(resolve => setTimeout(resolve, 45));
          else await new Promise(resolve => setTimeout(resolve, 5));
          const actual = wrongFreeHeadword && requested === 'mediation' ? 'mindfulness' : requested;
          const fixtures = {
            word: [{word:'word', phonetic:'/wɜːd/', phonetics:[{text:'/wɜːd/'}], meanings:[{partOfSpeech:'noun', definitions:[{definition:'A unit of language.', example:'Choose the right word.', synonyms:['term'], antonyms:['silence']}], synonyms:['expression']}], sourceUrls:['https://en.wiktionary.org/wiki/word'], license:{name:'CC BY-SA 3.0',url:'https://creativecommons.org/licenses/by-sa/3.0/'} }],
            mediation: [{word:'mediation', meanings:[{partOfSpeech:'noun', definitions:[{definition:'The act of mediating; intervention to resolve a dispute.', example:'The parties agreed to mediation.', synonyms:['arbitration']}]}], sourceUrls:['https://en.wiktionary.org/wiki/mediation'], license:{name:'CC BY-SA 3.0',url:'https://creativecommons.org/licenses/by-sa/3.0/'} }],
            mindfulness: [{word:'mindfulness', meanings:[{partOfSpeech:'noun', definitions:[{definition:'Awareness; inclination to be mindful or aware.'}]}], sourceUrls:['https://en.wiktionary.org/wiki/mindfulness'], license:{name:'CC BY-SA 3.0',url:'https://creativecommons.org/licenses/by-sa/3.0/'} }],
          };
          if (actual === 'mindfulness' && requested === 'mediation') return {status:200,response:fixtures.mindfulness};
          return {status:200,response:fixtures[requested] || [{word:requested,meanings:[{partOfSpeech:'noun',definitions:[{definition:'Mock definition for '+requested+'.'}]}],sourceUrls:['https://en.wiktionary.org/wiki/'+requested]}]};
        }
        if (url.includes('en.wiktionary.org/api/rest_v1/page/definition/neuroscientific')) {
          return {status:200,response:{en:[{partOfSpeech:'Adjective',language:'English',definitions:[{definition:'Pertaining to <a rel="mw:WikiLink" href="/wiki/neuroscience">neuroscience</a>.',examples:['a neuroscientific method of lesion-symptom mapping']}]}]}};
        }
        if (url.includes('key=bad-key-to-redact')) return {status: 403, response: 'Invalid API key'};
        if (url.includes('/references/collegiate/json/complex')) return {status: 200, response: [{hwi:{hw:'complex'},fl:'adjective',shortdef:['composed of many interconnected parts']}]};
        if (url.includes('/references/collegiate/json/')) return {status: 200, response: [{hwi:{hw:'word',prs:[{mw:'ˈwərd'}]},fl:'noun',shortdef:['a unit of language'],def:[{sseq:[[['sense',{sn:'1',dt:[['text','{bc}a meaningful unit of speech'],['vis',[{t:'his {it}mindfulness{/it} was clear.'}]]]}]]]}],syns:[{pl:'Synonyms',pt:[['text','term and expression'],['vis',[{t:'the right {it}word{/it} was chosen'}]]]}],suppl:{examples:[{t:'the {it}word{/it} appeared in the report'},{t:'a useful {it}word{/it} for the discussion'}]},quotes:[{t:'A careful use of the {qword}word{/qword} matters.',aq:{auth:'Jane Writer',source:'{it}Language Quarterly{/it}',aqdate:'2021'}},{t:'Words shape ideas.',aq:{source:'Example Review',aqdate:'2018'}}]}]};
        if (url.includes('/references/thesaurus/json/')) return {status: 200, response: [{hwi:{hw:'word'},fl:'noun',shortdef:['term'],meta:{syns:[['term','expression','articulation']],ants:[['silence']]},def:[{sseq:[[['sense',{sn:'1',dt:[['text','a meaningful unit of language']],syn_list:[[{wd:'term'},{wd:'expression'},{wd:'lexeme'}]],sim_list:[[{wd:'wording'},{wd:'phrase'}]],rel_list:[[{wd:'communication'}]],ant_list:[[{wd:'silence'}]]}]]]}]}]};
        if (url === 'http://127.0.0.1:8090/v1/completions') return {status: 200, response: {choices:[{text:'这是译文。'}]}};
        if (url === 'http://127.0.0.1:8091/v1/chat/completions') {
          if (forceSummaryTimeout) throw new Error('Request timed out after ' + options.timeout + ' ms');
          const payload = JSON.parse(options.body);
          assert(payload.messages[0].content.includes('当前任务是【总结】，不是翻译'));
          assert(payload.messages[0].content.includes('不要逐句翻译'));
          return {status: 200, response: {choices:[{message:{content:'这是摘要。'}}]}};
        }
        throw new Error('Unexpected URL: ' + url);
      },
    },
  },
};

const mainSource = fs.readFileSync(path.join(__dirname, '..', 'content', 'main.js'), 'utf8');
vm.runInNewContext(mainSource, context, {filename:'content/main.js'});

(async () => {
  await context.LocalAIDictionary.startup();
  const appended = [];
  const popupWindow = new FakeElement('window');
  popupWindow.outerWidth = 760;
  popupWindow.outerHeight = 620;
  popupWindow.closed = false;
  popupWindow.resizeTo = (width, height) => { popupWindow.outerWidth = width; popupWindow.outerHeight = height; };
  popupWindow.focus = () => {};
  popupWindow.close = () => { popupWindow.closed = true; };
  const popupHost = new FakeElement('div');
  popupWindow.document = {
    createElement: (tag) => new FakeElement(tag),
    defaultView: popupWindow,
    getElementById(id) { return id === 'zlai-popup-host' ? popupHost : null; },
  };
  const parentWindow = {
    openDialog(url, name, features, args) {
      assert(url.endsWith('/popup.xhtml'));
      assert(features.includes('dialog=no') && features.includes('resizable=yes'));
      args.wrappedJSObject.onReady(popupWindow);
      return popupWindow;
    },
  };
  const doc = {createElement: (tag) => new FakeElement(tag)};
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'word'}}, reader:{_window:parentWindow}, doc, append:(node)=>appended.push(node),
  });
  assert.strictEqual(appended.length, 0, 'Full selection UI must not be appended into Zotero shared popup');
  let popup = popupHost.children[0];
  const buttons = popup.querySelectorAll('button[data-zlai-action]');
  assert.deepStrictEqual(buttons.map(b=>b.getAttribute('data-zlai-action')), ['youdao','free','mw','translate','summarize']);

  async function clickPopup(targetPopup, action) {
    const button = targetPopup.querySelectorAll('button[data-zlai-action]').find(b=>b.getAttribute('data-zlai-action')===action);
    button.listeners.click({preventDefault(){},stopPropagation(){}});
    for (let i=0;i<100 && button.disabled;i++) await new Promise(resolve=>setTimeout(resolve,5));
    await new Promise(resolve=>setTimeout(resolve,5));
    const result = allNodes(targetPopup).find(n=>n.className==='zlai-result');
    return nodeText(result);
  }
  async function click(action) { return clickPopup(popupHost.children[0], action); }
  const youdao = await click('youdao');
    assert(youdao.includes('词语；单词'), 'Youdao no-key HTML extraction should return definitions');
  assert(calls.some(c=>c.url.startsWith('https://www.youdao.com/w/')), 'Youdao should use webpage endpoint');
  assert(!calls.some(c=>c.url.includes('openapi.youdao.com')), 'Youdao action should not call key-based API');

  const free = await click('free');
  assert(free.includes('Free Dict') && !free.includes('Free Dictionary API'), 'Free button should use the concise Free Dict heading');
  assert(free.includes('词头：word') && free.includes('A unit of language.'), 'Free button should render the API headword and definitions in the popup');
  assert(free.includes('音标：/wɜːd/') && free.includes('例句：Choose the right word.'), 'Free button should render phonetics and examples using the zotero-pdf-translate response structure');
  assert(free.includes('同义词：term, expression') && free.includes('反义词：silence'), 'Free button should render API-provided synonyms and antonyms');
  assert(!/来源：|许可：|数据接口：|wiktionary\.org|dictionaryapi\.dev|CC BY-SA/i.test(free), 'Free button must hide source, license and API metadata from the result view');
  assert(calls.some(c=>c.url === 'https://api.dictionaryapi.dev/api/v2/entries/en/word'), 'Free button should use the same endpoint as zotero-pdf-translate');
  assert.strictEqual(calls.find(c => c.url === 'https://api.dictionaryapi.dev/api/v2/entries/en/word').options.timeout, 20000,
    'Ordinary JSON dictionary lookups must retain the 20-second timeout');
  assert(!launchedURLs.length, 'Free dictionary lookup must not launch the default browser');
  assert(!allNodes(popup).some(n=>n.tagName === 'iframe'), 'Free dictionary lookup must render structured text rather than an iframe');

  // dictionaryapi.dev may lag behind the live Wiktionary entry. HTTP 404 is a
  // no-entry signal for that API, so the add-on falls back to Wiktionary's
  // structured definition endpoint instead of reporting a network failure.
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'neuroscientific'}}, reader:{_window:parentWindow}, doc,
  });
  const fallbackPopup = popupHost.children[0];
  const fallbackResult = await clickPopup(fallbackPopup, 'free');
  assert(fallbackResult.includes('主词典未收录此词'), 'The fallback result should explain why a secondary lookup was used without exposing API details');
  assert(!fallbackResult.includes('网络请求失败') && !fallbackResult.includes('请检查网络连接'), 'A dictionaryapi.dev HTTP 404 must not be mislabeled as a network failure');
  assert(fallbackResult.includes('【Adjective】') && fallbackResult.includes('Pertaining to neuroscience.'), 'The official Wiktionary fallback should render the neuroscientific English adjective definition');
  assert(fallbackResult.includes('a neuroscientific method'), 'The fallback should retain examples');
  assert(!/来源：|许可：|数据接口：|wiktionary\.org|dictionaryapi\.dev|CC BY-SA/i.test(fallbackResult), 'Fallback result must also hide source, license and API metadata');
  assert(calls.some(c=>c.url === 'https://en.wiktionary.org/api/rest_v1/page/definition/neuroscientific'), 'HTTP 404 from dictionaryapi.dev should trigger the official Wiktionary definition endpoint');

  // A query whose API response carries a different headword must never display that other word's definitions.
  wrongFreeHeadword = true;
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'mediation'}}, reader:{_window:parentWindow}, doc,
  });
  const wrongPopup = popupHost.children[0];
  const wrongResult = await clickPopup(wrongPopup, 'free');
  assert(wrongResult.includes('词头校验失败') && wrongResult.includes('mediation') && wrongResult.includes('mindfulness'), 'Mismatched API headwords must be rejected with both requested and returned words');
  assert(!wrongResult.includes('Awareness; inclination'), 'Mismatched mindfulness definitions must not be displayed for mediation');
  wrongFreeHeadword = false;

  // A slower previous query must not overwrite the result of a more recent selection in the same Reader.
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'mindfulness'}}, reader:{_window:parentWindow}, doc,
  });
  const oldPopup = popupHost.children[0];
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'mediation'}}, reader:{_window:parentWindow}, doc,
  });
  const newPopup = popupHost.children[0];
  const oldButton = oldPopup.querySelectorAll('button[data-zlai-action]').find(b=>b.getAttribute('data-zlai-action')==='free');
  oldButton.listeners.click({preventDefault(){},stopPropagation(){}});
  const newResult = await clickPopup(newPopup, 'free');
  for (let i=0;i<100 && oldButton.disabled;i++) await new Promise(resolve=>setTimeout(resolve,5));
  const oldStatus = allNodes(oldPopup).find(n=>n.className==='zlai-status').textContent;
  assert(newResult.includes('词头：mediation') && newResult.includes('resolve a dispute'), 'Newest selection should render its own dictionary entry');
  assert(oldStatus.includes('查询已被更新的选词操作取代'), 'Late responses from an older query should be discarded');
  assert(!launchedURLs.length);

  // The standalone window is reused; explicitly select the MW fixture headword
  // before checking the official-entry link destination.
  readerHandlers.get('renderTextSelectionPopup')({
    params:{annotation:{text:'word'}}, reader:{_window:parentWindow}, doc,
  });
  const mw = await click('mw');
  assert(mw.includes('a unit of language') && mw.includes('同义词'), 'MW should combine independently returned dictionary and thesaurus data');
  assert(!mw.startsWith('Merriam-Webster:'), 'Redundant pre-Collegiate Dictionary header should be removed');
  assert(mw.includes('【Collegiate Dictionary】'), 'Merriam-Webster result should begin with the product section heading');
  const mwLogo = allNodes(popupHost.children[0]).find(n => n.tagName === 'img');
  assert(mwLogo, 'Merriam-Webster result should retain the official logo required by API brand guidelines');
  assert.strictEqual(mwLogo.alt, '', 'Logo must not expose the wrapped Merriam-Webster alt text');
  assert.strictEqual(typeof mwLogo.onerror, 'function', 'Failed logo image should be hidden');
  mwLogo.onerror();
  assert.strictEqual(mwLogo.style.display, 'none', 'Failed logo must disappear without leaving a broken-image text line');
  assert(mw.includes('lexeme') && mw.includes('wording') && mw.includes('articulation'), 'MW thesaurus parser should read per-sense syn_list, sim_list and aggregated meta synonyms');
  assert(mw.includes('详细释义与例句') && mw.includes('例句：his mindfulness was clear.'), 'MW dictionary parser should render detailed senses and verbal illustrations without raw {it} tokens');
  assert(!mw.includes('{it}') && !mw.includes('{/it}') && !mw.includes('vis his'), 'MW output must not leak formatting tags or structural vis tokens');
  assert(mw.includes('补充例句（API suppl.examples）') && mw.includes('the word appeared in the report'), 'MW parser should include supplemental examples from the documented API field');
  assert(mw.includes('出版物引文与出处（API quotes）') && mw.includes('Jane Writer') && mw.includes('Language Quarterly') && mw.includes('2021'), 'MW parser should include cited quotations and attribution fields');
  assert(mw.includes('API 不提供官网的 “Recent Examples on the Web” 栏目'), 'Popup should disclose that Recent Examples on the Web is not part of the documented API response');
  const webLink = allNodes(popupHost.children[0]).find(n => n.attributes && n.attributes['data-zlai-mw-web-link'] === 'true');
  assert(webLink && webLink.listeners.click, 'MW popup should provide a link to the full official entry for website-only recent examples');
  webLink.listeners.click({preventDefault(){},stopPropagation(){}});
  assert(launchedURLs.includes('https://www.merriam-webster.com/dictionary/word'), 'MW recent examples link should open the official entry page only on user click');
  const dictKeyCheck = await context.Zotero.LocalAIDictionary.testMWKey('dictionary');
  assert(dictKeyCheck.includes('验证成功'), 'Dictionary Key test endpoint should validate a live key');
  assert(calls.some(c => c.url.includes('/references/collegiate/json/complex?key=')), 'Dictionary Key test must use a known Collegiate headword');
  prefs['extensions.zotero.localAIDictionary.mwDictionaryKey'] = 'bad-key-to-redact';
  let badKeyError = '';
  try { await context.Zotero.LocalAIDictionary.testMWKey('dictionary'); } catch (error) { badKeyError = error.message; }
  assert(badKeyError.includes('HTTP 403') && badKeyError.includes('无效') || badKeyError.includes('HTTP 403') && badKeyError.includes('产品类型'), 'Invalid product key should expose the HTTP status and diagnostic hint');
  assert(!badKeyError.includes('bad-key-to-redact'), 'API Key must not leak in displayed error details');
  prefs['extensions.zotero.localAIDictionary.mwDictionaryKey'] = 'test-dictionary-key';
  assert(calls.some(c=>c.url.includes('/references/collegiate/json/')));
  assert(calls.some(c=>c.url.includes('/references/thesaurus/json/')));

  const translated = await click('translate');
  assert(translated.includes('这是译文。'), 'PLaMo translation response should be rendered');
  const translationCall = calls.find(c => c.url === 'http://127.0.0.1:8090/v1/completions');
  assert(translationCall && translationCall.options.timeout === 180000,
    'Local PLaMo inference must receive a 180-second request timeout');

  const summary = await click('summarize');
  assert(summary.includes('这是摘要。'), 'Chat summary response should be rendered');
  const summaryCall = calls.find(c => c.url === 'http://127.0.0.1:8091/v1/chat/completions');
  assert(summaryCall && summaryCall.options.timeout === 300000,
    'Local summary inference must receive a 300-second request timeout');

  forceSummaryTimeout = true;
  const timeoutResult = await click('summarize');
  forceSummaryTimeout = false;
  assert(timeoutResult.includes('请求超时（300 秒）'), 'Summary timeout should report the configured 300-second limit');
  assert(timeoutResult.includes('模型可能仍在加载或生成'), 'Summary timeout should explain slow local inference instead of blaming network connectivity');
  assert(!timeoutResult.includes('网络请求失败'), 'Local inference timeout must not be mislabeled as a generic network failure');

  await context.LocalAIDictionary.shutdown();
  assert.strictEqual(popupWindow.closed, true, 'Service test shutdown should close the standalone window');
  console.log('Service smoke test passed: Youdao no-key, zotero-pdf-translate-compatible Wiktionary API, official Wiktionary definition fallback for missing API entries, hidden source/license metadata, headword mismatch guard, stale async lookup suppression, Merriam-Webster supplemental examples, attributed quotations, Recent Examples website link, and local models.');
})().catch(error=>{console.error(error);process.exit(1);});
