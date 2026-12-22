import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';

const chargeRatesPath = new URL('../public/engine/charge-rates.js', import.meta.url);
const tdCorePath = new URL('../public/engine/td-core.js', import.meta.url);
const dataPath = new URL('../server/data/td-data.json.gz', import.meta.url);

function createMockElement(tag = 'div') {
  return {
    tagName: String(tag).toUpperCase(),
    className: '',
    style: {},
    children: [],
    dataset: {},
    attributes: {},
    textContent: '',
    innerHTML: '',
    value: '',
    checked: false,
    disabled: false,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild(child) { this.children.push(child); return child; },
    append(...kids) { this.children.push(...kids); },
    removeChild() {},
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    getContext() { return null; },
  };
}

export function loadTdEngine({ withData = true } = {}) {
  const chargeRatesSource = fs.readFileSync(chargeRatesPath, 'utf8');
  const tdSource = fs.readFileSync(tdCorePath, 'utf8');
  const tdData = withData
    ? JSON.parse(zlib.gunzipSync(fs.readFileSync(dataPath)).toString('utf8'))
    : null;

  const sandbox = {
    console, Math, Date, JSON, Array, Object, Number, String, Boolean, Set, Map,
    Float64Array, Int8Array, Uint8Array, Uint16Array, Int32Array, Uint32Array,
    ArrayBuffer, DataView, TextEncoder, TextDecoder, URL, Intl, atob, btoa,
    Error, TypeError, RangeError, RegExp, Promise, setTimeout, clearTimeout,
    parseFloat, parseInt, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-test' },
    location: { hash: '', href: 'http://localhost/', search: '', pathname: '/' },
    history: { replaceState() {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
    requestAnimationFrame: (cb) => setTimeout(cb, 0),
    cancelAnimationFrame: clearTimeout,
    fetch: async () => { throw new Error('Network disabled in offline test'); },
    document: {
      readyState: 'complete',
      body: createMockElement('body'),
      head: createMockElement('head'),
      documentElement: createMockElement('html'),
      createElement: (tag) => createMockElement(tag),
      createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
      createDocumentFragment: () => createMockElement('fragment'),
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener() {},
      removeEventListener() {},
    },
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  if (tdData) sandbox.TD_DATA = tdData;

  vm.createContext(sandbox);
  vm.runInContext(chargeRatesSource, sandbox, { filename: 'public/engine/charge-rates.js' });
  vm.runInContext(tdSource, sandbox, { filename: 'public/engine/td-core.js' });

  if (tdData) sandbox.TD.data.S = tdData;
  return {
    TD: sandbox.TD,
    TD_CHARGE_RATES: sandbox.TD_CHARGE_RATES,
    tdData,
    tdSource,
  };
}

export function sliceSeries(s, len) {
  return {
    id: s.id,
    t: s.t.subarray(0, len),
    o: s.o.subarray(0, len),
    h: s.h.subarray(0, len),
    l: s.l.subarray(0, len),
    c: s.c.subarray(0, len),
    v: s.v.subarray(0, len),
    n: len,
  };
}
