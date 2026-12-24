// ===== 10-util.js =====
// TradeDesk - utilities: DOM helper, formatting, storage, CSV/XLSX, downloads.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = (TD.util = {});

  // ---------- DOM -----------------------------------------------------------
  U.h = function (tag, attrs, ...children) {
    const e = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') e.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
        else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
        else if (k === 'html') e.innerHTML = v;
        else if (k === 'dataset') Object.assign(e.dataset, v);
        else e.setAttribute(k, v === true ? '' : v);
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      e.appendChild((c && typeof c === 'object' && typeof c.nodeType === 'number') ? c : document.createTextNode(String(c)));
    }
    return e;
  };
  U.clear = (e) => { while (e.firstChild) e.removeChild(e.firstChild); return e; };
  U.$ = (sel, root) => (root || document).querySelector(sel);
  U.$$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  U.esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  U.debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  U.uid = () => Math.random().toString(36).slice(2, 9);
  U.clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  U.copy = (o) => JSON.parse(JSON.stringify(o));

  // ---------- numbers (Indian conventions) ----------------------------------
  const nf2 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
  const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
  U.num = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : Number(v).toLocaleString('en-IN', { maximumFractionDigits: d === undefined ? 2 : d, minimumFractionDigits: 0 }));
  U.px = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
  U.int = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : nf0.format(v));
  // ₹ in lakh / crore (1 lakh = 1e5, 1 crore = 1e7; 1e12 = 1 lakh crore)
  U.inr = function (v, sym) {
    if (v === null || v === undefined || !isFinite(v)) return '–';
    const a = Math.abs(v), s = sym === false ? '' : '₹';
    if (a >= 1e12) return s + (v / 1e12).toFixed(2) + ' L cr';
    if (a >= 1e7) return s + (v / 1e7).toFixed(2) + ' cr';
    if (a >= 1e5) return s + (v / 1e5).toFixed(2) + ' L';
    return s + nf2.format(v);
  };
  U.pct = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : (v > 0 ? '+' : '') + Number(v).toFixed(d === undefined ? 2 : d) + '%');
  U.ratio = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : Number(v).toFixed(2));
  U.sgn = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : 'flat');
  U.cls = (v) => 'val ' + U.sgn(v);
  U.vol = (v) => (v === null || v === undefined || !isFinite(v) ? '–' : v >= 1e7 ? (v / 1e7).toFixed(2) + ' cr' : v >= 1e5 ? (v / 1e5).toFixed(2) + ' L' : nf0.format(v));

  // ---------- dates ----------------------------------------------------------
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  U.dayMs = (d) => d * 86400000;                       // calendar day index (UTC) -> ms
  U.dstr = (d) => { const x = new Date(d * 86400000); return x.getUTCFullYear() + '-' + String(x.getUTCMonth() + 1).padStart(2, '0') + '-' + String(x.getUTCDate()).padStart(2, '0'); };
  U.dmy = function (d) {                               // day index or Date or ms -> "18 Dec 2026"
    const x = typeof d === 'number' && d < 100000 ? new Date(d * 86400000) : new Date(d);
    return x.getUTCDate() + ' ' + MONTHS[x.getUTCMonth()] + ' ' + x.getUTCFullYear();
  };
  U.ist = function (ms, withDay) {                     // epoch ms -> IST string
    try {
      const p = { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false };
      if (withDay) { p.day = '2-digit'; p.month = 'short'; }
      return new Intl.DateTimeFormat('en-IN', p).format(new Date(ms)).replace(',', '');
    } catch (e) { return new Date(ms).toUTCString(); }
  };
  U.dateOf = (ms) => Math.floor(ms / 86400000);

  // ---------- persistent state ------------------------------------------------
  U.store = {
    get(k, dflt) { try { const v = localStorage.getItem('td:' + k); return v === null ? dflt : JSON.parse(v); } catch (e) { return dflt; } },
    set(k, v) { try { localStorage.setItem('td:' + k, JSON.stringify(v)); return true; } catch (e) { U.toast('Could not save: browser storage is full or blocked'); return false; } },
    del(k) { try { localStorage.removeItem('td:' + k); } catch (e) { /* ignore */ } }
  };

  // ---------- notifications -----------------------------------------------------
  U.toast = function (msg, kind) {
    let box = U.$('#toasts');
    if (!box) { box = U.h('div', { id: 'toasts' }); document.body.appendChild(box); }
    const t = U.h('div', { class: 'toast ' + (kind || '') }, msg);
    box.appendChild(t);
    setTimeout(() => t.classList.add('show'), 10);
    setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 4200);
  };

  // ---------- downloads ------------------------------------------------------------
  U.download = function (name, data, mime) {
    const blob = data instanceof Blob ? data : new Blob([data], { type: mime || 'text/plain;charset=utf-8' });
    const a = U.h('a', { href: URL.createObjectURL(blob), download: name });
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };

  // ---------- CSV --------------------------------------------------------------------------
  U.csvParse = function (text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((c) => c.trim() !== '')) rows.push(row); row = []; }
      else cur += ch;
    }
    row.push(cur); if (row.some((c) => c.trim() !== '')) rows.push(row);
    return rows;
  };
  U.csvStringify = function (rows) {
    return rows.map((r) => r.map((c) => { const s = c === null || c === undefined ? '' : String(c); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n');
  };
  U.csv = function (name, rows) { U.download(name, '\ufeff' + U.csvStringify(rows), 'text/csv;charset=utf-8'); };
  U.json = function (name, data) { U.download(name.endsWith('.json') ? name : name + '.json', JSON.stringify(data, null, 2), 'application/json;charset=utf-8'); };
  U.canvasPng = function (canvas, name) {
    if (!canvas || typeof canvas.toBlob !== 'function') return;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name.endsWith('.png') ? name : name + '.png';
      document.body.appendChild(a); a.click();
      setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 150);
    }, 'image/png');
  };

  // ---------- XLSX (minimal writer/reader, no external library) -------------------------------
  const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC_TABLE[(c ^ u8[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  const enc = new TextEncoder();
  function zipStore(files) {                                    // [{name, data:Uint8Array}]
    const parts = [], central = []; let off = 0;
    for (const f of files) {
      const name = enc.encode(f.name), crc = crc32(f.data);
      const lh = new Uint8Array(30 + name.length), v = new DataView(lh.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(8, 0, true);
      v.setUint32(14, crc, true); v.setUint32(18, f.data.length, true); v.setUint32(22, f.data.length, true);
      v.setUint16(26, name.length, true); lh.set(name, 30);
      parts.push(lh, f.data);
      const ch = new Uint8Array(46 + name.length), c = new DataView(ch.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint32(16, crc, true); c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, off, true); ch.set(name, 46);
      central.push(ch); off += lh.length + f.data.length;
    }
    const cen = central.reduce((a, b) => a + b.length, 0), end = new Uint8Array(22), e = new DataView(end.buffer);
    e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
    e.setUint32(12, cen, true); e.setUint32(16, off, true);
    return new Blob([...parts, ...central, end], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }
  const colName = (i) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  const xesc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
  U.xlsx = function (name, sheets) {                           // sheets: [{name, rows:[[...]]}]
    const files = [
      { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>') },
      { name: '_rels/.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>') },
      { name: 'xl/workbook.xml', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' + sheets.slice(0, 3).map((s, i) => '<sheet name="' + xesc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') + '</sheets></workbook>') },
      { name: 'xl/_rels/workbook.xml.rels', data: enc.encode('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + sheets.slice(0, 3).map((s, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') + '</Relationships>') }
    ];
    sheets.slice(0, 3).forEach((s, i) => {
      let xml = '<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
      s.rows.forEach((r, ri) => {
        xml += '<row r="' + (ri + 1) + '">';
        r.forEach((c, ci) => {
          const ref = colName(ci) + (ri + 1);
          if (typeof c === 'number' && isFinite(c)) xml += '<c r="' + ref + '"><v>' + c + '</v></c>';
          else xml += '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xesc(c) + '</t></is></c>';
        });
        xml += '</row>';
      });
      files.push({ name: 'xl/worksheets/sheet' + (i + 1) + '.xml', data: enc.encode(xml + '</sheetData></worksheet>') });
    });
    U.download(name, zipStore(files));
  };
  // reader: needs DecompressionStream('deflate-raw') (all modern browsers)
  U.xlsxRead = async function (arrayBuffer) {
    const u8 = new Uint8Array(arrayBuffer), dv = new DataView(u8);
    let eocd = -1;
    for (let i = u8.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Not a valid .xlsx file');
    const n = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
    const files = {};
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), lo = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen));
      const ln = dv.getUint16(lo + 26, true), le = dv.getUint16(lo + 28, true), start = lo + 30 + ln + le;
      const raw = u8.subarray(start, start + csize);
      if (method === 0) files[name] = raw;
      else if (typeof DecompressionStream !== 'undefined') {
        const ds = new DecompressionStream('deflate-raw');
        const w = ds.writable.getWriter(); w.write(raw); w.close();
        files[name] = new Uint8Array(await new Response(ds.readable).arrayBuffer());
      }
      p += 46 + nlen + elen + clen;
    }
    const dec = new TextDecoder();
    const unx = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const shared = [];
    if (files['xl/sharedStrings.xml']) {
      const sx = dec.decode(files['xl/sharedStrings.xml']);
      for (const m of sx.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(unx([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')));
    }
    const sheetName = Object.keys(files).find((k) => /^xl\/worksheets\/sheet1\.xml$/.test(k));
    if (!sheetName) throw new Error('Worksheet not found');
    const sx = dec.decode(files[sheetName]), rows = [];
    for (const r of sx.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)) {
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1], body = c[2] || '';
        const ref = /r="([A-Z]+)\d+"/.exec(attrs), t = /t="(\w+)"/.exec(attrs);
        const ci = [...ref[1]].reduce((a, ch) => a * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
        let v = '';
        if (t && t[1] === 's') { const m = /<v>([\s\S]*?)<\/v>/.exec(body); v = m ? shared[+m[1]] : ''; }
        else if (t && t[1] === 'inlineStr') v = unx([...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
        else { const m = /<v>([\s\S]*?)<\/v>/.exec(body); v = m ? (isNaN(+m[1]) ? unx(m[1]) : +m[1]) : ''; }
        row[ci] = v;
      }
      for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
      rows.push(row);
    }
    return rows;
  };
})();


// ===== 20-data.js =====
// TradeDesk - data layer: snapshot decode, series per timeframe, quotes, search, imports.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util;
  const D = (TD.data = {});
  D.S = null;            // decoded snapshot
  D.cache = new Map();   // series cache  id|tf -> bars
  D.user = {};           // user-imported price series: {SYM: {t:[ms],o,h,l,c,v,src}}

  D.TF = [['15m', '15 min'], ['60m', '1 hour'], ['1D', 'Daily'], ['1W', 'Weekly']];
  D.TFKEY = { '15m': '15m', '60m': '60m', '1D': '1d', '1W': '1d' };

  D.liveQuotes = {};
  D.liveMeta = { source: 'eod', updatedAt: null, asof: null, count: 0 };
  D.setData = function (dataObj) {
    D.S = dataObj;
    D.cache.clear();
    D.validateDates();
  };
  D.validateDates = function () {
    const S = D.S;
    if (!S || !S.meta || !S.meta.asof || !S.px || !S.px['1d']) return { ok: true, checked: 0, failures: [] };
    const asofMs = Date.parse(S.meta.asof + 'T00:00:00Z');
    if (!Number.isFinite(asofMs)) return { ok: true, checked: 0, failures: [] };
    const failures = [];
    let checked = 0;
    const ids = Object.keys(S.s || {});
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k];
      const info = S.s[id];
      if (!info) continue;
      const r = D.raw(id, '1D');
      if (!r || !r.n) continue;
      checked++;
      const lastDate = new Date(r.t[r.n - 1]).toISOString().slice(0, 10);
      const diffDays = (asofMs - Date.parse(lastDate + 'T00:00:00Z')) / 86400000;
      if (Math.abs(diffDays) > 3) {
        failures.push(id + ' (' + lastDate + ', diff ' + Math.round(diffDays) + 'd)');
      }
    }
    if (failures.length > 0) {
      throw new Error('Dataset date alignment check failed (asof ' + S.meta.asof + '): ' + failures.slice(0, 20).join(', ') + (failures.length > 20 ? ' (+' + (failures.length - 20) + ' more)' : ''));
    }
    return { ok: true, checked, failures: [] };
  };
  D._pxArr = function (blk, id) {
    if (!blk || !blk.x) return null;
    if (blk.x[id]) return blk.x[id];
    const info = D.S && D.S.s && D.S.s[id];
    if (info && info.y && blk.x[info.y]) return blk.x[info.y];
    return null;
  };
  D._mergeTickIntoSeries = function (id, lv) {
    if (!D.S || !D.S.px || !D.S.px['1d']) return;
    if (!D._pxArr(D.S.px['1d'], id) && !D.user[id]) return;
    const key1D = id + '|1D';
    const base = D.cache.has(key1D) ? D.cache.get(key1D) : (D.user[id] || D.raw(id, '1D'));
    if (!base || !base.n) return;
    const tickMs = Number(lv.t) || Date.now();
    // Compute IST date midnight in UTC ms to match daily bar timestamps
    const istDayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(tickMs));
    const tickDayMs = Date.parse(istDayStr + 'T00:00:00Z');
    const tickDay = Math.floor(tickDayMs / 86400000);
    const lastIdx = base.n - 1;
    const lastDay = Math.floor(base.t[lastIdx] / 86400000);
    const c = lv.c;
    const o = lv.o !== null ? lv.o : c;
    const h = lv.h !== null ? Math.max(lv.h, c, o) : Math.max(c, o);
    const l = lv.l !== null ? Math.min(lv.l, c, o) : Math.min(c, o);
    const v = lv.v !== null ? lv.v : 0;

    if (tickDay > lastDay) {
      const n = base.n + 1;
      const nt = new Float64Array(n), no = new Float64Array(n), nh = new Float64Array(n), nl = new Float64Array(n), nc = new Float64Array(n), nv = new Float64Array(n);
      nt.set(base.t); no.set(base.o); nh.set(base.h); nl.set(base.l); nc.set(base.c); nv.set(base.v);
      nt[n - 1] = tickDayMs;
      no[n - 1] = o;
      nh[n - 1] = h;
      nl[n - 1] = l;
      nc[n - 1] = c;
      nv[n - 1] = v;
      D.cache.set(key1D, { t: nt, o: no, h: nh, l: nl, c: nc, v: nv, n, _live: true });
      D.cache.delete(id + '|1W');
    } else if (tickDay === lastDay) {
      const nt = base._live ? base.t : new Float64Array(base.t);
      const no = base._live ? base.o : new Float64Array(base.o);
      const nh = base._live ? base.h : new Float64Array(base.h);
      const nl = base._live ? base.l : new Float64Array(base.l);
      const nc = base._live ? base.c : new Float64Array(base.c);
      const nv = base._live ? base.v : new Float64Array(base.v);
      if (lv.o !== null) no[lastIdx] = o;
      nh[lastIdx] = Math.max(nh[lastIdx], h);
      nl[lastIdx] = Math.min(nl[lastIdx], l);
      nc[lastIdx] = c;
      if (lv.v !== null && lv.v > 0) nv[lastIdx] = lv.v;
      D.cache.set(key1D, { t: nt, o: no, h: nh, l: nl, c: nc, v: nv, n: base.n, _live: true });
      D.cache.delete(id + '|1W');
    }
  };
  D._dailyGapFetched = new Map();
  D.mergeDailyBars = function (id, bars) {
    if (!id || !Array.isArray(bars) || !bars.length) return 0;
    const key1D = id + '|1D';
    const base = D.cache.has(key1D) ? D.cache.get(key1D) : (D.user[id] || D.raw(id, '1D'));
    if (!base || !base.n) return 0;
    const byDay = new Map();
    for (let i = 0; i < base.n; i++) {
      const day = Math.floor(base.t[i] / 86400000);
      byDay.set(day, { t: base.t[i], o: base.o[i], h: base.h[i], l: base.l[i], c: base.c[i], v: base.v[i] });
    }
    let added = 0;
    let updated = 0;
    const lastBaseDay = Math.floor(base.t[base.n - 1] / 86400000);
    for (const b of bars) {
      if (!b || !isFinite(b.t) || !isFinite(b.c) || b.c <= 0 || !isFinite(b.o) || !isFinite(b.h) || !isFinite(b.l)) continue;
      const day = Math.floor(b.t / 86400000);
      if (day < lastBaseDay) continue; // only refresh/fill tail from last snapshot bar forward
      const rec = {
        t: day * 86400000,
        o: Number(b.o),
        h: Math.max(Number(b.h), Number(b.o), Number(b.c)),
        l: Math.min(Number(b.l), Number(b.o), Number(b.c)),
        c: Number(b.c),
        v: Number(b.v) || 0
      };
      if (!byDay.has(day)) { byDay.set(day, rec); added++; }
      else { byDay.set(day, rec); updated++; }
    }
    if (!added && !updated) return 0;
    const sorted = Array.from(byDay.entries()).sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    const n = sorted.length;
    const nt = new Float64Array(n), no = new Float64Array(n), nh = new Float64Array(n), nl = new Float64Array(n), nc = new Float64Array(n), nv = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      nt[i] = sorted[i].t; no[i] = sorted[i].o; nh[i] = sorted[i].h; nl[i] = sorted[i].l; nc[i] = sorted[i].c; nv[i] = sorted[i].v;
    }
    D.cache.set(key1D, { id, t: nt, o: no, h: nh, l: nl, c: nc, v: nv, n, _live: true });
    D.cache.delete(id + '|1W');
    return added;
  };
  D.applyLiveQuotes = function (ticks, source, updatedAt, asofDate) {
    if (!ticks || typeof ticks !== 'object') return 0;
    let applied = 0;
    let latestMs = 0;
    for (const rawSym of Object.keys(ticks)) {
      const sym = rawSym.toUpperCase();
      const tk = ticks[rawSym];
      if (!tk) continue;
      const ltp = Number(tk.ltp ?? tk.price ?? tk.c);
      if (!isFinite(ltp) || ltp <= 0) continue;
      const prev = Number(tk.prev ?? tk.previousClose);
      const chg = isFinite(Number(tk.chg ?? tk.change)) ? Number(tk.chg ?? tk.change) : (isFinite(prev) && prev > 0 ? ltp - prev : null);
      const pct = isFinite(Number(tk.pct ?? tk.changePct)) ? Number(tk.pct ?? tk.changePct) : (isFinite(prev) && prev > 0 ? ((ltp - prev) / prev) * 100 : null);
      const o = isFinite(Number(tk.o ?? tk.open)) ? Number(tk.o ?? tk.open) : null;
      const h = isFinite(Number(tk.h ?? tk.high)) ? Number(tk.h ?? tk.high) : null;
      const l = isFinite(Number(tk.l ?? tk.low)) ? Number(tk.l ?? tk.low) : null;
      const v = isFinite(Number(tk.v ?? tk.volume)) ? Number(tk.v ?? tk.volume) : null;
      const t = Number(tk.t) || Date.now();
      if (t > latestMs) latestMs = t;
      const entry = {
        c: ltp,
        prev: isFinite(prev) && prev > 0 ? prev : null,
        chg,
        pct,
        o,
        h,
        l,
        v,
        t,
        source: source || 'live'
      };
      D.liveQuotes[sym] = entry;
      try { D._mergeTickIntoSeries(sym, entry); } catch (e) {}
      applied++;
    }
    if (applied > 0) {
      const derivedAsof = asofDate || (latestMs ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(latestMs)) : (D.S && D.S.meta && D.S.meta.asof));
      D.liveMeta = { source: source || 'live', updatedAt: updatedAt || new Date().toISOString(), asof: derivedAsof, count: Object.keys(D.liveQuotes).length };
      if (TD.app) { TD.app._stats = null; }
      if (TD.app && TD.app.setStatus) { try { TD.app.setStatus(); } catch (e) {} }
    }
    return applied;
  };
  D.clearLiveQuotes = function () {
    D.liveQuotes = {};
    D.liveMeta = { source: 'eod', updatedAt: null, asof: null, count: 0 };
    D.cache.clear();
    if (TD.app) { TD.app._stats = null; }
    if (TD.app && TD.app.setStatus) { try { TD.app.setStatus(); } catch (e) {} }
  };
  D.load = function () {
    if (D.S) return;
    const node = document.getElementById('td-data');
    if (!node) return;
    const b64 = node.textContent.replace(/\s+/g, '');
    const bin = atob(b64), u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    const json = new TextDecoder().decode(fflate.gunzipSync(u8));
    D.S = JSON.parse(json);
    D.validateDates();
  };

  // packed symbol -> compact arrays (null bars dropped). First valid bar is absolute, later bars are
  // integer deltas vs the previous close (scale 100 = paise, 10000 for sub-₹5 stocks).
  D.decode = function (arr) {
    const scale = arr[0], dO = arr[1], dH = arr[2], dL = arr[3], dC = arr[4], V = arr[5];
    const n = dC.length, o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);
    let m = 0, prev = null;
    for (let i = 0; i < n; i++) {
      const dc = dC[i];
      if (dc === null || dO[i] === null) continue;
      const base = prev === null ? 0 : prev;
      o[m] = (base + dO[i] / scale); h[m] = (base + dH[i] / scale); l[m] = (base + dL[i] / scale);
      const close = base + dc / scale;
      c[m] = close; v[m] = V[i] === null || V[i] === undefined ? 0 : V[i];
      prev = close; m++;
    }
    return { o: o.subarray(0, m), h: h.subarray(0, m), l: l.subarray(0, m), c: c.subarray(0, m), v: v.subarray(0, m), n: m };
  };

  D.raw = function (id, tf) {
    const S = D.S;
    if (!S) return null;
    const key = D.TFKEY[tf];
    const blk = S.px[key];
    const arr = D._pxArr(blk, id);
    if (!arr) return null;
    const dec = D.decode(arr);
    const T = (arr.length > 6 && Array.isArray(arr[6]))
      ? arr[6]
      : (arr[4].length === blk.t.length ? blk.t : (blk.tEq || blk.t));
    const t = new Float64Array(dec.n);
    let m = 0;
    for (let i = 0; i < T.length && m < dec.n; i++) {
      if (arr[4][i] === null || arr[1][i] === null) continue;
      t[m++] = key === '1d' ? T[i] * 86400000 : T[i] * 1000;
    }
    dec.t = t.subarray(0, m);
    dec.id = id;
    return dec;
  };

  // weekly bars from daily (weeks start Monday)
  D.toWeekly = function (d) {
    const n = d.n, o = [], h = [], l = [], c = [], v = [], t = [];
    let wk = -1;
    for (let i = 0; i < n; i++) {
      const day = Math.floor(d.t[i] / 86400000), w = Math.floor((day + 3) / 7);
      if (w !== wk) { wk = w; o.push(d.o[i]); h.push(d.h[i]); l.push(d.l[i]); c.push(d.c[i]); v.push(d.v[i]); t.push(d.t[i]); }
      else { const k = o.length - 1; h[k] = Math.max(h[k], d.h[i]); l[k] = Math.min(l[k], d.l[i]); c[k] = d.c[i]; v[k] += d.v[i]; }
    }
    return { id: d.id || '', t: Float64Array.from(t), o: Float64Array.from(o), h: Float64Array.from(h), l: Float64Array.from(l), c: Float64Array.from(c), v: Float64Array.from(v), n: o.length };
  };

  D.series = function (id, tf) {
    tf = tf || '1D';
    const key = id + '|' + tf;
    if (D.cache.has(key)) return D.cache.get(key);
    let s = null;
    if (D.user[id] && tf === '1D') s = D.user[id];
    if (!s) {
      const r = D.raw(id, tf);
      if (!r) {
        if (tf === '15m' || tf === '60m') { D.cache.set(key, null); return null; }
        return null;
      }
      s = tf === '1W' ? D.toWeekly(r) : r;
    } else if (tf === '1W') s = D.toWeekly(s);
    if (s && s.n > 0) { s.id = id; D.cache.set(key, s); }
    return s && s.n > 0 ? s : null;
  };

  D.hasTF = function (id, tf) {
    if (tf === '1D' || tf === '1W') return !!(D.user[id] || D._pxArr(D.S.px['1d'], id));
    return !!D._pxArr(D.S.px[D.TFKEY[tf]], id);
  };

  D.info = (id) => D.S.s[id] || null;
  D.name = (id) => (D.S.s[id] ? D.S.s[id].n : id);
  D.isStock = (id) => !!(D.S.s[id] && D.S.s[id].k === 'eq');
  D.stocks = () => Object.keys(D.S.s).filter((k) => D.S.s[k].k === 'eq');
  D.markets = (grp) => Object.keys(D.S.s).filter((k) => { const s = D.S.s[k]; return s.k !== 'eq' && (!grp || s.k === grp); });
  D.asof = () => ((D.liveMeta && D.liveMeta.asof) ? D.liveMeta.asof : (D.S && D.S.meta && D.S.meta.asof ? D.S.meta.asof : '–'));

  // last daily bar + change
  D.quote = function (id) {
    const s = D.series(id, '1D');
    const lv = D.liveQuotes && D.liveQuotes[id];
    if (!s && !lv) return null;
    if (!s && lv) {
      const p = lv.prev || lv.c;
      const chg = lv.chg !== null ? lv.chg : lv.c - p;
      const pct = lv.pct !== null ? lv.pct : (p ? (chg / p) * 100 : 0);
      return { c: lv.c, prev: p, chg, pct, o: lv.o ?? lv.c, h: lv.h ?? lv.c, l: lv.l ?? lv.c, v: lv.v ?? 0, t: lv.t, bars: 1, live: true, source: lv.source };
    }
    const n = s.n;
    const baseC = s.c[n - 1];
    const basePrev = n > 1 ? s.c[n - 2] : baseC;
    if (lv) {
      const p = lv.prev || basePrev;
      const chg = lv.chg !== null ? lv.chg : (lv.c - p);
      const pct = lv.pct !== null ? lv.pct : (p ? (chg / p) * 100 : 0);
      return { c: lv.c, prev: p, chg, pct, o: lv.o ?? s.o[n - 1], h: Math.max(s.h[n - 1], lv.h ?? lv.c, lv.c), l: Math.min(s.l[n - 1], lv.l ?? lv.c, lv.c), v: lv.v !== null ? lv.v : s.v[n - 1], t: lv.t || s.t[n - 1], bars: n, live: true, source: lv.source };
    }
    return { c: baseC, prev: basePrev, chg: baseC - basePrev, pct: basePrev ? ((baseC - basePrev) / basePrev) * 100 : 0, o: s.o[n - 1], h: s.h[n - 1], l: s.l[n - 1], v: s.v[n - 1], t: s.t[n - 1], bars: n, live: false };
  };

  D.search = function (q, limit) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return [];
    const out = [];
    for (const id of Object.keys(D.S.s)) {
      const s = D.S.s[id];
      const nm = s.n.toLowerCase();
      let score = -1;
      if (id.toLowerCase() === q) score = 0;
      else if (id.toLowerCase().startsWith(q)) score = 1;
      else if (nm.startsWith(q)) score = 2;
      else if (nm.includes(q)) score = 3;
      else if (id.toLowerCase().includes(q)) score = 4;
      if (score >= 0) out.push({ id, s, score });
    }
    out.sort((a, b) => a.score - b.score || a.s.n.localeCompare(b.s.n));
    return out.slice(0, limit || 12);
  };

  D.prevBar = function (s, i) { return i > 0 ? i - 1 : 0; };
  D.barDate = (s, i) => (s.t[i] > 1e11 ? U.ist(s.t[i], true) : U.dmy(Math.floor(s.t[i] / 86400000)));

  // ---- CSV import of prices -------------------------------------------------------------
  // accepts header row with Date/Time, Open, High, Low, Close, Volume (any order, case-insensitive)
  D.importPrices = function (id, text) {
    const rows = U.csvParse(text);
    if (rows.length < 2) throw new Error('No rows found');
    const head = rows[0].map((x) => x.trim().toLowerCase().replace(/[^a-z]/g, ''));
    const col = (names) => { for (const nm of names) { const i = head.indexOf(nm); if (i >= 0) return i; } return -1; };
    const ci = { d: col(['date', 'datetime', 'time', 'timestamp']), o: col(['open']), h: col(['high']), l: col(['low']), c: col(['close', 'last', 'ltp']), v: col(['volume', 'vol', 'qty', 'quantity']) };
    if (ci.d < 0 || ci.c < 0) throw new Error('Need at least a Date column and a Close column');
    const t = [], o = [], h = [], l = [], c = [], v = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r];
      let ms = Date.parse(row[ci.d].replace(' ', 'T'));
      if (isNaN(ms)) { const p = row[ci.d].split(/[\/\-.]/); if (p.length === 3) ms = Date.UTC(+p[2], +p[1] - 1, +p[0]); }
      if (isNaN(ms)) continue;
      const close = parseFloat(row[ci.c]);
      if (!isFinite(close)) continue;
      const op = ci.o >= 0 ? parseFloat(row[ci.o]) : close, hi = ci.h >= 0 ? parseFloat(row[ci.h]) : close, lo = ci.l >= 0 ? parseFloat(row[ci.l]) : close;
      t.push(ms); c.push(close); o.push(isFinite(op) ? op : close); h.push(isFinite(hi) ? hi : close); l.push(isFinite(lo) ? lo : close);
      v.push(ci.v >= 0 && isFinite(parseFloat(row[ci.v])) ? parseFloat(row[ci.v]) : 0);
    }
    if (t.length < 2) throw new Error('Could not read any price rows');
    const arr = t.map((x, i) => i).sort((a, b) => t[a] - t[b]);
    const s = { t: Float64Array.from(arr.map((i) => t[i])), o: Float64Array.from(arr.map((i) => o[i])), h: Float64Array.from(arr.map((i) => h[i])), l: Float64Array.from(arr.map((i) => l[i])), c: Float64Array.from(arr.map((i) => c[i])), v: Float64Array.from(arr.map((i) => v[i])), n: arr.length, imported: true };
    if (s.n > 5000) throw new Error('Too many rows (max 5000 per symbol)');
    D.user[id] = s; D.cache.delete(id + '|1D'); D.cache.delete(id + '|1W');
    return s.n;
  };

  D.saveUser = function () {
    const out = {};
    for (const k in D.user) { const s = D.user[k]; out[k] = { t: Array.from(s.t), o: Array.from(s.o), h: Array.from(s.h), l: Array.from(s.l), c: Array.from(s.c), v: Array.from(s.v) }; }
    return U.store.set('userSeries', out);
  };
  D.loadUser = function () {
    const o = U.store.get('userSeries', {});
    for (const k in o) { const s = o[k]; D.user[k] = { t: Float64Array.from(s.t), o: Float64Array.from(s.o), h: Float64Array.from(s.h), l: Float64Array.from(s.l), c: Float64Array.from(s.c), v: Float64Array.from(s.v), n: s.t.length, imported: true }; }
    return Object.keys(D.user).length;
  };

  // ---- live ECB FX (browser fetch; CORS enabled) -------------------------------------------
  D.liveFX = async function () {
    const url = '/api/live/fx';
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error('ECB FX service returned ' + r.status);
    const j = await r.json();
    D.live = { rates: j.rates, date: j.date, base: j.base, at: new Date() };
    return D.live;
  };

  // USD/INR series from the ECB snapshot: [{t, v}]
  D.usdinrSeries = function () {
    const r = D.S.ecbSeries.rates, out = [];
    for (const d of Object.keys(r).sort()) if (r[d].INR) out.push({ t: Date.parse(d), v: r[d].INR });
    return out;
  };
})();


// ===== 30-indicators.js =====
// TradeDesk - technical indicators. Every function is causal: bar i uses bars <= i only.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = (TD.ind = {});
  const arr = (n) => new Array(n).fill(null);

  I.sma = function (a, n) {
    const out = arr(a.length); let s = 0, cnt = 0;
    for (let i = 0; i < a.length; i++) {
      s += a[i]; cnt++;
      if (cnt > n) { s -= a[i - n]; cnt = n; }
      if (i >= n - 1) out[i] = s / n;
    }
    return out;
  };
  I.ema = function (a, n) {
    const out = arr(a.length), k = 2 / (n + 1);
    let sum = 0;
    for (let i = 0; i < a.length; i++) {
      if (i < n) { sum += a[i]; if (i === n - 1) out[i] = sum / n; }
      else out[i] = a[i] * k + out[i - 1] * (1 - k);
    }
    return out;
  };
  I.wma = function (a, n) {
    const out = arr(a.length), w = n * (n + 1) / 2;
    for (let i = n - 1; i < a.length; i++) { let s = 0; for (let j = 0; j < n; j++) s += a[i - j] * (n - j); out[i] = s / w; }
    return out;
  };
  I.stdev = function (a, n) {
    const out = arr(a.length);
    for (let i = n - 1; i < a.length; i++) {
      let m = 0; for (let j = 0; j < n; j++) m += a[i - j]; m /= n;
      let v = 0; for (let j = 0; j < n; j++) v += (a[i - j] - m) ** 2;
      out[i] = Math.sqrt(v / n);
    }
    return out;
  };
  I.highest = function (a, n) { const out = arr(a.length); for (let i = n - 1; i < a.length; i++) { let m = -Infinity; for (let j = 0; j < n; j++) if (a[i - j] > m) m = a[i - j]; out[i] = m; } return out; };
  I.lowest = function (a, n) { const out = arr(a.length); for (let i = n - 1; i < a.length; i++) { let m = Infinity; for (let j = 0; j < n; j++) if (a[i - j] < m) m = a[i - j]; out[i] = m; } return out; };

  // rolling VWAP (daily/weekly) and session-anchored VWAP (intraday)
  I.vwapRoll = function (h, l, c, v, n) {
    const out = arr(c.length); let pv = 0, vv = 0;
    for (let i = 0; i < c.length; i++) {
      const tp = (h[i] + l[i] + c[i]) / 3, x = tp * v[i];
      pv += x; vv += v[i];
      if (i >= n) { const j = i - n, tpj = (h[j] + l[j] + c[j]) / 3; pv -= tpj * v[j]; vv -= v[j]; }
      out[i] = vv > 0 ? pv / vv : tp;
    }
    return out;
  };
  I.vwapSession = function (h, l, c, v, t) {
    const out = arr(c.length); let day = null, pv = 0, vv = 0;
    for (let i = 0; i < c.length; i++) {
      const d = Math.floor(t[i] / 86400000);
      if (d !== day) { day = d; pv = 0; vv = 0; }
      const tp = (h[i] + l[i] + c[i]) / 3;
      pv += tp * v[i]; vv += v[i];
      out[i] = vv > 0 ? pv / vv : tp;
    }
    return out;
  };

  I.rsi = function (c, n) {
    n = n || 14;
    const out = arr(c.length); let g = 0, l = 0;
    for (let i = 1; i < c.length; i++) {
      const d = c[i] - c[i - 1], up = d > 0 ? d : 0, dn = d < 0 ? -d : 0;
      if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    return out;
  };
  I.macd = function (c, f, s, sig) {
    f = f || 12; s = s || 26; sig = sig || 9;
    const ef = I.ema(c, f), es = I.ema(c, s), line = arr(c.length);
    for (let i = 0; i < c.length; i++) if (ef[i] !== null && es[i] !== null) line[i] = ef[i] - es[i];
    const signal = arr(c.length); let sum = 0, cnt = 0, k = 2 / (sig + 1), prev = null;
    for (let i = 0; i < c.length; i++) {
      if (line[i] === null) continue;
      if (cnt < sig) { sum += line[i]; cnt++; if (cnt === sig) { prev = sum / sig; signal[i] = prev; } }
      else { prev = line[i] * k + prev * (1 - k); signal[i] = prev; }
    }
    const hist = arr(c.length);
    for (let i = 0; i < c.length; i++) if (line[i] !== null && signal[i] !== null) hist[i] = line[i] - signal[i];
    return { line, signal, hist };
  };
  I.trueRange = function (h, l, c) {
    const out = arr(h.length); out[0] = h[0] - l[0];
    for (let i = 1; i < h.length; i++) out[i] = Math.max(h[i] - l[i], Math.abs(h[i] - c[i - 1]), Math.abs(l[i] - c[i - 1]));
    return out;
  };
  I.atr = function (h, l, c, n) {
    n = n || 14;
    const tr = I.trueRange(h, l, c), out = arr(h.length); let s = 0;
    for (let i = 0; i < h.length; i++) {
      if (i < n) { s += tr[i]; if (i === n - 1) out[i] = s / n; }
      else out[i] = (out[i - 1] * (n - 1) + tr[i]) / n;
    }
    return out;
  };
  I.adx = function (h, l, c, n) {
    n = n || 14;
    const len = h.length, pdi = arr(len), mdi = arr(len), adx = arr(len), tr = I.trueRange(h, l, c);
    let sTR = 0, sP = 0, sM = 0, dxSum = 0, dxCnt = 0, prevAdx = null;
    const pdm = arr(len), mdm = arr(len); pdm[0] = 0; mdm[0] = 0;
    for (let i = 1; i < len; i++) {
      const up = h[i] - h[i - 1], dn = l[i - 1] - l[i];
      pdm[i] = up > dn && up > 0 ? up : 0; mdm[i] = dn > up && dn > 0 ? dn : 0;
      if (i <= n) { sTR += tr[i]; sP += pdm[i]; sM += mdm[i]; if (i < n) continue; }
      else { sTR = sTR - sTR / n + tr[i]; sP = sP - sP / n + pdm[i]; sM = sM - sM / n + mdm[i]; }
      pdi[i] = 100 * sP / sTR; mdi[i] = 100 * sM / sTR;
      const dx = pdi[i] + mdi[i] === 0 ? 0 : (100 * Math.abs(pdi[i] - mdi[i])) / (pdi[i] + mdi[i]);
      if (dxCnt < n) { dxSum += dx; dxCnt++; if (dxCnt === n) { prevAdx = dxSum / n; adx[i] = prevAdx; } }
      else { prevAdx = (prevAdx * (n - 1) + dx) / n; adx[i] = prevAdx; }
    }
    return { adx, pdi, mdi };
  };
  I.supertrend = function (h, l, c, n, mult) {
    n = n || 10; mult = mult || 3;
    const len = c.length, atr = I.atr(h, l, c, n), line = arr(len), dir = arr(len);
    let fub = null, flb = null;
    for (let i = 0; i < len; i++) {
      if (atr[i] === null) continue;
      const m = (h[i] + l[i]) / 2, ub = m + mult * atr[i], lb = m - mult * atr[i];
      fub = fub === null || ub < fub || c[i - 1] > fub ? ub : fub;
      flb = flb === null || lb > flb || c[i - 1] < flb ? lb : flb;
      if (i === 0 || dir[i - 1] === null) dir[i] = 1;
      else if (dir[i - 1] === 1) dir[i] = c[i] < flb ? -1 : 1;
      else dir[i] = c[i] > fub ? 1 : -1;
      line[i] = dir[i] === 1 ? flb : fub;
    }
    return { line, dir };
  };
  I.bbands = function (c, n, k) {
    n = n || 20; k = k || 2;
    const mid = I.sma(c, n), sd = I.stdev(c, n), up = arr(c.length), lo = arr(c.length), width = arr(c.length);
    for (let i = 0; i < c.length; i++) if (mid[i] !== null) { up[i] = mid[i] + k * sd[i]; lo[i] = mid[i] - k * sd[i]; width[i] = mid[i] ? (up[i] - lo[i]) / mid[i] * 100 : null; }
    return { mid, up, lo, width };
  };
  I.obv = function (c, v) {
    const out = arr(c.length); let s = 0;
    for (let i = 0; i < c.length; i++) { if (i > 0) s += c[i] > c[i - 1] ? v[i] : c[i] < c[i - 1] ? -v[i] : 0; out[i] = s; }
    return out;
  };
  // relative volume vs the average of the previous n bars (current bar excluded)
  I.relVol = function (v, n) {
    n = n || 20; const out = arr(v.length);
    for (let i = n; i < v.length; i++) { let s = 0; for (let j = 1; j <= n; j++) s += v[i - j]; out[i] = s > 0 ? v[i] / (s / n) : null; }
    return out;
  };
  // classic floor pivots from the previous session (CPR: BC = (H+L)/2, TC = 2P - BC)
  I.floorPivots = function (ph, pl, pc) {
    const p = (ph + pl + pc) / 3, r = ph - pl;
    const bc = (ph + pl) / 2;
    const tc = 2 * p - bc;
    return { p, r1: 2 * p - pl, s1: 2 * p - ph, r2: p + r, s2: p - r, r3: ph + 2 * (p - pl), s3: pl - 2 * (ph - p), tc, bc };
  };
  I.annVol = function (c, n) {
    if (c.length < n + 1) return null;
    let s = 0, s2 = 0;
    for (let i = c.length - n; i < c.length; i++) { const r = Math.log(c[i] / c[i - 1]); s += r; s2 += r * r; }
    const m = s / n, v = Math.max(0, s2 / n - m * m);
    return Math.sqrt(v) * Math.sqrt(252) * 100;
  };
  // beta of a vs b over the last n daily returns
  I.beta = function (a, b, n) {
    n = n || 250;
    if (a.length < n + 1 || b.length < n + 1) return null;
    let ma = 0, mb = 0; const ra = [], rb = [];
    for (let i = 1; i <= n; i++) { const x = a[a.length - i] / a[a.length - i - 1] - 1, y = b[b.length - i] / b[b.length - i - 1] - 1; ra.push(x); rb.push(y); ma += x; mb += y; }
    ma /= n; mb /= n;
    let cov = 0, vb = 0, va = 0;
    for (let i = 0; i < n; i++) { cov += (ra[i] - ma) * (rb[i] - mb); vb += (rb[i] - mb) ** 2; va += (ra[i] - ma) ** 2; }
    return vb > 0 ? cov / vb : null;
  };
  I.corr = function (a, b, n) {
    n = n || 100;
    if (a.length < n + 1 || b.length < n + 1) return null;
    let ma = 0, mb = 0; const ra = [], rb = [];
    for (let i = 1; i <= n; i++) { const x = a[a.length - i] / a[a.length - i - 1] - 1, y = b[b.length - i] / b[b.length - i - 1] - 1; ra.push(x); rb.push(y); ma += x; mb += y; }
    ma /= n; mb /= n;
    let cov = 0, va = 0, vb = 0;
    for (let i = 0; i < n; i++) { cov += (ra[i] - ma) * (rb[i] - mb); va += (ra[i] - ma) ** 2; vb += (rb[i] - mb) ** 2; }
    return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
  };
  I.donchian = function (h, l, n) { return { up: I.highest(h, n), lo: I.lowest(l, n) }; };
  I.returns = function (c) { const out = arr(c.length); for (let i = 1; i < c.length; i++) out[i] = c[i] / c[i - 1] - 1; return out; };
  I.performance = function (c, n) { const k = c.length - 1 - n; return k >= 0 ? (c[c.length - 1] / c[k] - 1) * 100 : null; };

  // swing pivots: pivot high at i needs k lower highs on both sides -> known only at bar i+k
  I.swing = function (h, l, k) {
    k = k || 3;
    const len = h.length, ph = [], pl = [];
    for (let i = k; i < len - k; i++) {
      let ok = true;
      for (let j = 1; j <= k; j++) if (h[i] < h[i - j] || h[i] <= h[i + j]) { ok = false; break; }
      if (ok && !(ph.length && h[ph[ph.length - 1]] === h[i])) ph.push(i);
      ok = true;
      for (let j = 1; j <= k; j++) if (l[i] > l[i - j] || l[i] >= l[i + j]) { ok = false; break; }
      if (ok && !(pl.length && l[pl[pl.length - 1]] === l[i])) pl.push(i);
    }
    return { ph, pl, k };
  };

  // support / resistance clusters from swing pivots (last `lookback` bars)
  I.levels = function (s, lookback) {
    const n = s.n, from = Math.max(0, n - (lookback || 250));
    const h = Array.from(s.h.subarray(from)), l = Array.from(s.l.subarray(from)), c = Array.from(s.c.subarray(from));
    const { ph, pl } = I.swing(h, l, 3), last = c[c.length - 1];
    const tol = Math.max(last * 0.002, 0.2 * (I.atr(h, l, c, 14)[c.length - 1] || last * 0.01));
    const pts = [];
    for (const i of ph) pts.push({ p: h[i], i, kind: 'H' });
    for (const i of pl) pts.push({ p: l[i], i, kind: 'L' });
    pts.sort((a, b) => a.p - b.p);
    const clusters = [];
    for (const pt of pts) {
      const cl = clusters[clusters.length - 1];
      if (cl && Math.abs(pt.p - cl.p) <= tol) { cl.sum += pt.p; cl.cnt++; cl.p = cl.sum / cl.cnt; cl.touches.push(pt); }
      else clusters.push({ p: pt.p, sum: pt.p, cnt: 1, touches: [pt] });
    }
    return clusters.map((cl) => ({ price: cl.p, touches: cl.cnt, kind: cl.p > last ? 'R' : 'S', lastTouch: Math.max(...cl.touches.map((t) => t.i)) + from, idx: cl.touches[0].i + from }))
      .filter((x) => x.touches >= 1).sort((a, b) => b.touches - a.touches || Math.abs(a.price - last) - Math.abs(b.price - last));
  };

  // price-action structure from the most recent confirmed pivots
  I.structure = function (s, k) {
    const { ph, pl } = I.swing(s.h, s.l, k || 3), n = s.n;
    const res = { highs: ph.map((i) => ({ i, v: s.h[i] })), lows: pl.map((i) => ({ i, v: s.l[i] })), trend: 'range', text: 'No clear structure yet', lastSwingHigh: null, lastSwingLow: null, confirmedAt: 0 };
    const H = res.highs, L = res.lows;
    if (H.length) res.lastSwingHigh = H[H.length - 1];
    if (L.length) res.lastSwingLow = L[L.length - 1];
    const hh = H.length >= 2 && H[H.length - 1].v > H[H.length - 2].v, lh = H.length >= 2 && H[H.length - 1].v < H[H.length - 2].v;
    const hl = L.length >= 2 && L[L.length - 1].v > L[L.length - 2].v, ll = L.length >= 2 && L[L.length - 1].v < L[L.length - 2].v;
    res.hh = hh; res.lh = lh; res.hl = hl; res.ll = ll;
    if (hh && hl) { res.trend = 'up'; res.text = 'Higher highs and higher lows (uptrend structure)'; }
    else if (ll && lh) { res.trend = 'down'; res.text = 'Lower highs and lower lows (downtrend structure)'; }
    else if (hl && lh) { res.trend = 'compress'; res.text = 'Higher lows but lower highs (contracting range)'; }
    else if (hh && ll) { res.trend = 'expand'; res.text = 'Higher highs and lower lows (expanding range)'; }
    else res.text = hh ? 'Higher high, lows not yet confirmed' : ll ? 'Lower low, highs not yet confirmed' : 'Mixed pivots';
    res.confirmedAt = Math.max(H.length ? H[H.length - 1].i : 0, L.length ? L[L.length - 1].i : 0) + (k || 3);
    return res;
  };

  // full indicator set for a series (used by charts, signals, screener)
  I.all = function (s) {
    const h = Array.from(s.h), l = Array.from(s.l), c = Array.from(s.c), v = Array.from(s.v);
    const atr = I.atr(h, l, c, 14);
    return { atr, rsi: I.rsi(c, 14), macd: I.macd(c), adx: I.adx(h, l, c, 14), st: I.supertrend(h, l, c, 10, 3), bb: I.bbands(c, 20, 2), sma20: I.sma(c, 20), sma50: I.sma(c, 50), sma200: I.sma(c, 200), ema21: I.ema(c, 21), rv: I.relVol(v, 20), obv: I.obv(c, v), vol20: I.sma(v, 20) };
  };
})();


// ===== 40-patterns.js =====
// TradeDesk - automatic chart pattern recognition.
// Patterns are evaluated on the bars available up to the evaluation bar (no look-ahead); a swing
// pivot is usable only after its confirmation bar (pivot index + k). Each result carries the
// drawing primitives the chart needs (boundaries, neckline, breakout level, retest zone, invalidation).
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = TD.ind;
  const U = TD.util;
  const P = (TD.patterns = {});

  const slope = (a, b, ia, ib) => (b - a) / (ib - ia);          // per bar
  const lineAt = (i0, v0, m, i) => v0 + m * (i - i0);
  const linreg = function (pts) {                               // pts [{i,v}] -> {m,c} v = c + m*i
    const n = pts.length; if (n < 2) return null;
    let sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (const p of pts) { sx += p.i; sy += p.v; sxx += p.i * p.i; sxy += p.i * p.v; }
    const d = n * sxx - sx * sx;
    if (d === 0) return null;
    const m = (n * sxy - sx * sy) / d;
    return { m, c: (sy - m * sx) / n };
  };
  // how well points sit on a straight line (1 = perfect), tolerance relative to ATR
  const fitScore = function (pts, m, c, atr) {
    let err = 0, rng = 0, mn = Infinity, mx = -Infinity;
    for (const p of pts) { err += Math.abs(p.v - (c + m * p.i)); mn = Math.min(mn, p.v); mx = Math.max(mx, p.v); }
    const spread = Math.max(mx - mn, atr * 0.5);
    return Math.max(0, 1 - err / pts.length / spread);
  };

  // Pivots confirmed by bar `end` (exclusive) -> {ph:[{i,v}], pl:[{i,v}]}
  P.pivotsAt = function (s, k, end) {
    k = k || 3; end = end === undefined ? s.n : end;
    const { ph, pl } = I.swing(Array.from(s.h.subarray(0, end)), Array.from(s.l.subarray(0, end)), k);
    return { ph: ph.map((i) => ({ i, v: s.h[i] })), pl: pl.map((i) => ({ i, v: s.l[i] })), k };
  };

  // ---------------------------------------------------------------- shape patterns
  // Each detector receives {s, h, l, c, atr, pivots, end} and returns null or a pattern object.
  // Pattern object: {type, dir(1/-1/0), name, i0, i1, lines:[{i0,v0,i1,v1,label}], level, neckline, breakout,
  //                  invalidation, retestZone:[lo,hi], status, confidence, pts:[{i,v,kind}], notes:[]}

  const mk = (o) => Object.assign({ lines: [], pts: [], notes: [], dir: 0, status: 'forming' }, o);

  function trendBefore(h, l, c, piv, i, bars) {
    // slope of the move leading into bar i (using closes), in ATR-free %
    const a = Math.max(1, i - bars);
    return i > a ? (c[i - 1] / c[a - 1] - 1) * 100 : 0;
  }

  function flagPat(ctx, dir) {
    const { h, l, c, atr, pivots, end } = ctx;
    const last = end - 1, n = end;
    const polePiv = dir === 1 ? pivots.pl : pivots.ph;
    if (polePiv.length === 0) return null;
    const pole = polePiv[polePiv.length - 1];
    // pole: sharp impulse from the pivot to the extreme reached afterwards
    let ext = pole.i;
    for (let i = pole.i; i < n; i++) if (dir === 1 ? h[i] > h[ext] : l[i] < l[ext]) ext = i;
    const poleLen = ext - pole.i;
    if (poleLen < 3 || poleLen > 30) return null;
    const move = Math.abs(c[ext] - c[pole.i]) / (atr[last] || 1);
    if (move < 3) return null;                                  // pole must be a sharp move (>= 3 ATR)
    const flagBars = last - ext;
    if (flagBars < 3 || flagBars > 25) return null;
    // flag: counter-trend channel using highs and lows after the extreme
    const hp = [], lp = [];
    for (let i = ext; i <= last; i++) { hp.push({ i, v: h[i] }); lp.push({ i, v: l[i] }); }
    const rh = linreg(hp), rl = linreg(lp);
    if (!rh || !rl) return null;
    const counter = dir === 1 ? rh.m < 0 : rh.m > 0;             // flag drifts against the pole
    const depth = dir === 1 ? (h[ext] - Math.min(...lp.map((p) => p.v))) / (c[ext] - c[pole.i]) : (Math.max(...hp.map((p) => p.v)) - l[ext]) / (c[pole.i] - c[ext]);
    if (depth < 0.1 || depth > 0.9) return null;
    const tight = fitScore(hp, rh.m, rh.c, atr[last]) > 0.45 && fitScore(lp, rl.m, rl.c, atr[last]) > 0.45;
    const breakout = dir === 1 ? h[ext] : l[ext];
    const broke = dir === 1 ? c[last] >= breakout : c[last] <= breakout;
    return mk({ type: dir === 1 ? 'Bull Flag' : 'Bear Flag', dir, i0: pole.i, i1: last, pole: { i0: pole.i, i1: ext }, move,
      lines: [{ i0: ext, v0: h[ext], i1: last, v1: h[last], label: 'Flag upper' }, { i0: ext, v0: l[ext], i1: last, v1: l[last], label: 'Flag lower' }, { i0: pole.i, v0: dir === 1 ? l[pole.i] : h[pole.i], i1: ext, v1: dir === 1 ? h[ext] : l[ext], label: 'Pole' }],
      level: breakout, breakout, invalidation: dir === 1 ? Math.min(...lp.map((p) => p.v)) : Math.max(...hp.map((p) => p.v)), status: broke ? 'breakout' : 'forming',
      retestZone: [breakout - 0.5 * atr[last], breakout + 0.5 * atr[last]],
      confidence: Math.round((tight ? 55 : 40) + Math.min(20, move * 2)), pts: [{ i: pole.i, v: dir === 1 ? l[pole.i] : h[pole.i], kind: 'pole start' }, { i: ext, v: dir === 1 ? h[ext] : l[ext], kind: 'pole end' }],
      notes: ['Pole ' + move.toFixed(1) + ' ATR in ' + poleLen + ' bars', 'Flag retraced ' + Math.round(depth * 100) + '% of the pole'] });
  }

  function pennantPat(ctx, dir) {
    const f = flagPat(ctx, dir);
    if (!f) return null;
    const { h, l, atr } = ctx, ext = f.pole.i1, last = f.i1;
    const hp = [], lp = [];
    for (let i = ext; i <= last; i++) { hp.push({ i, v: h[i] }); lp.push({ i, v: l[i] }); }
    const rh = linreg(hp), rl = linreg(lp);
    const converging = rh.m - rl.m < 0;                         // upper falls / lower rises -> converge
    if (!converging) return null;
    const w0 = h[ext] - l[ext], w1 = h[last] - l[last];
    if (w1 > w0 * 0.8) return null;
    f.type = dir === 1 ? 'Bull Pennant' : 'Bear Pennant';
    f.lines = [{ i0: ext, v0: h[ext], i1: last, v1: h[last], label: 'Upper trendline' }, { i0: ext, v0: l[ext], i1: last, v1: l[last], label: 'Lower trendline' }, { i0: f.pole.i0, v0: dir === 1 ? l[f.pole.i0] : h[f.pole.i0], i1: ext, v1: dir === 1 ? h[ext] : l[ext], label: 'Pole' }];
    f.notes.push('Consolidation converges from ' + (w0 / atr[last]).toFixed(1) + ' to ' + (w1 / atr[last]).toFixed(1) + ' ATR');
    return f;
  }

  function trianglePat(ctx, kind) {                              // kind: 'asc' | 'desc' | 'sym'
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const H = pivots.ph.slice(-3), L = pivots.pl.slice(-3);
    if (H.length < 2 || L.length < 2) return null;
    const h1 = H[H.length - 2], h2 = H[H.length - 1], l1 = L[L.length - 2], l2 = L[L.length - 1];
    const i0 = Math.min(h1.i, l1.i);
    if (last - i0 < 8 || last - i0 > 120) return null;
    if (h2.i <= h1.i || l2.i <= l1.i) return null;
    const mh = slope(h1.v, h2.v, h1.i, h2.i), ml = slope(l1.v, l2.v, l1.i, l2.i);
    const flatTol = 0.15 * atr[last];
    const asc = ml > flatTol * 0.3 && Math.abs(mh) < flatTol * 0.3 && h2.v >= h1.v * 0.98;
    const desc = mh < -flatTol * 0.3 && Math.abs(ml) < flatTol * 0.3 && l2.v <= l1.v * 1.02;
    const sym = mh < -flatTol * 0.25 && ml > flatTol * 0.25 && !asc && !desc;
    if (kind === 'asc' && !asc) return null;
    if (kind === 'desc' && !desc) return null;
    if (kind === 'sym' && !sym) return null;
    const upper = { i0: h1.i, v0: h1.v, i1: h2.i, v1: h2.v }, lower = { i0: l1.i, v0: l1.v, i1: l2.i, v1: l2.v };
    const apexM = (upper.v1 - upper.v0) / (upper.i1 - upper.i0), apexB = (lower.v1 - lower.v0) / (lower.i1 - lower.i0);
    let apex = null;
    if (Math.abs(apexM - apexB) > 1e-9) { const ai = (lower.v0 - apexB * lower.i0 - (upper.v0 - apexM * upper.i0)) / (apexM - apexB); if (ai > last) apex = ai; }
    const level = kind === 'desc' ? lower.v0 : upper.v0;
    const dir = kind === 'desc' ? -1 : 1;
    const broke = kind === 'sym' ? (c[last] > lineAt(upper.i0, upper.v0, apexM, last) ? 1 : c[last] < lineAt(lower.i0, lower.v0, apexB, last) ? -1 : 0) : (dir === 1 ? c[last] > level : c[last] < level);
    const width0 = h1.v - l1.v, widthNow = lineAt(upper.i0, upper.v0, apexM, last) - lineAt(lower.i0, lower.v0, apexB, last);
    if (width0 < 2 * atr[last]) return null;
    if (apex !== null && apex - last < 2) return null;
    return mk({ type: kind === 'asc' ? 'Ascending Triangle' : kind === 'desc' ? 'Descending Triangle' : 'Symmetrical Triangle', dir: kind === 'sym' ? 0 : dir, i0, i1: last,
      lines: [{ ...upper, label: kind === 'asc' ? 'Resistance (flat)' : 'Upper trendline' }, { ...lower, label: kind === 'desc' ? 'Support (flat)' : 'Lower trendline' }],
      level, breakout: dir === 1 ? level : level, invalidation: dir === 1 ? lower.v1 : upper.v1, apex, status: broke === 0 ? 'forming' : 'breakout', breakDir: broke,
      confidence: Math.round(50 + Math.min(25, width0 / atr[last] * 3)), pts: [{ i: h1.i, v: h1.v, kind: 'H' }, { i: h2.i, v: h2.v, kind: 'H' }, { i: l1.i, v: l1.v, kind: 'L' }, { i: l2.i, v: l2.v, kind: 'L' }],
      notes: ['Width ' + (width0 / atr[last]).toFixed(1) + ' ATR at start, ' + Math.max(0, widthNow / atr[last]).toFixed(1) + ' ATR now', apex ? 'Apex ~' + Math.round(apex - last) + ' bars ahead' : ''] });
  }

  function wedgePat(ctx, dir) {                                  // dir 1 = falling wedge (bullish), -1 = rising wedge
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const H = pivots.ph.slice(-2), L = pivots.pl.slice(-2);
    if (H.length < 2 || L.length < 2) return null;
    const h1 = H[0], h2 = H[1], l1 = L[0], l2 = L[1];
    const i0 = Math.min(h1.i, l1.i);
    if (last - i0 < 8 || last - i0 > 120) return null;
    const mh = slope(h1.v, h2.v, h1.i, h2.i), ml = slope(l1.v, l2.v, l1.i, l2.i);
    const tol = 0.1 * atr[last];
    if (dir === 1 && !(mh < -tol && ml < -tol && mh < ml)) return null;      // both falling, upper faster -> converging
    if (dir === -1 && !(mh > tol && ml > tol && mh > ml)) return null;       // both rising, lower faster
    const w0 = h1.v - l1.v, w1 = h2.v - l2.v;
    if (w0 < 2 * atr[last] || w1 > w0 * 0.95) return null;
    const upper = { i0: h1.i, v0: h1.v, i1: h2.i, v1: h2.v }, lower = { i0: l1.i, v0: l1.v, i1: l2.i, v1: l2.v };
    const upNow = lineAt(h1.i, h1.v, mh, last), loNow = lineAt(l1.i, l1.v, ml, last);
    const broke = dir === 1 ? (c[last] > upNow ? 1 : 0) : (c[last] < loNow ? -1 : 0);
    return mk({ type: dir === 1 ? 'Falling Wedge' : 'Rising Wedge', dir, i0, i1: last, lines: [{ ...upper, label: 'Upper boundary' }, { ...lower, label: 'Lower boundary' }],
      level: dir === 1 ? upNow : loNow, breakout: dir === 1 ? upNow : loNow, invalidation: dir === 1 ? l2.v : h2.v, status: broke !== 0 ? 'breakout' : 'forming', breakDir: broke,
      confidence: Math.round(50 + Math.min(25, (w0 - w1) / atr[last] * 4)), pts: [{ i: h1.i, v: h1.v, kind: 'H' }, { i: h2.i, v: h2.v, kind: 'H' }, { i: l1.i, v: l1.v, kind: 'L' }, { i: l2.i, v: l2.v, kind: 'L' }],
      notes: ['Boundaries converge: width ' + (w0 / atr[last]).toFixed(1) + ' ATR -> ' + (w1 / atr[last]).toFixed(1) + ' ATR'] });
  }

  function rectPat(ctx) {
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const H = pivots.ph.filter((p) => p.i > last - 120), L = pivots.pl.filter((p) => p.i > last - 120);
    if (H.length < 2 || L.length < 2) return null;
    const top = H.slice(-3).reduce((a, p) => a + p.v, 0) / Math.min(3, H.length), bot = L.slice(-3).reduce((a, p) => a + p.v, 0) / Math.min(3, L.length);
    const tol = 0.6 * atr[last];
    const topPts = H.filter((p) => Math.abs(p.v - top) <= tol), botPts = L.filter((p) => Math.abs(p.v - bot) <= tol);
    if (topPts.length < 2 || botPts.length < 2) return null;
    const i0 = Math.min(topPts[0].i, botPts[0].i);
    if (last - i0 < 10 || top - bot < 2 * atr[last] || top - bot > 12 * atr[last]) return null;
    const brokeUp = c[last] > top + 0.1 * atr[last], brokeDn = c[last] < bot - 0.1 * atr[last];
    return mk({ type: 'Rectangle', dir: 0, i0, i1: last, lines: [{ i0, v0: top, i1: last, v1: top, label: 'Range top' }, { i0, v0: bot, i1: last, v1: bot, label: 'Range bottom' }],
      level: top, level2: bot, breakout: brokeUp ? top : brokeDn ? bot : null, invalidation: brokeUp ? top : brokeDn ? bot : null, status: brokeUp || brokeDn ? 'breakout' : 'forming', breakDir: brokeUp ? 1 : brokeDn ? -1 : 0,
      confidence: Math.round(45 + Math.min(30, topPts.length + botPts.length)), pts: topPts.map((p) => ({ i: p.i, v: p.v, kind: 'H' })).concat(botPts.map((p) => ({ i: p.i, v: p.v, kind: 'L' }))),
      notes: [topPts.length + ' touches of the top, ' + botPts.length + ' of the bottom; height ' + ((top - bot) / atr[last]).toFixed(1) + ' ATR'] });
  }

  function channelPat(ctx) {
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const H = pivots.ph.slice(-3), L = pivots.pl.slice(-3);
    if (H.length < 2 || L.length < 2) return null;
    const rh = linreg(H), rl = linreg(L);
    if (!rh || !rl) return null;
    const tol = 0.05 * atr[last];
    if (Math.abs(rh.m) < tol) return null;
    if (Math.sign(rh.m) !== Math.sign(rl.m)) return null;
    if (Math.abs(rh.m - rl.m) > Math.abs(rh.m) * 0.6) return null;       // roughly parallel
    const fh = fitScore(H, rh.m, rh.c, atr[last]), fl = fitScore(L, rl.m, rl.c, atr[last]);
    if (fh < 0.6 || fl < 0.6) return null;
    const i0 = Math.min(H[0].i, L[0].i);
    if (last - i0 < 10) return null;
    const up = rh.m > 0;
    const upNow = rh.m * last + rh.c, loNow = rl.m * last + rl.c;
    if (upNow - loNow < 1.5 * atr[last]) return null;
    return mk({ type: up ? 'Ascending Channel' : 'Descending Channel', dir: up ? 1 : -1, i0, i1: last,
      lines: [{ i0: H[0].i, v0: rh.m * H[0].i + rh.c, i1: last, v1: upNow, label: 'Channel upper' }, { i0: L[0].i, v0: rl.m * L[0].i + rl.c, i1: last, v1: loNow, label: 'Channel lower' }],
      level: up ? loNow : upNow, breakout: up ? upNow : loNow, invalidation: up ? loNow : upNow, status: 'forming',
      confidence: Math.round(40 + 30 * Math.min(fh, fl)), pts: H.map((p) => ({ i: p.i, v: p.v, kind: 'H' })).concat(L.map((p) => ({ i: p.i, v: p.v, kind: 'L' }))),
      notes: ['Channel width ' + ((upNow - loNow) / atr[last]).toFixed(1) + ' ATR; slope ' + (rh.m / c[last] * 100).toFixed(2) + '% per bar'] });
  }

  function consolidationPat(ctx) {
    const { h, l, c, atr, end } = ctx, last = end - 1, n = 15;
    if (end < n + 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let i = end - n; i < end; i++) { hi = Math.max(hi, h[i]); lo = Math.min(lo, l[i]); }
    const rng = (hi - lo) / atr[last];
    if (rng > 3.5) return null;
    const sma20 = I.sma(Array.from(c), 20)[last];
    if (sma20 === null) return null;
    const drift = Math.abs(c[last] - sma20) / atr[last];
    if (drift > 1.5) return null;
    return mk({ type: 'Consolidation', dir: 0, i0: end - n, i1: last, lines: [{ i0: end - n, v0: hi, i1: last, v1: hi, label: 'Range high' }, { i0: end - n, v0: lo, i1: last, v1: lo, label: 'Range low' }],
      level: hi, level2: lo, breakout: null, invalidation: null, status: 'forming', confidence: Math.round(60 - rng * 8),
      notes: ['Last ' + n + ' bars range ' + rng.toFixed(1) + ' ATR; close ' + drift.toFixed(1) + ' ATR from SMA 20'] });
  }

  function doubleTopBottom(ctx, dir, triple) {
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const A = dir === -1 ? pivots.ph : pivots.pl, B = dir === -1 ? pivots.pl : pivots.ph;
    const need = triple ? 3 : 2;
    if (A.length < need || B.length < need - 1) return null;
    const peaks = A.slice(-need);
    for (let i = 1; i < peaks.length; i++) if (peaks[i].i - peaks[i - 1].i < 5) return null;     // peaks must be separated
    const tol = 0.5 * atr[last] + 0.004 * c[last];
    for (let i = 1; i < peaks.length; i++) if (Math.abs(peaks[i].v - peaks[i - 1].v) > tol) return null;
    const troughs = B.filter((p) => p.i > peaks[0].i && p.i < peaks[peaks.length - 1].i);
    if (troughs.length < need - 1) return null;
    // neckline through the lowest (double top) / highest (double bottom) trough(s)
    const nv = dir === -1 ? Math.min(...troughs.map((p) => p.v)) : Math.max(...troughs.map((p) => p.v));
    const ni = (dir === -1 ? troughs.reduce((a, p) => p.v < a.v ? p : a) : troughs.reduce((a, p) => p.v > a.v ? p : a)).i;
    const depth = Math.abs(peaks[0].v - nv);
    if (depth < 1.5 * atr[last]) return null;                      // needs a meaningful pullback between the tops
    const broke = dir === -1 ? c[last] < nv : c[last] > nv;
    const ret = !broke && last - peaks[peaks.length - 1].i >= 1;
    return mk({ type: (dir === 1 ? (triple ? 'Triple Bottom' : 'Double Bottom') : (triple ? 'Triple Top' : 'Double Top')), dir, i0: peaks[0].i, i1: last,
      lines: [{ i0: ni, v0: nv, i1: last, v1: nv, label: 'Neckline' }].concat(peaks.map((p) => ({ i0: p.i, v0: p.v, i1: last, v1: p.v, label: p === peaks[0] ? 'Top level' : '' }))),
      neckline: nv, level: nv, breakout: nv, invalidation: dir === 1 ? Math.max(...peaks.map((p) => p.v)) : Math.min(...peaks.map((p) => p.v)),
      retestZone: [nv - 0.4 * atr[last], nv + 0.4 * atr[last]], status: broke ? 'breakout' : 'forming',
      confidence: Math.round(50 + Math.min(30, depth / atr[last] * 4) + (triple ? 10 : 0)),
      pts: peaks.map((p) => ({ i: p.i, v: p.v, kind: 'peak' })).concat(troughs.map((p) => ({ i: p.i, v: p.v, kind: 'trough' }))),
      notes: ['Peaks within ' + (tol / c[last] * 100).toFixed(2) + '% of each other', 'Depth ' + (depth / atr[last]).toFixed(1) + ' ATR', broke ? 'Neckline broken' : 'Waiting for neckline break'] });
  }

  function headShoulders(ctx, dir) {                              // dir -1 = H&S, 1 = inverse H&S
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const A = dir === -1 ? pivots.ph : pivots.pl, B = dir === -1 ? pivots.pl : pivots.ph;
    if (A.length < 3 || B.length < 2) return null;
    const peaks = A.slice(-3);
    if (peaks.length < 3) return null;
    const [ls, head, rs] = peaks;
    if (head.v > ls.v && head.v > rs.v && Math.abs(ls.v - rs.v) <= 1.0 * atr[last] + 0.01 * c[last] && last - rs.i <= 40) {
      const tr = B.filter((p) => p.i > ls.i && p.i < rs.i);
      if (tr.length >= 2) {
        const nv = dir === -1 ? Math.max(...tr.map((p) => p.v)) : Math.min(...tr.map((p) => p.v));
        const ni = tr[0].i;
        if (Math.abs(head.v - nv) >= 2 * atr[last]) {
          const broke = dir === -1 ? c[last] < nv : c[last] > nv;
          return mk({ type: dir === -1 ? 'Head and Shoulders' : 'Inverse Head and Shoulders', dir, i0: ls.i, i1: last,
            lines: [{ i0: ni, v0: nv, i1: last, v1: nv, label: 'Neckline' }], neckline: nv, level: nv, breakout: nv,
            invalidation: head.v, retestZone: [nv - 0.4 * atr[last], nv + 0.4 * atr[last]], status: broke ? 'breakout' : 'forming',
            confidence: Math.round(55 + Math.min(25, (head.v - nv) / atr[last] * 2) + (Math.abs(ls.v - rs.v) < 0.4 * atr[last] ? 10 : 0)),
            pts: [{ i: ls.i, v: ls.v, kind: 'left shoulder' }, { i: head.i, v: head.v, kind: 'head' }, { i: rs.i, v: rs.v, kind: 'right shoulder' }].concat(tr.map((p) => ({ i: p.i, v: p.v, kind: 'neckline' }))),
            notes: ['Head ' + ((head.v - nv) / atr[last]).toFixed(1) + ' ATR beyond the neckline', 'Shoulders differ by ' + (Math.abs(ls.v - rs.v) / c[last] * 100).toFixed(2) + '%'] });
        }
      }
    }
    return null;
  }

  function cupHandle(ctx) {
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1;
    const L = pivots.pl, H = pivots.ph;
    if (L.length < 2 || H.length < 2) return null;
    const low = L.reduce((a, p) => (p.i > last - 120 && p.v < a.v ? p : a), { i: -1, v: Infinity });
    if (low.i < 0) return null;
    const left = H.filter((p) => p.i < low.i && p.i > low.i - 100).pop();
    if (!left) return null;
    const rim = left.v;
    if ((rim - low.v) / atr[last] < 2) return null;
    const right = H.filter((p) => p.i > low.i).filter((p) => p.v > rim - 1.2 * atr[last]);
    if (!right.length) return null;
    const r0 = right[0];
    const depth = (rim - low.v) / rim;
    if (depth > 0.5) return null;
    const len = r0.i - left.i;
    if (len < 15 || len > 150) return null;
    // handle: small pullback after the right rim
    const hl = L.filter((p) => p.i > r0.i);
    const hi = H.filter((p) => p.i > r0.i).pop();
    const handlePts = hl.length ? hl[hl.length - 1] : null;
    const handleDepth = handlePts ? (r0.v - handlePts.v) / (rim - low.v) : 0;
    if (handlePts && (handleDepth < 0.05 || handleDepth > 0.5)) return null;
    if (last - r0.i > 30) return null;
    const broke = c[last] > Math.max(rim, hi ? hi.v : 0) + 0.05 * atr[last];
    return mk({ type: 'Cup and Handle', dir: 1, i0: left.i, i1: last, lines: [{ i0: left.i, v0: rim, i1: last, v1: rim, label: 'Rim / breakout' }],
      level: rim, breakout: rim, invalidation: handlePts ? handlePts.v : low.v, retestZone: [rim - 0.4 * atr[last], rim + 0.4 * atr[last]], status: broke ? 'breakout' : 'forming',
      confidence: Math.round(50 + Math.min(30, (rim - low.v) / atr[last] * 3)), pts: [{ i: left.i, v: left.v, kind: 'left rim' }, { i: low.i, v: low.v, kind: 'cup low' }, { i: r0.i, v: r0.v, kind: 'right rim' }],
      notes: ['Cup depth ' + (depth * 100).toFixed(1) + '% over ' + len + ' bars', handlePts ? 'Handle pulls back ' + (handleDepth * 100).toFixed(0) + '% of the cup' : 'No handle yet'] });
  }

  function roundingPat(ctx, dir) {
    const { h, l, c, atr, pivots, end } = ctx, last = end - 1, n = 40;
    if (end < n + 30) return null;
    const seg = [];
    for (let i = end - n; i < end; i++) seg.push({ i, v: c[i] });
    const r = linreg(seg);
    if (!r) return null;
    const mid = Math.floor(n / 2);
    const a = [], b = [];
    for (let i = 0; i < mid; i++) { a.push(seg[i].v); b.push(seg[i + mid].v); }
    const firstSlope = (a[a.length - 1] - a[0]) / a.length, secondSlope = (b[b.length - 1] - b[0]) / b.length;
    if (dir === 1 && !(firstSlope < 0 && secondSlope > 0 && Math.abs(firstSlope) > 0.02 * atr[last] && secondSlope > 0.02 * atr[last])) return null;
    if (dir === -1 && !(firstSlope > 0 && secondSlope < 0 && Math.abs(secondSlope) > 0.02 * atr[last] && firstSlope > 0.02 * atr[last])) return null;
    const rng = (Math.max(...seg.map((p) => p.v)) - Math.min(...seg.map((p) => p.v))) / atr[last];
    if (rng < 2) return null;
    const level = dir === 1 ? Math.max(...b) : Math.min(...b);
    const broke = dir === 1 ? c[last] > level : c[last] < level;
    const curve = seg.filter((_, i) => i % 5 === 0 || i === n - 1).map((p) => ({ i: p.i, v: p.v, kind: 'curve' }));
    return mk({ type: dir === 1 ? 'Rounding Bottom' : 'Rounding Top', dir, i0: end - n, i1: last, lines: [{ i0: end - n, v0: level, i1: last, v1: level, label: 'Breakout level' }],
      level, breakout: level, invalidation: dir === 1 ? Math.min(...a) : Math.max(...a), status: broke ? 'breakout' : 'forming', confidence: 48, pts: curve,
      notes: ['Gradual reversal of slope over ' + n + ' bars; range ' + rng.toFixed(1) + ' ATR'] });
  }

  // ---------------------------------------------------------------- composite scan
  const DETECTORS = [
    ['Bull Flag', (x) => flagPat(x, 1)], ['Bear Flag', (x) => flagPat(x, -1)],
    ['Bull Pennant', (x) => pennantPat(x, 1)], ['Bear Pennant', (x) => pennantPat(x, -1)],
    ['Ascending Triangle', (x) => trianglePat(x, 'asc')], ['Descending Triangle', (x) => trianglePat(x, 'desc')], ['Symmetrical Triangle', (x) => trianglePat(x, 'sym')],
    ['Falling Wedge', (x) => wedgePat(x, 1)], ['Rising Wedge', (x) => wedgePat(x, -1)],
    ['Rectangle', rectPat], ['Channel', channelPat], ['Consolidation', consolidationPat],
    ['Double Bottom', (x) => doubleTopBottom(x, 1, false)], ['Double Top', (x) => doubleTopBottom(x, -1, false)],
    ['Triple Bottom', (x) => doubleTopBottom(x, 1, true)], ['Triple Top', (x) => doubleTopBottom(x, -1, true)],
    ['Head and Shoulders', (x) => headShoulders(x, -1)], ['Inverse Head and Shoulders', (x) => headShoulders(x, 1)],
    ['Cup and Handle', cupHandle], ['Rounding Bottom', (x) => roundingPat(x, 1)], ['Rounding Top', (x) => roundingPat(x, -1)]
  ];
  P.LIST = DETECTORS.map((d) => d[0]);

  // evaluate all patterns on bars [0, end); returns array sorted by confidence
  P.scan = function (s, end, opt) {
    opt = opt || {};
    end = end === undefined ? s.n : Math.min(end, s.n);
    const k = opt.k || 3;
    if (end < 60) return [];
    const h = Array.from(s.h.subarray(0, end)), l = Array.from(s.l.subarray(0, end)), c = Array.from(s.c.subarray(0, end));
    const atrFull = I.atr(h, l, c, 14), atr = atrFull.map((x) => x === null ? (h[0] - l[0]) : x);
    const ctx = { s, h, l, c, atr, pivots: P.pivotsAt(s, k, end), end };
    const out = [];
    for (const [name, fn] of DETECTORS) {
      if (opt.only && !opt.only.includes(name)) continue;
      try { const p = fn(ctx); if (p && p.status !== 'stale') { p.name = p.type; out.push(p); } } catch (e) { /* detector failed on this bar: skip */ }
    }
    out.sort((a, b) => b.confidence - a.confidence);
    // de-duplicate: keep the most confident pattern per type
    const seen = new Set();
    return out.filter((p) => (seen.has(p.type) ? false : (seen.add(p.type), true)));
  };

  // Breakout / breakdown, retest, support-resistance flip and failed-retest events. Causal: at bar i only
  // swing pivots already confirmed (pivot index + k <= i) are used, so an event is known on the bar it fires.
  P.events = function (s, opt) {
    opt = opt || {};
    const n = s.n, h = s.h, l = s.l, c = s.c, out = [], k = 3, lookback = opt.lookback || 250;
    const atr = I.atr(Array.from(h), Array.from(l), Array.from(c), 14);
    const piv = P.pivotsAt(s, k), all = piv.ph.map((p) => ({ ...p, kind: 'H' })).concat(piv.pl.map((p) => ({ ...p, kind: 'L' }))).sort((a, b) => a.i - b.i);
    const lastBreak = { 1: -99, '-1': -99 };
    for (let i = Math.max(30, n - (opt.bars || 120)); i < n; i++) {
      const a = atr[i] || (h[i] - l[i]), prev = c[i - 1], close = c[i];
      const avail = all.filter((p) => p.i + k <= i && p.i >= i - lookback);
      const best = { 1: null, '-1': null };
      for (const p of avail) {
        const up = prev <= p.v && close > p.v + 0.1 * a, dn = prev >= p.v && close < p.v - 0.1 * a;
        if (!up && !dn) continue;
        const d = up ? 1 : -1;
        let touches = 0;
        for (const q of avail) if (q.i < i && Math.abs(q.v - p.v) <= 0.5 * a) touches++;
        if (!best[d] || touches > best[d].touches) best[d] = { level: p.v, touches, src: p.kind };
      }
      for (const d of [1, -1]) {
        const b = best[d];
        if (!b || i - lastBreak[d] < 5) continue;
        lastBreak[d] = i;
        // a clean breakout crosses a level built from highs; crossing a lows-level upward is a weaker "flip"
        const clean = d === 1 ? b.src === 'H' : b.src === 'L';
        out.push({ i, kind: d === 1 ? 'breakout' : 'breakdown', level: b.level, dir: d, touches: b.touches, clean, strength: b.touches + (clean ? 1 : 0) });
        for (let j = i + 1; j < Math.min(n, i + 16); j++) {
          const held = d === 1 ? (l[j] <= b.level + 0.25 * a && c[j] > b.level) : (h[j] >= b.level - 0.25 * a && c[j] < b.level);
          const failed = d === 1 ? c[j] < b.level - 0.25 * a : c[j] > b.level + 0.25 * a;
          if (held) { out.push({ i: j, kind: 'retest', level: b.level, dir: d, from: i, flip: true }); break; }
          if (failed) { out.push({ i: j, kind: 'failed-retest', level: b.level, dir: d, from: i, flip: false }); break; }
        }
      }
    }
    return out.sort((a, b) => a.i - b.i || b.level - a.level);
  };

  P.eventText = function (e) {
    const side = e.dir > 0 ? 'upward' : 'downward';
    if (e.kind === 'breakout') return 'Breakout above ' + U.px(e.level) + ' (' + e.touches + ' pivot touch' + (e.touches === 1 ? '' : 'es') + ')';
    if (e.kind === 'breakdown') return 'Breakdown below ' + U.px(e.level) + ' (' + e.touches + ' pivot touch' + (e.touches === 1 ? '' : 'es') + ')';
    if (e.kind === 'retest') return 'Retest of ' + U.px(e.level) + ' held: level now acts as ' + (e.dir > 0 ? 'support (resistance flipped to support)' : 'resistance (support flipped to resistance)');
    return 'Failed retest of ' + U.px(e.level) + ': price fell back through the level';
  };

  // supply / demand zones: the last opposite candle before a strong impulse move (base -> impulse)
  P.zones = function (s, end) {
    end = end === undefined ? s.n : end;
    const h = s.h, l = s.l, c = s.c, atr = I.atr(Array.from(h.subarray(0, end)), Array.from(l.subarray(0, end)), Array.from(c.subarray(0, end)), 14);
    const zones = [];
    for (let i = 5; i < end - 3; i++) {
      const a = atr[i]; if (!a) continue;
      const body = Math.abs(c[i + 1] - c[i]);
      if (body < 1.5 * a) continue;                            // impulse candle
      const up = c[i + 1] > c[i];
      // base: 1-3 small candles before the impulse
      const b0 = Math.max(0, i - 2);
      let baseHi = -Infinity, baseLo = Infinity, fresh = true;
      for (let j = b0; j <= i; j++) { baseHi = Math.max(baseHi, h[j]); baseLo = Math.min(baseLo, l[j]); }
      if (baseHi - baseLo > 3 * a) continue;
      for (let j = i + 2; j < end; j++) if (up ? l[j] < baseLo : h[j] > baseHi) { fresh = false; break; }
      if (!fresh) continue;
      zones.push({ i0: b0, i1: i, lo: baseLo, hi: baseHi, dir: up ? 1 : -1, kind: up ? 'Demand' : 'Supply', strength: body / a, tested: false });
    }
    // keep the strongest recent zones, max 4 each side
    const pick = (d) => zones.filter((z) => z.dir === d).sort((a, b) => b.strength - a.strength).slice(0, 4).sort((a, b) => b.i1 - a.i1);
    return pick(1).concat(pick(-1));
  };

  // supply/demand zones from pivots ( rally-base-rally / drop-base-drop )
  P.zonesPivot = function (s, end) {
    end = end === undefined ? s.n : end;
    const piv = P.pivotsAt(s, 3, end), h = s.h, l = s.l, c = s.c;
    const atr = I.atr(Array.from(h.subarray(0, end)), Array.from(l.subarray(0, end)), Array.from(c.subarray(0, end)), 14);
    const zones = [];
    for (const p of piv.pl) {
      const i = p.i; if (i + 4 >= end || i < 2) continue;
      const a = atr[i]; if (!a) continue;
      if (c[i + 3] < c[i] + 1.5 * a) continue;
      const lo = l[i], hi = Math.max(h[i - 1], h[i], h[i + 1]);
      let fresh = true;
      for (let j = i + 2; j < end; j++) if (l[j] < lo) { fresh = false; break; }
      if (!fresh) continue;
      zones.push({ i0: i - 1, i1: i + 1, lo, hi, dir: 1, kind: 'Demand', strength: (c[i + 3] - c[i]) / a, tested: false });
    }
    for (const p of piv.ph) {
      const i = p.i; if (i + 4 >= end || i < 2) continue;
      const a = atr[i]; if (!a) continue;
      if (c[i + 3] > c[i] - 1.5 * a) continue;
      const hi = h[i], lo = Math.min(l[i - 1], l[i], l[i + 1]);
      let fresh = true;
      for (let j = i + 2; j < end; j++) if (h[j] > hi) { fresh = false; break; }
      if (!fresh) continue;
      zones.push({ i0: i - 1, i1: i + 1, lo, hi, dir: -1, kind: 'Supply', strength: (c[i] - c[i + 3]) / a, tested: false });
    }
    return zones.filter((z) => z.strength > 0).sort((a, b) => b.strength - a.strength).slice(0, 6).sort((a, b) => b.i1 - a.i1);
  };
})();


// ===== 50-signals.js =====
// TradeDesk - signal engine. A suggestion needs several independent categories to agree
// (trend, momentum, volatility, volume, price action, higher timeframe); no single indicator decides.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = TD.ind, P = TD.patterns, U = TD.util, D = TD.data;
  const SG = (TD.signals = {});
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const f2 = (v) => (v === null || v === undefined ? '–' : Number(v).toFixed(2));

  // category evaluators: each returns {score (-2..2), reasons:[], label}
  function trendCat(s, x, at) {
    const c = s.c, sc = 0, r = [];
    let pts = 0;
    if (x.sma50[at] !== null) { pts += c[at] > x.sma50[at] ? 0.5 : -0.5; r.push((c[at] > x.sma50[at] ? 'Price above' : 'Price below') + ' SMA 50 (' + f2(x.sma50[at]) + ')'); }
    if (x.sma200[at] !== null) { pts += c[at] > x.sma200[at] ? 0.5 : -0.5; r.push((c[at] > x.sma200[at] ? 'Price above' : 'Price below') + ' SMA 200 (' + f2(x.sma200[at]) + ')'); }
    if (x.sma20[at] !== null && at >= 5 && x.sma20[at - 5] !== null) { const up = x.sma20[at] > x.sma20[at - 5]; pts += up ? 0.5 : -0.5; r.push('SMA 20 ' + (up ? 'rising' : 'falling')); }
    if (x.sma50[at] !== null && x.sma200[at] !== null) { const g = x.sma50[at] > x.sma200[at]; pts += g ? 0.5 : -0.5; r.push(g ? 'SMA 50 above SMA 200 (golden alignment)' : 'SMA 50 below SMA 200 (death alignment)'); }
    return { key: 'trend', name: 'Trend', score: clamp(pts, -2, 2), reasons: r };
  }
  function momentumCat(s, x, at) {
    const rsi = x.rsi[at], m = x.macd, r = [];
    let pts = 0;
    if (rsi !== null) {
      if (rsi >= 70) { pts -= 0.75; r.push('RSI ' + rsi.toFixed(0) + ' (overbought)'); }
      else if (rsi <= 30) { pts += 0.5; r.push('RSI ' + rsi.toFixed(0) + ' (oversold)'); }
      else if (rsi >= 50) { pts += 0.5; r.push('RSI ' + rsi.toFixed(0) + ' (bullish zone)'); }
      else { pts -= 0.5; r.push('RSI ' + rsi.toFixed(0) + ' (bearish zone)'); }
    }
    if (m.hist[at] !== null) {
      pts += m.hist[at] > 0 ? 0.5 : -0.5;
      r.push('MACD histogram ' + (m.hist[at] > 0 ? 'positive' : 'negative'));
      if (at > 0 && m.hist[at - 1] !== null && m.hist[at] > m.hist[at - 1]) r.push('MACD histogram rising');
    }
    const a = x.adx;
    if (a.adx[at] !== null) {
      if (a.adx[at] >= 20) { pts += a.pdi[at] > a.mdi[at] ? 0.75 : -0.75; r.push('ADX ' + a.adx[at].toFixed(0) + ' with ' + (a.pdi[at] > a.mdi[at] ? '+DI above -DI (trending up)' : '-DI above +DI (trending down)')); }
      else r.push('ADX ' + a.adx[at].toFixed(0) + ' (weak trend, range conditions)');
    }
    return { key: 'momentum', name: 'Momentum', score: clamp(pts, -2, 2), reasons: r };
  }
  function volCat(s, x, at) {
    const r = []; let pts = 0;
    if (x.st.dir[at] !== null) { pts += x.st.dir[at] === 1 ? 1 : -1; r.push('Supertrend ' + (x.st.dir[at] === 1 ? 'supporting (price above line ' + f2(x.st.line[at]) + ')' : 'resisting (price below line ' + f2(x.st.line[at]) + ')')); }
    const b = x.bb;
    if (b.up[at] !== null) {
      if (s.c[at] < b.lo[at] && at > 0 && s.c[at] > s.c[at - 1]) { pts += 0.5; r.push('Closed below the lower Bollinger band but recovering (mean-reversion setup)'); }
      else if (s.c[at] > b.up[at]) { pts -= 0.5; r.push('Closed above the upper Bollinger band (stretched)'); }
      else if (s.c[at] > b.mid[at]) { pts += 0.25; r.push('Price in the upper half of the Bollinger range'); }
      else { pts -= 0.25; r.push('Price in the lower half of the Bollinger range'); }
      if (b.width[at] !== null && at > 10 && b.width[at - 10] !== null && b.width[at] < b.width[at - 10] * 0.6) r.push('Bollinger bands squeezing (volatility contraction)');
    }
    const vw = x.vwap[at];
    if (vw !== null) { pts += s.c[at] > vw ? 0.5 : -0.5; r.push('Price ' + (s.c[at] > vw ? 'above' : 'below') + ' the 20-bar VWAP (' + f2(vw) + ')'); }
    return { key: 'volatility', name: 'Volatility & bands', score: clamp(pts, -2, 2), reasons: r };
  }
  function volumeCat(s, x, at) {
    const r = []; let pts = 0;
    const hasVol = s.v[at] > 0 && x.vol20[at] !== null && x.vol20[at] > 0;
    if (!hasVol) return { key: 'volume', name: 'Volume', score: 0, reasons: ['No volume data for this instrument'], na: true };
    const rv = x.rv[at], up = at > 0 ? s.c[at] > s.c[at - 1] : true;
    if (rv !== null) {
      if (rv >= 1.5 && up) { pts += 1; r.push('Volume ' + rv.toFixed(1) + '× the 20-bar average on an up bar'); }
      else if (rv >= 1.2 && up) { pts += 0.5; r.push('Volume ' + rv.toFixed(1) + '× average on an up bar'); }
      else if (rv >= 1.2 && !up) { pts -= 0.5; r.push('Volume ' + rv.toFixed(1) + '× average on a down bar'); }
      else if (rv < 0.7) r.push('Volume ' + rv.toFixed(1) + '× average (thin participation)');
    }
    if (at >= 5 && x.obv[at] !== null && x.obv[at - 5] !== null) { const rising = x.obv[at] > x.obv[at - 5]; pts += rising ? 0.5 : -0.5; r.push('OBV ' + (rising ? 'rising over 5 bars' : 'falling over 5 bars')); }
    return { key: 'volume', name: 'Volume', score: clamp(pts, -2, 2), reasons: r };
  }
  function priceActionCat(s, x, at, ctx) {
    const r = []; let pts = 0;
    const st = ctx.structure;
    if (st.trend === 'up') { pts += 1; r.push('Structure: ' + st.text); }
    else if (st.trend === 'down') { pts -= 1; r.push('Structure: ' + st.text); }
    else r.push('Structure: ' + st.text);
    // events in the last 5 bars
    for (const e of ctx.events) {
      if (e.i < at - 5 || e.i > at) continue;
      if (e.kind === 'breakout' && e.clean) { pts += 1; r.push(P.eventText(e) + ' on ' + D.barDate(s, e.i)); }
      else if (e.kind === 'breakdown' && e.clean) { pts -= 1; r.push(P.eventText(e) + ' on ' + D.barDate(s, e.i)); }
      else if (e.kind === 'retest') { pts += e.dir > 0 ? 1 : -1; r.push(P.eventText(e) + ' on ' + D.barDate(s, e.i)); }
      else if (e.kind === 'failed-retest') { pts += e.dir > 0 ? -1 : 1; r.push(P.eventText(e) + ' on ' + D.barDate(s, e.i)); }
    }
    // patterns
    for (const p of ctx.patterns.slice(0, 4)) {
      const cf = ctx.confirmed[p.type];
      if (p.status === 'breakout' || (cf && cf.state === 'confirmed')) { pts += p.dir * (cf && cf.state === 'confirmed' ? 1 : 0.5); r.push(p.type + (p.dir > 0 ? ' bullish' : p.dir < 0 ? ' bearish' : '') + ' breakout' + (cf ? (cf.state === 'confirmed' ? ' confirmed by a follow-through candle' : cf.state === 'failed' ? ' but the follow-through failed' : ' not yet confirmed by a follow-through candle') : '')); }
      else if (p.status === 'forming') { pts += p.dir * 0.25; r.push(p.type + ' forming (' + (p.dir > 0 ? 'bullish' : p.dir < 0 ? 'bearish' : 'neutral') + ' bias, no breakout yet)'); }
    }
    // proximity to S/R
    const a = x.atr[at] || s.c[at] * 0.01, c = s.c[at];
    const res = ctx.levels.find((L) => L.kind === 'R' && L.price - c <= 0.75 * a), sup = ctx.levels.find((L) => L.kind === 'S' && c - L.price <= 0.75 * a);
    if (res) { pts -= 0.5; r.push('Trading just below resistance ' + f2(res.price) + ' (' + res.touches + ' touches)'); }
    if (sup) { pts += 0.5; r.push('Holding support ' + f2(sup.price) + ' (' + sup.touches + ' touches)'); }
    return { key: 'priceaction', name: 'Price action & patterns', score: clamp(pts, -2, 2), reasons: r };
  }
  function mtfCat(s, x, at, ctx) {
    const r = []; let pts = 0, parts = 0;
    if (ctx.weekly) {
      const w = ctx.weekly, i = w.n - 1, sma20 = I.sma(Array.from(w.c), 20)[i];
      if (sma20 !== null) {
        const up = w.c[i] > sma20 && i >= 3 && I.sma(Array.from(w.c), 20)[i - 3] !== null && sma20 > I.sma(Array.from(w.c), 20)[i - 3];
        pts += up ? 1 : -1; parts++;
        r.push('Weekly: close ' + (up ? 'above a rising' : 'below or under a falling') + ' 20-week average');
      }
    }
    if (ctx.hourly) {
      const hh = ctx.hourly, i = hh.n - 1, e = I.ema(Array.from(hh.c), 21)[i];
      if (e !== null) { const up = hh.c[i] > e; pts += up ? 0.5 : -0.5; parts++; r.push('1-hour: close ' + (up ? 'above' : 'below') + ' EMA 21'); }
    }
    if (!parts) return { key: 'mtf', name: 'Higher timeframes', score: 0, reasons: ['Not enough data for higher-timeframe confirmation'], na: true };
    return { key: 'mtf', name: 'Higher timeframes', score: clamp(pts, -2, 2), reasons: r };
  }

  // pattern confirmation state for a pattern as of bar `at`
  function confirmPattern(p, s, x, at) {
    if (!p || !p.breakout) return null;
    const a = x.atr[at] || s.c[at] * 0.01;
    const dir = p.dir || p.breakDir || 0;
    if (!dir) return { state: 'unconfirmed', note: 'Neutral pattern: direction resolves on the breakout side' };
    // find the most recent close beyond the level within the last 10 bars
    let j = -1;
    for (let i = at; i >= Math.max(1, at - 10); i--) {
      const beyond = dir > 0 ? s.c[i] > p.breakout + 0.1 * a : s.c[i] < p.breakout - 0.1 * a;
      if (beyond) { j = i; break; }
    }
    if (j < 0) return { state: 'forming', note: 'Price has not closed beyond ' + f2(p.breakout) + ' yet' };
    const rv = x.rv[j];
    const vol = rv !== null && rv >= 1.2;
    // follow-through candle after the breakout close
    if (j === at) return { state: 'unconfirmed', bar: j, vol, note: 'Breakout close on ' + D.barDate(s, j) + '; waiting for a follow-through candle' };
    const k = j + 1, held = dir > 0 ? s.c[k] > p.breakout : s.c[k] < p.breakout;
    if (!held) {
      const failed = dir > 0 ? s.c[k] < p.breakout - 0.25 * a : s.c[k] > p.breakout + 0.25 * a;
      return { state: failed ? 'failed' : 'unconfirmed', bar: j, vol, note: failed ? 'Follow-through candle closed back inside the pattern (failed breakout)' : 'Follow-through candle closed inside the pattern; breakout not confirmed' };
    }
    return { state: 'confirmed', bar: j, vol, note: 'Breakout on ' + D.barDate(s, j) + ', follow-through candle held on ' + D.barDate(s, k) + (vol ? ', volume 1.2×+ average' : ' (no volume expansion)') };
  }

  // Full evaluation of one symbol at bar `at` (default: latest). Uses bars 0..at only.
  SG.evaluate = function (id, tf, at, opts) {
    tf = tf || '1D';
    const full = opts && opts.series ? opts.series : D.series(id, tf);
    if (!full || full.n < 60) return null;
    at = at === undefined ? full.n - 1 : clamp(at, 59, full.n - 1);
    const s = { t: full.t.subarray(0, at + 1), o: full.o.subarray(0, at + 1), h: full.h.subarray(0, at + 1), l: full.l.subarray(0, at + 1), c: full.c.subarray(0, at + 1), v: full.v.subarray(0, at + 1), n: at + 1 };
    const x = I.all(s);
    const vwap = tf === '15m' || tf === '60m' ? I.vwapSession(s.h, s.l, s.c, s.v, s.t) : I.vwapRoll(s.h, s.l, s.c, s.v, 20);
    const ind = { atr: x.atr, rsi: x.rsi, macd: x.macd, adx: x.adx, st: x.st, bb: x.bb, sma20: x.sma20, sma50: x.sma50, sma200: x.sma200, ema21: x.ema21, rv: x.rv, obv: x.obv, vol20: x.vol20, vwap };
    const structure = I.structure(s, 3);
    const events = P.events(s, { bars: 40 });
    const patterns = P.scan(s);
    const levels = I.levels(s, 200);
    const ctx = { structure, events, patterns, levels, confirmed: {}, weekly: null, hourly: null };
    for (const p of patterns) ctx.confirmed[p.type] = confirmPattern(p, s, ind, at);
    function sliceUpTo(ser, maxT) {
      if (!ser || !ser.n || !Number.isFinite(maxT)) return null;
      let hi = ser.n - 1;
      if (ser.t[hi] <= maxT) return ser;
      let lo = 0, ans = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (ser.t[mid] <= maxT) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      if (ans < 0) return null;
      const len = ans + 1;
      return { id: ser.id || '', t: ser.t.subarray(0, len), o: ser.o.subarray(0, len), h: ser.h.subarray(0, len), l: ser.l.subarray(0, len), c: ser.c.subarray(0, len), v: ser.v.subarray(0, len), n: len };
    }
    const evalTime = s.t[at];
    const evalId = id || full.id || '';
    if (tf === '1D' && evalId) {
      // Build weekly bars strictly from sliced daily bars to avoid any intra-week look-ahead
      ctx.weekly = D.toWeekly(s);
      ctx.hourly = sliceUpTo(D.series(evalId, '60m'), evalTime + 86399999);
    }
    if (tf === '60m' && evalId) {
      ctx.weekly = sliceUpTo(D.series(evalId, '1D'), evalTime);
    }
    const cats = [trendCat(s, ind, at), momentumCat(s, ind, at), volCat(s, ind, at), volumeCat(s, ind, at), priceActionCat(s, ind, at, ctx), mtfCat(s, ind, at, ctx)];
    return SG.plan(evalId, s, ind, cats, ctx, at, tf, opts);
  };

  // decision + trade plan from category scores
  SG.plan = function (id, s, x, cats, ctx, at, tf, opts) {
    opts = opts || {};
    const c = s.c[at], a = x.atr[at] || c * 0.01;
    const active = cats.filter((k) => !k.na);
    const bull = active.filter((k) => k.score >= 0.5).length, bear = active.filter((k) => k.score <= -0.5).length;
    const net = active.reduce((v, k) => v + k.score, 0);
    const minAgree = opts.minAgree || 3;
    let action = 'HOLD', bias = net >= 1 ? 'bullish' : net <= -1 ? 'bearish' : 'neutral';
    if (bull >= minAgree && bull >= bear + 2 && net > 0) action = 'BUY';
    else if (bear >= minAgree && bear >= bull + 2 && net < 0) action = 'SELL';
    const dir = action === 'BUY' ? 1 : action === 'SELL' ? -1 : 0;
    // strongest pattern in the signal direction (for measured targets and invalidation)
    const pats = ctx.patterns.filter((p) => p.dir === dir).sort((p, b) => b.confidence - p.confidence);
    const pat = pats.length ? pats[0] : null;
    const info = D.info(id) || {};
    // ---- trade plan
    let entry = c, stop = null, stopBasis = '';
    if (dir !== 0) {
      const swing = dir > 0 ? ctx.structure.lastSwingLow : ctx.structure.lastSwingHigh;
      const swingStop = swing ? swing.v - dir * 0.5 * a : null;
      const atrStop = c - dir * 2 * a;
      const patStop = pat && pat.invalidation ? pat.invalidation : null;
      const cands = [];
      if (patStop !== null && dir * (c - patStop) > 0 && dir * (c - patStop) <= 3 * a) cands.push({ v: patStop, why: (pat.type + ' invalidation level') });
      if (swingStop !== null && dir * (c - swingStop) > 0 && dir * (c - swingStop) <= 3 * a) cands.push({ v: swingStop, why: (dir > 0 ? 'below' : 'above') + ' the last swing ' + (dir > 0 ? 'low' : 'high') + ' by 0.5 ATR' });
      cands.push({ v: atrStop, why: '2 ATR from entry' });
      cands.sort((p, q) => dir * (c - p.v) - dir * (c - q.v));     // tightest first
      const chosen = cands.find((cd) => dir * (c - cd.v) >= 0.75 * a) || cands[cands.length - 1];
      stop = chosen.v; stopBasis = chosen.why;
      if (pat && pat.status === 'breakout' && dir * (c - pat.breakout) <= 1.5 * a && dir * (c - pat.breakout) > 0) entry = pat.breakout + dir * 0.25 * a;   // pullback entry at the broken level
    }
    const R = dir !== 0 ? Math.abs(entry - stop) : 0;
    const measured = pat && pat.type.includes('Flag') ? (pat.pole ? Math.abs(s.c[pat.pole.i1] - s.c[pat.pole.i0]) : 0) : pat && pat.type.includes('Triangle') ? Math.abs(pat.level - (pat.invalidation || pat.level)) : 0;
    const targets = dir === 0 ? [] : [1, 2, 3].map((m) => {
      const t = m === 3 && measured > 3 * R ? entry + dir * measured : entry + dir * m * R;
      return { name: 'T' + m, price: t, rr: R > 0 ? Math.abs(t - entry) / R : 0, note: m === 3 && measured > 3 * R ? 'pattern measured move' : m + 'R' };
    });
    // ---- confidence
    let conf = 40 + 6 * Math.min(6, dir !== 0 ? dir * net : Math.abs(net));
    const mtf = cats.find((k) => k.key === 'mtf'), vol = cats.find((k) => k.key === 'volume'), mom = cats.find((k) => k.key === 'momentum');
    if (dir !== 0 && mtf && !mtf.na && dir * mtf.score > 0) conf += 10;
    if (dir !== 0 && vol && !vol.na && dir * vol.score >= 0.5) conf += 10;
    if (pat && ctx.confirmed[pat.type] && ctx.confirmed[pat.type].state === 'confirmed') conf += 8;
    if (dir !== 0 && mom && x.rsi[at] !== null && ((dir > 0 && x.rsi[at] >= 70) || (dir < 0 && x.rsi[at] <= 30))) conf -= 10;
    conf = Math.round(clamp(conf, 25, 95));
    // ---- horizon
    let horizon = 'Short-term (days to a few weeks)', horizonWhy = 'Driven by daily momentum and price action';
    if (dir !== 0 && mtf && !mtf.na && dir * mtf.score >= 1) { horizon = 'Positional (weeks to months)'; horizonWhy = 'Weekly and daily trends agree'; }
    if (dir > 0 && horizon.startsWith('Positional') && info.f && info.f.roe !== null && info.f.roe >= 0.12 && info.f.pe && info.f.pe < 60) { horizon = 'Long-term (6 months+)'; horizonWhy = 'Weekly and daily trends agree and the business is profitable (ROE ' + (info.f.roe * 100).toFixed(1) + '%)'; }
    // ---- reasons
    const reasons = [];
    for (const k of active) for (const rr of k.reasons) reasons.push(rr);
    const against = cats.filter((k) => !k.na && dir !== 0 && dir * k.score < 0).map((k) => k.name);
    // ---- position sizing
    const capital = opts.capital || 1000000, riskPct = opts.riskPct || 1;
    const riskAmt = capital * riskPct / 100;
    let qty = 0, lots = 0;
    if (dir !== 0 && R > 0) {
      qty = Math.floor(riskAmt / R);
      if (info.lot) { lots = Math.floor(qty / info.lot); qty = lots * info.lot; }
      qty = Math.min(qty, Math.floor((capital * (opts.maxAllocation || 100) / 100) / entry));
    }
    const f = info.f || {};
    return {
      id, name: info.n || id, tf, at, date: D.barDate(s, at), price: c, action, bias, dir, net: +net.toFixed(2), agree: { bull, bear, total: active.length }, cats,
      entry: entry, stop, stopBasis, riskPerShare: R, targets, confidence: conf,
      confLabel: conf >= 70 ? 'High' : conf >= 55 ? 'Medium' : 'Low',
      reasons, against, horizon, horizonWhy, pattern: pat, patterns: ctx.patterns, events: ctx.events, structure: ctx.structure, levels: ctx.levels,
      sizing: { capital, riskPct, riskAmt, qty, lots, lot: info.lot || null, notional: qty * entry, isFno: !!(info.g && info.g.includes('fno')) },
      indicators: { rsi: x.rsi[at], atr: a, adx: x.adx.adx[at], pdi: x.adx.pdi[at], mdi: x.adx.mdi[at], macd: x.macd.hist[at], st: x.st.dir[at], sma20: x.sma20[at], sma50: x.sma50[at], sma200: x.sma200[at], rv: x.rv[at], bbW: x.bb.width[at] },
      disclaimer: 'Rule-based analysis of public price data, not investment advice. Verify before trading.'
    };
  };

  // scan many symbols (async chunks keep the UI responsive)
  SG.scan = async function (ids, tf, opts, onProgress) {
    const out = [];
    for (let i = 0; i < ids.length; i++) {
      try { const r = SG.evaluate(ids[i], tf, undefined, opts); if (r) out.push(r); } catch (e) { /* skip symbol */ }
      if (onProgress && i % 10 === 0) { onProgress(i + 1, ids.length); await new Promise((r) => setTimeout(r, 0)); }
    }
    if (onProgress) onProgress(ids.length, ids.length);
    return out;
  };
})();


// ===== 60-backtest.js =====
// TradeDesk - backtesting engine: strategies, realistic Indian market costs, performance metrics,
// parameter optimisation with out-of-sample and walk-forward tests, and pattern statistics.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = TD.ind, P = TD.patterns, U = TD.util, D = TD.data, SG = TD.signals;
  const B = (TD.bt = {});

  // Canonical dated statutory & brokerage charge table (shared with src/lib/fnoCore.ts via public/engine/charge-rates.js).
  const _CR = (typeof globalThis !== 'undefined' && globalThis.TD_CHARGE_RATES) || (typeof window !== 'undefined' && window.TD_CHARGE_RATES) || null;
  const _curSched = _CR ? _CR.getSchedule() : null;
  B.CHARGE_RATES = _CR;
  B.COSTS = {
    brokerageFlat: _curSched ? _curSched.brokerageFlat : 20,
    brokeragePct: _curSched ? _curSched.brokeragePct * 100 : 0.03,
    deliveryFree: true,
    sttDelivery: _curSched ? _curSched.stt.equityDeliverySell * 100 : 0.1,
    sttIntradaySell: _curSched ? _curSched.stt.equityIntradaySell * 100 : 0.025,
    sttFuturesSell: _curSched ? _curSched.stt.futuresSell * 100 : 0.05,
    sttOptionsSell: _curSched ? _curSched.stt.optionsSell * 100 : 0.15,
    sttOptionsExercise: _curSched ? _curSched.stt.optionsExercise * 100 : 0.15,
    cttMcxFuturesSell: _curSched ? _curSched.ctt.mcxFuturesSell * 100 : 0.01,
    cttMcxOptionsSell: _curSched ? _curSched.ctt.mcxOptionsSell * 100 : 0.05,
    exchangeEq: _curSched ? _curSched.exchange.NSE.equityDelivery * 100 : 0.00297,
    exchangeFut: _curSched ? _curSched.exchange.NSE.futures * 100 : 0.00173,
    exchangeOpt: _curSched ? _curSched.exchange.NSE.options * 100 : 0.03503,
    sebi: _curSched ? _curSched.sebi * 100 : 0.0001,
    stampDeliveryBuy: _curSched ? _curSched.stampBuy.equityDelivery * 100 : 0.015,
    stampIntradayBuy: _curSched ? _curSched.stampBuy.equityIntraday * 100 : 0.003,
    stampFutBuy: _curSched ? _curSched.stampBuy.futures * 100 : 0.002,
    stampOptBuy: _curSched ? _curSched.stampBuy.options * 100 : 0.003,
    gst: _curSched ? _curSched.gst * 100 : 18,
    slippagePct: 0.05
  };
  B.getSlippageDec = function (asOfDate) {
    const rules = (typeof globalThis !== 'undefined' && globalThis.TD_MARKET_RULES) || null;
    const rows = rules && rules.groups && rules.groups.charges;
    if (!Array.isArray(rows)) return null;
    const d = (asOfDate || new Date().toISOString().slice(0, 10)).slice(0, 10);
    let best = null;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (r && r.key === 'slippage.defaultBps' && r.effectiveFrom <= d && (!best || r.effectiveFrom >= best.effectiveFrom)) {
        best = r;
      }
    }
    return best && isFinite(Number(best.value)) ? Number(best.value) / 10000 : null;
  };
  B.charges = function (px, qty, side, product, C, meta) {
    meta = meta || {};
    const t = px * qty;
    const CR = B.CHARGE_RATES || (typeof globalThis !== 'undefined' && globalThis.TD_CHARGE_RATES) || null;
    if (CR && typeof CR.computeLegCharges === 'function') {
      const hasCustom = C && C !== B.COSTS;
      const opts = {
        tradeDate: meta.tradeDate,
        exchange: meta.exchange,
        isOption: product === 'options' || meta.isOption,
        isExercise: meta.isExercise,
        intrinsicValue: meta.intrinsicValue,
        isAgri: meta.isAgri,
        deliveryFree: hasCustom && C.deliveryFree !== undefined ? C.deliveryFree : B.COSTS.deliveryFree,
      };
      if (hasCustom) {
        if (C.brokerageFlat !== undefined && C.brokerageFlat !== B.COSTS.brokerageFlat) opts.brokerageFlat = C.brokerageFlat;
        if (C.brokeragePct !== undefined && C.brokeragePct !== B.COSTS.brokeragePct) opts.brokeragePct = C.brokeragePct;
        if (product === 'delivery' && C.sttDelivery !== undefined && C.sttDelivery !== B.COSTS.sttDelivery) opts.sttPct = C.sttDelivery;
        else if (product === 'intraday' && C.sttIntradaySell !== undefined && C.sttIntradaySell !== B.COSTS.sttIntradaySell) opts.sttPct = C.sttIntradaySell;
        else if (product === 'futures' && C.sttFuturesSell !== undefined && C.sttFuturesSell !== B.COSTS.sttFuturesSell) opts.sttPct = C.sttFuturesSell;
        else if (product === 'options' && C.sttOptionsSell !== undefined && C.sttOptionsSell !== B.COSTS.sttOptionsSell) opts.sttPct = C.sttOptionsSell;
        if (product === 'futures' && C.exchangeFut !== undefined && C.exchangeFut !== B.COSTS.exchangeFut) opts.exchangePct = C.exchangeFut;
        else if (product === 'options' && C.exchangeOpt !== undefined && C.exchangeOpt !== B.COSTS.exchangeOpt) opts.exchangePct = C.exchangeOpt;
        else if ((product === 'delivery' || product === 'intraday') && C.exchangeEq !== undefined && C.exchangeEq !== B.COSTS.exchangeEq) opts.exchangePct = C.exchangeEq;
        if (C.sebi !== undefined && C.sebi !== B.COSTS.sebi) opts.sebiPct = C.sebi;
        if (C.gst !== undefined && C.gst !== B.COSTS.gst) opts.gstPct = C.gst;
        if (product === 'delivery' && C.stampDeliveryBuy !== undefined && C.stampDeliveryBuy !== B.COSTS.stampDeliveryBuy) opts.stampPct = C.stampDeliveryBuy;
        else if (product === 'intraday' && C.stampIntradayBuy !== undefined && C.stampIntradayBuy !== B.COSTS.stampIntradayBuy) opts.stampPct = C.stampIntradayBuy;
        else if (product === 'futures' && C.stampFutBuy !== undefined && C.stampFutBuy !== B.COSTS.stampFutBuy) opts.stampPct = C.stampFutBuy;
        else if (product === 'options' && C.stampOptBuy !== undefined && C.stampOptBuy !== B.COSTS.stampOptBuy) opts.stampPct = C.stampOptBuy;
      }
      return CR.computeLegCharges(t, side, product, opts);
    }
    throw new Error('TD_CHARGE_RATES (public/engine/charge-rates.js) is required for B.charges');
  };

  // ------------------------------------------------------------------ strategies
  // generate(s, p, helper) -> {entry: Int8Array (+1 long, -1 short), exitLong: Uint8Array, exitShort: Uint8Array, stop?: Float64Array|Array, hold?: number}
  const A = (n) => new Float64Array(n), I8 = (n) => new Int8Array(n), U8 = (n) => new Uint8Array(n);
  const crossUp = (a, b, i) => i > 0 && a[i - 1] !== null && b[i - 1] !== null && a[i] !== null && b[i] !== null && a[i - 1] <= b[i - 1] && a[i] > b[i];
  const xOf = (v) => (v === null || v === undefined ? NaN : v);

  B.STRATEGIES = [
    { id: 'sma_cross', name: 'SMA crossover', params: [{ k: 'fast', l: 'Fast SMA', d: 50, min: 5, max: 100 }, { k: 'slow', l: 'Slow SMA', d: 200, min: 20, max: 300 }], short: false,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), f = I.sma(Array.from(s.c), p.fast), sl = I.sma(Array.from(s.c), p.slow); for (let i = 1; i < n; i++) { if (crossUp(f, sl, i)) e[i] = 1; if (crossUp(sl, f, i)) xL[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'ema_pullback', name: 'EMA 21 pullback in uptrend', params: [{ k: 'trend', l: 'Trend SMA', d: 200, min: 50, max: 300 }, { k: 'rsiMin', l: 'RSI at least', d: 40, min: 20, max: 60 }], short: false,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), c = Array.from(s.c), sma = I.sma(c, p.trend), ema = I.ema(c, 21), rsi = I.rsi(c, 14), sma50 = I.sma(c, 50); for (let i = 1; i < n; i++) { if (sma[i] !== null && ema[i] !== null && rsi[i] !== null && c[i] > sma[i] && s.l[i] <= ema[i] * 1.01 && c[i] > ema[i] && rsi[i] >= p.rsiMin) e[i] = 1; if (sma50[i] !== null && c[i] < sma50[i]) xL[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'rsi_revert', name: 'RSI 2 mean reversion', params: [{ k: 'buyBelow', l: 'Buy when RSI(2) below', d: 10, min: 2, max: 30 }, { k: 'sellAbove', l: 'Sell when RSI(2) above', d: 70, min: 50, max: 95 }], short: false,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), c = Array.from(s.c), r = I.rsi(c, 2), sma = I.sma(c, 200); for (let i = 1; i < n; i++) { if (r[i] !== null && r[i - 1] !== null && r[i - 1] < p.buyBelow && r[i] >= p.buyBelow && (sma[i] === null || c[i] > sma[i])) e[i] = 1; if (r[i] !== null && r[i - 1] !== null && r[i - 1] < p.sellAbove && r[i] >= p.sellAbove) xL[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'macd_cross', name: 'MACD signal cross', params: [{ k: 'filter', l: 'Only above SMA 200', d: 1, min: 0, max: 1, step: 1 }], short: true,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), c = Array.from(s.c), m = I.macd(c), sma = I.sma(c, 200); for (let i = 1; i < n; i++) { const ok = !p.filter || sma[i] === null || c[i] > sma[i]; if (crossUp(m.line, m.signal, i)) { xS[i] = 1; if (ok) e[i] = 1; } if (crossUp(m.signal, m.line, i)) { xL[i] = 1; if (p.filter === 2) e[i] = -1; } } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'donchian', name: 'Donchian channel breakout (Turtle style)', params: [{ k: 'entryN', l: 'Entry lookback (bars)', d: 20, min: 5, max: 60 }, { k: 'exitN', l: 'Exit lookback (bars)', d: 10, min: 3, max: 40 }, { k: 'allowShort', l: 'Also short breakdowns (1 = yes)', d: 0, min: 0, max: 1, step: 1 }], short: true,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), hh = I.highest(Array.from(s.h), p.entryN), ll = I.lowest(Array.from(s.l), p.entryN), xl = I.lowest(Array.from(s.l), p.exitN), xh = I.highest(Array.from(s.h), p.exitN); for (let i = 1; i < n; i++) { if (hh[i - 1] !== null && s.c[i] > hh[i - 1]) e[i] = 1; if (p.allowShort && ll[i - 1] !== null && s.c[i] < ll[i - 1]) e[i] = -1; if (xl[i - 1] !== null && s.c[i] < xl[i - 1]) xL[i] = 1; if (p.allowShort && xh[i - 1] !== null && s.c[i] > xh[i - 1]) xS[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'supertrend', name: 'Supertrend flip', params: [{ k: 'period', l: 'ATR period', d: 10, min: 5, max: 20 }, { k: 'mult', l: 'Multiplier', d: 3, min: 1, max: 5, step: 0.5 }], short: true,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), st = I.supertrend(Array.from(s.h), Array.from(s.l), Array.from(s.c), p.period, p.mult); for (let i = 1; i < n; i++) { if (st.dir[i] === 1 && st.dir[i - 1] === -1) { xS[i] = 1; e[i] = 1; } if (st.dir[i] === -1 && st.dir[i - 1] === 1) { xL[i] = 1; e[i] = -1; } } return { entry: e, exitLong: xL, exitShort: xS, stop: st.line }; } },
    { id: 'bb_revert', name: 'Bollinger band mean reversion', params: [{ k: 'n', l: 'Period', d: 20, min: 10, max: 40 }, { k: 'k', l: 'Bands (std dev)', d: 2, min: 1, max: 3, step: 0.25 }], short: false,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), c = Array.from(s.c), b = I.bbands(c, p.n, p.k); for (let i = 1; i < n; i++) { if (b.lo[i - 1] !== null && c[i - 1] < b.lo[i - 1] && c[i] > b.lo[i]) e[i] = 1; if (b.mid[i] !== null && c[i] >= b.mid[i]) xL[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'vwap_reclaim', name: 'VWAP reclaim with volume', params: [{ k: 'rv', l: 'Min relative volume', d: 1.2, min: 1, max: 3, step: 0.1 }], short: false, intraday: true,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), c = Array.from(s.c), v = Array.from(s.v), vw = I.vwapSession(s.h, s.l, s.c, s.v, s.t), rv = I.relVol(v, 20), ema = I.ema(c, 20); for (let i = 1; i < n; i++) { if (vw[i - 1] !== null && c[i - 1] <= vw[i - 1] && c[i] > vw[i] && rv[i] !== null && rv[i] >= p.rv) e[i] = 1; if (ema[i] !== null && c[i] < ema[i]) xL[i] = 1; } return { entry: e, exitLong: xL, exitShort: xS }; } },
    { id: 'sr_breakout', name: 'Support/resistance breakout with retest', params: [{ k: 'touches', l: 'Minimum pivot touches', d: 2, min: 1, max: 4 }, { k: 'retest', l: 'Require a successful retest first (1 = yes)', d: 0, min: 0, max: 1, step: 1 }, { k: 'hold', l: 'Exit after (bars) if no reverse signal', d: 20, min: 5, max: 60 }], short: true, slow: true,
      gen: (s, p) => { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), ev = P.events(s, { bars: n, lookback: 250 }); const last = {}; for (const z of ev) { if (z.kind === 'breakout' && z.clean && z.touches >= p.touches) { if (p.retest) continue; if (last[z.dir] === undefined || z.i - last[z.dir] > 10) { e[z.i] = z.dir; last[z.dir] = z.i; } } else if (z.kind === 'breakdown' && z.clean && z.touches >= p.touches) { if (p.retest) continue; if (last[-1] === undefined || z.i - last[-1] > 10) { e[z.i] = -1; last[-1] = z.i; } } else if (z.kind === 'retest' && p.retest) { if (last[z.dir] === undefined || z.i - last[z.dir] > 10) { e[z.i] = z.dir; last[z.dir] = z.i; } } else if (z.kind === 'failed-retest') { if (z.dir > 0) xL[z.i] = 1; else if (z.dir < 0) xS[z.i] = 1; } }
        return { entry: e, exitLong: xL, exitShort: xS, hold: p.hold }; } },
    { id: 'pattern_breakout', name: 'Chart-pattern breakout', params: [{ k: 'minConf', l: 'Minimum pattern confidence', d: 50, min: 30, max: 80 }, { k: 'confirm', l: 'Require follow-through candle (1 = yes)', d: 1, min: 0, max: 1, step: 1 }, { k: 'hold', l: 'Exit after (bars)', d: 20, min: 5, max: 60 }], short: true, slow: true,
      gen: function (s, p) { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), last = {}; for (let i = 60; i < n; i++) { const res = P.scan(s, i + 1); for (const pt of res) { if (pt.status !== 'breakout' || pt.confidence < p.minConf) continue; const d = pt.dir || pt.breakDir || 0; if (!d) continue; if (last[pt.type] !== undefined && i - last[pt.type] <= 15) continue; last[pt.type] = i; if (p.confirm) { if (i + 1 < n) { const held = d > 0 ? s.c[i + 1] > pt.breakout : s.c[i + 1] < pt.breakout; if (held) e[i + 1] = d; } } else { e[i] = d; } } } return { entry: e, exitLong: xL, exitShort: xS, hold: p.hold }; } },
    { id: 'signal_engine', name: 'TradeDesk signal engine (BUY / SELL)', params: [{ k: 'minAgree', l: 'Categories that must agree', d: 3, min: 3, max: 5 }, { k: 'horizon', l: 'Exit after (bars)', d: 20, min: 5, max: 60 }], short: true, slow: true,
      gen: function (s, p) { const n = s.n, e = I8(n), xL = U8(n), xS = U8(n), symId = s.id || ''; for (let i = 120; i < n; i += 1) { const r = SG.evaluate(symId, '1D', i, { minAgree: p.minAgree, series: s }); if (!r) continue; if (r.action === 'BUY') e[i] = 1; else if (r.action === 'SELL') e[i] = -1; } return { entry: e, exitLong: xL, exitShort: xS, hold: p.horizon }; } },
    { id: 'custom', name: 'Custom strategy (rule builder)', params: [], short: true, custom: true, gen: null }
  ];
  B.byId = (id) => B.STRATEGIES.find((x) => x.id === id);
  B.defaults = (st) => { const o = {}; for (const p of st.params) o[p.k] = p.d; return o; };

  // custom rule evaluation. rules: [{type, n, v}], logic: 'AND'|'OR'
  B.CONDITIONS = [
    ['cross_above_sma', 'Close crosses above SMA', 'n'], ['cross_below_sma', 'Close crosses below SMA', 'n'], ['above_sma', 'Close above SMA', 'n'], ['below_sma', 'Close below SMA', 'n'],
    ['rsi_above', 'RSI(14) above value', 'v'], ['rsi_below', 'RSI(14) below value', 'v'], ['macd_pos', 'MACD histogram positive', null], ['macd_neg', 'MACD histogram negative', null], ['macd_cross_up', 'MACD crosses above signal', null], ['macd_cross_dn', 'MACD crosses below signal', null],
    ['st_up', 'Supertrend is up', null], ['st_dn', 'Supertrend is down', null], ['breakout_high', 'Close above the highest high of the previous N bars', 'n'], ['breakdown_low', 'Close below the lowest low of the previous N bars', 'n'],
    ['rv_above', 'Relative volume at least', 'v'], ['bb_lower', 'Close below the lower Bollinger band', null], ['bb_upper', 'Close above the upper Bollinger band', null], ['close_up', 'Close above previous close', null], ['close_dn', 'Close below previous close', null], ['structure_up', 'Higher highs and higher lows', null], ['structure_dn', 'Lower highs and lower lows', null]
  ];
  B.evalRule = function (s, i, rule, ctx) {
    const c = s.c, x = ctx;
    switch (rule.type) {
      case 'cross_above_sma': return crossUp(c, x.sma[rule.n], i);
      case 'cross_below_sma': return crossUp(x.sma[rule.n], c, i);
      case 'above_sma': return x.sma[rule.n][i] !== null && c[i] > x.sma[rule.n][i];
      case 'below_sma': return x.sma[rule.n][i] !== null && c[i] < x.sma[rule.n][i];
      case 'rsi_above': return x.rsi[i] !== null && x.rsi[i] > rule.v;
      case 'rsi_below': return x.rsi[i] !== null && x.rsi[i] < rule.v;
      case 'macd_pos': return x.macd.hist[i] !== null && x.macd.hist[i] > 0;
      case 'macd_neg': return x.macd.hist[i] !== null && x.macd.hist[i] < 0;
      case 'macd_cross_up': return crossUp(x.macd.line, x.macd.signal, i);
      case 'macd_cross_dn': return crossUp(x.macd.signal, x.macd.line, i);
      case 'st_up': return x.st.dir[i] === 1;
      case 'st_dn': return x.st.dir[i] === -1;
      case 'breakout_high': return i >= rule.n && c[i] > x.hh[rule.n][i - 1];
      case 'breakdown_low': return i >= rule.n && c[i] < x.ll[rule.n][i - 1];
      case 'rv_above': return x.rv[i] !== null && x.rv[i] >= rule.v;
      case 'bb_lower': return x.bb.lo[i] !== null && c[i] < x.bb.lo[i];
      case 'bb_upper': return x.bb.up[i] !== null && c[i] > x.bb.up[i];
      case 'close_up': return i > 0 && c[i] > c[i - 1];
      case 'close_dn': return i > 0 && c[i] < c[i - 1];
      case 'structure_up': return x.structUp[i] === true;
      case 'structure_dn': return x.structDn[i] === true;
      default: return false;
    }
  };
  B.ruleCtx = function (s, rules) {
    const c = Array.from(s.c), ctx = { sma: {}, hh: {}, ll: {}, rsi: I.rsi(c, 14), macd: I.macd(c), st: I.supertrend(Array.from(s.h), Array.from(s.l), c, 10, 3), bb: I.bbands(c, 20, 2), rv: I.relVol(Array.from(s.v), 20), structUp: new Uint8Array(s.n), structDn: new Uint8Array(s.n) };
    for (const r of rules) { if (r.n && (r.type.includes('sma')) && !ctx.sma[r.n]) ctx.sma[r.n] = I.sma(c, r.n); if (r.n && r.type === 'breakout_high') ctx.hh[r.n] = I.highest(Array.from(s.h), r.n); if (r.n && r.type === 'breakdown_low') ctx.ll[r.n] = I.lowest(Array.from(s.l), r.n); }
    // structure per bar from pivots confirmed at that bar
    const { ph, pl } = I.swing(Array.from(s.h), Array.from(s.l), 3), k = 3;
    let hi = 0, lo = 0;
    const H = [], L = [];
    for (let i = 0; i < s.n; i++) {
      while (hi < ph.length && ph[hi] + k <= i) { H.push({ i: ph[hi], v: s.h[ph[hi]] }); hi++; }
      while (lo < pl.length && pl[lo] + k <= i) { L.push({ i: pl[lo], v: s.l[pl[lo]] }); lo++; }
      const m = H.length, q = L.length;
      ctx.structUp[i] = m >= 2 && q >= 2 && H[m - 1].v > H[m - 2].v && L[q - 1].v > L[q - 2].v;
      ctx.structDn[i] = m >= 2 && q >= 2 && H[m - 1].v < H[m - 2].v && L[q - 1].v < L[q - 2].v;
    }
    return ctx;
  };
  B.customGen = function (s, p) {
    // p: {longRules:[], longLogic, shortRules:[], shortLogic, exitRules:[], exitLogic}
    const n = s.n, e = I8(n), eL = U8(n), eS = U8(n), xL = U8(n), xS = U8(n), ctx = B.ruleCtx(s, (p.longRules || []).concat(p.shortRules || [], p.exitRules || []));
    const evalRules = (rules, logic, i) => { if (!rules || !rules.length) return false; return logic === 'OR' ? rules.some((r) => B.evalRule(s, i, r, ctx)) : rules.every((r) => B.evalRule(s, i, r, ctx)); };
    for (let i = 21; i < n; i++) {
      if (p.exitRules && p.exitRules.length && evalRules(p.exitRules, p.exitLogic, i)) { xL[i] = 1; xS[i] = 1; }
      const lHit = !!(p.longRules && p.longRules.length && evalRules(p.longRules, p.longLogic, i));
      const sHit = !!(p.shortRules && p.shortRules.length && evalRules(p.shortRules, p.shortLogic, i));
      if (lHit) eL[i] = 1;
      if (sHit) eS[i] = 1;
      if (sHit) e[i] = -1;
      else if (lHit) e[i] = 1;
    }
    return { entry: e, longEntry: eL, shortEntry: eS, exitLong: xL, exitShort: xS };
  };

  // ------------------------------------------------------------------ engine
  // run(s, strategy, params, opt) -> result. opt: {from, to, capital, product, costs, allowShort, stopPct, targetPct, atrStop, atrTrail, rr, hold, onBar}
  B.run = function (s, st, params, opt) {
    opt = opt || {};
    const n = s.n, from = Math.max(1, opt.from || 0), to = Math.min(n - 1, opt.to === undefined ? n - 1 : opt.to);
    const C = Object.assign({}, B.COSTS, opt.costs || {}), slip = C.slippagePct / 100, product = opt.product || 'delivery';
    const sig = st.custom ? B.customGen(s, params) : st.gen(s, params);
    const allowShort = opt.allowShort !== undefined ? opt.allowShort : (product === 'delivery' ? false : !!st.short);
    const holdBars = opt.hold > 0 ? opt.hold : (sig.hold > 0 ? sig.hold : 0);
    const cap = opt.capital || 1000000;
    let cash = cap, entry = 0, dir = 0, qty = 0, eq = new Float64Array(n), peak = cap, maxDD = 0, charges = 0, entryCh = 0;
    const trades = [], atrArr = I.atr(Array.from(s.h), Array.from(s.l), Array.from(s.c), 14);
    let inMarket = 0, stopPx = NaN, targetPx = NaN, entryI = -1;
    const sigStopAt = (idx) => {
      if (!sig.stop || idx < 0 || idx >= sig.stop.length) return NaN;
      const v = sig.stop[idx];
      return v !== null && v !== undefined && Number.isFinite(v) ? v : NaN;
    };
    const closePos = (i, px, reason) => {
      const exitSide = dir > 0 ? 'S' : 'B';
      const fill = px * (dir > 0 ? 1 - slip : 1 + slip), ch = opt.zeroCosts ? 0 : B.charges(fill, qty, exitSide, product, C, { tradeDate: s.t[i], exchange: opt.exchange }).total;
      const gross = (dir > 0 ? fill - entry : entry - fill) * qty;
      cash += (dir > 0 ? fill * qty : gross) - ch;           // longs receive the sale proceeds, shorts only the P&L
      charges += ch;
      trades.push({ dir, entryI, exitI: i, entry, exit: fill, qty, pnl: gross - ch - entryCh, gross, charges: ch + entryCh, bars: i - entryI, reason, pct: (gross / (entry * qty)) * 100 });
      dir = 0; qty = 0; stopPx = NaN; targetPx = NaN;
    };
    for (let i = 0; i < n; i++) {
      if (i >= from && i <= to) {
        const d = sig.entry[i - 1];
        const wantLong = sig.longEntry ? !!sig.longEntry[i - 1] : d === 1;
        const wantShort = sig.shortEntry ? !!sig.shortEntry[i - 1] : d === -1;
        const exitLong = sig.exitLong ? sig.exitLong[i - 1] : (sig.exit ? sig.exit[i - 1] : 0);
        const exitShort = sig.exitShort ? sig.exitShort[i - 1] : (sig.exit ? sig.exit[i - 1] : 0);
        let inBar = dir !== 0;

        // Open-of-bar exits: strategy exit signal, opposite entry, or time exit from actual entry bar
        if (dir > 0 && exitLong) closePos(i, s.o[i], 'signal');
        else if (dir < 0 && exitShort) closePos(i, s.o[i], 'signal');
        else if (dir > 0 && wantShort && (!wantLong || allowShort)) closePos(i, s.o[i], allowShort ? 'reverse' : 'signal');
        else if (dir < 0 && wantLong && (!wantShort || !allowShort)) closePos(i, s.o[i], 'reverse');
        if (dir !== 0 && holdBars && i - entryI >= holdBars) closePos(i, s.o[i], 'time');

        // Update trailing stop from prior bar's sig.stop before intraday checks
        if (dir !== 0 && i > entryI) {
          const sStop = sigStopAt(i - 1);
          if (!isNaN(sStop)) {
            stopPx = isNaN(stopPx) ? sStop : (dir > 0 ? Math.max(stopPx, sStop) : Math.min(stopPx, sStop));
          }
        }

        // Entry at open i when flat; with shorting off, short signals never block longs
        if (dir === 0) {
          let openDir = 0;
          if (wantShort && allowShort && !wantLong) openDir = -1;
          else if (wantShort && allowShort && wantLong) openDir = d === -1 ? -1 : 1;
          else if (wantLong) openDir = 1;
          if (openDir !== 0) {
            const fill = s.o[i] * (openDir > 0 ? 1 + slip : 1 - slip);
            let q = Math.floor(cash / fill);
            if (opt.qty) q = Math.min(opt.qty, Math.floor(cash / fill));
            if (q > 0) {
              const entrySide = openDir > 0 ? 'B' : 'S';
              const ch = opt.zeroCosts ? 0 : B.charges(fill, q, entrySide, product, C, { tradeDate: s.t[i], exchange: opt.exchange }).total;
              dir = openDir; entry = fill; qty = q; entryI = i; entryCh = ch; charges += ch;
              if (openDir > 0) cash -= fill * q + ch; else cash -= ch;
              const a = (i > 0 && atrArr[i - 1]) ? atrArr[i - 1] : fill * 0.01;
              let initStop = opt.stopPct ? fill * (1 - openDir * opt.stopPct / 100) : opt.atrStop ? fill - openDir * opt.atrStop * a : NaN;
              const sStop = sigStopAt(i - 1);
              if (!isNaN(sStop)) {
                initStop = isNaN(initStop) ? sStop : (openDir > 0 ? Math.max(initStop, sStop) : Math.min(initStop, sStop));
              }
              stopPx = initStop;
              targetPx = opt.targetPct ? fill * (1 + openDir * opt.targetPct / 100) : (opt.rr && !isNaN(stopPx)) ? fill + openDir * opt.rr * Math.abs(fill - stopPx) : NaN;
              inBar = true;
            }
          }
        }

        // Check stop and target including on the entry bar; assume stop hits first if both are touched
        if (dir !== 0) {
          if (dir > 0) {
            if (!isNaN(stopPx) && s.l[i] <= stopPx) closePos(i, Math.min(s.o[i], stopPx), 'stop');
            else if (!isNaN(targetPx) && s.h[i] >= targetPx) closePos(i, Math.max(s.o[i], targetPx), 'target');
          } else {
            if (!isNaN(stopPx) && s.h[i] >= stopPx) closePos(i, Math.max(s.o[i], stopPx), 'stop');
            else if (!isNaN(targetPx) && s.l[i] <= targetPx) closePos(i, Math.min(s.o[i], targetPx), 'target');
          }
        }

        // ATR trailing stop updated at close of bar i for bar i + 1
        if (dir !== 0 && opt.atrTrail && atrArr[i]) {
          const t = dir > 0 ? s.c[i] - opt.atrTrail * atrArr[i] : s.c[i] + opt.atrTrail * atrArr[i];
          stopPx = dir > 0 ? Math.max(isNaN(stopPx) ? -Infinity : stopPx, t) : Math.min(isNaN(stopPx) ? Infinity : stopPx, t);
        }

        if (dir !== 0 || inBar) inMarket++;
      }
      eq[i] = cash + (dir > 0 ? s.c[i] * qty : dir < 0 ? (entry - s.c[i]) * qty : 0);
      if (i >= from) { peak = Math.max(peak, eq[i]); maxDD = Math.max(maxDD, peak > 0 ? (peak - eq[i]) / peak : 0); }
    }
    if (dir !== 0) {   // open position at the end: marked to the last close, no exit costs
      const gross = (dir > 0 ? s.c[to] - entry : entry - s.c[to]) * qty;
      cash += dir > 0 ? s.c[to] * qty : gross;
      trades.push({ dir, entryI, exitI: to, entry, exit: s.c[to], qty, pnl: gross - entryCh, gross, charges: entryCh, bars: to - entryI, reason: 'open at end (marked to close, no exit costs)', pct: (gross / (entry * qty)) * 100, open: true });
      eq[to] = cash; dir = 0;
    }
    return B.result(s, trades, eq, from, to, cap, charges, inMarket, maxDD, product);
  };

  // Prompt 8 Item E: flag potential unadjusted splits / corporate actions (one-day close move > 35%)
  B.checkCorporateActions = function (s) {
    const flags = [];
    if (!s || s.n < 2) return flags;
    for (let i = 1; i < s.n; i++) {
      if (s.c[i - 1] > 0) {
        const ret = s.c[i] / s.c[i - 1] - 1;
        if (Math.abs(ret) > 0.35) {
          flags.push({ i, date: D.barDate(s, i), pct: +(ret * 100).toFixed(2), prev: s.c[i - 1], close: s.c[i] });
        }
      }
    }
    return flags;
  };

  // Prompt 8 Item B: cost & slippage sensitivity at 0x, 1x, 2x
  B.costSensitivity = function (s, st, params, opt) {
    const baseCosts = Object.assign({}, B.COSTS, (opt && opt.costs) || {});
    const mults = [0, 1, 2];
    return mults.map((m) => {
      const scaled = {};
      for (const k of Object.keys(baseCosts)) scaled[k] = typeof baseCosts[k] === 'number' ? baseCosts[k] * m : baseCosts[k];
      const runOpt = Object.assign({}, opt, { costs: scaled, _skipSensitivity: true });
      if (m === 0) runOpt.zeroCosts = true;
      const res = B.run(s, st, params, runOpt);
      return { mult: m + 'x', totalReturn: res.totalReturn, cagr: res.cagr, maxDD: res.maxDD, sharpe: res.sharpe, charges: res.charges, nTrades: res.nTrades };
    });
  };

  B.result = function (s, trades, eq, from, to, cap, charges, inMarket, maxDD, product) {
    const startEq = cap, endEq = eq[to], ret = endEq / startEq - 1;
    const years = Math.max(1 / 365, (s.t[to] - s.t[from]) / (365 * 86400000));
    const cagr = years >= 0.08 && endEq > 0 ? Math.pow(endEq / startEq, 1 / years) - 1 : ret;
    const wins = trades.filter((t) => t.pnl > 0), losses = trades.filter((t) => t.pnl <= 0);
    const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = -losses.reduce((a, t) => a + t.pnl, 0);
    const rets = []; for (let i = from + 1; i <= to; i++) rets.push(eq[i - 1] ? eq[i] / eq[i - 1] - 1 : 0);
    const mean = rets.length ? rets.reduce((a, b) => a + b, 0) / rets.length : 0;
    const sd = rets.length ? Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1)) : 0;
    const dsd = rets.length ? Math.sqrt(rets.reduce((a, b) => a + (b < 0 ? b * b : 0), 0) / rets.length) : 0;
    const bh = s.c[to] / s.c[from] - 1;

    // 95% confidence interval for average trade return (%)
    const tRets = trades.map((t) => t.pct || 0);
    const tMean = tRets.length ? tRets.reduce((a, b) => a + b, 0) / tRets.length : 0;
    const tSd = tRets.length > 1 ? Math.sqrt(tRets.reduce((a, b) => a + (b - tMean) ** 2, 0) / (tRets.length - 1)) : 0;
    const tHalfCi = tRets.length > 1 ? 1.96 * tSd / Math.sqrt(tRets.length) : null;
    const avgTradeReturnCi95 = tHalfCi !== null ? { mean: tMean, lo: tMean - tHalfCi, hi: tMean + tHalfCi } : null;

    // NIFTY50 benchmark on matched dates
    let benchReturn = null;
    try {
      const n50 = D.S && D.S.px ? D.series('NIFTY50', '1D') : null;
      if (n50 && n50.n > 1 && s.t && s.t[from] && s.t[to]) {
        const findAtOrBefore = (ts) => {
          let lo = 0, hi = n50.n - 1, ans = -1;
          while (lo <= hi) { const mid = (lo + hi) >> 1; if (n50.t[mid] <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1; }
          return ans;
        };
        const i0 = findAtOrBefore(s.t[from]), i1 = findAtOrBefore(s.t[to]);
        if (i0 >= 0 && i1 > i0 && n50.c[i0] > 0) benchReturn = (n50.c[i1] / n50.c[i0] - 1) * 100;
      }
    } catch (_) {}

    const sampleWarning = trades.length < 30 ? 'Small sample (< 30 trades): results have wide uncertainty.' : null;
    const corporateActionFlags = B.checkCorporateActions(s);

    return { trades, equity: Array.from(eq.subarray(from, to + 1)), from, to, capital: cap, endEq, totalReturn: ret * 100, cagr: cagr * 100, maxDD: maxDD * 100,
      sharpe: sd > 0 ? mean / sd * Math.sqrt(252) : 0, sortino: dsd > 0 ? mean / dsd * Math.sqrt(252) : 0, volatility: sd * Math.sqrt(252) * 100,
      nTrades: trades.length, winRate: trades.length ? wins.length / trades.length * 100 : 0, avgWin: wins.length ? gw / wins.length : 0, avgLoss: losses.length ? gl / losses.length : 0,
      profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0, expectancy: trades.length ? (gw - gl) / trades.length : 0, avgBars: trades.length ? trades.reduce((a, t) => a + t.bars, 0) / trades.length : 0,
      exposure: inMarket / Math.max(1, to - from + 1) * 100, buyHold: bh * 100, charges, gross: endEq - cap + charges, product,
      benchmarkReturn: benchReturn, sampleWarning, avgTradeReturnCi95, corporateActionFlags };
  };

  // ------------------------------------------------------------------ optimisation / walk-forward
  B.grid = function (s, st, base, pa, va, pb, vb, opt) {
    const rows = [];
    const vbList = pb && vb ? vb : [null];
    for (const a of va) for (const b of vbList) {
      const p = Object.assign({}, base); p[pa] = a; if (pb) p[pb] = b;
      const r = B.run(s, st, p, opt);
      rows.push({ a, b: pb ? b : null, params: p, ret: r.totalReturn, cagr: r.cagr, sharpe: r.sharpe, dd: r.maxDD, trades: r.nTrades, win: r.winRate, pf: isFinite(r.profitFactor) ? r.profitFactor : 99 });
    }
    return rows;
  };
  B.walkForward = function (s, st, base, pa, va, pb, vb, opt) {
    opt = opt || {};
    const folds = opt.folds || 4, oosFrac = opt.oosFrac || 0.15, n = s.n, from0 = opt.from || 0, oosLen = Math.floor((n - from0) * oosFrac);
    const objective = opt.objective || 'sharpe', out = [], cap = opt.capital || 1000000;
    const minTrades = opt.minTrades !== undefined ? opt.minTrades : 5;
    let stitched = [], mult = 1, isCagr = 0;
    for (let f = 0; f < folds; f++) {
      const oosTo = n - 1 - (folds - 1 - f) * oosLen, oosFrom = oosTo - oosLen + 1, isTo = oosFrom - 1, isFrom = from0;
      if (isTo - isFrom < 100) continue;
      const rows = B.grid(s, st, base, pa, va, pb, vb, { ...opt, from: isFrom, to: isTo });
      const valid = rows.filter((x) => x.trades >= minTrades && Number.isFinite(x[objective]));
      if (!valid.length) continue;
      valid.sort((x, y) => (objective === 'dd' ? x.dd - y.dd : y[objective] - x[objective]));
      const best = valid[0];
      const r = B.run(s, st, best.params, { ...opt, from: oosFrom, to: oosTo });
      out.push({ fold: f + 1, isFrom, isTo, oosFrom, oosTo, best: best.params, isCagr: best.cagr, oosRet: r.totalReturn, oosCagr: r.cagr, oosDD: r.maxDD, oosTrades: r.nTrades, oosWin: r.winRate });
      isCagr += best.cagr;
      stitched = stitched.concat(r.equity.map((v) => v * mult));   // each fold starts from the capital, so compound them into one curve
      mult *= r.equity[r.equity.length - 1] / cap;
    }
    const avgIs = out.length ? isCagr / out.length : 0, oosTotal = out.reduce((a, f) => a * (1 + f.oosRet / 100), 1) - 1;
    const oosCagr = out.length ? B.annFrom(oosTotal * 100, s.t[out[0].oosFrom], s.t[out[out.length - 1].oosTo]) : 0;
    return { folds: out, avgIsCagr: avgIs, oosTotal: oosTotal * 100, oosCagr, efficiency: avgIs > 0 ? (oosCagr / avgIs) * 100 : 0, stitched };
  };
  B.annFrom = function (totalPct, t0, t1) { const y = Math.max(1 / 365, (t1 - t0) / (365 * 86400000)); return (Math.pow(1 + totalPct / 100, 1 / y) - 1) * 100; };

  // ------------------------------------------------------------------ pattern statistics
  // occurrences: pattern breakout closes; forward returns from the next open to the close 5/10/20 bars later, net of costs
  B.patternStats = async function (ids, opt, onProgress) {
    opt = opt || {};
    const tf = opt.tf || '1D', bars = opt.bars || 250, minConf = opt.minConf || 40, types = opt.types || P.LIST, res = {};
    for (const t of types) res[t] = { n: 0, wins: [0, 0, 0], sum: [0, 0, 0], rets: [[], [], []], dirs: {} };
    const hold = [5, 10, 20];
    const slipDec = opt.slippageDec !== undefined && isFinite(Number(opt.slippageDec))
      ? Number(opt.slippageDec)
      : B.getSlippageDec();
    if (slipDec === null) {
      const emptyRows = [];
      emptyRows.randomBaseline = hold.map((hh) => ({ bars: hh, n: 0, avg: 0, win: 0 }));
      emptyRows.excludedCorporateActions = [];
      emptyRows.rulesError = 'Market rules not loaded: slippage.defaultBps unavailable from /api/config/rules.';
      emptyRows.survivorshipNotice = "Today's constituents are survivorship-biased.";
      return emptyRows;
    }
    const excludedCorpActions = [];
    // Track non-overlapping random baseline returns on matched dates
    const randWins = [0, 0, 0], randSum = [0, 0, 0], randN = [0, 0, 0];
    const nonOverlapUntil = {};
    for (let k = 0; k < ids.length; k++) {
      const s = D.series(ids[k], tf);
      if (!s || s.n < 80) continue;
      // Prompt 8 Item E: exclude series with unverified >35% one-day moves from stats
      const caFlags = B.checkCorporateActions(s);
      if (caFlags.length > 0 && !opt.includeUnverifiedMoves) {
        excludedCorpActions.push({ id: ids[k], flags: caFlags });
        continue;
      }
      const start = Math.max(60, s.n - bars), last = {};
      for (let i = start; i < s.n - 1; i++) {
        const found = P.scan(s, i + 1, { only: types });
        for (const p of found) {
          const d = p.dir || p.breakDir || 0;
          if (p.status !== 'breakout' || !d || p.confidence < minConf) continue;
          if (last[p.type] !== undefined && i - last[p.type] <= 15) continue;
          // Non-overlapping guard for baseline comparison
          const keyNo = ids[k] + '|' + p.type;
          if (nonOverlapUntil[keyNo] !== undefined && i < nonOverlapUntil[keyNo]) continue;
          nonOverlapUntil[keyNo] = i + 20;
          last[p.type] = i;
          const entry = s.o[i + 1] * (1 + slipDec);
          for (let h = 0; h < 3; h++) {
            const j = i + 1 + hold[h];
            if (j >= s.n) continue;
            const exit = s.c[j] * (1 - slipDec), r = d * (exit / entry - 1) * 100 - 0.02;
            const o = res[p.type]; o.n += h === 0 ? 1 : 0; if (r > 0) o.wins[h]++; o.sum[h] += r; o.rets[h].push(r);
            // Random-entry baseline on the exact same date & holding window across the next available direction (deterministic long baseline)
            const rBase = (exit / entry - 1) * 100 - 0.02;
            randN[h]++; randSum[h] += rBase; if (rBase > 0) randWins[h]++;
          }
          res[p.type].dirs[d > 0 ? 'up' : 'down'] = (res[p.type].dirs[d > 0 ? 'up' : 'down'] || 0) + 1;
        }
      }
      if (onProgress && k % 2 === 0) { onProgress(k + 1, ids.length); await new Promise((r) => setTimeout(r, 0)); }
    }
    const rows = [];
    for (const t of types) {
      const o = res[t]; if (!o.n) continue;
      rows.push({ type: t, n: o.n, dirs: o.dirs, h: hold.map((hh, h) => { const arr = o.rets[h]; const avg = arr.length ? o.sum[h] / arr.length : 0; const sorted = arr.slice().sort((a, b) => a - b); return { bars: hh, avg, median: sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0, win: arr.length ? o.wins[h] / arr.length * 100 : 0, total: o.sum[h] }; }) });
    }
    rows.sort((a, b) => b.n - a.n);
    rows.randomBaseline = hold.map((hh, h) => ({
      bars: hh,
      n: randN[h],
      avg: randN[h] ? randSum[h] / randN[h] : 0,
      win: randN[h] ? (randWins[h] / randN[h]) * 100 : 0,
    }));
    rows.excludedCorporateActions = excludedCorpActions;
    rows.survivorshipNotice = "Today's constituents are survivorship-biased.";
    return rows;
  };
})();


// ===== 70-options.js =====
// TradeDesk - derivatives & options analytics.
// Real-time option chains are not freely redistributable, so the built-in chain is a MODELLED chain
// (Black-Scholes prices and Greeks from a historical-volatility proxy) and clearly labelled as such.
// Import a broker/NSE option-chain CSV to get OI, PCR, max pain and OI-buildup analytics.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = TD.ind, U = TD.util, D = TD.data;
  const O = (TD.opt = {});

  const normPdf = (x) => Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
  const normCdf = (x) => { const t = 1 / (1 + 0.2316419 * Math.abs(x)); const d = 0.3989423 * Math.exp(-x * x / 2); const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x > 0 ? 1 - p : p; };

  O.bs = function (type, S, K, T, r, vol, q) {
    if (T <= 0 || vol <= 0) { const intr = type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S); return { price: intr, delta: type === 'CE' ? (S > K ? 1 : 0) : (K > S ? -1 : 0), gamma: 0, vega: 0, theta: 0, rho: 0 }; }
    q = q || 0;
    const sq = vol * Math.sqrt(T), d1 = (Math.log(S / K) + (r - q + vol * vol / 2) * T) / sq, d2 = d1 - sq, df = Math.exp(-r * T), dq = Math.exp(-q * T);
    const call = type === 'CE';
    const price = call ? S * dq * normCdf(d1) - K * df * normCdf(d2) : K * df * normCdf(-d2) - S * dq * normCdf(-d1);
    const delta = call ? dq * normCdf(d1) : -dq * normCdf(-d1);
    const gamma = dq * normPdf(d1) / (S * sq);
    const vega = S * dq * normPdf(d1) * Math.sqrt(T) / 100;                       // per 1 vol point
    const theta = (call ? (-S * dq * normPdf(d1) * vol / (2 * Math.sqrt(T)) - r * K * df * normCdf(d2) + q * S * dq * normCdf(d1)) : (-S * dq * normPdf(d1) * vol / (2 * Math.sqrt(T)) + r * K * df * normCdf(-d2) - q * S * dq * normCdf(-d1))) / 365;   // per day
    const rho = (call ? K * T * df * normCdf(d2) : -K * T * df * normCdf(-d2)) / 100;   // per 1 rate point
    return { price, delta, gamma, vega, theta, rho, d1, d2 };
  };
  O.iv = function (type, S, K, T, r, price) {
    let lo = 0.005, hi = 5;
    const intrinsic = type === 'CE' ? Math.max(0, S - K) : Math.max(0, K - S);
    if (price < intrinsic) return null;
    for (let i = 0; i < 80; i++) { const mid = (lo + hi) / 2; if (O.bs(type, S, K, T, r, mid).price > price) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
  };
  O.daysToExpiry = (expiryIso, fromMs) => Math.max(0, (Date.parse(expiryIso) + 570 * 60000 - (fromMs === undefined ? Date.now() : fromMs)) / 86400000);   // expiry at 15:30 IST

  O.strikeInterval = (p) => (p <= 50 ? 0.5 : p <= 100 ? 1 : p <= 250 ? 2.5 : p <= 500 ? 5 : p <= 1000 ? 10 : p <= 2500 ? 20 : 50);
  O.roundStrike = (p, iv) => Math.round(p / iv) * iv;
  // last Tuesday of the month (NSE monthly expiry convention) for the next n months
  O.lastTuesday = function (n, fromDate) {
    const out = [], d = fromDate ? new Date(fromDate) : new Date();
    for (let m = 0; m < n; m++) {
      const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + m + 1, 1));
      let day = new Date(x.getTime() - 86400000);
      while (day.getUTCDay() !== 2) day = new Date(day.getTime() - 86400000);
      if (day >= d) out.push(day.toISOString().slice(0, 10));
    }
    return out;
  };

  // modelled chain for an underlying
  O.modelChain = function (id, opt) {
    opt = opt || {};
    const q = D.quote(id); if (!q) return null;
    const info = D.info(id) || {}, S = q.c;
    const r = (opt.rate === undefined ? (D.S.policy.rbi ? D.S.policy.rbi.repo / 100 : 0.06) : opt.rate);
    const s = D.series(id, '1D');
    const hv = I.annVol(Array.from(s.c), opt.volLookback || 60) || 25;
    const iv = opt.iv !== undefined ? opt.iv : hv * (opt.ivMult || 1.1);
    const isIdx = info.k === 'in_idx';
    const ykey = { NIFTY50: 'NIFTY', NIFTYBANK: 'BANKNIFTY', NIFTYNXT50: 'NIFTYNXT50', NIFTYMID50: 'MIDCPNIFTY' }[id];
    let exps = [];
    if (ykey && D.S.fno.exp[ykey]) exps = D.S.fno.exp[ykey].slice(0, 4);
    else exps = O.lastTuesday(3);
    const asofMs = q.t + 570 * 60000;                    // as-of the snapshot date, not today
    const ivStrike = O.strikeInterval(S), n = opt.width || 6;
    const rows = [];
    for (let k = -n; k <= n; k++) {
      const K = Math.round((S + k * ivStrike) * 100) / 100;
      const row = { strike: K, itm: K < S ? 'CE' : 'PE' };
      for (let e = 0; e < exps.length; e++) {
        const T = O.daysToExpiry(exps[e], asofMs) / 365;
        const ce = O.bs('CE', S, K, T, r, iv / 100), pe = O.bs('PE', S, K, T, r, iv / 100);
        row['ce' + e] = ce; row['pe' + e] = pe;
      }
      rows.push(row);
    }
    const lot = info.lot || (ykey && D.S.fno.idx[ykey] ? parseFloat(D.S.fno.idx[ykey]) : null);
    return { id, spot: S, asof: D.asof(), r, iv, hv, expiries: exps, rows, lot, isIdx, modelled: true, strikeInterval: ivStrike, ivNote: 'IV = 60-day realised (historical) volatility × 1.1; not market-implied IV' };
  };

  // ---- imported chain (NSE / broker CSV) ----------------------------------------------------------
  // Accepted headers (case-insensitive, spaces/underscores ignored): expiry, strike, and any of
  // ce_oi, ce_chng_oi, ce_volume, ce_iv, ce_ltp, pe_ltp, pe_iv, pe_volume, pe_chng_oi, pe_oi
  const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  O.parseChain = function (text) {
    const rows = U.csvParse(text);
    if (rows.length < 2) throw new Error('No rows');
    const head = rows[0].map(norm);
    const col = (...names) => { for (const nm of names) { const i = head.findIndex((h) => h === nm || (h.includes(nm) && nm.length > 3)); if (i >= 0) return i; } return -1; };
    const ci = { exp: col('expiry', 'expirydate'), strike: col('strikeprice', 'strike'),
      ceOi: col('ceoi', 'ceopenint', 'openintce'), ceChg: col('cechngoi', 'cechangeoi', 'cechgdoi'), ceVol: col('cevolume', 'cevol'), ceIv: col('ceiv'), ceLtp: col('celtp', 'celastprice', 'ceclose'),
      peLtp: col('peltp', 'pelastprice', 'peclose'), peIv: col('peiv'), peVol: col('pevolume', 'pevol'), peChg: col('pechngoi', 'pechangeoi', 'pechgdoi'), peOi: col('peoi', 'peopenint', 'openintpe') };
    if (ci.strike < 0 || ci.ceOi < 0 || ci.peOi < 0) throw new Error('Need Strike Price, CE OI and PE OI columns (see the import help)');
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r], K = parseFloat(row[ci.strike]);
      if (!isFinite(K)) continue;
      const num = (i) => (i >= 0 && row[i] !== undefined && row[i] !== '' && isFinite(parseFloat(String(row[i]).replace(/,/g, ''))) ? parseFloat(String(row[i]).replace(/,/g, '')) : null);
      const d = ci.exp >= 0 ? Date.parse(row[ci.exp].replace(/\//g, '-')) : NaN;
      out.push({ expiry: isNaN(d) ? 'imported' : new Date(d).toISOString().slice(0, 10), strike: K,
        ceOi: num(ci.ceOi), ceChg: num(ci.ceChg), ceVol: num(ci.ceVol), ceIv: num(ci.ceIv) === null ? null : num(ci.ceIv) > 3 ? num(ci.ceIv) : num(ci.ceIv) * 100, ceLtp: num(ci.ceLtp),
        peOi: num(ci.peOi), peChg: num(ci.peChg), peVol: num(ci.peVol), peIv: num(ci.peIv) === null ? null : num(ci.peIv) > 3 ? num(ci.peIv) : num(ci.peIv) * 100, peLtp: num(ci.peLtp) });
    }
    if (!out.length) throw new Error('No strikes could be read');
    return out;
  };
  O.chainStats = function (rows, spot) {
    const sum = (k) => rows.reduce((a, r) => a + (r[k] || 0), 0);
    const ceOi = sum('ceOi'), peOi = sum('peOi');
    const pcr = ceOi > 0 ? peOi / ceOi : null;
    let maxPain = null, best = Infinity;
    for (const r of rows) {
      let pay = 0;
      for (const x of rows) { pay += Math.max(0, r.strike - x.strike) * (x.ceOi || 0) + Math.max(0, x.strike - r.strike) * (x.peOi || 0); }
      if (pay < best) { best = pay; maxPain = r.strike; }
    }
    const ceChg = sum('ceChg'), peChg = sum('peChg');
    // OI buildup classification for the strike with the largest total OI change
    const build = rows.map((r) => ({ strike: r.strike, ceChg: r.ceChg || 0, peChg: r.peChg || 0, ceOi: r.ceOi || 0, peOi: r.peOi || 0 }));
    const maxCe = rows.reduce((a, r) => ((r.ceOi || 0) > (a.ceOi || 0) ? r : a), rows[0]);
    const maxPe = rows.reduce((a, r) => ((r.peOi || 0) > (a.peOi || 0) ? r : a), rows[0]);
    return { pcr, ceOi, peOi, ceChg, peChg, maxPain, maxCe: maxCe ? maxCe.strike : null, maxPe: maxPe ? maxPe.strike : null, build, spot };
  };
  O.buildupText = function (priceChgPct, oiChg) {
    if (oiChg > 0 && priceChgPct > 0) return 'Long buildup (price up, OI up)';
    if (oiChg < 0 && priceChgPct > 0) return 'Short covering (price up, OI down)';
    if (oiChg < 0 && priceChgPct < 0) return 'Long unwinding (price down, OI down)';
    if (oiChg > 0 && priceChgPct < 0) return 'Short buildup (price down, OI up)';
    return 'Neutral';
  };

  // ---- payoff / strategy builder ----------------------------------------------------------------------
  O.legPayoff = function (leg, xs) { return xs.map((x) => leg.qty * (leg.type === 'CE' ? Math.max(0, x - leg.strike) : leg.type === 'PE' ? Math.max(0, leg.strike - x) : x - leg.strike)); };
  O.payoff = function (legs, spot, lot) {
    if (!legs.length) return null;
    const lo = spot * 0.7, hi = spot * 1.3, N = 121, xs = [], ys = new Array(N).fill(0);
    let premium = 0;
    for (let i = 0; i < N; i++) xs.push(lo + (hi - lo) * i / (N - 1));
    for (const leg of legs) {
      const p = O.legPayoff(leg, xs);
      for (let i = 0; i < N; i++) ys[i] += p[i] - leg.qty * leg.premium;
      premium += leg.qty * leg.premium;
    }
    const maxProfit = Math.max(...ys), maxLoss = Math.min(...ys);
    const breakevens = [];
    for (let i = 1; i < N; i++) if ((ys[i - 1] < 0 && ys[i] >= 0) || (ys[i - 1] > 0 && ys[i] <= 0)) { const t = Math.abs(ys[i - 1]) / (Math.abs(ys[i - 1]) + Math.abs(ys[i]) || 1); breakevens.push(xs[i - 1] + (xs[i] - xs[i - 1]) * t); }
    const risk = Math.abs(Math.min(0, maxLoss)), reward = Math.max(0, maxProfit);
    return { xs, ys, maxProfit, maxLoss, breakevens, premium, rr: risk > 0 ? reward / risk : null, perLot: lot || 1 };
  };
  O.PRESETS = [
    ['Long Call', [{ type: 'CE', m: 1, k: 1.0, qty: 1 }]], ['Long Put', [{ type: 'PE', m: 1, k: 1.0, qty: 1 }]],
    ['Bull Call Spread', [{ type: 'CE', m: 1, k: 1.0, qty: 1 }, { type: 'CE', m: 1, k: 1.05, qty: -1 }]],
    ['Bear Put Spread', [{ type: 'PE', m: 1, k: 1.0, qty: 1 }, { type: 'PE', m: 1, k: 0.95, qty: -1 }]],
    ['Long Straddle', [{ type: 'CE', m: 1, k: 1.0, qty: 1 }, { type: 'PE', m: 1, k: 1.0, qty: 1 }]],
    ['Short Straddle', [{ type: 'CE', m: 1, k: 1.0, qty: -1 }, { type: 'PE', m: 1, k: 1.0, qty: -1 }]],
    ['Long Strangle', [{ type: 'CE', m: 1, k: 1.05, qty: 1 }, { type: 'PE', m: 1, k: 0.95, qty: 1 }]],
    ['Iron Condor', [{ type: 'CE', m: 1, k: 1.05, qty: -1 }, { type: 'CE', m: 1, k: 1.1, qty: 1 }, { type: 'PE', m: 1, k: 0.95, qty: -1 }, { type: 'PE', m: 1, k: 0.9, qty: 1 }]],
    ['Covered Call', [{ type: 'CE', m: 1, k: 1.05, qty: -1 }, { type: 'STOCK', m: 1, k: 1, qty: 1 }]],
    ['Protective Put', [{ type: 'PE', m: 1, k: 0.95, qty: 1 }, { type: 'STOCK', m: 1, k: 1, qty: 1 }]],
    ['Call Butterfly', [{ type: 'CE', m: 1, k: 0.95, qty: 1 }, { type: 'CE', m: 1, k: 1.0, qty: -2 }, { type: 'CE', m: 1, k: 1.05, qty: 1 }]]
  ];
  // resolve a preset into priced legs using the modelled chain (premium = model price)
  O.buildPreset = function (chain, presetIdx) {
    const preset = O.PRESETS[presetIdx], rows = chain.rows, iv = chain.strikeInterval || O.strikeInterval(chain.spot), out = [];
    for (const l of preset[1]) {
      const K = l.type === 'STOCK' ? chain.spot : Math.round(chain.spot * l.k / iv) * iv;
      const row = l.type === 'STOCK' ? { strike: chain.spot } : rows.reduce((a, r) => (Math.abs(r.strike - K) < Math.abs(a.strike - K) ? r : a), rows[0]);
      const price = l.type === 'STOCK' ? chain.spot : (l.type === 'CE' ? row.ce0.price : row.pe0.price);
      out.push({ type: l.type, strike: row.strike, qty: l.qty, premium: price, model: true });
    }
    return out;
  };
  O.STOCK_LEG = 'STOCK';

  // ---- futures fair value / basis ------------------------------------------------------------------
  O.futures = function (spot, days, rate, yieldPct) {
    const T = days / 365, fair = spot * Math.exp((rate - (yieldPct || 0) / 100) * T);
    return { fair, basis: fair - spot, basisPct: (fair / spot - 1) * 100, annualised: T > 0 ? (Math.pow(fair / spot, 1 / T) - 1) * 100 : null };
  };
  O.rollover = function (spot, near, next, daysNear, daysNext) {
    const cost = next - near, pct = spot ? cost / spot * 100 : null;
    const dt = (daysNext - daysNear) / 365;
    return { cost, pct, annualised: dt > 0 && pct !== null ? (Math.pow(1 + pct / 100, 1 / dt) - 1) * 100 : null };
  };

  // draw a payoff profile on a canvas
  O.drawPayoff = function (cv, payoff, spot, legs) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = cv.clientHeight || 300;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
    const pad = { l: 56, r: 16, t: 16, b: 28 };
    const { xs, ys } = payoff;
    let mn = Math.min(...ys, 0), mx = Math.max(...ys, 0);
    const X = (x) => pad.l + (x - xs[0]) / (xs[xs.length - 1] - xs[0]) * (W - pad.l - pad.r);
    const Y = (y) => pad.t + (1 - (y - mn) / (mx - mn || 1)) * (H - pad.t - pad.b);
    g.strokeStyle = '#24324d'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(W - pad.r, Y(0)); g.stroke();
    g.beginPath(); g.moveTo(X(spot), pad.t); g.lineTo(X(spot), H - pad.b); g.stroke();
    g.fillStyle = '#94a3b8'; g.font = '11px sans-serif'; g.textAlign = 'center';
    for (let i = 0; i <= 4; i++) { const x = xs[0] + (xs[xs.length - 1] - xs[0]) * i / 4; g.fillText(U.px(x), X(x), H - 8); }
    g.textAlign = 'right';
    for (let i = 0; i <= 4; i++) { const y = mn + (mx - mn) * i / 4; g.fillText(U.int(y), pad.l - 6, Y(y) + 4); }
    if (legs) for (const leg of legs) { g.strokeStyle = 'rgba(99,102,241,0.35)'; g.lineWidth = 1; g.beginPath(); const p = O.legPayoff(leg, xs); for (let i = 0; i < xs.length; i++) { const y = p[i] - leg.qty * leg.premium; if (i === 0) g.moveTo(X(xs[i]), Y(y)); else g.lineTo(X(xs[i]), Y(y)); } g.stroke(); }
    g.strokeStyle = '#f59e0b'; g.lineWidth = 2.2; g.beginPath();
    for (let i = 0; i < xs.length; i++) { if (i === 0) g.moveTo(X(xs[i]), Y(ys[i])); else g.lineTo(X(xs[i]), Y(ys[i])); }
    g.stroke();
    for (const b of payoff.breakevens) { g.fillStyle = '#b45309'; g.beginPath(); g.arc(X(b), Y(0), 3.5, 0, 7); g.fill(); }
    g.fillStyle = '#fbbf24'; g.font = 'bold 12px sans-serif'; g.textAlign = 'left';
    g.fillText('Payoff at expiry (₹ per share)', pad.l + 4, pad.t + 10);
  };
})();


// ===== 80-chart.js =====
// TradeDesk - canvas candlestick chart: overlays, indicators, pattern drawings, events, user drawings,
// mouse + touch (pan, pinch zoom, tap crosshair). Redrawn only from the visible range (fast on phones).
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const I = TD.ind, P = TD.patterns, U = TD.util, D = TD.data;
  const C = (TD.chart = {});
  const UP = '#22c55e', DN = '#f43f5e', NEUT = '#a78bfa';
  const UP_SOFT = 'rgba(34,197,94,0.13)', DN_SOFT = 'rgba(244,63,94,0.13)', NEUT_SOFT = 'rgba(167,139,250,0.13)';
  const GRID = 'rgba(148,163,184,0.10)', TXT = '#94a3b8';

  function sliceSeries(full, endIdx) {
    if (!full || !full.n) return null;
    const len = Math.max(1, Math.min(full.n, (endIdx === null || endIdx === undefined) ? full.n : (endIdx + 1)));
    if (len >= full.n) return full;
    return {
      t: full.t.subarray(0, len),
      o: full.o.subarray(0, len),
      h: full.h.subarray(0, len),
      l: full.l.subarray(0, len),
      c: full.c.subarray(0, len),
      v: full.v.subarray(0, len),
      n: len,
      imported: full.imported,
      _sliced: true
    };
  }

  function isoAtBar(s, i, tf) {
    if (!s || i < 0 || i >= s.n) return '';
    const ms = s.t[i];
    try {
      if (tf === '1D' || tf === '1W') return new Date(ms).toISOString().slice(0, 10);
      return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
    } catch (e) { return ''; }
  }

  C.mount = function (container, opts) {
    opts = opts || {};
    const st = {
      id: opts.id || 'NIFTY50',
      tf: opts.tf || '1D',
      endIdx: null, // null = live / latest bar
      full: null,
      hover: null,
      yScale: 1.28, // >1 squeezes candles vertically for crisp pattern/label breathing room
      yOffset: 0, // vertical pan ratio relative to price span
      rightPadBars: 0, // open space to the right during replay movie mode
      anchor: null, // { barIdx, date, name, price, dir }
      maxPatterns: 1, // default 1 focused pattern to prevent clutter/overlap
      overlays: Object.assign({ sma20: true, sma50: false, sma200: true, ema21: false, vwap: false, bb: false, st: false, levels: true, patterns: true, zones: false, events: true }, opts.overlays || {}),
      panes: Object.assign({ volume: true, rsi: false, macd: false }, opts.panes || {}),
      tool: 'cursor',
      draft: null,
      patternFilter: [],
      fullscreen: false
    };
    const root = U.h('div', { class: 'chart-root' });
    const cv = U.h('canvas', { class: 'chart-canvas', style: { touchAction: 'none', display: 'block', width: '100%', height: '100%' } });
    const legend = U.h('div', { class: 'chart-legend' });
    const tip = U.h('div', { class: 'chart-tip', style: { display: 'none' } });
    const tools = U.h('div', { class: 'chart-tools' });
    const wrap = U.h('div', { class: 'chart-wrap' }, legend, cv, tip);
    root.appendChild(tools); root.appendChild(wrap);
    container.appendChild(root);
    const g = cv.getContext('2d');
    let W = 0, H = 0, dpr = 1, layout = null, raf = 0;

    // ---------- data --------------------------------------------------------------------------
    function recomputeSlice(resetView, autoScrollMovie) {
      const full = st.full;
      if (!full || !full.n) { st.s = null; st.x = null; st.vwap = null; st.patterns = []; st.events = []; st.zones = []; st.levelsArr = []; return; }
      const maxIdx = full.n - 1;
      const effIdx = (st.endIdx === null || st.endIdx >= maxIdx) ? null : Math.max(Math.min(59, maxIdx), Math.min(maxIdx, st.endIdx));
      st.endIdx = effIdx;
      const isReplayNow = effIdx !== null && effIdx < maxIdx;
      st.s = sliceSeries(full, effIdx);
      st.x = I.all(st.s);
      st.vwap = st.overlays.vwap ? (st.tf === '15m' || st.tf === '60m' ? I.vwapSession(st.s.h, st.s.l, st.s.c, st.s.v, st.s.t) : I.vwapRoll(st.s.h, st.s.l, st.s.c, st.s.v, 20)) : null;
      st.patterns = st.s.n >= 60 ? P.scan(st.s) : [];
      st.events = (st.s.n >= 60 && st.overlays.events) ? P.events(st.s, { bars: 120 }) : [];
      st.zones = (st.s.n >= 60 && st.overlays.zones) ? P.zones(st.s) : [];
      st.levelsArr = (st.s.n >= 60 && st.overlays.levels) ? I.levels(st.s, 250) : [];
      const n = st.s.n;
      const defaultVis = Math.min(n, st.tf === '15m' ? 88 : st.tf === '60m' ? 84 : 108);
      if (isReplayNow) {
        st.rightPadBars = Math.max(8, Math.round(Math.min(18, defaultVis * 0.16)));
      } else {
        st.rightPadBars = 3;
      }

      if (resetView || st.i1 === undefined) {
        let vis = defaultVis;
        if (st.patterns && st.patterns.length && !isReplayNow) {
          const focusPat = st.patterns[0];
          const needed = n - focusPat.i0 + 18;
          if (needed > vis && needed <= Math.min(n, 200)) vis = needed;
        }
        st.i1 = Math.max(0, n - 1);
        st.i0 = Math.max(0, st.i1 - vis + 1);
      } else if (autoScrollMovie) {
        // Movie replay auto-scroll: always keep the active printing candle framed inside viewport!
        const curVis = Math.max(40, Math.min(Math.max(40, n), st.i1 - st.i0 + 1));
        st.i1 = n - 1;
        st.i0 = Math.max(0, st.i1 - curVis + 1);
        // If we have an anchor pattern date slightly behind us, keep it visible when possible
        if (st.anchor && st.anchor.barIdx >= 0 && st.anchor.barIdx < n && n - st.anchor.barIdx <= 135) {
          const needI0 = Math.max(0, st.anchor.barIdx - 28);
          if (needI0 < st.i0) st.i0 = needI0;
        }
      } else {
        st.i1 = Math.min(n - 1, st.i1);
        st.i0 = Math.max(0, Math.min(st.i0, st.i1 - 10));
      }
      if (st.hover !== null && st.hover >= n) st.hover = n - 1;
    }

    function maybeBackfillDailyGap(symId) {
      if (st.tf !== '1D' || !st.full || !st.full.n || typeof fetch !== 'function') return;
      const lastDate = isoAtBar(st.full, st.full.n - 1, '1D');
      let todayIst = '';
      try { todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); } catch (e) { return; }
      if (!lastDate || !todayIst) return;
      const gapDays = (Date.parse(todayIst + 'T00:00:00Z') - Date.parse(lastDate + 'T00:00:00Z')) / 86400000;
      if (gapDays < 1) return;
      const prevFetch = D._dailyGapFetched.get(symId) || 0;
      if (Date.now() - prevFetch < 5 * 60_000) return;
      D._dailyGapFetched.set(symId, Date.now());
      const fromDay = new Date(Date.parse(lastDate + 'T00:00:00Z') - 86400000 * 3).toISOString().slice(0, 10);
      fetch('/api/live/daily-gap?symbol=' + encodeURIComponent(symId) + '&from=' + encodeURIComponent(fromDay), { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (!d || !d.ok || !Array.isArray(d.bars) || !d.bars.length) return;
          if (st.id !== symId || st.tf !== '1D') return;
          const prevLen = st.full ? st.full.n : 0;
          const wasAtEnd = st.i1 === undefined || st.i1 >= prevLen - 2;
          const added = D.mergeDailyBars(symId, d.bars);
          if (added > 0 || d.bars.length > 0) {
            st.full = D.series(symId, '1D');
            if (st.endIdx === null && wasAtEnd && st.full) {
              const vis = Math.max(40, Math.min(st.full.n, (st.i1 !== undefined && st.i0 !== undefined ? (st.i1 - st.i0 + 1) : 108)));
              st.i1 = st.full.n - 1;
              st.i0 = Math.max(0, st.i1 - vis + 1);
            }
            recomputeSlice(false, false);
            schedule();
            if (opts.onUpdate) opts.onUpdate();
          }
        })
        .catch(() => {});
    }

    function load(keepEnd) {
      st.full = D.series(st.id, st.tf);
      if (!keepEnd) { st.endIdx = null; st.anchor = null; }
      st.drawings = (U.store.get('drawings', {}))[st.id + '|' + st.tf] || [];
      recomputeSlice(true, false);
      if (st.full) { const info = D.info(st.id); st.lot = info && info.lot; }
      if (!keepEnd && st.tf === '1D') maybeBackfillDailyGap(st.id);
    }
    function saveDrawings() { const all = U.store.get('drawings', {}); all[st.id + '|' + st.tf] = st.drawings; U.store.set('drawings', all); }

    // ---------- layout --------------------------------------------------------------------------
    function computeLayout() {
      const padL = 10, padR = 90, padT = 12, padB = 24, gap = 8;
      const panes = [];
      const volH = st.panes.volume ? Math.round(H * 0.11) : 0;
      const rsiH = st.panes.rsi ? Math.round(H * 0.15) : 0;
      const macdH = st.panes.macd ? Math.round(H * 0.15) : 0;
      const fixed = volH + rsiH + macdH + gap * ((st.panes.volume ? 1 : 0) + (st.panes.rsi ? 1 : 0) + (st.panes.macd ? 1 : 0));
      const priceH = Math.max(140, H - padT - padB - fixed);
      let y = padT;
      panes.push({ kind: 'price', y0: y, y1: y + priceH }); y += priceH + gap;
      if (st.panes.volume) { panes.push({ kind: 'volume', y0: y, y1: y + volH }); y += volH + gap; }
      if (st.panes.rsi) { panes.push({ kind: 'rsi', y0: y, y1: y + rsiH }); y += rsiH + gap; }
      if (st.panes.macd) { panes.push({ kind: 'macd', y0: y, y1: y + macdH }); }
      layout = { padL, padR, padT, padB, panes, x0: padL, x1: W - padR, plotW: Math.max(80, W - padL - padR) };
      const nVis = Math.max(1, st.i1 - st.i0 + 1);
      const effSlots = nVis + (st.rightPadBars || 0);
      layout.bw = layout.plotW / effSlots;

      let lo = Infinity, hi = -Infinity;
      for (let i = st.i0; i <= st.i1; i++) {
        lo = Math.min(lo, st.s.l[i]);
        hi = Math.max(hi, st.s.h[i]);
      }
      if (!isFinite(lo) || !isFinite(hi)) { lo = 0; hi = 100; }
      const rawSpan = Math.max(hi - lo, hi * 0.015, 0.5);
      const safeMin = lo - rawSpan * 0.45, safeMax = hi + rawSpan * 0.45;
      const ov = (arr) => {
        if (!arr) return;
        for (let i = st.i0; i <= st.i1; i++) {
          const v = arr[i];
          if (v !== null && v !== undefined && isFinite(v) && v >= safeMin && v <= safeMax) {
            lo = Math.min(lo, v); hi = Math.max(hi, v);
          }
        }
      };
      if (st.overlays.bb) { ov(st.x.bb.up); ov(st.x.bb.lo); }
      if (st.overlays.st) ov(st.x.st.line);
      if (st.overlays.vwap) ov(st.vwap);
      if (st.overlays.patterns && st.patterns.length) {
        const activePats = getVisiblePatterns();
        for (const p of activePats) {
          for (const v of [p.breakout, p.neckline, p.invalidation]) {
            if (isFinite(v) && v >= safeMin && v <= safeMax) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
          }
        }
      }
      for (const d of st.drawings) {
        if (d.type === 'hline' && isFinite(d.p) && d.p >= safeMin && d.p <= safeMax) { lo = Math.min(lo, d.p); hi = Math.max(hi, d.p); }
      }
      const baseSpan = Math.max(hi - lo, hi * 0.01, 0.5);
      // Generous padding + user-adjustable Y-axis squeeze factor (>1 compresses candles vertically)
      const scale = Math.max(0.45, Math.min(4.0, st.yScale || 1.28));
      const scaledSpan = baseSpan * 1.18 * scale;
      const mid = (lo + hi) * 0.5 + (st.yOffset || 0) * scaledSpan;
      layout.lo = mid - scaledSpan * 0.52;
      layout.hi = mid + scaledSpan * 0.48;
      // Compute legend clearance so pattern banners never overlap legend text
      const lgH = legend.offsetHeight || 50;
      layout.safeTop = panes[0].y0 + Math.min(92, Math.max(48, lgH + 12));
    }
    const X = (i) => layout.x0 + (i - st.i0 + 0.5) * layout.bw;
    const Y = (p) => { const pn = layout.panes[0]; return pn.y0 + (1 - (p - layout.lo) / (layout.hi - layout.lo || 1)) * (pn.y1 - pn.y0); };
    const iAt = (x) => st.i0 + Math.floor((x - layout.x0) / layout.bw);
    function getVisiblePatterns() {
      if (!st.patterns || !st.patterns.length) return [];
      const isRep = st.endIdx !== null && st.full && st.endIdx < st.full.n - 1;
      let filtered = st.patterns.filter((p) => !st.patternFilter.length || st.patternFilter.includes(p.type));
      if (!filtered.length && isRep && st.patterns.length) filtered = st.patterns;
      return filtered.slice(0, Math.max(1, Math.min(3, st.maxPatterns || 1)));
    }

    // ---------- drawing helpers -------------------------------------------------------------------
    const axisTags = [];
    function queueAxisTag(y, text, bg, fg, priority) {
      if (!isFinite(y)) return;
      const pn = layout.panes[0];
      if (y < pn.y0 + 4 || y > pn.y1 - 4) return;
      axisTags.push({ y, text, bg, fg: fg || '#0b1120', priority: priority || 1 });
    }
    function flushAxisTags() {
      axisTags.sort((a, b) => b.priority - a.priority);
      const placed = [];
      g.font = 'bold 10px "JetBrains Mono", monospace';
      g.textAlign = 'left';
      for (const tag of axisTags) {
        if (placed.some((py) => Math.abs(py - tag.y) < 15)) continue;
        placed.push(tag.y);
        const h = 15, w = Math.min(layout.padR - 4, Math.max(54, g.measureText(tag.text).width + 10));
        const x = layout.x1 + 2, y = tag.y - h / 2;
        roundRect(x, y, w, h, 3, tag.bg, null);
        g.fillStyle = tag.fg;
        g.fillText(tag.text, x + 5, tag.y + 3.5);
      }
      axisTags.length = 0;
    }
    function roundRect(x, y, w, h, r, fill, stroke) {
      g.beginPath();
      g.moveTo(x + r, y);
      g.arcTo(x + w, y, x + w, y + h, r);
      g.arcTo(x + w, y + h, x, y + h, r);
      g.arcTo(x, y + h, x, y, r);
      g.arcTo(x, y, x + w, y, r);
      g.closePath();
      if (fill) { g.fillStyle = fill; g.fill(); }
      if (stroke) { g.strokeStyle = stroke; g.lineWidth = 1; g.stroke(); }
    }
    function line(arr, color, width, dash, mapY) {
      g.strokeStyle = color; g.lineWidth = width || 1.5; g.setLineDash(dash || []);
      g.beginPath(); let started = false;
      for (let i = st.i0; i <= st.i1; i++) {
        const v = arr[i]; if (v === null || v === undefined || !isFinite(v)) { started = false; continue; }
        const yy = mapY ? mapY(v) : Y(v);
        if (!started) { g.moveTo(X(i), yy); started = true; } else g.lineTo(X(i), yy);
      }
      g.stroke(); g.setLineDash([]);
    }
    function seg(i0, v0, i1, v1, color, dash, width) {
      g.strokeStyle = color; g.lineWidth = width || 1.5; g.setLineDash(dash || []);
      g.beginPath(); g.moveTo(X(i0), Y(v0)); g.lineTo(X(i1), Y(v1)); g.stroke(); g.setLineDash([]);
    }
    function fillRect(i0, i1, lo, hi, color) {
      const x0 = Math.max(layout.x0, X(i0) - layout.bw / 2), x1 = Math.min(layout.x1, X(i1) + layout.bw / 2);
      g.fillStyle = color; g.fillRect(x0, Y(hi), Math.max(1, x1 - x0), Math.max(1, Y(lo) - Y(hi)));
    }
    function shortPivotTag(kind) {
      if (!kind) return '';
      const k = String(kind).toLowerCase();
      if (k === 'left shoulder') return 'LS';
      if (k === 'right shoulder') return 'RS';
      if (k === 'head') return 'HEAD';
      if (k === 'cup low') return 'CUP';
      if (k === 'left rim') return 'RIM';
      if (k === 'right rim') return 'RIM';
      if (k === 'pole start') return 'POLE';
      if (k === 'peak') return 'P';
      if (k === 'trough') return 'T';
      if (k === 'h') return 'H';
      if (k === 'l') return 'L';
      return '';
    }

    // ---------- collision-free label placement helper -------------------------------------------
    const placedBoxes = [];
    function tryPlaceBox(x, y, w, h, pad) {
      const p = pad === undefined ? 3 : pad;
      const box = { x0: x - p, y0: y - p, x1: x + w + p, y1: y + h + p };
      for (const b of placedBoxes) {
        if (box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0) return false;
      }
      placedBoxes.push(box);
      return true;
    }

    // Draw translucent pattern fill BEHIND candlesticks so candles stay razor sharp
    function drawPatternFill(p) {
      const isBull = p.dir > 0, isBear = p.dir < 0;
      const fill = isBull ? 'rgba(34,197,94,0.10)' : isBear ? 'rgba(244,63,94,0.10)' : 'rgba(167,139,250,0.10)';
      const last = st.i1;
      if (p.lines && p.lines.length >= 2) {
        const l0 = p.lines[0], l1 = p.lines[1];
        const isPairShape = /triangle|wedge|flag|channel|rectangle|consolidat/i.test(p.type || '');
        if (isPairShape && l0 && l1) {
          g.save();
          g.fillStyle = fill;
          g.beginPath();
          g.moveTo(X(l0.i0), Y(l0.v0));
          g.lineTo(X(Math.min(l0.i1, last)), Y(l0.v1));
          g.lineTo(X(Math.min(l1.i1, last)), Y(l1.v1));
          g.lineTo(X(l1.i0), Y(l1.v0));
          g.closePath();
          g.fill();
          g.restore();
        }
      }
      if (/double|triple|head|round|cup/i.test(p.type || '') && p.pts && p.pts.length >= 3 && p.neckline !== undefined) {
        const ordered = p.pts.slice().sort((a, b) => a.i - b.i);
        g.save();
        g.fillStyle = fill;
        g.beginPath();
        ordered.forEach((pt, k) => {
          const px = X(pt.i), py = Y(pt.v);
          if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
        });
        g.lineTo(X(ordered[ordered.length - 1].i), Y(p.neckline));
        g.lineTo(X(ordered[0].i), Y(p.neckline));
        g.closePath();
        g.fill();
        g.restore();
      }
      if (p.breakout && p.dir && p.retestZone) {
        fillRect(Math.max(st.i0, p.i0), last, p.retestZone[0], p.retestZone[1], fill);
      }
    }

    function drawPatternLines(p, idx) {
      const isBull = p.dir > 0, isBear = p.dir < 0;
      const col = isBull ? UP : isBear ? DN : NEUT;
      const last = st.i1;
      const pn = layout.panes[0];

      // 1) Connected pivot skeleton for H&S, Double/Triple Top/Bottom, Cup & Handle, Rounding
      const isSkeleton = /head|double|triple|cup|round/i.test(p.type || '');
      if (isSkeleton && p.pts && p.pts.length >= 2) {
        const ordered = p.pts.slice().sort((a, b) => a.i - b.i);
        g.save();
        g.strokeStyle = 'rgba(10,14,23,0.75)';
        g.lineWidth = 4.2;
        g.lineJoin = 'round';
        g.beginPath();
        ordered.forEach((pt, k) => {
          const px = X(pt.i), py = Y(pt.v);
          if (k === 0) g.moveTo(px, py); else g.lineTo(px, py);
        });
        g.stroke();
        g.strokeStyle = col;
        g.lineWidth = 2.2;
        g.stroke();
        g.restore();
      }

      // 2) Pattern boundary trendlines (bold, crisp, glow-backed)
      for (const L of (p.lines || [])) {
        const xEnd = Math.min(L.i1, last);
        g.save();
        g.strokeStyle = 'rgba(10,14,23,0.78)';
        g.lineWidth = 4.4;
        g.beginPath(); g.moveTo(X(L.i0), Y(L.v0)); g.lineTo(X(xEnd), Y(L.v1)); g.stroke();
        g.restore();
        const isNeck = L.label && /neck|rim|breakout/i.test(L.label);
        seg(L.i0, L.v0, xEnd, L.v1, col, isNeck ? [] : [7, 4], isNeck ? 2.3 : 2.1);
      }

      // 3) Neckline / Breakout / Invalidation / Measured-move Target
      if (p.level !== undefined && p.level !== null && !p.neckline && !p.breakout) {
        seg(Math.max(st.i0, p.i0), p.level, last, p.level, col, [4, 4], 1.25);
      }
      if (p.neckline !== undefined) {
        seg(Math.max(st.i0, p.i0), p.neckline, last, p.neckline, '#f8fafc', [], 1.8);
        queueAxisTag(Y(p.neckline), 'NK ' + U.px(p.neckline), '#334155', '#f8fafc', 3);
      }
      if (p.breakout && p.dir) {
        seg(Math.max(st.i0, p.i0), p.breakout, last, p.breakout, col, [6, 3], 1.9);
        queueAxisTag(Y(p.breakout), (p.dir > 0 ? 'BO ' : 'BD ') + U.px(p.breakout), col, '#052e16', 6);
      }
      if (p.invalidation) {
        seg(Math.max(st.i0, p.i0), p.invalidation, last, p.invalidation, '#fb923c', [2, 3], 1.4);
        queueAxisTag(Y(p.invalidation), 'SL ' + U.px(p.invalidation), '#9a3412', '#ffedd5', 2);
      }
      if (p.breakout && p.invalidation && p.dir) {
        const height = Math.abs(p.breakout - p.invalidation);
        const tgt = p.dir > 0 ? p.breakout + height : p.breakout - height;
        if (tgt >= layout.lo && tgt <= layout.hi && height > 0) {
          seg(Math.max(st.i0, p.i1 - 10), tgt, last, tgt, '#38bdf8', [3, 4], 1.3);
          queueAxisTag(Y(tgt), 'TG ' + U.px(tgt), '#0369a1', '#e0f2fe', 4);
        }
      }

      // 4) Pivot anchor dots + collision-free micro-labels
      for (const pt of (p.pts || [])) {
        if (pt.i < st.i0 || pt.i > st.i1) continue;
        const px = X(pt.i), py = Y(pt.v);
        if (py < pn.y0 || py > pn.y1) continue;
        const isHigh = pt.kind === 'H' || pt.kind === 'peak' || String(pt.kind).includes('shoulder') || pt.kind === 'head' || String(pt.kind).includes('rim');
        g.beginPath(); g.arc(px, py, 5, 0, Math.PI * 2); g.fillStyle = '#0f1623'; g.fill();
        g.lineWidth = 2; g.strokeStyle = col; g.stroke();
        g.beginPath(); g.arc(px, py, 1.8, 0, Math.PI * 2); g.fillStyle = '#f8fafc'; g.fill();
        const tg = shortPivotTag(pt.kind);
        if (tg && (p.pts.length <= 8 || (tg !== 'H' && tg !== 'L'))) {
          g.font = 'bold 9.5px "JetBrains Mono", monospace';
          g.textAlign = 'center';
          const tw = g.measureText(tg).width + 8;
          const th = 13;
          const candidates = isHigh ? [py - 20, py - 35, py + 9] : [py + 9, py + 24, py - 20];
          for (const ly of candidates) {
            if (ly < layout.safeTop || ly + th > pn.y1 - 4) continue;
            const lx = Math.max(layout.x0 + 2, Math.min(layout.x1 - tw - 2, px - tw / 2));
            if (tryPlaceBox(lx, ly, tw, th, 2)) {
              roundRect(lx, ly, tw, th, 3, 'rgba(10,14,23,0.92)', col);
              g.fillStyle = '#f8fafc';
              g.fillText(tg, lx + tw / 2, ly + 9.5);
              break;
            }
          }
        }
      }

      // 5) High-contrast pattern banner placed in clearest space AWAY from candles & legend
      const statusTxt = p.status === 'breakout' ? 'BREAKOUT' : 'FORMING';
      const txt = p.type.toUpperCase() + ' · ' + statusTxt + ' · ' + p.confidence + '%';
      g.font = 'bold 10.5px "Plus Jakarta Sans", sans-serif';
      const maxBw = Math.max(80, layout.plotW - 14);
      const bh = 20;
      let labelTxt = txt;
      let bw = g.measureText(labelTxt).width + 18;
      if (bw > maxBw) {
        labelTxt = p.type.toUpperCase() + ' · ' + p.confidence + '%';
        bw = Math.min(maxBw, g.measureText(labelTxt).width + 18);
      }

      const patI0 = Math.max(st.i0, p.i0 !== undefined ? p.i0 : st.i0);
      const patI1 = Math.min(st.i1, p.i1 !== undefined ? p.i1 : st.i1);
      let patHigh = -Infinity;
      let patLow = Infinity;
      for (let i = patI0; i <= patI1; i++) {
        if (st.s.h[i] > patHigh) patHigh = st.s.h[i];
        if (st.s.l[i] < patLow) patLow = st.s.l[i];
      }
      for (const L of (p.lines || [])) {
        if (isFinite(L.v0)) { patHigh = Math.max(patHigh, L.v0); patLow = Math.min(patLow, L.v0); }
        if (isFinite(L.v1)) { patHigh = Math.max(patHigh, L.v1); patLow = Math.min(patLow, L.v1); }
      }
      if (isFinite(p.breakout)) { patHigh = Math.max(patHigh, p.breakout); patLow = Math.min(patLow, p.breakout); }
      if (!isFinite(patHigh)) patHigh = layout.hi;
      if (!isFinite(patLow)) patLow = layout.lo;

      // Score pixel overlap between a candidate box and visible candle highs/lows
      const candleOverlapScore = (bx, by, w, h) => {
        const pad = 4;
        const x0 = bx - pad, x1 = bx + w + pad;
        const y0 = by - pad, y1 = by + h + pad;
        let score = 0;
        const halfW = Math.max(2, layout.bw * 0.5);
        for (let i = st.i0; i <= st.i1; i++) {
          const cx = X(i);
          if (cx + halfW < x0 || cx - halfW > x1) continue;
          const cy0 = Math.min(Y(st.s.h[i]), Y(st.s.l[i])) - 4;
          const cy1 = Math.max(Y(st.s.h[i]), Y(st.s.l[i])) + 4;
          const ox = Math.min(x1, cx + halfW) - Math.max(x0, cx - halfW);
          const oy = Math.min(y1, cy1) - Math.max(y0, cy0);
          if (ox > 0 && oy > 0) score += ox * oy;
        }
        return score;
      };

      const clampX = (x) => Math.max(layout.x0 + 6, Math.min(layout.x1 - bw - 6, x));
      const clampY = (y) => Math.max(pn.y0 + 6, Math.min(pn.y1 - bh - 6, y));
      const patMidX = clampX((X(patI0) + X(patI1)) * 0.5 - bw * 0.5);
      const patLeftX = clampX(X(patI0));
      const patRightX = clampX(X(patI1) - bw);
      const aboveY = Y(patHigh) - bh - 12 - idx * 24;
      const aboveHigherY = Y(patHigh) - bh - 28 - idx * 24;
      const belowY = Y(patLow) + 12 + idx * 24;
      const belowLowerY = Y(patLow) + 28 + idx * 24;

      const rawCandidates = [
        [patMidX, aboveY],
        [patLeftX, aboveY],
        [patRightX, aboveY],
        [patMidX, aboveHigherY],
        [layout.x0 + 8, layout.safeTop + idx * 24],
        [layout.x1 - bw - 8, pn.y0 + 8 + idx * 24],
        [layout.x1 - bw - 8, layout.safeTop + idx * 24],
        [patMidX, belowY],
        [patLeftX, belowY],
        [patRightX, belowLowerY],
        [layout.x0 + 8, pn.y1 - bh - 8 - idx * 24],
        [layout.x1 - bw - 8, pn.y1 - bh - 8 - idx * 24],
      ];

      let chosen = null;
      let bestScore = Infinity;
      const checkPlacedConflict = (bx, by) => {
        const pad = 4;
        const box = { x0: bx - pad, y0: by - pad, x1: bx + bw + pad, y1: by + bh + pad };
        for (const b of placedBoxes) {
          if (box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0) return true;
        }
        return false;
      };
      for (const [rx, ry] of rawCandidates) {
        const bx = clampX(rx);
        const by = clampY(ry);
        if (checkPlacedConflict(bx, by)) continue;
        const score = candleOverlapScore(bx, by, bw, bh);
        if (score === 0) {
          chosen = [bx, by];
          bestScore = 0;
          break;
        }
        if (score < bestScore) {
          bestScore = score;
          chosen = [bx, by];
        }
      }
      if (!chosen) {
        chosen = [clampX(layout.x0 + 8), clampY(layout.safeTop + idx * 24)];
      }
      const [bx, by] = chosen;
      placedBoxes.push({ x0: bx - 4, y0: by - 4, x1: bx + bw + 4, y1: by + bh + 4 });
      roundRect(bx, by, bw, bh, 5, 'rgba(10,14,23,0.94)', col);
      g.fillStyle = col;
      g.beginPath(); g.arc(bx + 8, by + bh / 2, 3, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#f8fafc';
      g.textAlign = 'left';
      g.fillText(labelTxt, bx + 15, by + 13.5);
    }

    function draw() {
      const rNow = wrap.getBoundingClientRect();
      if (rNow.width >= 120 && rNow.height >= 120) {
        const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
        if (Math.abs(rNow.width - W) > 2 || Math.abs(rNow.height - H) > 2 || Math.abs(nextDpr - dpr) > 0.01) {
          W = rNow.width;
          H = rNow.height;
          dpr = nextDpr;
          cv.width = Math.round(W * dpr);
          cv.height = Math.round(H * dpr);
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
        }
      }
      if (!st.s) {
        g.clearRect(0, 0, W, H);
        g.fillStyle = TXT; g.font = '14px sans-serif'; g.textAlign = 'center';
        g.fillText('No price data for this symbol/timeframe', W / 2, H / 2);
        return;
      }
      computeLayout();
      g.clearRect(0, 0, W, H);
      axisTags.length = 0;
      placedBoxes.length = 0;
      const pn = layout.panes[0], s = st.s;
      const isReplay = st.endIdx !== null && st.full && st.endIdx < st.full.n - 1;
      const activePats = st.overlays.patterns ? getVisiblePatterns() : [];

      // Reserve legend box region so no label/banner can ever sit on top of it
      const lgW = legend.offsetWidth || 320, lgH = legend.offsetHeight || 50;
      placedBoxes.push({ x0: 0, y0: 0, x1: lgW + 18, y1: lgH + 14 });

      // Subtle background shading for historical replay mode
      if (isReplay) {
        g.fillStyle = 'rgba(245,158,11,0.025)';
        g.fillRect(layout.x0, pn.y0, layout.plotW, layout.panes[layout.panes.length - 1].y1 - pn.y0);
      }

      // Horizontal price grid + axis labels
      g.font = '10.5px "JetBrains Mono", monospace';
      for (let k = 0; k <= 6; k++) {
        const p = layout.lo + (layout.hi - layout.lo) * k / 6, y = Y(p);
        g.strokeStyle = GRID; g.lineWidth = 1; g.beginPath(); g.moveTo(layout.x0, Math.round(y) + 0.5); g.lineTo(layout.x1, Math.round(y) + 0.5); g.stroke();
        g.fillStyle = TXT; g.textAlign = 'left'; g.fillText(U.px(p), layout.x1 + 6, y + 3.5);
      }

      // Vertical time grid + axis labels
      const nVis = st.i1 - st.i0 + 1, ticks = Math.max(2, Math.min(7, Math.floor(nVis / 14)));
      g.textAlign = 'center'; g.fillStyle = TXT;
      for (let k = 0; k <= ticks; k++) {
        const i = st.i0 + Math.round((nVis - 1) * k / ticks), x = X(i);
        g.strokeStyle = GRID; g.beginPath(); g.moveTo(Math.round(x) + 0.5, pn.y0); g.lineTo(Math.round(x) + 0.5, layout.panes[layout.panes.length - 1].y1); g.stroke();
        g.fillText(axLabel(i), x, H - 7);
      }

      // Right axis vertical divider + subtle Y-squeeze hint
      g.strokeStyle = 'rgba(148,163,184,0.22)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(layout.x1 + 0.5, pn.y0); g.lineTo(layout.x1 + 0.5, layout.panes[layout.panes.length - 1].y1); g.stroke();
      g.fillStyle = 'rgba(148,163,184,0.55)';
      g.font = '9px "JetBrains Mono", monospace';
      g.textAlign = 'left';
      g.fillText('⇅ Y ' + Math.round((st.yScale || 1.28) * 100) + '%', layout.x1 + 6, pn.y0 + 10);

      // ===== CLIPPED PRICE PANE (prevents trendlines/candles/patterns from bleeding into sub-panes) =====
      g.save();
      g.beginPath();
      g.rect(layout.x0, pn.y0, layout.plotW, pn.y1 - pn.y0);
      g.clip();

      // Anchor marker line for watched historical pattern formation
      if (st.anchor && st.anchor.barIdx >= st.i0 && st.anchor.barIdx <= st.i1) {
        const ax = X(st.anchor.barIdx);
        g.save();
        g.strokeStyle = 'rgba(56,189,248,0.8)';
        g.lineWidth = 1.6;
        g.setLineDash([5, 4]);
        g.beginPath(); g.moveTo(ax, pn.y0); g.lineTo(ax, pn.y1); g.stroke();
        g.setLineDash([]);
        const lbl = 'PATTERN: ' + st.anchor.date;
        g.font = 'bold 9.5px "JetBrains Mono", monospace';
        const lw = g.measureText(lbl).width + 10;
        const lx = Math.max(layout.x0 + 4, Math.min(layout.x1 - lw - 4, ax - lw / 2));
        roundRect(lx, pn.y1 - 20, lw, 16, 4, 'rgba(3,105,161,0.92)', '#38bdf8');
        g.fillStyle = '#e0f2fe'; g.textAlign = 'center';
        g.fillText(lbl, lx + lw / 2, pn.y1 - 9);
        g.restore();
      }

      // Layer 1: Supply/Demand Zones & Pattern translucent fills BEHIND candles
      if (st.overlays.zones) {
        for (const z of st.zones) {
          if (z.i1 >= st.i0 - 20) fillRect(z.i0, st.i1, z.lo, z.hi, z.dir > 0 ? UP_SOFT : DN_SOFT);
        }
      }
      for (const p of activePats) drawPatternFill(p);

      // Layer 2: S/R levels (top 3 clean subtle dashed lines)
      if (st.overlays.levels) {
        for (const L of st.levelsArr.slice(0, 3)) {
          if (L.idx > st.i1 || L.price < layout.lo || L.price > layout.hi) continue;
          const lc = L.kind === 'R' ? 'rgba(244,63,94,0.34)' : 'rgba(34,197,94,0.34)';
          seg(Math.max(st.i0, L.idx), L.price, st.i1, L.price, lc, [5, 5], 1);
          queueAxisTag(Y(L.price), L.kind + ' ' + U.px(L.price), L.kind === 'R' ? 'rgba(159,18,57,0.85)' : 'rgba(20,83,45,0.85)', '#f1f5f9', 1);
        }
      }

      // Layer 3: Moving averages / indicators (subtle opacity so candles & patterns lead)
      g.save();
      g.globalAlpha = 0.85;
      const smaCol = { sma20: '#fbbf24', sma50: '#60a5fa', sma200: '#a78bfa', ema21: '#22d3ee' };
      for (const k of ['sma20', 'sma50', 'sma200', 'ema21']) if (st.overlays[k]) line(st.x[k], smaCol[k], 1.3);
      if (st.overlays.vwap && st.vwap) line(st.vwap, '#f472b6', 1.3, [4, 3]);
      if (st.overlays.bb) {
        line(st.x.bb.up, 'rgba(45,212,191,0.6)', 1.0, [3, 3]);
        line(st.x.bb.lo, 'rgba(45,212,191,0.6)', 1.0, [3, 3]);
        line(st.x.bb.mid, 'rgba(45,212,191,0.32)', 1);
      }
      if (st.overlays.st) {
        for (let i = Math.max(st.i0 + 1, 1); i <= st.i1; i++) {
          const v0 = st.x.st.line[i - 1], v1 = st.x.st.line[i];
          if (v0 === null || v1 === null || !isFinite(v0) || !isFinite(v1)) continue;
          g.strokeStyle = st.x.st.dir[i] === 1 ? '#34d399' : '#fb7185';
          g.lineWidth = 1.6;
          g.beginPath(); g.moveTo(X(i - 1), Y(v0)); g.lineTo(X(i), Y(v1)); g.stroke();
        }
      }
      g.restore();

      // Layer 4: Candlesticks (crisp dark-terminal proportions)
      const bw = Math.max(1.8, Math.min(13, layout.bw * 0.68));
      for (let i = st.i0; i <= st.i1; i++) {
        const up = s.c[i] >= s.o[i], col = up ? UP : DN, x = X(i);
        g.strokeStyle = col; g.lineWidth = 1.15;
        g.beginPath(); g.moveTo(x, Y(s.h[i])); g.lineTo(x, Y(s.l[i])); g.stroke();
        g.fillStyle = up ? '#22c55e' : '#f43f5e';
        const y1 = Y(Math.max(s.o[i], s.c[i])), y2 = Y(Math.min(s.o[i], s.c[i]));
        g.fillRect(x - bw / 2, y1, bw, Math.max(1.5, y2 - y1));
      }

      // Layer 5: Last price horizontal dashed guide
      const lastI = s.n - 1, lastC = s.c[lastI], lastPrev = lastI > 0 ? s.c[lastI - 1] : s.o[lastI];
      const lastCol = lastC >= lastPrev ? UP : DN;
      if (lastI >= st.i0 && lastI <= st.i1) {
        g.strokeStyle = lastCol; g.globalAlpha = 0.55; g.setLineDash([2, 3]); g.lineWidth = 1;
        g.beginPath(); g.moveTo(layout.x0, Y(lastC)); g.lineTo(layout.x1, Y(lastC)); g.stroke();
        g.setLineDash([]); g.globalAlpha = 1;
        queueAxisTag(Y(lastC), U.px(lastC), isReplay ? '#f59e0b' : lastCol, '#0b1120', 10);
      }

      // Layer 6: Vivid Pattern Lines, Dots & Collision-Free Labels (clearly ON TOP!)
      activePats.forEach((p, idx) => drawPatternLines(p, idx));

      // Layer 7: Breakout/Breakdown event markers
      if (st.overlays.events) {
        for (const e of st.events) {
          if (e.i < st.i0 || e.i > st.i1) continue;
          const x = X(e.i), col = e.dir > 0 ? UP : DN;
          g.fillStyle = col; g.strokeStyle = col; g.lineWidth = 1.4; g.beginPath();
          const yy = e.kind === 'breakdown' || (e.kind === 'retest' && e.dir < 0) ? Y(s.h[e.i]) - 11 : Y(s.l[e.i]) + 11;
          if (e.kind === 'breakout' || e.kind === 'breakdown') {
            g.moveTo(x, yy); g.lineTo(x - 4, yy + (e.kind === 'breakout' ? 6 : -6)); g.lineTo(x + 4, yy + (e.kind === 'breakout' ? 6 : -6)); g.closePath(); g.fill();
          } else if (e.kind === 'retest') {
            g.arc(x, yy, 3, 0, Math.PI * 2); g.stroke();
          } else {
            g.moveTo(x - 2.5, yy - 2.5); g.lineTo(x + 2.5, yy + 2.5); g.moveTo(x + 2.5, yy - 2.5); g.lineTo(x - 2.5, yy + 2.5); g.stroke();
          }
        }
      }

      // User drawings + draft
      for (const d of st.drawings) drawUser(d);
      if (st.draft) drawUser(st.draft, true);

      // Replay active leading-bar vertical guide
      if (isReplay) {
        const rx = X(st.s.n - 1);
        g.strokeStyle = 'rgba(245,158,11,0.78)'; g.lineWidth = 1.6; g.setLineDash([4, 3]);
        g.beginPath(); g.moveTo(rx, pn.y0); g.lineTo(rx, pn.y1); g.stroke();
        g.setLineDash([]);
      }

      g.restore(); // END price pane clip

      // Flush right-axis tags without overlap
      flushAxisTags();

      // Volume pane
      const vp = layout.panes.find((p) => p.kind === 'volume');
      if (vp) {
        let mx = 0; for (let i = st.i0; i <= st.i1; i++) mx = Math.max(mx, s.v[i]);
        for (let i = st.i0; i <= st.i1; i++) {
          const h = mx ? s.v[i] / mx * (vp.y1 - vp.y0 - 6) : 0;
          g.fillStyle = s.c[i] >= s.o[i] ? 'rgba(34,197,94,0.42)' : 'rgba(244,63,94,0.42)';
          g.fillRect(X(i) - bw / 2, vp.y1 - h, bw, h);
        }
        g.fillStyle = TXT; g.font = '10px "JetBrains Mono", monospace'; g.textAlign = 'left';
        g.fillText('VOL ' + U.vol(s.v[lastI]), layout.x0 + 4, vp.y0 + 11);
      }

      // RSI pane
      const rp = layout.panes.find((p) => p.kind === 'rsi');
      if (rp) {
        const map = (v) => rp.y0 + (1 - v / 100) * (rp.y1 - rp.y0);
        g.fillStyle = 'rgba(167,139,250,0.06)';
        g.fillRect(layout.x0, map(70), layout.plotW, map(30) - map(70));
        for (const gv of [30, 50, 70]) {
          g.strokeStyle = gv === 50 ? GRID : 'rgba(245,158,11,0.4)'; g.setLineDash([3, 3]);
          g.beginPath(); g.moveTo(layout.x0, map(gv)); g.lineTo(layout.x1, map(gv)); g.stroke();
        }
        g.setLineDash([]);
        line(st.x.rsi, '#a78bfa', 1.5, [], map);
        g.fillStyle = TXT; g.font = '10px "JetBrains Mono", monospace'; g.textAlign = 'left';
        g.fillText('RSI 14' + (st.x.rsi[lastI] !== null ? '  ' + st.x.rsi[lastI].toFixed(1) : ''), layout.x0 + 4, rp.y0 + 11);
      }

      // MACD pane
      const mp = layout.panes.find((p) => p.kind === 'macd');
      if (mp) {
        let mx = 0; for (let i = st.i0; i <= st.i1; i++) mx = Math.max(mx, Math.abs(st.x.macd.hist[i] || 0), Math.abs(st.x.macd.line[i] || 0));
        mx = mx || 1;
        const map = (v) => mp.y0 + (1 - (v + mx) / (2 * mx)) * (mp.y1 - mp.y0);
        g.strokeStyle = GRID; g.beginPath(); g.moveTo(layout.x0, map(0)); g.lineTo(layout.x1, map(0)); g.stroke();
        for (let i = st.i0; i <= st.i1; i++) {
          const h = st.x.macd.hist[i]; if (h === null) continue;
          g.fillStyle = h >= 0 ? 'rgba(34,197,94,0.55)' : 'rgba(244,63,94,0.55)';
          const y0 = map(0), y1 = map(h); g.fillRect(X(i) - bw / 2, Math.min(y0, y1), bw, Math.max(1, Math.abs(y1 - y0)));
        }
        line(st.x.macd.line, '#60a5fa', 1.4, [], map);
        line(st.x.macd.signal, '#fbbf24', 1.4, [], map);
        g.fillStyle = TXT; g.font = '10px "JetBrains Mono", monospace'; g.textAlign = 'left';
        g.fillText('MACD 12 26 9', layout.x0 + 4, mp.y0 + 11);
      }

      // Crosshair
      if (st.hover !== null && st.hover >= st.i0 && st.hover <= st.i1) {
        const x = X(st.hover), y = Y(s.c[st.hover]);
        g.strokeStyle = 'rgba(226,232,240,0.45)'; g.lineWidth = 1; g.setLineDash([3, 3]);
        g.beginPath(); g.moveTo(x, layout.padT); g.lineTo(x, layout.panes[layout.panes.length - 1].y1); g.stroke();
        g.beginPath(); g.moveTo(layout.x0, y); g.lineTo(layout.x1, y); g.stroke();
        g.setLineDash([]);
        g.font = 'bold 10px "JetBrains Mono", monospace'; g.textAlign = 'center';
        const txt = axLabel(st.hover, true); const tw = g.measureText(txt).width + 10;
        const bx = Math.max(layout.x0, Math.min(layout.x1 - tw, x - tw / 2));
        roundRect(bx, layout.panes[layout.panes.length - 1].y1 + 4, tw, 16, 3, '#f59e0b', null);
        g.fillStyle = '#0b1120'; g.fillText(txt, bx + tw / 2, layout.panes[layout.panes.length - 1].y1 + 15);
      }

      // Pane borders
      g.strokeStyle = 'rgba(148,163,184,0.18)'; g.lineWidth = 1;
      for (const p of layout.panes) { g.beginPath(); g.moveTo(layout.x0, Math.round(p.y1) + 0.5); g.lineTo(layout.x1, Math.round(p.y1) + 0.5); g.stroke(); }

      drawLegend();
    }

    function drawUser(d, draft) {
      const col = draft ? '#38bdf8' : '#0ea5e9';
      g.strokeStyle = col; g.lineWidth = 1.8; if (draft) g.setLineDash([4, 3]);
      if (d.type === 'hline') { g.beginPath(); g.moveTo(layout.x0, Y(d.p)); g.lineTo(layout.x1, Y(d.p)); g.stroke(); queueAxisTag(Y(d.p), U.px(d.p), '#0284c7', '#e0f2fe', 4); }
      else if (d.type === 'trend' || d.type === 'ray') { g.beginPath(); g.moveTo(X(d.i0), Y(d.p0)); g.lineTo(X(d.i1), Y(d.p1)); if (d.type === 'ray') { const m = (d.p1 - d.p0) / (d.i1 - d.i0 || 1); g.lineTo(X(st.i1), Y(d.p1 + m * (st.i1 - d.i1))); } g.stroke(); }
      else if (d.type === 'rect') { g.fillStyle = 'rgba(14,165,233,0.12)'; const xa = X(d.i0), xb = X(d.i1), ya = Y(Math.max(d.p0, d.p1)), yb = Y(Math.min(d.p0, d.p1)); g.fillRect(Math.min(xa, xb), ya, Math.abs(xb - xa), Math.max(1, yb - ya)); g.strokeRect(Math.min(xa, xb), ya, Math.abs(xb - xa), Math.max(1, yb - ya)); }
      else if (d.type === 'note') { g.fillStyle = col; g.font = 'bold 11px sans-serif'; g.textAlign = 'left'; g.fillText(d.text, X(d.i), Y(d.p) - 6); }
      g.setLineDash([]);
    }
    function axLabel(i, full) {
      const t = st.s.t[i];
      if (st.tf === '1D') return full ? U.dmy(Math.floor(t / 86400000)) : U.dmy(Math.floor(t / 86400000)).replace(/ \d{4}$/, '');
      if (st.tf === '1W') return full ? 'wk ' + U.dmy(Math.floor(t / 86400000)) : U.dmy(Math.floor(t / 86400000)).replace(/ \d{4}$/, '');
      return U.ist(t, true);
    }
    function drawLegend() {
      const s = st.s, i = st.hover !== null && st.hover < s.n ? st.hover : s.n - 1, prev = i > 0 ? s.c[i - 1] : s.o[i];
      const chg = prev ? (s.c[i] / prev - 1) * 100 : 0;
      const isReplay = st.endIdx !== null && st.full && st.endIdx < st.full.n - 1;
      const rows = [];
      rows.push(U.h('div', { class: 'lg-main' },
        U.h('b', { style: { color: '#f8fafc' } }, st.id),
        U.h('span', { class: 'lg-dim' }, ' · ' + st.tf + ' · ' + axLabel(i, true) + ' · '),
        isReplay ? U.h('span', { class: 'badge amber', style: { marginRight: '6px' } }, 'REPLAY') : null,
        U.h('span', { class: 'lg-dim' }, 'O '), U.px(s.o[i]),
        U.h('span', { class: 'lg-dim' }, '  H '), U.px(s.h[i]),
        U.h('span', { class: 'lg-dim' }, '  L '), U.px(s.l[i]),
        U.h('span', { class: 'lg-dim' }, '  C '), U.h('b', { class: 'val ' + U.sgn(chg) }, U.px(s.c[i]) + ' (' + U.pct(chg) + ')'),
        U.h('span', { class: 'lg-dim' }, '  V ' + U.vol(s.v[i]))
      ));
      const chips = [];
      if (st.overlays.sma20 && st.x.sma20[i] !== null) chips.push(U.h('span', { style: { color: '#fbbf24' } }, 'SMA20 ' + U.px(st.x.sma20[i])));
      if (st.overlays.sma50 && st.x.sma50[i] !== null) chips.push(U.h('span', { style: { color: '#60a5fa' } }, 'SMA50 ' + U.px(st.x.sma50[i])));
      if (st.overlays.sma200 && st.x.sma200[i] !== null) chips.push(U.h('span', { style: { color: '#a78bfa' } }, 'SMA200 ' + U.px(st.x.sma200[i])));
      if (st.overlays.ema21 && st.x.ema21[i] !== null) chips.push(U.h('span', { style: { color: '#22d3ee' } }, 'EMA21 ' + U.px(st.x.ema21[i])));
      if (st.overlays.vwap && st.vwap[i] !== null) chips.push(U.h('span', { style: { color: '#f472b6' } }, 'VWAP ' + U.px(st.vwap[i])));
      if (st.overlays.st && st.x.st.line[i] !== null) chips.push(U.h('span', { style: { color: st.x.st.dir[i] === 1 ? '#34d399' : '#fb7185' } }, 'ST ' + U.px(st.x.st.line[i])));
      if (st.x.rsi[i] !== null) chips.push(U.h('span', { class: 'lg-dim' }, 'RSI ' + st.x.rsi[i].toFixed(1)));
      if (st.patterns && st.patterns.length) chips.push(U.h('span', { style: { color: '#fbbf24', fontWeight: '600' } }, st.patterns.length + ' pattern' + (st.patterns.length === 1 ? '' : 's')));
      rows.push(U.h('div', { class: 'lg-sub', style: { display: 'flex', flexWrap: 'wrap', gap: '8px' } }, ...chips));
      U.clear(legend).append(...rows);
    }

    // ---------- interactions (pan X & Y, drag Y-axis to squeeze/expand, zoom wheel) -----------------------
    let ptr = { down: false, x: 0, y: 0, cx: 0, cy: 0, i0: 0, yScale: 1.28, yOffset: 0, mode: 'pan', id: null }, pinch = null, pointers = new Map(), moved = false;
    function schedule() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; draw(); }); }
    function clampRange() { const n = st.s ? st.s.n : 1; const vis = Math.max(10, Math.min(n, st.i1 - st.i0 + 1)); st.i0 = Math.max(0, Math.min(n - vis, st.i0)); st.i1 = st.i0 + vis - 1; }
    function zoomAt(x, factor) {
      if (!st.s || !layout) return;
      const n = st.s.n, center = iAt(x), vis = st.i1 - st.i0 + 1, nv = Math.max(10, Math.min(n, Math.round(vis * factor)));
      const frac = (center - st.i0) / vis;
      st.i0 = Math.round(center - frac * nv); st.i1 = st.i0 + nv - 1; clampRange(); schedule();
    }
    function localPoint(e) {
      const r = cv.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    }
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (!st.s || !layout) return;
      const pt = localPoint(e);
      // Wheel over right Y-axis squeezes/expands Y-axis!
      if (pt.x >= layout.x1) {
        st.yScale = Math.max(0.45, Math.min(4.0, (st.yScale || 1.28) * (e.deltaY > 0 ? 1.12 : 1 / 1.12)));
        schedule();
        return;
      }
      zoomAt(pt.x, e.deltaY > 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });
    cv.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const pt = localPoint(e);
      try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      pointers.set(e.pointerId, { x: pt.x, y: pt.y });
      if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = { d: Math.abs(a.x - b.x), vis: st.i1 - st.i0 + 1 }; return; }
      const onYAxis = layout && pt.x >= layout.x1;
      ptr = {
        down: true,
        x: pt.x,
        y: pt.y,
        cx: e.clientX,
        cy: e.clientY,
        i0: st.i0,
        yScale: st.yScale || 1.28,
        yOffset: st.yOffset || 0,
        mode: onYAxis ? 'yscale' : 'pan',
        id: e.pointerId,
      };
      moved = false;
      if (!onYAxis && st.tool !== 'cursor' && st.s && layout) {
        const i = Math.max(st.i0, Math.min(st.i1, iAt(pt.x))), p = priceAt(pt.y);
        if (st.tool === 'hline') { st.drawings.push({ type: 'hline', p }); saveDrawings(); st.tool = 'cursor'; toolsRender(); schedule(); }
        else if (st.tool === 'erase') { eraseAt(i, p); }
        else { st.draft = { type: st.tool, i0: i, p0: p, i1: i, p1: p }; }
      } else if (!onYAxis && st.tool === 'cursor') {
        cv.style.cursor = 'grabbing';
      }
    });
    cv.addEventListener('pointermove', (e) => {
      if (!layout) return;
      const pt = localPoint(e);
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: pt.x, y: pt.y });
      if (!ptr.down) {
        cv.style.cursor = pt.x >= layout.x1 ? 'ns-resize' : (st.tool === 'cursor' ? 'crosshair' : 'cell');
      }
      if (pinch && pointers.size === 2) { const [a, b] = [...pointers.values()]; const d = Math.abs(a.x - b.x); if (d > 10) { const vis = Math.max(10, Math.min(st.s.n, Math.round(pinch.vis * pinch.d / d))); st.i0 = Math.round((st.i0 + st.i1) / 2 - vis / 2); st.i1 = st.i0 + vis - 1; clampRange(); schedule(); } return; }
      if (ptr.down && e.pointerId === ptr.id && st.s) {
        if (ptr.mode === 'yscale') {
          const dy = e.clientY - ptr.cy;
          // Drag down compresses/squeezes candles; drag up expands candles
          st.yScale = Math.max(0.45, Math.min(4.0, ptr.yScale * Math.exp(dy * 0.008)));
          moved = true;
          schedule();
          return;
        }
        const dx = e.clientX - ptr.cx;
        const dy = e.clientY - ptr.cy;
        if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
        if (st.draft) { st.draft.i1 = Math.max(st.draft.i0, Math.min(st.i1, iAt(pt.x))); st.draft.p1 = priceAt(pt.y); schedule(); return; }
        if (moved) {
          tip.style.display = 'none';
          cv.style.cursor = 'grabbing';
        }
        const bw = Math.max(0.5, layout.bw || 1);
        const shift = Math.round(-dx / bw);
        const vis = st.i1 - st.i0 + 1;
        st.i0 = ptr.i0 + shift;
        st.i1 = st.i0 + vis - 1;
        clampRange();
        const pnH = Math.max(100, (layout.panes[0].y1 - layout.panes[0].y0) || 300);
        st.yOffset = Math.max(-0.85, Math.min(0.85, ptr.yOffset + dy / pnH));
        schedule();
      } else if (st.s && e.pointerType === 'mouse' && pt.x < layout.x1) {
        st.hover = Math.max(st.i0, Math.min(st.i1, iAt(pt.x))); schedule(); showTip(pt.x, pt.y);
      } else if (pt.x >= layout.x1) {
        st.hover = null; tip.style.display = 'none';
      }
    });
    const endPointer = (e) => {
      pointers.delete(e.pointerId); if (pointers.size < 2) pinch = null;
      if (ptr.down && e.pointerId === ptr.id) {
        if (st.draft) { const d = st.draft; if (d.type === 'rect' || d.i1 !== d.i0 || d.p1 !== d.p0) { st.drawings.push(d); saveDrawings(); } st.draft = null; st.tool = 'cursor'; toolsRender(); schedule(); }
        if (!moved && e.pointerType !== 'mouse' && layout && ptr.mode !== 'yscale') {
          const pt = localPoint(e);
          st.hover = st.hover === Math.max(st.i0, Math.min(st.i1, iAt(pt.x))) ? null : Math.max(st.i0, Math.min(st.i1, iAt(pt.x)));
          schedule();
          if (st.hover !== null) showTip(pt.x, pt.y); else tip.style.display = 'none';
        }
        ptr.down = false;
        ptr.id = null;
        if (layout) {
          const pt = localPoint(e);
          cv.style.cursor = pt.x >= layout.x1 ? 'ns-resize' : (st.tool === 'cursor' ? 'crosshair' : 'cell');
        }
      }
    };
    cv.addEventListener('pointerup', endPointer);
    cv.addEventListener('pointercancel', endPointer);
    cv.addEventListener('pointerleave', () => { if (!ptr.down) { st.hover = null; tip.style.display = 'none'; schedule(); } });
    cv.addEventListener('dblclick', (e) => {
      if (layout && e.offsetX >= layout.x1) { st.yScale = 1.28; st.yOffset = 0; schedule(); return; }
      resetRange();
    });
    function priceAt(y) { const pn = layout.panes[0]; if (y < pn.y0 || y > pn.y1) return null; return layout.lo + (1 - (y - pn.y0) / (pn.y1 - pn.y0)) * (layout.hi - layout.lo); }
    function eraseAt(i, p) {
      let best = -1, bd = 1e9;
      st.drawings.forEach((d, k) => { const dd = d.type === 'hline' ? Math.abs(Y(d.p) - Y(p)) : Math.min(Math.abs(X(d.i0) - X(i)), Math.abs(X(d.i1) - X(i))); if (dd < bd) { bd = dd; best = k; } });
      if (best >= 0 && bd < 12) { st.drawings.splice(best, 1); saveDrawings(); st.tool = 'cursor'; toolsRender(); schedule(); }
    }
    function showTip(x, y) {
      const i = st.hover; if (i === null || !st.s || !layout) { tip.style.display = 'none'; return; }
      const s = st.s, prev = i > 0 ? s.c[i - 1] : s.o[i], r = st.patterns.find((p) => i >= p.i0 && i <= p.i1);
      U.clear(tip).append(
        U.h('div', { class: 'tip-date' }, axLabel(i, true)),
        U.h('div', null, 'O ' + U.px(s.o[i]) + '  H ' + U.px(s.h[i]), U.h('br'), 'L ' + U.px(s.l[i]) + '  C ', U.h('b', { class: 'val ' + U.sgn(s.c[i] - prev) }, U.px(s.c[i]))),
        U.h('div', { class: 'tip-dim' }, 'Vol ' + U.vol(s.v[i]) + (st.x.rsi[i] !== null ? ' · RSI ' + st.x.rsi[i].toFixed(1) : '') + (st.x.atr[i] !== null ? ' · ATR ' + st.x.atr[i].toFixed(2) : '')),
        ...(r ? [U.h('div', { class: 'tip-pat' }, r.type + ' · ' + r.status.toUpperCase() + ' (' + r.confidence + '%)')] : [])
      );
      tip.style.display = 'block';
      const tw = tip.offsetWidth, th = tip.offsetHeight, cx = X(i);
      tip.style.left = (cx + 14 + tw > W - layout.padR ? Math.max(8, cx - tw - 14) : cx + 14) + 'px';
      tip.style.top = Math.max(4, Math.min(H - th - 4, y - th / 2)) + 'px';
    }
    function resetRange() {
      if (!st.s) return;
      const n = st.s.n, vis = Math.min(n, st.tf === '15m' ? 88 : st.tf === '60m' ? 84 : 108);
      st.i0 = Math.max(0, n - vis); st.i1 = n - 1; st.yScale = 1.28; st.yOffset = 0; st.hover = null; schedule();
    }

    // ---------- toolbar ---------------------------------------------------------------------------------
    const ovColors = { sma20: '#fbbf24', sma50: '#60a5fa', sma200: '#a78bfa', ema21: '#22d3ee', vwap: '#f472b6', bb: '#2dd4bf', st: '#34d399', levels: '#94a3b8', patterns: '#22c55e', events: '#fbbf24', zones: '#38bdf8' };
    function toolsRender() {
      const tbtn = (key, txt, title) => U.h('button', { class: 'btn sm ct-btn' + (st.tool === key ? ' primary' : ''), title: title || txt, onclick: () => { st.tool = st.tool === key ? 'cursor' : key; toolsRender(); } }, txt);
      const obtn = (key, txt) => {
        const active = !!st.overlays[key];
        return U.h('button', { class: 'btn sm ct-btn' + (active ? ' on' : ''), onclick: () => { st.overlays[key] = !st.overlays[key]; toolsRender(); schedule(); } },
          active ? U.h('span', { class: 'ct-dot', style: { background: ovColors[key] || '#fbbf24' } }) : null, txt);
      };
      const pbtn = (key, txt) => U.h('button', { class: 'btn sm ct-btn' + (st.panes[key] ? ' on' : ''), onclick: () => { st.panes[key] = !st.panes[key]; toolsRender(); schedule(); } }, txt);
      const tfBtn = D.TF.map(([k, lbl]) => U.h('button', { class: 'btn sm ct-btn' + (st.tf === k ? ' primary' : ''), disabled: !D.hasTF(st.id, k), onclick: () => { if (D.hasTF(st.id, k)) { st.tf = k; load(false); toolsRender(); schedule(); if (opts.onTF) opts.onTF(k); if (opts.onUpdate) opts.onUpdate(); } } }, lbl));
      const yBtn = (lbl, title, fn) => U.h('button', { class: 'btn sm ct-btn', title, onclick: fn }, lbl);
      const patCountBtn = U.h('button', { class: 'btn sm ct-btn' + (st.maxPatterns > 1 ? ' on' : ''), title: 'Toggle 1 clean pattern vs up to 2 patterns', onclick: () => { st.maxPatterns = st.maxPatterns === 1 ? 2 : 1; toolsRender(); schedule(); } }, st.maxPatterns === 1 ? '1 Pattern' : '2 Patterns');
      const pngBtn = U.h('button', {
        class: 'btn sm ct-btn',
        title: 'Export chart as PNG image',
        onclick: () => U.canvasPng(cv, (st.id || 'chart') + '_' + (st.tf || '1D') + '.png')
      }, 'PNG');
      const fsBtn = U.h('button', {
        class: 'btn sm ct-btn ct-fs-btn' + (st.fullscreen ? ' primary' : ''),
        title: st.fullscreen ? 'Exit fullscreen (Esc)' : 'Open chart in fullscreen mode',
        onclick: () => toggleFullscreen()
      }, st.fullscreen ? '✕ Exit Fullscreen' : '⛶ Fullscreen');
      U.clear(tools).append(
        U.h('div', { class: 'chart-tools-row' },
          U.h('div', { class: 'ct-group' }, tfBtn),
          U.h('div', { class: 'ct-group' }, tbtn('cursor', 'Pan', 'Pan / crosshair'), tbtn('trend', '╱ Trend', 'Trend line'), tbtn('ray', '↗ Ray', 'Ray'), tbtn('hline', '— Line', 'Horizontal line'), tbtn('rect', '▭ Zone', 'Rectangle / zone'), tbtn('erase', '✕', 'Erase drawing')),
          U.h('div', { class: 'ct-group' },
            yBtn('Y−', 'Squeeze Y-axis (more vertical room)', () => { st.yScale = Math.min(4.0, (st.yScale || 1.28) * 1.22); schedule(); }),
            yBtn('Y+', 'Expand Y-axis (taller candles)', () => { st.yScale = Math.max(0.45, (st.yScale || 1.28) / 1.22); schedule(); }),
            yBtn('Reset View', 'Reset X zoom & Y squeeze', resetRange)
          ),
          U.h('div', { class: 'ct-group', style: { marginLeft: 'auto', paddingRight: '0', borderRight: 'none' } }, pngBtn, fsBtn)
        ),
        U.h('div', { class: 'chart-tools-row' },
          U.h('div', { class: 'ct-group' }, obtn('patterns', 'Patterns'), patCountBtn, obtn('events', 'Breakouts'), obtn('levels', 'S/R'), obtn('zones', 'Zones')),
          U.h('div', { class: 'ct-group' }, obtn('sma20', 'SMA 20'), obtn('sma50', 'SMA 50'), obtn('sma200', 'SMA 200'), obtn('ema21', 'EMA 21'), obtn('vwap', 'VWAP'), obtn('st', 'Supertrend'), obtn('bb', 'BB')),
          U.h('div', { class: 'ct-group' }, pbtn('volume', 'Vol'), pbtn('rsi', 'RSI'), pbtn('macd', 'MACD'))
        )
      );
    }

    function setEndIndex(idx, keepZoom, tickOpts) {
      if (!st.full || !st.full.n) return;
      tickOpts = tickOpts || {};
      const maxIdx = st.full.n - 1;
      const clamped = (idx === null || idx === undefined || idx >= maxIdx) ? null : Math.max(Math.min(59, maxIdx), Math.floor(idx));
      st.endIdx = clamped;
      if (clamped === null && !tickOpts.keepAnchor) st.anchor = null;
      recomputeSlice(!keepZoom, !!tickOpts.autoScroll);
      schedule();
      if (tickOpts.fastTick) {
        if (opts.onTick) opts.onTick();
      } else if (opts.onUpdate) {
        opts.onUpdate();
      }
    }

    function setDate(isoDate) {
      if (!st.full || !st.full.n || !isoDate) { setEndIndex(null, false); return; }
      const target = String(isoDate).slice(0, 10);
      let found = st.full.n - 1;
      for (let i = 0; i < st.full.n; i++) {
        const d = isoAtBar(st.full, i, st.tf);
        if (d <= target) found = i; else break;
      }
      setEndIndex(found >= st.full.n - 1 ? null : found, false);
    }

    function scanHistoricalPatterns(maxLookback, step) {
      const full = st.full;
      if (!full || full.n < 65) return [];
      const lb = maxLookback || Math.min(full.n - 60, st.tf === '1W' ? 180 : 360);
      const sp = step || 3;
      const start = Math.max(60, full.n - lb);
      const seen = new Map();
      const events = [];
      for (let end = start; end <= full.n; end += sp) {
        const list = P.scan(full, end);
        const curIdx = end - 1;
        for (const p of list) {
          const key = p.type + '|' + p.dir + '|' + Math.round((p.breakout || p.level || 0) * 10);
          const prev = seen.get(key);
          if (!prev || curIdx - prev.lastBar > 20 || (prev.status === 'forming' && p.status === 'breakout')) {
            const rec = {
              type: p.type,
              name: p.name || p.type,
              dir: p.dir,
              status: p.status,
              confidence: p.confidence,
              breakout: p.breakout || p.level || null,
              invalidation: p.invalidation || null,
              barIdx: curIdx,
              formBar: Math.max(60, curIdx - 6),
              date: isoAtBar(full, curIdx, st.tf),
              price: full.c[curIdx],
              lastBar: curIdx
            };
            seen.set(key, rec);
            if (!prev || (prev.status === 'forming' && p.status === 'breakout')) events.push(rec);
          } else {
            prev.lastBar = curIdx;
            if (p.confidence > prev.confidence) prev.confidence = p.confidence;
          }
        }
      }
      return events.sort((a, b) => b.barIdx - a.barIdx);
    }

    function resize(force) {
      const r = wrap.getBoundingClientRect();
      // Never shrink the canvas buffer when container is hidden (display:none -> 0x0) or mid-transition
      if (!r || r.width < 120 || r.height < 120) return;
      const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
      if (!force && Math.abs(r.width - W) < 1 && Math.abs(r.height - H) < 1 && Math.abs(nextDpr - dpr) < 0.01) return;
      W = r.width;
      H = r.height;
      dpr = nextDpr;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      schedule();
    }
    const onWinResize = () => resize(false);
    window.addEventListener('resize', onWinResize);
    let prevBodyOverflow = '';
    function onFsKey(e) {
      const tag = (e.target && e.target.tagName) || '';
      if (e.key === 'Escape' && st.fullscreen) {
        toggleFullscreen(false);
      } else if (e.key === ' ' && st.fullscreen && !/INPUT|SELECT|TEXTAREA|BUTTON/.test(tag) && typeof opts.onSpace === 'function') {
        e.preventDefault();
        opts.onSpace();
      }
    }
    function toggleFullscreen(force) {
      const next = force === undefined ? !st.fullscreen : !!force;
      if (next === st.fullscreen) return;
      st.fullscreen = next;
      root.classList.toggle('td-chart-fs', next);
      if (next) {
        prevBodyOverflow = document.body.style.overflow || '';
        document.body.style.overflow = 'hidden';
        window.addEventListener('keydown', onFsKey);
      } else {
        document.body.style.overflow = prevBodyOverflow;
        window.removeEventListener('keydown', onFsKey);
      }
      toolsRender();
      requestAnimationFrame(() => resize(true));
      setTimeout(() => resize(true), 160);
    }
    const ro = new ResizeObserver(() => resize(false)); ro.observe(wrap);
    load(false); toolsRender(); resize(true);
    return {
      setSymbol(id) { st.id = id; load(false); toolsRender(); schedule(); if (opts.onUpdate) opts.onUpdate(); },
      setTF(tf) { if (D.hasTF(st.id, tf)) { st.tf = tf; load(false); toolsRender(); schedule(); if (opts.onUpdate) opts.onUpdate(); } },
      setEndIndex,
      setDate,
      setAnchor(info) { st.anchor = info || null; schedule(); },
      getAnchor() { return st.anchor; },
      setYScale(v) { st.yScale = Math.max(0.45, Math.min(4.0, v)); schedule(); },
      syncSize() { resize(true); },
      toggleFullscreen,
      attachBottomBar(el) { if (el) root.appendChild(el); },
      getEndIndex() { return st.endIdx !== null ? st.endIdx : (st.full ? st.full.n - 1 : 0); },
      getFullCount() { return st.full ? st.full.n : 0; },
      getCloseAt(idx) { return (st.full && idx >= 0 && idx < st.full.n) ? st.full.c[idx] : null; },
      isReplay() { return st.endIdx !== null && st.full && st.endIdx < st.full.n - 1; },
      getDateAt(idx) { return st.full ? isoAtBar(st.full, idx, st.tf) : ''; },
      getSeries() { return st.s; },
      getPatterns() { return st.patterns || []; },
      scanHistoricalPatterns,
      get id() { return st.id; }, get tf() { return st.tf; },
      setPatternFilter(list) { st.patternFilter = list || []; schedule(); },
      overlay(key, v) { st.overlays[key] = v === undefined ? !st.overlays[key] : v; toolsRender(); schedule(); },
      redraw: schedule, destroy() { if (st.fullscreen) toggleFullscreen(false); window.removeEventListener('resize', onWinResize); ro.disconnect(); root.remove(); }
    };
  };

  // small line chart (sparkline) for tables and the dashboard
  C.spark = function (canvas, closes, color, width, height) {
    const dpr = window.devicePixelRatio || 1, W = width || canvas.clientWidth || 120, H = height || canvas.clientHeight || 36;
    canvas.width = W * dpr; canvas.height = H * dpr;
    const g = canvas.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (!closes || closes.length < 2) return;
    let lo = Infinity, hi = -Infinity; for (const v of closes) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const X = (i) => 2 + i / (closes.length - 1) * (W - 4), Y = (v) => 2 + (1 - (v - lo) / (hi - lo || 1)) * (H - 4);
    g.strokeStyle = color; g.lineWidth = 1.4; g.beginPath();
    closes.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v))));
    g.stroke();
    g.lineTo(X(closes.length - 1), H); g.lineTo(X(0), H); g.closePath(); g.fillStyle = color + '22'; g.fill();
  };
})();


// ===== 95-app.js =====
// TradeDesk - application shell: state, router, navigation, search, shared UI builders, alerts engine.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind;
  const A = (TD.app = {});
  const UI = (TD.ui = {});

  // ---------------------------------------------------------------- state
  const DEFAULT_STATE = {
    watch: ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'SBIN'],
    watchlists: [{ id: 'main', name: 'Main watchlist', symbols: ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'SBIN', 'TATAMOTORS', 'LT'] }],
    holdings: [], journal: [], alerts: [], screens: [], notes: [],
    settings: { capital: 1000000, riskPct: 1, product: 'delivery', autoScan: true },
    imports: { chain: null, chainMeta: null, fii: null, deals: null },
    lastScan: null, lastScanAt: null
  };
  A.loadState = function () { const s = U.store.get('state', null); A.state = Object.assign(U.copy(DEFAULT_STATE), s || {}); A.state.settings = Object.assign({}, DEFAULT_STATE.settings, (s && s.settings) || {}); A.state.imports = Object.assign({}, DEFAULT_STATE.imports, (s && s.imports) || {}); };
  A.save = U.debounce(() => U.store.set('state', A.state), 300);
  A.saveNow = () => U.store.set('state', A.state);
  A.state = U.copy(DEFAULT_STATE);

  A.universe = function (key) {
    const S = D.S.s;
    if (key === 'n50') return Object.keys(S).filter((k) => S[k].k === 'eq' && S[k].g.includes('n50'));
    if (key === 'fno') return Object.keys(S).filter((k) => S[k].k === 'eq' && S[k].g.includes('fno'));
    if (key === 'watch') return A.state.watch.filter((id) => D.S.s[id] || D.user[id]);
    if (key === 'imported') return Object.keys(D.user);
    if (key === 'n500all') return D.stocks();
    return D.stocks();
  };
  A.UNIVERSES = [['n50', 'NIFTY 50 (49 stocks)'], ['fno', 'F&O stocks (216)'], ['n500all', 'NIFTY 500 universe (501)'], ['watch', 'My watchlist'], ['imported', 'Imported symbols']];

  // ---------------------------------------------------------------- tooltips glossary & floating tip
  const TERM_TIPS = {
    'rsi 14': 'Relative Strength Index (14 bars): momentum oscillator 0–100. Above 70 is overbought, below 30 is oversold.',
    'rsi': 'Relative Strength Index: momentum oscillator 0–100. >70 overbought, <30 oversold.',
    'adx 14': 'Average Directional Index: measures trend strength regardless of direction. Above 25 signals a strong trend.',
    'adx': 'Average Directional Index: >25 = strong trend, <20 = range-bound market.',
    'atr 14': 'Average True Range: typical daily price movement used to size stops and detect volatility expansion.',
    'atr': 'Average True Range: volatility measure in price units.',
    'supertrend': 'Trend-following trailing stop indicator. Green/Up supports bullish bias; Red/Down indicates bearish pressure.',
    'bollinger width': 'Percentage distance between upper & lower Bollinger Bands. Narrow squeezes often precede large breakouts.',
    'macd hist': 'MACD Histogram: momentum difference between MACD and its signal line. Rising above 0 signals building bullish momentum.',
    'put / call oi': 'Put-Call Ratio by Open Interest (PE OI ÷ CE OI). >1.0 suggests heavy put writing (support); <0.7 suggests call resistance.',
    'max pain strike': 'Option strike where total intrinsic payout to buyers at expiry is lowest — often acts as an expiry magnet.',
    'total ce oi': 'Aggregate open interest across Call strikes (potential overhead supply).',
    'total pe oi': 'Aggregate open interest across Put strikes (potential underlying support).',
    'largest ce oi': 'Highest Call OI strike — commonly watched as major resistance.',
    'largest pe oi': 'Highest Put OI strike — commonly watched as major support.',
    'confidence': 'Composite score (25–95%) weighing multi-factor agreement, higher timeframes, volume confirmation, and active patterns.',
    'reward : risk': 'Projected profit divided by stop-loss risk (e.g., 2.0 : 1 means ₹2 potential upside per ₹1 risked).',
    'structure': 'Price-action swing sequence: HH/HL = uptrend, LH/LL = downtrend, mixed = consolidation range.',
    'cagr': 'Compound Annual Growth Rate of the equity curve over the tested period.',
    'sharpe': 'Risk-adjusted return per unit of volatility. Higher (>1.0) indicates smoother returns.',
    'max drawdown': 'Largest peak-to-trough percentage drop in equity during the backtest.',
    'win rate': 'Percentage of closed trades that finished profitably after costs.',
    'profit factor': 'Gross profits divided by gross losses. Above 1.5 indicates a solid edge.',
    'p/e': 'Price-to-Earnings valuation multiple. Lower compared to sector peers generally implies cheaper valuation.',
    'p/b': 'Price-to-Book ratio comparing market value to net book equity.',
    'roe': 'Return on Equity: net profit generated per rupee of shareholder equity. >15% is typically strong.',
    'roce': 'Return on Capital Employed: operating return on total debt + equity capital.',
    'ev/ebitda': 'Enterprise Value to EBITDA: debt-neutral valuation multiple useful for comparing peers.',
    'd/e': 'Debt-to-Equity ratio measuring financial leverage. Lower ratios indicate stronger balance sheets.',
    'beta': 'Sensitivity of a stock’s returns to the benchmark index (>1 moves more than the market).',
    'iv': 'Implied Volatility: market-expected annualized move priced into options.',
    'delta': 'Expected change in option price for a ₹1 move in the underlying.',
    'gamma': 'Rate of change of Delta for a ₹1 move in the underlying.',
    'theta': 'Daily time decay — amount an option loses per day all else equal.',
    'vega': 'Option price sensitivity to a 1% change in implied volatility.',
    'invalidation': 'Price level where the detected chart pattern is cancelled (commonly used as stop-loss anchor).',
    'key level': 'Neckline or boundary price where breakout/breakdown confirmation triggers.',
    'risk per share': 'Distance between planned entry price and stop-loss level.',
    'suggested quantity': 'Risk-sized shares/lots based on your configured capital and risk % per trade.'
  };
  UI.lookupTip = function (label) {
    if (!label || typeof label !== 'string') return null;
    const key = label.trim().toLowerCase().replace(/\s*\(.*?\)\s*/g, '').trim();
    if (TERM_TIPS[key]) return TERM_TIPS[key];
    for (const k in TERM_TIPS) { if (key === k || key.startsWith(k + ' ')) return TERM_TIPS[k]; }
    return null;
  };
  let floatingTipEl = null;
  function ensureTipEl() {
    if (floatingTipEl && floatingTipEl.parentNode) return floatingTipEl;
    if (typeof document === 'undefined' || !document.body) return null;
    floatingTipEl = document.getElementById('td-floating-tip');
    if (!floatingTipEl) {
      floatingTipEl = U.h('div', { id: 'td-floating-tip', role: 'tooltip' });
      document.body.appendChild(floatingTipEl);
    }
    return floatingTipEl;
  }
  function showFloatTip(target, text) {
    const el = ensureTipEl();
    if (!el || !target || !text) return;
    el.textContent = text;
    el.classList.add('show');
    if (!target.getBoundingClientRect) return;
    const r = target.getBoundingClientRect();
    const w = 260;
    const left = Math.max(8, Math.min((window.innerWidth || 1024) - w - 10, r.left + r.width / 2 - w / 2));
    const top = r.top > 90 ? r.top - 8 : r.bottom + 8;
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    el.style.transform = r.top > 90 ? 'translateY(-100%)' : 'none';
  }
  function hideFloatTip() {
    if (floatingTipEl) floatingTipEl.classList.remove('show');
  }
  UI.infoTip = function (text) {
    if (!text) return null;
    const ico = U.h('span', { class: 'td-tip-ico', tabindex: '0', 'aria-label': text, title: text }, '?');
    ico.addEventListener('mouseenter', () => showFloatTip(ico, text));
    ico.addEventListener('mouseleave', hideFloatTip);
    ico.addEventListener('focus', () => showFloatTip(ico, text));
    ico.addEventListener('blur', hideFloatTip);
    return ico;
  };

  // ---------------------------------------------------------------- collapsible section state
  const DEFAULT_COLLAPSED_SECS = new Set([
    'ch-events', 'ch-levels', 'ch-zones', 'ch-ind', 'ch-mtf', 'ch-signal', 'ch-history',
    'cm-fx', 'cm-fno',
    'hp-rules', 'hp-costs', 'hp-data', 'hp-refresh', 'hp-glossary', 'hp-disc',
    'dt-imp', 'dt-bak', 'dt-src', 'dt-rep',
    'bt-cost', 'bt-custom', 'bt-opt',
    'pf-size', 'pf-alloc', 'pf-perf', 'pf-journal',
    'rs-cor', 'rs-note', 'rs-cal'
  ]);
  function loadSecPrefs() {
    return U.store.get('sec_collapsed', {}) || {};
  }
  function saveSecPref(id, collapsed) {
    if (!id) return;
    const p = loadSecPrefs();
    p[id] = !!collapsed;
    U.store.set('sec_collapsed', p);
  }
  UI.setSectionOpen = function (id, open) {
    const el = document.getElementById(id);
    if (!el || !el.classList || !el.classList.contains('td-sec')) return;
    el.classList.toggle('is-collapsed', !open);
    saveSecPref(id, !open);
  };
  UI.setAllSections = function (collapsed) {
    const view = A._viewEl || document.getElementById('view');
    if (!view || !view.querySelectorAll) return;
    const prefs = loadSecPrefs();
    view.querySelectorAll('section.td-sec').forEach((sec) => {
      sec.classList.toggle('is-collapsed', !!collapsed);
      if (sec.id) prefs[sec.id] = !!collapsed;
    });
    U.store.set('sec_collapsed', prefs);
  };

  // ---------------------------------------------------------------- universal symbol autocomplete
  let acMenu = null;
  let acOwner = null;
  function closeAc() {
    if (acMenu) { acMenu.remove(); acMenu = null; }
    acOwner = null;
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('click', (e) => {
      if (acMenu && e.target !== acOwner && (!acMenu.contains || !acMenu.contains(e.target))) closeAc();
    });
  }
  UI.attachAutocomplete = function (inp, opts) {
    if (!inp || inp._tdAcAttached) return inp;
    inp._tdAcAttached = true;
    opts = opts || {};
    inp.setAttribute('autocomplete', 'off');
    let activeIdx = -1;
    let currentItems = [];

    const getToken = () => {
      const val = inp.value || '';
      if (!opts.multi) return val.trim();
      const parts = val.split(',');
      return parts[parts.length - 1].trim();
    };
    const applySymbol = (sym) => {
      if (opts.multi) {
        const parts = (inp.value || '').split(',');
        parts[parts.length - 1] = ' ' + sym;
        inp.value = parts.map((p) => p.trim()).filter(Boolean).join(', ') + ', ';
      } else {
        inp.value = sym;
      }
      closeAc();
      if (opts.onSelect) {
        opts.onSelect(sym);
      } else {
        try { inp.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) {}
        try { inp.dispatchEvent(new Event('change', { bubbles: true })); } catch (_) {}
      }
    };
    const renderItems = (items, headerText) => {
      closeAc();
      if (!items.length || typeof document === 'undefined' || !document.body) return;
      currentItems = items;
      activeIdx = -1;
      acOwner = inp;
      const menu = U.h('div', { class: 'td-ac-menu', role: 'listbox' });
      if (headerText) menu.appendChild(U.h('div', { class: 'td-ac-head' }, headerText));
      items.forEach((it, idx) => {
        const q = D.quote ? D.quote(it.id) : null;
        const cat = it.s.k === 'eq' ? (it.s.i || 'Equity') : it.s.k === 'cmdty' ? 'Commodity' : it.s.k === 'in_idx' ? 'Index' : it.s.k === 'fx' ? 'FX' : 'Market';
        const row = U.h('div', { class: 'td-ac-item', role: 'option' },
          U.h('div', { class: 'td-ac-main' },
            U.h('span', { class: 'td-ac-sym' }, it.id),
            U.h('span', { class: 'td-ac-name' }, it.s.n || '')
          ),
          U.h('div', { class: 'td-ac-right' },
            U.h('span', { class: 'td-ac-cat' }, cat.length > 16 ? cat.slice(0, 14) + '…' : cat),
            q ? U.h('span', null, U.px(q.c)) : null,
            q ? U.h('span', { class: q.chg >= 0 ? 'up' : 'down' }, (q.chg >= 0 ? '+' : '') + q.pct.toFixed(2) + '%') : null
          )
        );
        row.addEventListener('mousedown', (e) => { e.preventDefault(); applySymbol(it.id); });
        row.addEventListener('mouseenter', () => { activeIdx = idx; syncActive(); });
        menu.appendChild(row);
      });
      const r = inp.getBoundingClientRect ? inp.getBoundingClientRect() : { left: 20, bottom: 80, width: 220 };
      const mw = Math.max(Math.min(390, (window.innerWidth || 1024) - 16), r.width || 220);
      const left = Math.max(8, Math.min((window.innerWidth || 1024) - mw - 8, r.left));
      menu.style.left = left + 'px';
      menu.style.top = (r.bottom + 4) + 'px';
      menu.style.width = mw + 'px';
      document.body.appendChild(menu);
      acMenu = menu;
    };
    const syncActive = () => {
      if (!acMenu) return;
      const rows = acMenu.querySelectorAll ? acMenu.querySelectorAll('.td-ac-item') : [];
      rows.forEach((el, i) => el.classList.toggle('active', i === activeIdx));
    };
    const update = () => {
      if (!D.S || !D.search) return;
      const tok = getToken();
      if (!tok) {
        const defaults = ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY', 'ICICIBANK', 'GOLD', 'WTI', 'USDINR']
          .filter((id) => D.S.s[id])
          .map((id) => ({ id, s: D.S.s[id], score: 0 }));
        renderItems(defaults, 'Popular instruments — type to search all 561');
        return;
      }
      let found = D.search(tok, opts.limit || 10);
      if (opts.filter) found = found.filter(opts.filter);
      renderItems(found, found.length ? null : null);
    };
    inp.addEventListener('focus', update);
    inp.addEventListener('input', U.debounce(update, 60));
    inp.addEventListener('keydown', (e) => {
      if (!acMenu || !currentItems.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); activeIdx = (activeIdx + 1) % currentItems.length; syncActive(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); activeIdx = (activeIdx <= 0 ? currentItems.length - 1 : activeIdx - 1); syncActive(); }
      else if (e.key === 'Enter' && activeIdx >= 0 && currentItems[activeIdx]) { e.preventDefault(); e.stopPropagation(); applySymbol(currentItems[activeIdx].id); }
      else if (e.key === 'Escape') { closeAc(); }
    });
    inp.addEventListener('blur', () => { setTimeout(() => { if (acOwner === inp) closeAc(); }, 120); });
    return inp;
  };

  // ---------------------------------------------------------------- shared UI
  UI.pageHead = function (title, sub, actions) { return U.h('div', { class: 'page-head' }, U.h('div', null, U.h('h1', null, title), sub ? U.h('div', { class: 'sub' }, sub) : null), actions ? U.h('div', { class: 'row' }, actions) : null); };
  UI.subnav = function (items) { return U.h('div', { class: 'subnav' }, items.map(([id, label]) => U.h('a', { href: '#' + id, onclick: (e) => { e.preventDefault(); UI.setSectionOpen(id, true); const el = document.getElementById(id); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, label))); };
  UI.card = function (title, ...body) { return U.h('section', { class: 'card' }, title ? U.h('h3', null, title) : null, ...body); };
  UI.stats = function (list) {
    return U.h('div', { class: 'stats' }, list.map((s) => {
      const tip = s.tip || UI.lookupTip(s.k);
      return U.h('div', { class: 'stat' },
        U.h('div', { class: 'k' }, s.k, tip ? UI.infoTip(tip) : null),
        U.h('div', { class: 'v ' + (s.cls || '') }, s.v),
        s.s ? U.h('div', { class: 's' }, s.s) : null
      );
    }));
  };
  UI.sym = function (id, name) { const nm = name === undefined ? D.name(id) : name; return U.h('a', { class: 'sym', href: '#charts/' + encodeURIComponent(id) }, id, nm ? U.h('small', null, nm.length > 28 ? nm.slice(0, 26) + '…' : nm) : null); };
  // cols: [{k, l, num, tip, render(row)}]; rows: array of objects; opts: {id, onRow(row, tr), max, empty, total(row)}
  UI.table = function (cols, rows, opts) {
    opts = opts || {};
    const thead = U.h('thead', null, U.h('tr', null, cols.map((c) => {
      const tip = c.tip || UI.lookupTip(c.l);
      return U.h('th', { class: c.num ? 'num' : '' }, c.l, tip ? UI.infoTip(tip) : null);
    })));
    const body = rows.slice(0, opts.max || 500).map((r) => { const tr = U.h('tr', { class: opts.onRow ? 'clickable' : '' }, cols.map((c) => { const val = c.render ? c.render(r) : (r[c.k] === undefined || r[c.k] === null ? '–' : ((typeof r[c.k] === 'object' && typeof r[c.k].nodeType === 'number') ? r[c.k] : String(r[c.k]))); return U.h('td', { class: c.num ? 'num' : '' }, val); })); if (opts.onRow) tr.addEventListener('click', () => opts.onRow(r, tr)); return tr; });
    if (opts.total) body.push(U.h('tr', { class: 'total' }, cols.map((c) => U.h('td', { class: c.num ? 'num' : '' }, c.render ? c.render(opts.total) : ''))));
    if (!rows.length) return U.h('div', { class: 'empty' }, opts.empty || 'No rows to show');
    return U.h('div', { class: 'tbl-wrap' }, U.h('table', { class: 'tbl' + (opts.compact ? ' compact' : '') }, thead, U.h('tbody', null, body)));
  };
  UI.spark = function (id, n, color) {
    const s = D.series(id, '1D'); if (!s) return null;
    const cv = U.h('canvas', { class: 'spark', width: 110, height: 34 });
    const closes = Array.from(s.c.subarray(Math.max(0, s.n - (n || 30))));
    setTimeout(() => TD.chart.spark(cv, closes, color || '#60a5fa'), 0);
    return cv;
  };
  UI.quoteCard = function (id) {
    const q = D.quote(id); if (!q) return null;
    const info = D.info(id);
    const card = U.h('div', { class: 'card quote-card', onclick: () => { location.hash = '#charts/' + encodeURIComponent(id); } },
      U.h('div', { class: 'n' }, info.n), U.h('div', { class: 'p' }, U.px(q.c)), U.h('div', { class: 'c val ' + U.sgn(q.chg) }, U.pct(q.pct) + '  (' + (q.chg >= 0 ? '+' : '') + q.chg.toFixed(2) + ')'), UI.spark(id, 30, q.chg >= 0 ? '#22c55e' : '#ef4444'), U.h('div', { class: 's muted' }, q.live ? ('Live · ' + (q.source || 'feed')) : ('As of ' + D.asof() + ' · EOD')));
    return card;
  };
  UI.select = function (options, value, onChange, attrs) {
    const sel = U.h('select', Object.assign({ onchange: (e) => onChange && onChange(e.target.value) }, attrs || {}), options.map(([v, l]) => U.h('option', { value: v, selected: v === String(value) }, l)));
    return sel;
  };
  UI.universeSelect = function (value, onChange) { return UI.select(A.UNIVERSES, value, onChange); };
  UI.file = function (label, accept, cb) {
    const inp = U.h('input', { type: 'file', accept: accept || '.csv,text/csv,.xlsx', onchange: async (e) => { const f = e.target.files[0]; if (!f) return; try { if (/xlsx$/i.test(f.name)) { const rows = await U.xlsxRead(await f.arrayBuffer()); cb({ rows, name: f.name }); } else cb({ text: await f.text(), rows: null, name: f.name }); } catch (err) { U.toast('Could not read ' + f.name + ': ' + err.message, 'red'); } } });
    return U.h('div', { class: 'field' }, U.h('label', null, label), inp);
  };
  UI.modal = function (title, content, opts) {
    opts = opts || {};
    let root = document.getElementById('modal-root');
    if (!root) { root = U.h('div', { id: 'modal-root' }); document.body.appendChild(root); }
    const close = () => { bg.remove(); if (opts.onClose) opts.onClose(); };
    const bg = U.h('div', { class: 'modal-bg', onclick: (e) => { if (e.target === bg) close(); } }, U.h('div', { class: 'modal', style: { position: 'relative' } }, U.h('button', { class: 'btn icon close', onclick: close, 'aria-label': 'Close' }, '✕'), U.h('h2', null, title), content));
    root.appendChild(bg);
    const onKey = (e) => { if (e.key === 'Escape') { close(); document.removeEventListener('keydown', onKey); } };
    document.addEventListener('keydown', onKey);
    return close;
  };
  UI.section = (id, title, ...body) => {
    const prefs = loadSecPrefs();
    const collapsed = (id && Object.prototype.hasOwnProperty.call(prefs, id)) ? !!prefs[id] : (id ? DEFAULT_COLLAPSED_SECS.has(id) : false);
    const hint = U.h('span', { class: 'td-sec-hint' }, collapsed ? 'Click to expand' : '');
    const chev = U.h('span', { class: 'td-sec-chev', 'aria-hidden': 'true' }, '▾');
    const sec = U.h('section', { class: 'card td-sec' + (collapsed ? ' is-collapsed' : ''), id });
    const head = U.h('div', {
      class: 'td-sec-head',
      role: 'button',
      tabindex: '0',
      'aria-expanded': String(!collapsed),
      onclick: () => {
        const next = !sec.classList.contains('is-collapsed');
        sec.classList.toggle('is-collapsed', next);
        head.setAttribute('aria-expanded', String(!next));
        hint.textContent = next ? 'Click to expand' : '';
        if (id) saveSecPref(id, next);
      },
      onkeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); head.click(); }
      }
    }, U.h('h3', { class: 'td-sec-title' }, chev, title), hint);
    const bodyWrap = U.h('div', { class: 'td-sec-body' }, ...body);
    sec.appendChild(head);
    sec.appendChild(bodyWrap);
    return sec;
  };
  UI.exportBtn = function (name, rows) { return U.h('button', { class: 'btn sm', onclick: () => U.csv(name + '.csv', rows) }, 'Download CSV'); };
  UI.note = (text, kind) => U.h('div', { class: 'note ' + (kind || '') }, text);
  UI.badgeAction = (a) => U.h('span', { class: 'badge ' + a.toLowerCase() }, a);
  UI.heat = (v, max) => { const t = U.clamp(Math.abs(v) / (max || 3), 0, 1); return U.h('span', { class: 'heat', style: { background: v >= 0 ? 'rgba(34,197,94,' + (0.12 + 0.5 * t) + ')' : 'rgba(239,68,68,' + (0.12 + 0.5 * t) + ')' } }, U.pct(v)); };
  UI.ratio = (v, good) => U.h('span', { class: v === null ? '' : good ? 'up' : 'down' }, v === null ? '–' : Number(v).toFixed(2));

  // ---------------------------------------------------------------- symbol metadata helpers
  A.sector = (id) => { const s = D.info(id); return s && s.i ? s.i : 'Other'; };
  A.isFno = (id) => { const s = D.info(id); return !!(s && s.g && s.g.includes('fno')); };
  A.tfLabel = (tf) => ({ '15m': '15-minute', '60m': '1-hour', '1D': 'Daily', '1W': 'Weekly' }[tf] || tf);

  // ---------------------------------------------------------------- navigation / router
  A.order = ['dashboard', 'markets', 'charts', 'patterns', 'screener', 'signals', 'derivatives', 'commodities', 'fundamentals', 'backtest', 'paper', 'portfolio', 'alerts', 'research', 'data', 'help'];
  A.titles = { dashboard: 'Dashboard', markets: 'Markets', charts: 'Charts', patterns: 'Patterns', screener: 'Screener', signals: 'Signals', derivatives: 'F&O / Options', commodities: 'Commodities', fundamentals: 'Fundamentals', backtest: 'Backtest', paper: 'Algo Paper Trader', portfolio: 'Portfolio', alerts: 'Alerts', research: 'Research', data: 'Data & Reports', help: 'Help' };
  A.pages = {};
  A.go = (page, arg) => { location.hash = '#' + page + (arg ? '/' + encodeURIComponent(arg) : ''); };
  A._hooks = {};
  A.currentPage = 'dashboard';
  A.currentArg = null;
  A.softRefresh = function () {
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT')) return false;
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot && modalRoot.children.length > 0) return false;
    const scrollTop = A._scrollEl ? A._scrollEl.scrollTop : window.scrollY;
    const view = A._viewEl || document.getElementById('view');
    if (!view) return false;
    const pg = A.pages[A.currentPage] || A.pages.dashboard;
    if (!pg) return false;
    // Skip destructive rerender on pages with heavy stateful interactive forms/backtest runners/historical replay
    if (A.currentPage === 'backtest' || A.currentPage === 'data' || A.currentPage === 'charts' || A.currentPage === 'paper') return false;
    U.clear(view);
    try { pg.render(view, A.currentArg); } catch (e) { console.error(e); view.appendChild(UI.note('Error refreshing view: ' + e.message, 'red')); }
    if (A._scrollEl) A._scrollEl.scrollTop = scrollTop;
    return true;
  };
  A.route = function () {
    const h = (location.hash || '#dashboard').slice(1), parts = h.split('/'), page = parts[0] || 'dashboard', arg = parts[1] ? decodeURIComponent(parts.slice(1).join('/')) : null;
    const isReactPage = page === 'paper';
    A.currentPage = (A.pages[page] || isReactPage) ? page : 'dashboard';
    A.currentArg = arg;
    const view = A._viewEl || document.getElementById('view');
    if (view) U.clear(view);
    document.querySelectorAll('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === A.currentPage));
    const active = document.querySelector('.nav a.active'); if (active && active.scrollIntoView) active.scrollIntoView({ inline: 'center', block: 'nearest' });
    if (A._scrollEl) A._scrollEl.scrollTop = 0; else window.scrollTo(0, 0);
    if (A._hooks.onRoute) { try { A._hooks.onRoute(A.currentPage, arg); } catch (e) {} }
    if (isReactPage || !view) return;
    const pg = A.pages[A.currentPage] || A.pages.dashboard;
    try { pg.render(view, arg); } catch (e) { console.error(e); view.appendChild(UI.note('Something went wrong on this page: ' + e.message, 'red')); }
  };
  A.buildNav = function () {
    const nav = document.getElementById('nav');
    if (!nav) return;
    nav.append(...A.order.map((p) => U.h('a', { href: '#' + p, 'data-page': p }, A.titles[p])));
  };
  A.buildSearch = function () {
    const inp = document.getElementById('search-input'), box = document.getElementById('search-results');
    if (!inp || !box) return;
    const render = (items) => {
      U.clear(box);
      if (!items.length) { box.classList.remove('open'); return; }
      for (const it of items) {
        const r = U.h('div', { class: 'sr', onclick: () => { A.go('charts', it.id); inp.value = ''; box.classList.remove('open'); inp.blur(); } }, U.h('span', null, U.h('b', null, it.id), ' ', U.h('small', null, it.s.n)), U.h('small', null, it.s.k === 'eq' ? (it.s.i || '') : A.titles.charts));
        box.appendChild(r);
      }
      box.classList.add('open');
    };
    inp.addEventListener('input', U.debounce(() => render(D.search(inp.value, 10)), 120));
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const r = D.search(inp.value, 1)[0]; if (r) { A.go('charts', r.id); inp.value = ''; box.classList.remove('open'); inp.blur(); } } if (e.key === 'Escape') { box.classList.remove('open'); } });
    document.addEventListener('click', (e) => { if (!document.getElementById('search').contains(e.target)) box.classList.remove('open'); });
  };
  A.setStatus = function () {
    if (A._hooks.onStatus) { try { A._hooks.onStatus({ asof: D.asof(), liveMeta: D.liveMeta, fxLive: !!(D.live && D.live.rates) }); } catch (e) {} }
    const t = document.getElementById('status-text'), dot = document.querySelector('#status-chip .dot');
    if (!t || !dot) return;
    t.textContent = 'EOD · as of ' + D.asof();
    document.getElementById('status-chip').title = 'Prices: end-of-day, delayed. Sources: Yahoo Finance (NSE/BSE/global), NSE constituents, Dhan scrip master, RBI, Federal Reserve, US Treasury, World Bank, ECB. Click for details.';
    document.getElementById('status-chip').style.cursor = 'pointer';
    document.getElementById('status-chip').addEventListener('click', () => A.go('data'));
    if (D.live && D.live.rates) { dot.classList.add('live'); }
  };

  // ---------------------------------------------------------------- alerts engine
  A.addAlert = function (a) { a.id = U.uid(); a.created = Date.now(); a.status = 'active'; A.state.alerts.push(a); A.save(); };
  A.checkAlerts = function (silent) {
    const triggered = [];
    for (const a of A.state.alerts) {
      if (a.status !== 'active') continue;
      let hit = null;
      try { hit = A.testAlert(a); } catch (e) { hit = null; }
      if (hit) { a.status = 'triggered'; a.triggeredAt = Date.now(); a.triggeredText = hit; triggered.push(a); }
    }
    if (triggered.length) A.save();
    if (triggered.length && !silent) U.toast(triggered.length + ' alert' + (triggered.length > 1 ? 's' : '') + ' triggered — see Alerts', 'green');
    return triggered;
  };
  A.testAlert = function (a) {
    const s = D.series(a.id, '1D'); if (!s) return null;
    const n = s.n, c = Array.from(s.c), q = D.quote(a.id);
    switch (a.type) {
      case 'price_above': return q.c >= +a.v ? D.name(a.id) + ' closed at ' + U.px(q.c) + ' (≥ ' + U.px(+a.v) + ')' : null;
      case 'price_below': return q.c <= +a.v ? D.name(a.id) + ' closed at ' + U.px(q.c) + ' (≤ ' + U.px(+a.v) + ')' : null;
      case 'pct_move': return Math.abs(q.pct) >= +a.v ? D.name(a.id) + ' moved ' + U.pct(q.pct) + ' on the day' : null;
      case 'rsi_above': { const r = I.rsi(c, 14)[n - 1]; return r !== null && r >= +a.v ? 'RSI(14) of ' + a.id + ' is ' + r.toFixed(1) + ' (≥ ' + a.v + ')' : null; }
      case 'rsi_below': { const r = I.rsi(c, 14)[n - 1]; return r !== null && r <= +a.v ? 'RSI(14) of ' + a.id + ' is ' + r.toFixed(1) + ' (≤ ' + a.v + ')' : null; }
      case 'cross_sma': { const m = I.sma(c, +a.v)[n - 1], p = I.sma(c, +a.v)[n - 2]; return m !== null && p !== null && c[n - 1] > m && c[n - 2] <= p ? a.id + ' crossed above its ' + a.v + '-day average' : null; }
      case 'breakout': { const hh = I.highest(Array.from(s.h), +a.v)[n - 2]; return hh !== null && c[n - 1] > hh ? a.id + ' closed above its ' + a.v + '-bar high (' + U.px(hh) + ')' : null; }
      case 'signal': { const r = TD.signals.evaluate(a.id, '1D'); return r && r.action === a.v ? 'Signal for ' + a.id + ' is ' + r.action + ' (confidence ' + r.confidence + '%)' : null; }
      case 'pattern': { const pats = TD.patterns.scan(s); const p = pats.find((p) => p.type === a.v && p.status === 'breakout'); return p ? p.type + ' breakout on ' + a.id + ' above ' + U.px(p.breakout) : null; }
      default: return null;
    }
  };
  A.ALERT_TYPES = [['price_above', 'Price closes above', 'v', 'Price (₹)'], ['price_below', 'Price closes below', 'v', 'Price (₹)'], ['pct_move', 'Daily move of at least (%)', 'v', 'Percent'], ['rsi_above', 'RSI(14) rises above', 'v', 'RSI level'], ['rsi_below', 'RSI(14) falls below', 'v', 'RSI level'], ['cross_sma', 'Close crosses above SMA', 'v', 'SMA period'], ['breakout', 'Close above N-bar high', 'v', 'Bars'], ['signal', 'Signal engine says', 'v', 'BUY or SELL'], ['pattern', 'Pattern breakout', 'v', 'Pattern name']];

  // ---------------------------------------------------------------- boot
  A.booted = false;
  A.bootInto = function (opts) {
    opts = opts || {};
    A._viewEl = opts.viewEl || document.getElementById('view');
    A._scrollEl = opts.scrollEl || null;
    A._hooks = { onRoute: opts.onRoute, onStatus: opts.onStatus };
    if (opts.data) D.setData(opts.data);
    else if (!D.S) D.load();
    if (!A.booted) {
      A.loadState();
      D.loadUser();
      window.addEventListener('hashchange', A.route);
      A.booted = true;
    }
    A.setStatus();
    A.route();
    A.checkAlerts(true);
    D.liveFX().then(() => { A.setStatus(); }).catch(() => {});
  };
  A.boot = function () {
    A.bootInto({});
  };
})();


// ===== 90-pages-a.js =====
// TradeDesk pages: Dashboard, Markets, Charts.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, P = TD.patterns, A = TD.app, UI = TD.ui, SG = TD.signals;
  const PAGES = (A.pages = A.pages || {});

  // cached per-stock statistics for breadth / rotation / screeners
  A.stockStats = function () {
    if (A._stats && A._stats.asof === D.asof() && A._stats.user === Object.keys(D.user).length) return A._stats.map;
    const map = {};
    for (const id of D.stocks().concat(Object.keys(D.user))) {
      const s = D.series(id, '1D'); if (!s || s.n < 60) continue;
      const c = Array.from(s.c), n = c.length, q = D.quote(id);
      const sma50 = I.sma(c, 50)[n - 1], sma200 = I.sma(c, 200)[n - 1], rsi = I.rsi(c, 14)[n - 1], vol20 = I.sma(Array.from(s.v), 20)[n - 1];
      const hi20 = I.highest(Array.from(s.h), 20)[n - 2], lo20 = I.lowest(Array.from(s.l), 20)[n - 2];
      let hi52 = -Infinity, lo52 = Infinity; for (let i = Math.max(0, n - 250); i < n; i++) { hi52 = Math.max(hi52, s.h[i]); lo52 = Math.min(lo52, s.l[i]); }
      const ytd0 = c.findIndex((_, i) => new Date(s.t[i]).getUTCFullYear() === new Date(s.t[n - 1]).getUTCFullYear());
      map[id] = { id, q, r1: q.pct, r5: I.performance(c, 5), r21: I.performance(c, 21), r63: I.performance(c, 63), rsi, above50: sma50 !== null && q.c > sma50, above200: sma200 !== null && q.c > sma200, newHigh20: hi20 !== null && q.c > hi20, newLow20: lo20 !== null && q.c < lo20, rv: vol20 ? s.v[n - 1] / vol20 : null, hi52, lo52, ytd: ytd0 > 0 ? (q.c / c[ytd0 - 1] - 1) * 100 : (q.c / c[0] - 1) * 100, sector: A.sector(id), f: (D.info(id) || {}).f || {}, info: D.info(id) || {} };
    }
    A._stats = { asof: D.asof(), user: Object.keys(D.user).length, map };
    return map;
  };
  A.perf = (id, n) => { const s = D.series(id, '1D'); return s ? I.performance(Array.from(s.c), n) : null; };
  A.ytd = function (id) { const s = D.series(id, '1D'); if (!s) return null; const c = Array.from(s.c), y = new Date(s.t[s.n - 1]).getUTCFullYear(); let i = s.n - 1; while (i > 0 && new Date(s.t[i - 1]).getUTCFullYear() === y) i--; return i > 0 ? (c[s.n - 1] / c[i - 1] - 1) * 100 : (c[s.n - 1] / c[0] - 1) * 100; };
  A.rangePos = function (id) { const st = A.stockStats()[id]; if (!st || st.hi52 === st.lo52) return null; return (st.q.c - st.lo52) / (st.hi52 - st.lo52) * 100; };

  function breadth(stocks) {
    const m = A.stockStats(), ids = stocks.filter((id) => m[id]);
    const adv = ids.filter((id) => m[id].r1 > 0).length, dec = ids.filter((id) => m[id].r1 < 0).length, unc = ids.length - adv - dec;
    const a50 = ids.filter((id) => m[id].above50).length, a200 = ids.filter((id) => m[id].above200).length, nh = ids.filter((id) => m[id].newHigh20).length, nl = ids.filter((id) => m[id].newLow20).length;
    const ob = ids.filter((id) => m[id].rsi !== null && m[id].rsi > 70).length, os = ids.filter((id) => m[id].rsi !== null && m[id].rsi < 30).length;
    const med = ids.map((id) => m[id].r1).sort((a, b) => a - b)[Math.floor(ids.length / 2)] || 0;
    return { n: ids.length, adv, dec, unc, a50, a200, nh, nl, ob, os, med };
  }
  A.breadth = breadth;
  function breadthView(b) {
    const bar = U.h('div', { style: { display: 'flex', height: '12px', borderRadius: '6px', overflow: 'hidden', border: '1px solid var(--line)' } },
      U.h('div', { style: { width: (b.adv / b.n * 100) + '%', background: 'var(--up)' } }), U.h('div', { style: { width: (b.unc / b.n * 100) + '%', background: '#64748b' } }), U.h('div', { style: { width: (b.dec / b.n * 100) + '%', background: 'var(--dn)' } }));
    return U.h('div', { class: 'stack' }, U.h('div', { class: 'row between' }, U.h('span', { class: 'up' }, 'Advancers ' + b.adv), U.h('span', { class: 'muted' }, 'Unchanged ' + b.unc), U.h('span', { class: 'down' }, 'Decliners ' + b.dec)), bar,
      UI.stats([{ k: 'Above 50-DMA', v: b.a50 + ' / ' + b.n, s: (b.a50 / b.n * 100).toFixed(0) + '% of stocks' }, { k: 'Above 200-DMA', v: b.a200 + ' / ' + b.n, s: (b.a200 / b.n * 100).toFixed(0) + '%' }, { k: 'New 20-day highs / lows', v: b.nh + ' / ' + b.nl }, { k: 'RSI > 70 / < 30', v: b.ob + ' / ' + b.os }, { k: 'Median 1-day move', v: U.pct(b.med), cls: U.sgn(b.med) }]));
  }
  function rotation(stocks) {
    const m = A.stockStats(), ids = stocks.filter((id) => m[id]), by = {};
    for (const id of ids) { const k = m[id].sector; (by[k] = by[k] || []).push(m[id]); }
    return Object.keys(by).map((k) => { const l = by[k], avg = (f) => l.reduce((a, x) => a + (x[f] || 0), 0) / l.length; return { sector: k, n: l.length, r1: avg('r1'), r5: avg('r5'), r21: avg('r21'), r63: avg('r63'), up: l.filter((x) => x.r1 > 0).length / l.length * 100 }; }).sort((a, b) => b.r21 - a.r21);
  }
  A.rotation = rotation;
  function rotationTable(rows) {
    return UI.table([{ k: 'sector', l: 'Industry (NSE classification)', render: (r) => r.sector }, { k: 'n', l: 'Stocks', num: true }, { k: 'up', l: 'Up today', num: true, render: (r) => r.up.toFixed(0) + '%' }, { k: 'r1', l: '1D', num: true, render: (r) => UI.heat(r.r1, 2) }, { k: 'r5', l: '1W', num: true, render: (r) => UI.heat(r.r5, 4) }, { k: 'r21', l: '1M', num: true, render: (r) => UI.heat(r.r21, 8) }, { k: 'r63', l: '3M', num: true, render: (r) => UI.heat(r.r63, 20) }], rows);
  }
  const indexCols = () => [{ k: 'id', l: 'Index', render: (r) => UI.sym(r.id) }, { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.c) }, { k: 'r1', l: '1D', num: true, render: (r) => U.h('span', { class: U.cls(r.r1) }, U.pct(r.r1)) }, { k: 'r5', l: '1W', num: true, render: (r) => U.pct(r.r5) }, { k: 'r21', l: '1M', num: true, render: (r) => U.pct(r.r21) }, { k: 'r63', l: '3M', num: true, render: (r) => U.pct(r.r63) }, { k: 'ytd', l: 'YTD', num: true, render: (r) => U.pct(r.ytd) }];
  function indexRows(ids) { return ids.map((id) => { const q = D.quote(id); return q ? { id, c: q.c, r1: q.pct, r5: A.perf(id, 5), r21: A.perf(id, 21), r63: A.perf(id, 63), ytd: A.ytd(id) } : null; }).filter(Boolean); }

  // ======================================================================= DASHBOARD
  PAGES.dashboard = {
    render(view) {
      const stocks = D.stocks();
      view.appendChild(UI.pageHead('Dashboard', 'Market snapshot for ' + D.asof() + ' (end-of-day, delayed). All figures are computed from the embedded price history; nothing here is a live quote.', [U.h('button', { class: 'btn primary', onclick: () => A.go('signals') }, 'Run signal scan'), U.h('button', { class: 'btn', onclick: () => A.go('patterns') }, 'Scan patterns')]));
      view.appendChild(UI.subnav([['dash-pulse', 'Market pulse'], ['dash-breadth', 'Breadth'], ['dash-rotation', 'Sector rotation'], ['dash-watch', 'Watchlist'], ['dash-signals', 'Signals'], ['dash-news', 'News & calendar']]));
      const pulse = U.h('div', { class: 'grid three', id: 'dash-pulse' });
      for (const id of ['NIFTY50', 'NIFTYBANK', 'SENSEX', 'INDIAVIX', 'SP500', 'GOLD', 'USDINR', 'NIFTYIT']) { const c = UI.quoteCard(id); if (c) pulse.appendChild(c); }
      view.appendChild(UI.card('Market pulse — India', pulse));
      const b = breadth(stocks);
      view.appendChild(UI.card('Market breadth — NIFTY 500 universe (' + b.n + ' stocks with data)', breadthView(b), U.h('p', { class: 'hint' }, 'Breadth measures how many stocks are participating in a move. Healthy rallies usually show more than 60% of stocks above their 50-day average; a narrow rally with falling breadth is a warning sign.')));
      const rot = rotation(stocks);
      view.appendChild(UI.card('Sector rotation — equal-weighted industry returns', rotationTable(rot), U.h('p', { class: 'hint' }, 'Sorted by 1-month return. Compare the 1-week and 3-month columns to see whether leadership is strengthening or fading.')));
      // watchlist
      const wl = U.h('div');
      const renderWl = () => {
        const m = A.stockStats();
        const rows = A.state.watch.map((id) => { const q = D.quote(id); if (!q) return null; const st = m[id]; return { id, q, st }; }).filter(Boolean);
        U.clear(wl).append(UI.table([{ k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) }, { k: 'spark', l: '30 days', render: (r) => UI.spark(r.id, 30, r.q.chg >= 0 ? '#22c55e' : '#ef4444') }, { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.q.c) }, { k: 'r1', l: '1D', num: true, render: (r) => U.h('span', { class: U.cls(r.q.pct) }, U.pct(r.q.pct)) }, { k: 'r21', l: '1M', num: true, render: (r) => U.pct(r.st ? r.st.r21 : null) }, { k: 'rsi', l: 'RSI 14', num: true, render: (r) => r.st && r.st.rsi !== null ? r.st.rsi.toFixed(0) : '–' }, { k: 'trend', l: 'Trend', render: (r) => r.st ? (r.st.above50 && r.st.above200 ? U.h('span', { class: 'up' }, 'Up') : !r.st.above50 && !r.st.above200 ? U.h('span', { class: 'down' }, 'Down') : U.h('span', { class: 'muted' }, 'Mixed')) : '–' }, { k: 'x', l: '', render: (r) => U.h('button', { class: 'link', onclick: (e) => { e.stopPropagation(); A.state.watch = A.state.watch.filter((x) => x !== r.id); A.save(); renderWl(); } }, 'Remove') }], rows, { onRow: (r) => A.go('charts', r.id), empty: 'Watchlist is empty — add symbols from the search box or the Charts page.' }));
      };
      renderWl();
      const addInp = UI.attachAutocomplete(U.h('input', { placeholder: 'Add symbol or name…', style: { width: '210px' } }), { onSelect: (id) => { if (D.S.s[id] && !A.state.watch.includes(id)) { A.state.watch.push(id); A.save(); renderWl(); addInp.value = ''; U.toast('Added ' + id + ' to watchlist', 'green'); } } });
      view.appendChild(UI.section('dash-watch', 'My watchlist', wl, U.h('div', { class: 'row', style: { marginTop: '8px' } }, addInp, U.h('button', { class: 'btn sm', onclick: () => { const id = addInp.value.trim().toUpperCase(); if (D.S.s[id] && !A.state.watch.includes(id)) { A.state.watch.push(id); A.save(); renderWl(); addInp.value = ''; } else U.toast('Type a symbol from the universe (e.g. TATAMOTORS)'); } }, 'Add to watchlist'), UI.exportBtn('watchlist', [['Symbol', 'Name']].concat(A.state.watch.map((id) => [id, D.name(id)]))))));
      // signals snapshot
      const sigBox = U.h('div', {}, U.h('p', { class: 'muted' }, 'No scan yet in this session.'));
      const renderSig = (list) => {
        if (!list || !list.length) return;
        const rows = list.filter((r) => r.action !== 'HOLD').sort((a, b) => b.confidence - a.confidence).slice(0, 8);
        U.clear(sigBox).append(UI.table([{ k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) }, { k: 'action', l: 'Action', render: (r) => UI.badgeAction(r.action) }, { k: 'confidence', l: 'Confidence', num: true, render: (r) => r.confidence + '%' }, { k: 'entry', l: 'Entry', num: true, render: (r) => U.px(r.entry) }, { k: 'stop', l: 'Stop', num: true, render: (r) => U.px(r.stop) }, { k: 't1', l: 'Target 1', num: true, render: (r) => r.targets[0] ? U.px(r.targets[0].price) + ' (' + r.targets[0].rr.toFixed(1) + 'R)' : '–' }], rows, { onRow: (r) => A.go('signals', r.id) }));
      };
      renderSig(A.state.lastScan);
      const runBtn = U.h('button', { class: 'btn sm primary', onclick: async () => { runBtn.disabled = true; runBtn.textContent = 'Scanning NIFTY 50…'; const list = await SG.scan(A.universe('n50'), '1D'); A.state.lastScan = list.map((r) => ({ id: r.id, action: r.action, confidence: r.confidence, entry: r.entry, stop: r.stop, targets: r.targets.map((t) => ({ price: t.price, rr: t.rr })) })); A.state.lastScanAt = Date.now(); A.save(); renderSig(A.state.lastScan); runBtn.disabled = false; runBtn.textContent = 'Re-scan NIFTY 50'; } }, A.state.lastScan ? 'Re-scan NIFTY 50' : 'Scan NIFTY 50 signals');
      view.appendChild(UI.section('dash-signals', 'Latest signals — NIFTY 50' + (A.state.lastScanAt ? ' (scanned ' + new Date(A.state.lastScanAt).toLocaleString('en-IN') + ')' : ''), sigBox, U.h('div', { class: 'row', style: { marginTop: '8px' } }, runBtn, U.h('button', { class: 'btn sm', onclick: () => A.go('signals') }, 'Full signals page'))));
      // live rate-limited news + calendar
      const liveNewsBox = U.h('div', { class: 'td-live-news-slot' });
      const liveCalBox = U.h('div', { class: 'td-live-cal-slot' });
      view.appendChild(U.h('div', { class: 'grid two', id: 'dash-news' },
        UI.card('Live market news', liveNewsBox),
        UI.card('Economic calendar & policy schedule', liveCalBox)));
      TD.liveNewsUI && TD.liveNewsUI.mountNews(liveNewsBox, { limit: 10 });
      TD.liveNewsUI && TD.liveNewsUI.mountCalendar(liveCalBox, { compact: true });
      view.appendChild(U.h('div', { class: 'footer-note' }, 'TradeDesk is an analysis tool, not investment advice. ' + (D.liveMeta && D.liveMeta.count ? ('Live quotes merged from ' + D.liveMeta.source + ' (as of ' + D.asof() + ', ' + D.liveMeta.count + ' symbols).') : ('Showing EOD data as of ' + D.asof() + '.')) + ' Verify prices with your broker before acting.'));
    }
  };

  // ======================================================================= MARKETS
  PAGES.markets = {
    render(view) {
      view.appendChild(UI.pageHead('Markets', 'Indices, market watch, breadth, sector rotation, news, economic calendar, flows, commodities, FX and yields. ' + (D.liveMeta && D.liveMeta.count ? ('Live quotes from ' + D.liveMeta.source + ' (' + D.liveMeta.count + ' symbols, as of ' + D.asof() + ').') : ('Prices are end-of-day (as of ' + D.asof() + ').'))));
      view.appendChild(UI.subnav([['mk-idx', 'Indices'], ['mk-watch', 'Market watch'], ['mk-breadth', 'Breadth'], ['mk-rotation', 'Sector rotation'], ['mk-news', 'News'], ['mk-cal', 'Calendar'], ['mk-flows', 'Flows & deals'], ['mk-cmdty', 'Commodities & FX'], ['mk-yields', 'Yields & policy']]));
      const india = indexRows(['NIFTY50', 'NIFTYBANK', 'SENSEX', 'NIFTYNXT50', 'NIFTY100', 'NIFTY500', 'NIFTYMID50', 'INDIAVIX']);
      const sectors = indexRows(D.markets('in_sec'));
      const global = indexRows(['SP500', 'NASDAQ', 'DJI', 'RUSSELL2K', 'VIX', 'NIKKEI225', 'HANGSENG', 'SSECOMP', 'KOSPI', 'STI', 'ASX200', 'FTSE100', 'DAX', 'CAC40', 'EUROSTOXX50', 'IBOVESPA']);
      view.appendChild(UI.section('mk-idx', 'Indian indices', UI.table(indexCols(), india, { onRow: (r) => A.go('charts', r.id) })));
      view.appendChild(UI.section(null, 'Sectoral indices (NSE)', UI.table(indexCols(), sectors, { compact: true, onRow: (r) => A.go('charts', r.id) })));
      view.appendChild(UI.section(null, 'Global indices', UI.table(indexCols(), global, { compact: true, onRow: (r) => A.go('charts', r.id) }), U.h('p', { class: 'hint' }, 'Global indices close at different times; their latest close may be from a different session than the Indian market.')));
      // market watch
      const m = A.stockStats();
      const filter = UI.attachAutocomplete(U.h('input', { placeholder: 'Search stock name, symbol or industry…', style: { flex: '1 1 220px' } }), { onSelect: (id) => { filter.value = id; renderWatch(); } });
      const sortSel = UI.select([['r1d', 'Top gainers'], ['r1u', 'Top losers'], ['rv', 'Unusual volume'], ['mcap', 'Largest companies'], ['nh', 'New 20-day highs'], ['nl', 'New 20-day lows']], 'r1d', renderWatch);
      const watchBox = U.h('div');
      function watchRows() {
        let rows = Object.values(m);
        const f = filter.value.trim().toLowerCase(); if (f) rows = rows.filter((r) => r.id.toLowerCase().includes(f) || (r.info.n || '').toLowerCase().includes(f) || (r.sector || '').toLowerCase().includes(f));
        const key = sortSel.value;
        rows = rows.filter((r) => key !== 'nh' || r.newHigh20).filter((r) => key !== 'nl' || r.newLow20);
        const dir = { r1d: (a, b) => b.r1 - a.r1, r1u: (a, b) => a.r1 - b.r1, rv: (a, b) => (b.rv || 0) - (a.rv || 0), mcap: (a, b) => (b.f.mcap || 0) - (a.f.mcap || 0), nh: (a, b) => b.r21 - a.r21, nl: (a, b) => a.r21 - b.r21 }[key];
        rows.sort(dir);
        return rows.slice(0, 40);
      }
      function renderWatch() {
        const rows = watchRows();
        U.clear(watchBox).append(UI.table([{ k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) }, { k: 'sector', l: 'Industry', render: (r) => U.h('span', { class: 'muted' }, r.sector) }, { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.q.c) }, { k: 'r1', l: '1D', num: true, render: (r) => U.h('span', { class: U.cls(r.r1) }, U.pct(r.r1)) }, { k: 'o', l: 'Open', num: true, render: (r) => U.px(r.q.o) }, { k: 'h', l: 'High', num: true, render: (r) => U.px(r.q.h) }, { k: 'l', l: 'Low', num: true, render: (r) => U.px(r.q.l) }, { k: 'v', l: 'Volume', num: true, render: (r) => U.vol(r.q.v) }, { k: 'rv', l: 'Vol × avg', num: true, render: (r) => r.rv ? r.rv.toFixed(1) + '×' : '–' }, { k: 'rng', l: '52-week range', render: (r) => U.h('div', { style: { minWidth: '120px' } }, U.h('div', { class: 'progress' }, U.h('div', { style: { width: A.rangePos(r.id) + '%', background: 'var(--amber)' } })), U.h('div', { class: 'hint' }, U.px(r.lo52) + ' – ' + U.px(r.hi52))) }], rows, { onRow: (r) => A.go('charts', r.id), empty: 'No matches' }));
      }
      filter.addEventListener('input', renderWatch);
      renderWatch();
      const n500Live = Object.values(m).filter((r) => r.q && r.q.live).length;
      const n500Total = Object.keys(m).length;
      view.appendChild(UI.section('mk-watch', 'Market watch — NIFTY 500 universe', U.h('div', { class: 'row' }, filter, sortSel, UI.exportBtn('market_watch', [['Symbol', 'Name', 'Industry', 'Last', 'Change %', 'Open', 'High', 'Low', 'Volume']].concat(watchRows().map((r) => [r.id, r.info.n, r.sector, r.q.c, r.r1.toFixed(2), r.q.o, r.q.h, r.q.l, r.q.v])))), watchBox, UI.note(n500Live ? ('Showing ' + n500Live + ' / ' + n500Total + ' stocks updated via ' + D.liveMeta.source + ' (as of ' + D.asof() + '). 5-level bid/ask market depth requires a broker feed.') : 'Showing end-of-day prices (as of ' + D.asof() + '). Live bid/ask quotes and 5-level depth require a broker feed.', 'blue')));
      const b = breadth(D.stocks());
      view.appendChild(UI.section('mk-breadth', 'Market breadth', breadthView(b)));
      const bySector = {};
      for (const id of D.stocks()) { const st = m[id]; if (!st) continue; const k = st.sector; bySector[k] = bySector[k] || { sector: k, adv: 0, dec: 0, n: 0 }; bySector[k].n++; if (st.r1 > 0) bySector[k].adv++; else if (st.r1 < 0) bySector[k].dec++; }
      view.appendChild(UI.section(null, 'Advancers / decliners by industry', UI.table([{ k: 'sector', l: 'Industry', render: (r) => r.sector }, { k: 'adv', l: 'Advancers', num: true, render: (r) => U.h('span', { class: 'up' }, r.adv) }, { k: 'dec', l: 'Decliners', num: true, render: (r) => U.h('span', { class: 'down' }, r.dec) }, { k: 'n', l: 'Stocks', num: true }, { k: 'ratio', l: 'A/D ratio', num: true, render: (r) => (r.adv / Math.max(1, r.dec)).toFixed(2) }], Object.values(bySector).sort((a, b2) => b2.adv / Math.max(1, b2.dec) - a.adv / Math.max(1, a.dec)))));
      view.appendChild(UI.section('mk-rotation', 'Sector rotation', rotationTable(rotation(D.stocks()))));
      const mkNewsBox = U.h('div', { class: 'td-live-news-slot' });
      view.appendChild(UI.section('mk-news', 'Live market news (auto-synced every 15m)', mkNewsBox));
      TD.liveNewsUI && TD.liveNewsUI.mountNews(mkNewsBox, { limit: 28 });
      const mkCalBox = U.h('div', { class: 'td-live-cal-slot' });
      view.appendChild(UI.section('mk-cal', 'Economic calendar — central banks, macro & F&O expiries', mkCalBox));
      TD.liveNewsUI && TD.liveNewsUI.mountCalendar(mkCalBox, { compact: false });
      // flows
      const flowsBox = U.h('div');
      const renderFlows = () => {
        U.clear(flowsBox);
        const fii = A.state.imports.fii, deals = A.state.imports.deals;
        if (!fii) flowsBox.appendChild(UI.note('FII/DII cash flows and bulk/block deals are published by NSE, which blocks automated access from this app. Import the NSE CSV (FII/DII: Date, FII Buy, FII Sell, DII Buy, DII Sell; Deals: Date, Symbol, Client, Quantity, Price) to see them here.', ''));
        else {
          const rows = fii.slice(-30).reverse().map((r) => ({ ...r, fnet: r.fbuy - r.fsell, dnet: r.dbuy - r.dsell }));
          const tot = rows.reduce((a, r) => { a.f += r.fnet; a.d += r.dnet; return a; }, { f: 0, d: 0 });
          flowsBox.appendChild(UI.stats([{ k: 'FII net (period)', v: U.inr(tot.f), cls: U.sgn(tot.f) }, { k: 'DII net (period)', v: U.inr(tot.d), cls: U.sgn(tot.d) }]));
          flowsBox.appendChild(UI.table([{ k: 'd', l: 'Date' }, { k: 'fbuy', l: 'FII buy', num: true, render: (r) => U.inr(r.fbuy) }, { k: 'fsell', l: 'FII sell', num: true, render: (r) => U.inr(r.fsell) }, { k: 'fnet', l: 'FII net', num: true, render: (r) => U.h('span', { class: U.cls(r.fnet) }, U.inr(r.fnet)) }, { k: 'dnet', l: 'DII net', num: true, render: (r) => U.h('span', { class: U.cls(r.dnet) }, U.inr(r.dnet)) }], rows, { compact: true }));
        }
        if (deals) flowsBox.appendChild(U.h('h4', { style: { marginTop: '12px' } }, 'Bulk / block deals (imported)')), flowsBox.appendChild(UI.table([{ k: 'd', l: 'Date' }, { k: 'sym', l: 'Symbol' }, { k: 'client', l: 'Client' }, { k: 'qty', l: 'Quantity', num: true, render: (r) => U.int(r.qty) }, { k: 'price', l: 'Price', num: true, render: (r) => U.px(r.price) }, { k: 'value', l: 'Value', num: true, render: (r) => U.inr(r.qty * r.price) }], deals.slice(-60).reverse(), { compact: true }));
        flowsBox.appendChild(U.h('div', { class: 'row', style: { marginTop: '10px' } }, U.h('button', { class: 'btn sm', onclick: () => A.pages.data.importDialog('fii') }, 'Import FII/DII CSV'), U.h('button', { class: 'btn sm', onclick: () => A.pages.data.importDialog('deals') }, 'Import deals CSV'), U.h('button', { class: 'btn sm', onclick: () => A.go('data') }, 'Data page')));
      };
      renderFlows();
      view.appendChild(UI.section('mk-flows', 'Institutional flows and deals', flowsBox));
      // commodities + fx
      const cmdty = indexRows(['GOLD', 'SILVER', 'COPPER', 'WTI', 'BRENT', 'NATGAS', 'CORN', 'COCOA']);
      const fx = indexRows(['USDINR', 'EURINR', 'GBPINR', 'JPYINR', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'DXY']);
      const fxBox = U.h('div');
      const renderFx = () => { const r = D.live; U.clear(fxBox).append(r ? UI.stats([{ k: 'USD/INR (ECB live)', v: r.rates.INR.toFixed(4), s: 'ECB reference ' + r.date + ', fetched ' + r.at.toLocaleTimeString('en-IN') }, { k: 'EUR/USD', v: r.rates.EUR.toFixed(4) }, { k: 'GBP/USD', v: r.rates.GBP.toFixed(4) }, { k: 'USD/JPY', v: r.rates.JPY.toFixed(2) }, { k: 'USD/CNY', v: r.rates.CNY.toFixed(4) }]) : U.h('p', { class: 'muted' }, 'Live ECB rates unavailable right now; the table uses the embedded ECB reference rates.')); };
      renderFx();
      view.appendChild(UI.section('mk-cmdty', 'Commodities (front-month futures, USD)', UI.table(indexCols().filter((c) => ['id', 'c', 'r1', 'r5', 'r21'].includes(c.k)), cmdty, { onRow: (r) => A.go('charts', r.id) })));
      view.appendChild(UI.section(null, 'Foreign exchange', fxBox, U.h('div', { class: 'row', style: { margin: '6px 0' } }, U.h('button', { class: 'btn sm', onclick: async (e) => { e.target.disabled = true; try { await D.liveFX(); renderFx(); U.toast('Live ECB reference rates updated'); } catch (err) { U.toast('ECB service unreachable: ' + err.message, 'red'); } e.target.disabled = false; } }, 'Refresh live ECB rates')), UI.table(indexCols().filter((c) => ['id', 'c', 'r1', 'r5', 'r21'].includes(c.k)), fx, { onRow: (r) => A.go('charts', r.id) }), U.h('p', { class: 'hint' }, 'The live panel fetches the ECB daily reference rate via the server proxy. The table shows Yahoo quotes as of ' + D.asof() + '.')));
      // yields
      const ust = D.S.ust, lastRow = ust[ust.length - 1], prevRow = ust[Math.max(0, ust.length - 64)];
      const TENORS = ['1 Mo', '1.5 Mo', '2 Mo', '3 Mo', '4 Mo', '6 Mo', '1 Yr', '2 Yr', '3 Yr', '5 Yr', '7 Yr', '10 Yr', '20 Yr', '30 Yr'];
      const cv = U.h('canvas', { class: 'mini' });
      const pol = D.S.policy;
      view.appendChild(UI.section('mk-yields', 'Yields and policy rates', UI.stats([{ k: 'RBI repo rate', v: pol.rbi.repo.toFixed(2) + '%', s: 'SDF ' + pol.rbi.sdf.toFixed(2) + '% · MSF ' + pol.rbi.msf.toFixed(2) + '%' }, { k: 'CRR / SLR', v: pol.rbi.crr.toFixed(1) + '% / ' + pol.rbi.slr.toFixed(1) + '%' }, { k: 'US Fed target', v: pol.fed.lo.toFixed(2) + '–' + pol.fed.hi.toFixed(2) + '%', s: (pol.fed.act === 'raise' ? 'Raised' : 'Changed') + ' on ' + pol.fed.d }, { k: 'US 10-year Treasury', v: lastRow[12].toFixed(2) + '%', s: 'as of ' + lastRow[0] }, { k: 'US 2-year Treasury', v: lastRow[8].toFixed(2) + '%', s: '2s10s ' + (lastRow[12] - lastRow[8]).toFixed(2) + ' pts' }]), U.h('div', { style: { position: 'relative' } }, cv), U.h('p', { class: 'hint' }, 'US Treasury par yield curve: ' + lastRow[0] + ' (amber) versus about three months earlier (grey). Source: US Treasury daily par yield curve rates. India\'s 10-year G-sec yield is not available from a free machine-readable source and is therefore not shown.')));
      setTimeout(() => drawCurve(cv, lastRow, prevRow, TENORS), 0);
      view.appendChild(U.h('div', { class: 'footer-note' }, 'Sources and timestamps for every data set are listed on the Data page.'));
    }
  };

  // ======================================================================= COMMODITIES & FX
  PAGES.commodities = {
    render(view, arg) {
      const cmdtyIds = ['GOLD', 'SILVER', 'COPPER', 'WTI', 'BRENT', 'NATGAS', 'CORN', 'COCOA'];
      const fxIds = ['USDINR', 'EURINR', 'GBPINR', 'JPYINR', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'DXY'];
      const fxQ = D.quote('USDINR');
      const usdinr = (D.live && D.live.rates && D.live.rates.INR) || (fxQ && fxQ.c) || 92;
      const activeId = (arg && cmdtyIds.concat(fxIds).includes(arg)) ? arg : 'GOLD';

      view.appendChild(UI.pageHead('Commodities & FX', 'Live global commodity futures (COMEX, NYMEX, ICE, CBOT) with INR equivalents (USD/INR ' + usdinr.toFixed(2) + ') and currency pairs. ' + (D.liveMeta && D.liveMeta.count ? ('Live feed: ' + D.liveMeta.source + ' as of ' + D.asof() + '.') : ('EOD data as of ' + D.asof() + '.'))));
      view.appendChild(UI.subnav([['cm-cards', 'Live strip'], ['cm-chart', 'Interactive chart'], ['cm-table', 'All commodities'], ['cm-fx', 'Currencies (FX)'], ['cm-fno', 'Quick F&O links']]));

      const cards = U.h('div', { class: 'grid three', id: 'cm-cards' });
      for (const id of cmdtyIds) {
        const c = UI.quoteCard(id);
        if (c) cards.appendChild(c);
      }
      view.appendChild(cards);

      const chartBox = U.h('div', { id: 'cm-chart' });
      const symSel = UI.select(cmdtyIds.concat(fxIds).map((id) => [id, id + ' — ' + D.name(id)]), activeId, (v) => {
        ctl.setSymbol(v);
      });
      const chartCard = UI.section('cm-chart-sec', 'Commodity & FX interactive chart', U.h('div', { class: 'row', style: { marginBottom: '8px' } }, U.h('label', { style: { margin: 0 } }, 'Instrument'), symSel, U.h('button', { class: 'btn sm', onclick: () => A.go('charts', symSel.value) }, 'Open full chart + pattern replay'), U.h('button', { class: 'btn sm primary', onclick: () => A.go('paper', symSel.value) }, 'Paper trade')), chartBox);
      view.appendChild(chartCard);
      const ctl = TD.chart.mount(chartBox, { id: activeId, tf: '1D' });

      const inrFactor = (id) => {
        if (id === 'GOLD' || id === 'SILVER') return { lbl: '₹ / 10g (approx)', fn: (v) => v * usdinr / 3.11035 };
        if (id === 'WTI' || id === 'BRENT') return { lbl: '₹ / bbl', fn: (v) => v * usdinr };
        if (id === 'COPPER') return { lbl: '₹ / kg (approx)', fn: (v) => v * usdinr * 2.20462 };
        if (id === 'NATGAS') return { lbl: '₹ / MMBtu', fn: (v) => v * usdinr };
        return { lbl: '₹ equiv.', fn: (v) => v * usdinr };
      };
      const cmRows = cmdtyIds.map((id) => {
        const q = D.quote(id); if (!q) return null;
        const s = D.series(id, '1D');
        const c = s ? Array.from(s.c) : [];
        let hi52 = q.c, lo52 = q.c;
        if (s) for (let i = Math.max(0, s.n - 250); i < s.n; i++) { hi52 = Math.max(hi52, s.h[i]); lo52 = Math.min(lo52, s.l[i]); }
        const conv = inrFactor(id);
        return {
          id, q, name: D.name(id),
          r1: q.pct,
          r5: c.length > 5 ? I.performance(c, 5) : null,
          r21: c.length > 21 ? I.performance(c, 21) : null,
          r63: c.length > 63 ? I.performance(c, 63) : null,
          hi52, lo52,
          inrText: U.px(conv.fn(q.c)) + ' ' + conv.lbl.replace(' (approx)', '')
        };
      }).filter(Boolean);

      view.appendChild(UI.section('cm-table', 'Commodity futures overview', UI.table([
        { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id, r.name) },
        { k: 'c', l: 'Last (USD)', num: true, render: (r) => U.px(r.q.c) },
        { k: 'inr', l: 'Indicative INR', num: true, render: (r) => U.h('span', { class: 'muted' }, r.inrText) },
        { k: 'r1', l: '1D', num: true, render: (r) => U.h('span', { class: U.cls(r.r1) }, U.pct(r.r1)) },
        { k: 'r5', l: '1W', num: true, render: (r) => r.r5 !== null ? U.h('span', { class: U.cls(r.r5) }, U.pct(r.r5)) : '–' },
        { k: 'r21', l: '1M', num: true, render: (r) => r.r21 !== null ? U.h('span', { class: U.cls(r.r21) }, U.pct(r.r21)) : '–' },
        { k: 'r63', l: '3M', num: true, render: (r) => r.r63 !== null ? U.h('span', { class: U.cls(r.r63) }, U.pct(r.r63)) : '–' },
        { k: 'rng', l: '52-week range', render: (r) => U.h('span', { class: 'muted' }, U.px(r.lo52) + ' – ' + U.px(r.hi52)) },
        { k: 'act', l: '', render: (r) => U.h('button', { class: 'btn sm', onclick: (e) => { e.stopPropagation(); A.go('paper', r.id); } }, 'Paper trade') }
      ], cmRows, { onRow: (r) => { symSel.value = r.id; ctl.setSymbol(r.id); chartCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }), UI.note('Gold & silver INR values are indicative per 10g/oz equivalents before import duty, GST, and MCX basis. Energy & metals quotes come live from Yahoo Finance global front-month futures.', 'blue')));

      view.appendChild(UI.section('cm-fx', 'Currency pairs & Dollar Index', UI.table(indexCols().filter((c) => ['id', 'c', 'r1', 'r5', 'r21'].includes(c.k)), indexRows(fxIds), { onRow: (r) => A.go('charts', r.id) })));

      const fnoTop = ['NIFTY50', 'NIFTYBANK', 'NIFTYNXT50', 'NIFTYMID50', 'RELIANCE', 'HDFCBANK', 'ICICIBANK', 'TCS', 'INFY', 'SBIN'];
      view.appendChild(UI.section('cm-fno', 'Jump to F&O / Options chains', U.h('div', { class: 'row' }, ...fnoTop.map((id) => U.h('button', { class: 'btn sm', onclick: () => A.go('derivatives', id) }, id + ' Options')), U.h('button', { class: 'btn sm primary', onclick: () => A.go('derivatives') }, 'All 216 F&O stocks →'))));
    }
  };
  function drawCurve(cv, a, b, tenors) {
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 220;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const vals = a.slice(1).concat(b.slice(1)), lo = Math.floor(Math.min(...vals) * 2) / 2 - 0.5, hi = Math.ceil(Math.max(...vals) * 2) / 2 + 0.5;
    const pad = { l: 44, r: 14, t: 14, b: 44 }, X = (i) => pad.l + i / 13 * (W - pad.l - pad.r), Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    g.strokeStyle = '#24324d'; g.fillStyle = '#94a3b8'; g.font = '11px sans-serif'; g.textAlign = 'right';
    for (let v = lo; v <= hi + 0.01; v += 0.5) { g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(W - pad.r, Y(v)); g.stroke(); g.fillText(v.toFixed(1) + '%', pad.l - 6, Y(v) + 4); }
    g.textAlign = 'center';
    tenors.forEach((t, i) => { if (i % 2 === 0 || i === 13) g.fillText(t, X(i), H - 26); });
    const curve = (row, col, w) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); row.slice(1).forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); };
    curve(b, '#64748b', 1.4); curve(a, '#f59e0b', 2.4);
    a.slice(1).forEach((v, i) => { g.fillStyle = '#f59e0b'; g.beginPath(); g.arc(X(i), Y(v), 2.6, 0, 7); g.fill(); });
    g.textAlign = 'left'; g.fillStyle = '#f59e0b'; g.fillText(a[0], pad.l + 4, pad.t + 2); g.fillStyle = '#64748b'; g.fillText(b[0], pad.l + 90, pad.t + 2);
  }

  // ======================================================================= CHARTS
  PAGES.charts = {
    render(view, arg) {
      const parts = String(arg || '').split('/');
      const rawId = parts[0] ? parts[0].toUpperCase() : '';
      const initDate = parts[1] && /^\d{4}-\d{2}-\d{2}$/.test(parts[1]) ? parts[1] : null;
      const id = (rawId && (D.S.s[rawId] || D.user[rawId])) ? rawId : 'NIFTY50';
      const info = D.info(id) || { n: id, k: 'imported', i: 'Imported data' };
      const q0 = D.quote(id);
      const dsBuilt = (D.S && D.S.meta && D.S.meta.built) ? ' · lot as of ' + D.S.meta.built : '';
      const head = UI.pageHead(UI.sym(id, info.n), (info.k === 'eq' ? (info.i || '') + ' · ' + (A.isFno(id) ? 'F&O · lot ' + info.lot + dsBuilt : 'Cash') : info.n) + ' · ' + (q0 && q0.live ? ('Live ' + (q0.source || 'feed') + ' · ') : 'EOD · ') + 'as of ' + D.asof());
      const picker = UI.attachAutocomplete(U.h('input', { placeholder: 'Search symbol or name…', value: id, style: { width: '180px' } }), { onSelect: (v) => A.go('charts', v) });
      picker.addEventListener('change', () => { const v = picker.value.trim().toUpperCase(); if (D.S.s[v] || D.user[v]) A.go('charts', v); else U.toast('Symbol not found'); });
      head.appendChild(U.h('div', { class: 'row' }, picker, D.user[id] ? U.h('span', { class: 'badge amber' }, 'Imported') : null, U.h('button', { class: 'btn sm', onclick: () => { if (!A.state.watch.includes(id)) { A.state.watch.push(id); A.save(); U.toast('Added to watchlist'); } } }, '+ Watchlist'), U.h('button', { class: 'btn sm primary', onclick: () => A.go('paper', id) }, 'Paper trade'), A.isFno(id) || ['NIFTY50', 'NIFTYBANK', 'NIFTYNXT50', 'NIFTYMID50'].includes(id) ? U.h('button', { class: 'btn sm', onclick: () => A.go('derivatives', id) }, 'Options chain') : null, U.h('button', { class: 'btn sm', onclick: () => A.go('signals', id) }, 'Signal'), U.h('button', { class: 'btn sm', onclick: () => A.go('fundamentals', id) }, 'Fundamentals')));
      view.appendChild(head);
      view.appendChild(UI.subnav([['ch-chart', 'Chart & Replay'], ['ch-patterns', 'Active patterns'], ['ch-history', 'Historical patterns'], ['ch-events', 'Breakouts & retests'], ['ch-levels', 'S/R & structure'], ['ch-zones', 'Zones'], ['ch-ind', 'Indicators'], ['ch-mtf', 'Timeframes'], ['ch-signal', 'Trade plan']]));

      const chartBox = U.h('div', { id: 'ch-chart' });
      view.appendChild(chartBox);

      // Historical Pattern Movie Replay Controls
      let playTimer = null, movieDelayTimer = null, playSpeed = 280, movieTickCount = 0;
      const stopPlay = (refreshTables) => {
        if (movieDelayTimer) { clearTimeout(movieDelayTimer); movieDelayTimer = null; }
        if (playTimer) { clearInterval(playTimer); playTimer = null; }
        playBtn.textContent = '▶ Play Movie';
        playBtn.classList.remove('primary');
        if (refreshTables) renderAnalysis();
      };

      const startMovie = () => {
        if (movieDelayTimer) { clearTimeout(movieDelayTimer); movieDelayTimer = null; }
        if (playTimer) { stopPlay(true); return; }
        ctl.setPatternFilter([]);
        const n = ctl.getFullCount();
        if (ctl.getEndIndex() >= n - 1) ctl.setEndIndex(Math.max(60, n - 55), false, { autoScroll: true });
        playBtn.textContent = '❚❚ Pause';
        playBtn.classList.add('primary');
        movieTickCount = 0;
        playTimer = setInterval(() => {
          if (!document.getElementById('ch-chart')) { stopPlay(false); return; }
          const cur = ctl.getEndIndex(), max = ctl.getFullCount() - 1;
          if (cur >= max) { stopPlay(true); return; }
          movieTickCount++;
          const fast = (movieTickCount % 6) !== 0;
          ctl.setEndIndex(cur + 1, true, { autoScroll: autoScrollChk.checked, fastTick: fast, keepAnchor: true });
          if (!fast) renderAnalysis();
        }, playSpeed);
      };

      const dateInp = U.h('input', { type: 'date', 'aria-label': 'Historical date', style: { width: '140px', minHeight: '30px', padding: '3px 7px', fontSize: '0.76rem' } });
      const scrubber = U.h('input', { type: 'range', min: '60', max: '100', value: '100', style: { flex: '1 1 160px', minWidth: '110px' }, 'aria-label': 'Historical bar scrubber' });
      const autoScrollChk = U.h('input', { type: 'checkbox', checked: true, style: { minHeight: '0', width: '14px', height: '14px', margin: '0' }, 'aria-label': 'Auto scroll chart during movie replay' });
      const autoScrollLbl = U.h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '5px', margin: '0', fontSize: '0.74rem', cursor: 'pointer', whiteSpace: 'nowrap' }, title: 'Automatically pan forward as new candles play' }, autoScrollChk, 'Auto-scroll');
      const replayStatus = U.h('span', { class: 'val muted', style: { fontSize: '0.74rem', whiteSpace: 'nowrap' } }, '');
      const postMoveBadge = U.h('span', { class: 'badge neutral', style: { display: 'none', fontSize: '0.71rem' } }, '');
      const prevBtn = U.h('button', { class: 'btn sm', title: 'Previous bar', onclick: () => { stopPlay(false); ctl.setEndIndex(Math.max(60, ctl.getEndIndex() - 1), true, { autoScroll: autoScrollChk.checked, keepAnchor: true }); } }, '◀');
      const nextBtn = U.h('button', { class: 'btn sm', title: 'Next bar', onclick: () => { stopPlay(false); const n = ctl.getFullCount(); ctl.setEndIndex(Math.min(n - 1, ctl.getEndIndex() + 1), true, { autoScroll: autoScrollChk.checked, keepAnchor: true }); } }, '▶');
      const playBtn = U.h('button', { class: 'btn sm', onclick: startMovie }, '▶ Play Movie');
      const speedSel = UI.select([['600', '0.5×'], ['280', '1×'], ['150', '2×'], ['75', '4×'], ['35', '8×']], '280', (v) => {
        playSpeed = +v;
        if (playTimer) { stopPlay(false); startMovie(); }
      }, { style: { minHeight: '30px', padding: '2px 6px', fontSize: '0.74rem' }, 'aria-label': 'Replay speed' });
      const liveBtn = U.h('button', { class: 'btn sm on', onclick: () => { stopPlay(false); ctl.setAnchor(null); ctl.setEndIndex(null, false); } }, 'Live');
      const replayBar = U.h('div', { class: 'replay-bar' },
        U.h('span', { class: 'replay-lbl' }, 'Movie Replay'),
        dateInp,
        prevBtn,
        playBtn,
        nextBtn,
        speedSel,
        autoScrollLbl,
        scrubber,
        replayStatus,
        postMoveBadge,
        liveBtn
      );

      let syncReplayUI = () => {};
      const ctl = TD.chart.mount(chartBox, {
        id,
        tf: '1D',
        onTick: () => syncReplayUI(),
        onUpdate: () => { syncReplayUI(); renderAnalysis(); },
        onSpace: () => startMovie()
      });
      ctl.attachBottomBar(replayBar);

      syncReplayUI = () => {
        const total = ctl.getFullCount();
        if (!total) return;
        const cur = ctl.getEndIndex();
        scrubber.min = String(Math.min(60, Math.max(1, total - 1)));
        scrubber.max = String(total - 1);
        scrubber.value = String(cur);
        const dt = ctl.getDateAt(cur);
        if (dt && document.activeElement !== dateInp) dateInp.value = dt;
        dateInp.min = ctl.getDateAt(Math.min(60, Math.max(0, total - 1)));
        dateInp.max = ctl.getDateAt(total - 1);
        const pats = ctl.getPatterns();
        const isRep = ctl.isReplay();
        replayStatus.textContent = (isRep ? 'REPLAY · ' : 'LATEST · ') + (dt || '') + ' · ' + (cur + 1) + '/' + total + ' · ' + pats.length + ' pat';
        replayStatus.style.color = isRep ? '#fbbf24' : '#94a3b8';
        liveBtn.classList.toggle('on', !isRep);
        liveBtn.classList.toggle('primary', isRep);

        // Live post-pattern move readout
        const anc = ctl.getAnchor();
        if (anc && anc.price > 0) {
          const curClose = ctl.getCloseAt(cur);
          const diffBars = cur - anc.barIdx;
          if (curClose !== null && diffBars >= 0) {
            const pct = ((curClose / anc.price) - 1) * 100;
            postMoveBadge.style.display = 'inline-block';
            postMoveBadge.className = 'badge ' + (pct >= 0 ? 'buy' : 'sell');
            postMoveBadge.textContent = 'Post-pattern: ' + (pct >= 0 ? '+' : '') + pct.toFixed(2) + '% (+' + diffBars + ' bars)';
          } else {
            postMoveBadge.style.display = 'inline-block';
            postMoveBadge.className = 'badge amber';
            postMoveBadge.textContent = 'Forming in ' + Math.abs(diffBars) + ' bars';
          }
        } else {
          postMoveBadge.style.display = 'none';
        }
      };

      dateInp.addEventListener('change', () => { stopPlay(false); if (dateInp.value) { ctl.setPatternFilter([]); ctl.setAnchor(null); ctl.setDate(dateInp.value); } });
      scrubber.addEventListener('input', () => { stopPlay(false); ctl.setEndIndex(+scrubber.value, true, { autoScroll: autoScrollChk.checked, fastTick: true, keepAnchor: true }); });
      scrubber.addEventListener('change', () => { renderAnalysis(); });

      const tfNote = U.h('p', { class: 'hint' }, 'Drag chart to pan · Drag the right Y-axis up/down (or use Y− / Y+) to squeeze/expand candles · Double-click Y-axis to reset. Click "Watch movie" on any historical pattern below to rewind, auto-scroll smoothly, and watch how price moved after formation.');
      view.appendChild(tfNote);
      const noteImp = D.user[id] ? UI.note('This symbol uses prices imported by you (CSV). They replace the embedded series for Daily and Weekly charts.', 'blue') : null;
      if (noteImp) view.appendChild(noteImp);

      // Historical pattern timeline container (computed once per symbol/TF, NOT re-scanned on every replay bar tick!)
      const histBox = U.h('div', { id: 'ch-history-box' });
      const histSec = UI.section('ch-history', 'Historical pattern formations — watch movie or jump to any date', histBox, U.h('p', { class: 'hint' }, 'Scans past dates using only bars closed up to each date. Click "Watch movie" to rewind 14 bars before the formation, smoothly auto-scroll the chart, and watch post-pattern price movement play out live.'));
      let lastHistKey = '';
      const renderHistory = () => {
        const key = id + '|' + ctl.tf;
        if (key === lastHistKey) return;
        lastHistKey = key;
        const rows = ctl.scanHistoricalPatterns(360, 3);
        U.clear(histBox).append(rows.length ? UI.table([
          { k: 'date', l: 'Date', render: (r) => U.h('span', { class: 'val' }, r.date) },
          { k: 'name', l: 'Pattern', render: (r) => U.h('b', null, r.name) },
          { k: 'dir', l: 'Bias', render: (r) => r.dir > 0 ? U.h('span', { class: 'up' }, 'Bullish') : r.dir < 0 ? U.h('span', { class: 'down' }, 'Bearish') : U.h('span', { class: 'muted' }, 'Neutral') },
          { k: 'status', l: 'Status', render: (r) => U.h('span', { class: 'badge ' + r.status }, r.status === 'breakout' ? 'Breakout' : 'Forming') },
          { k: 'conf', l: 'Confidence', num: true, render: (r) => r.confidence + '%' },
          { k: 'level', l: 'Key level', num: true, render: (r) => r.breakout ? U.px(r.breakout) : '–' },
          { k: 'px', l: 'Close', num: true, render: (r) => U.px(r.price) },
          { k: 'act', l: '', render: (r) => U.h('div', { class: 'row', style: { gap: '4px', flexWrap: 'nowrap' } },
            U.h('button', { class: 'btn sm primary', onclick: (e) => {
              e.stopPropagation();
              stopPlay(false);
              ctl.setPatternFilter([]);
              ctl.overlay('patterns', true);
              ctl.setAnchor({ barIdx: r.barIdx, date: r.date, name: r.name, price: r.price, dir: r.dir });
              const startBar = Math.max(60, r.barIdx - 14);
              ctl.setEndIndex(startBar, false, { autoScroll: true, keepAnchor: true });
              chartBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
              movieDelayTimer = setTimeout(() => { movieDelayTimer = null; if (document.getElementById('ch-chart')) startMovie(); }, 350);
            } }, '▶ Watch movie'),
            U.h('button', { class: 'btn sm', onclick: (e) => {
              e.stopPropagation();
              stopPlay(false);
              ctl.setPatternFilter([]);
              ctl.overlay('patterns', true);
              ctl.setAnchor({ barIdx: r.barIdx, date: r.date, name: r.name, price: r.price, dir: r.dir });
              ctl.setEndIndex(r.barIdx, false, { autoScroll: true, keepAnchor: true });
              chartBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
            } }, 'Jump')
          ) }
        ], rows.slice(0, 60), { compact: true }) : U.h('div', { class: 'empty' }, 'No classic pattern formations detected in the scanned historical window for this instrument.'));
      };

      const renderAnalysis = () => {
        for (const sec of ['ch-patterns', 'ch-events', 'ch-levels', 'ch-zones', 'ch-ind', 'ch-mtf', 'ch-signal']) { const el = document.getElementById(sec); if (el) el.remove(); }
        const s = ctl.getSeries(), tf = ctl.tf;
        if (!s) { view.appendChild(UI.note('No data for this timeframe.')); return; }
        const pats = ctl.getPatterns(), evs = s.n >= 60 ? P.events(s, { bars: 120 }) : [], levels = s.n >= 60 ? I.levels(s, 250) : [], st = I.structure(s, 3), zones = s.n >= 60 ? P.zones(s) : [];
        const asofLbl = ctl.getDateAt(s.n - 1) || D.asof();
        const filter = [];
        const list = U.h('div');
        const renderList = () => {
          const shown = pats.filter((p) => !filter.includes(p.type));
          ctl.setPatternFilter(shown.map((p) => p.type).slice(0, 3));
          U.clear(list).append(shown.length ? UI.table([{ k: 'type', l: 'Pattern', render: (p) => U.h('b', null, p.type) }, { k: 'dir', l: 'Bias', render: (p) => p.dir > 0 ? U.h('span', { class: 'up' }, 'Bullish') : p.dir < 0 ? U.h('span', { class: 'down' }, 'Bearish') : U.h('span', { class: 'muted' }, 'Neutral') }, { k: 'status', l: 'Status', render: (p) => U.h('span', { class: 'badge ' + p.status }, p.status === 'breakout' ? 'Breakout' : 'Forming') }, { k: 'conf', l: 'Confidence', num: true, render: (p) => p.confidence + '%' }, { k: 'level', l: 'Key level', num: true, render: (p) => p.breakout ? U.px(p.breakout) : '–' }, { k: 'inv', l: 'Invalidation', num: true, render: (p) => p.invalidation ? U.px(p.invalidation) : '–' }, { k: 'notes', l: 'Why', render: (p) => U.h('span', { class: 'muted' }, p.notes.filter(Boolean).join('; ')) }, { k: 'hide', l: '', render: (p) => U.h('button', { class: 'link', onclick: () => { filter.push(p.type); renderList(); } }, 'Hide') }], shown, { empty: 'No classic pattern detected as of ' + asofLbl + '. Try jumping to any past formation in the Historical pattern formations section below.' }) : U.h('div', { class: 'empty' }, 'All detected patterns are hidden. ', U.h('button', { class: 'link', onclick: () => { filter.length = 0; renderList(); } }, 'Show all')));
        };
        renderList();
        const chPatterns = UI.section('ch-patterns', 'Patterns detected — ' + A.tfLabel(tf) + (ctl.isReplay() ? ' (Replay: ' + asofLbl + ')' : ''), list, U.h('p', { class: 'hint' }, 'Shaded formation polygons, pivot anchor dots (LS/HEAD/RS/H/L), neckline, breakout trigger, invalidation SL, and measured-move target are drawn directly on the chart above.'));
        view.appendChild(chPatterns);
        view.appendChild(histSec);
        renderHistory();
        view.appendChild(UI.section('ch-events', 'Breakouts, breakdowns, retests and failed retests (as of ' + asofLbl + ')', evs.length ? UI.table([{ k: 'i', l: 'When', render: (e) => D.barDate(s, e.i) }, { k: 'text', l: 'Event', render: (e) => P.eventText(e) }, { k: 'level', l: 'Level', num: true, render: (e) => U.px(e.level) }, { k: 'kind', l: 'Type', render: (e) => U.h('span', { class: 'badge ' + (e.kind === 'breakout' ? 'breakout' : e.kind === 'breakdown' ? 'failed' : e.kind === 'retest' ? 'forming' : 'neutral') }, e.kind) }], evs.slice(-12).reverse(), { compact: true }) : U.h('div', { class: 'empty' }, 'No level breaks in the last 120 bars.')));
        view.appendChild(UI.section('ch-levels', 'Support / resistance and price-action structure', UI.stats([{ k: 'Structure', v: st.trend === 'up' ? 'Uptrend' : st.trend === 'down' ? 'Downtrend' : 'Range', s: st.text, cls: st.trend === 'up' ? 'up' : st.trend === 'down' ? 'down' : '' }, { k: 'Last swing high', v: st.lastSwingHigh ? U.px(st.lastSwingHigh.v) : '–', s: st.lastSwingHigh ? D.barDate(s, st.lastSwingHigh.i) : '' }, { k: 'Last swing low', v: st.lastSwingLow ? U.px(st.lastSwingLow.v) : '–', s: st.lastSwingLow ? D.barDate(s, st.lastSwingLow.i) : '' }, { k: 'Pivots confirmed', v: st.highs.length + ' highs / ' + st.lows.length + ' lows', s: 'as of ' + D.barDate(s, Math.min(s.n - 1, st.confirmedAt)) }]), levels.length ? UI.table([{ k: 'kind', l: 'Type', render: (L) => U.h('span', { class: 'badge ' + (L.kind === 'R' ? 'failed' : 'breakout') }, L.kind === 'R' ? 'Resistance' : 'Support') }, { k: 'price', l: 'Level', num: true, render: (L) => U.px(L.price) }, { k: 'touches', l: 'Pivot touches', num: true }, { k: 'dist', l: 'Distance from last close', num: true, render: (L) => U.pct((L.price / s.c[s.n - 1] - 1) * 100) }, { k: 'last', l: 'Last touch', render: (L) => D.barDate(s, L.lastTouch) }], levels.slice(0, 10), { compact: true }) : U.h('div', { class: 'empty' }, 'Not enough swing points yet.')));
        view.appendChild(UI.section('ch-zones', 'Supply and demand zones (fresh, untested)', zones.length ? UI.table([{ k: 'kind', l: 'Zone', render: (z) => U.h('span', { class: 'badge ' + (z.dir > 0 ? 'breakout' : 'failed') }, z.kind) }, { k: 'lo', l: 'From', num: true, render: (z) => U.px(z.lo) }, { k: 'hi', l: 'To', num: true, render: (z) => U.px(z.hi) }, { k: 'from', l: 'Base', render: (z) => D.barDate(s, z.i1) }, { k: 'strength', l: 'Impulse (ATR)', num: true, render: (z) => z.strength.toFixed(1) }], zones, { compact: true }) : U.h('div', { class: 'empty' }, 'No fresh zones: every recent base has already been revisited.'), U.h('p', { class: 'hint' }, 'Turn on "Zones" in the chart toolbar to draw them.')));
        const x = I.all(s), n = s.n - 1;
        view.appendChild(UI.section('ch-ind', 'Indicator snapshot (' + A.tfLabel(tf) + ', ' + asofLbl + ')', UI.stats([{ k: 'RSI 14', v: x.rsi[n] !== null ? x.rsi[n].toFixed(1) : '–', s: x.rsi[n] >= 70 ? 'Overbought' : x.rsi[n] <= 30 ? 'Oversold' : 'Neutral' }, { k: 'ADX 14', v: x.adx.adx[n] !== null ? x.adx.adx[n].toFixed(0) : '–', s: x.adx.adx[n] >= 25 ? 'Strong trend' : 'Weak trend' }, { k: 'ATR 14', v: x.atr[n] !== null ? U.px(x.atr[n]) : '–', s: (x.atr[n] / s.c[n] * 100).toFixed(2) + '% of price' }, { k: 'Supertrend', v: x.st.dir[n] === 1 ? 'Up' : 'Down', cls: x.st.dir[n] === 1 ? 'up' : 'down', s: 'line ' + U.px(x.st.line[n]) }, { k: 'Bollinger width', v: x.bb.width[n] !== null ? x.bb.width[n].toFixed(1) + '%' : '–', s: 'narrow bands precede expansions' }, { k: 'MACD hist', v: x.macd.hist[n] !== null ? x.macd.hist[n].toFixed(2) : '–', cls: U.sgn(x.macd.hist[n]) }])));
        const rows = D.TF.map(([k, lbl]) => { const ss = D.series(id, k); if (!ss) return { tf: lbl, close: '–', sma20: U.h('span', { class: 'muted' }, 'Not available'), st: U.h('span', { class: 'muted' }, '–'), rsi: '–', bars: '–' }; const xx = I.all(ss), i = ss.n - 1, up = ss.c[i] > (xx.sma20[i] || ss.c[i]); return { tf: lbl, close: U.px(ss.c[i]), sma20: up ? U.h('span', { class: 'up' }, 'Above') : U.h('span', { class: 'down' }, 'Below'), st: xx.st.dir[i] === 1 ? U.h('span', { class: 'up' }, 'Up') : U.h('span', { class: 'down' }, 'Down'), rsi: xx.rsi[i] !== null ? xx.rsi[i].toFixed(0) : '–', bars: ss.n }; });
        view.appendChild(UI.section('ch-mtf', 'Multi-timeframe confirmation', UI.table([{ k: 'tf', l: 'Timeframe' }, { k: 'close', l: 'Close', num: true }, { k: 'sma20', l: 'vs SMA 20' }, { k: 'st', l: 'Supertrend' }, { k: 'rsi', l: 'RSI 14', num: true }, { k: 'bars', l: 'Bars', num: true }], rows)));
        const plan = SG.evaluate(id, tf === '1W' ? '1D' : tf);
        const planBox = U.h('div');
        if (plan) planBox.appendChild(A.planCard(plan));
        view.appendChild(UI.section('ch-signal', 'Rule-based trade plan (signal engine)', planBox));
      };

      if (initDate) ctl.setDate(initDate);
      else { syncReplayUI(); renderAnalysis(); }
    }
  };
  A.planCard = function (plan) {
    const s = plan.sizing;
    const box = U.h('div', { class: 'stack' });
    box.appendChild(UI.stats([{ k: 'Action', v: plan.action, cls: plan.action === 'BUY' ? 'up' : plan.action === 'SELL' ? 'down' : '' }, { k: 'Confidence', v: plan.confidence + '%', s: plan.confLabel + ' · ' + plan.agree.bull + ' bullish / ' + plan.agree.bear + ' bearish of ' + plan.agree.total + ' categories' }, { k: 'Entry', v: plan.dir ? U.px(plan.entry) : '–', s: plan.dir ? (plan.entry !== plan.price ? 'pullback limit near the broken level' : 'at last close') : 'No trade: ' + plan.bias + ' bias' }, { k: 'Stop-loss', v: plan.dir ? U.px(plan.stop) : '–', s: plan.stopBasis || '' }, { k: 'Risk per share', v: plan.dir ? U.px(plan.riskPerShare) : '–' }, { k: 'Horizon', v: plan.horizon.split(' (')[0], s: plan.horizonWhy }]));
    if (plan.targets.length) box.appendChild(UI.table([{ k: 'name', l: 'Target' }, { k: 'price', l: 'Price', num: true, render: (t) => U.px(t.price) }, { k: 'rr', l: 'Reward : risk', num: true, render: (t) => t.rr.toFixed(1) + ' : 1' }, { k: 'note', l: 'Basis', render: (t) => U.h('span', { class: 'muted' }, t.note) }], plan.targets));
    const zeroLotMsg = s.lot && s.lots === 0 && plan.dir
      ? '0 lots — risk budget (' + U.inr(s.riskAmt, false) + ') is below 1 lot\'s stop-loss risk (' + U.inr(s.lot * plan.riskPerShare, false) + ')'
      : 'Notional ' + U.inr(s.notional) + (s.lot && D.S && D.S.meta && D.S.meta.built ? ' · lot from dataset (' + D.S.meta.built + ')' : '');
    box.appendChild(UI.stats([{ k: 'Capital at risk (' + s.riskPct + '% of ' + U.inr(s.capital, false) + ')', v: U.inr(s.riskAmt) }, { k: 'Suggested quantity', v: s.qty ? U.int(s.qty) + (s.lot ? ' (' + s.lots + ' lot' + (s.lots === 1 ? '' : 's') + ' of ' + s.lot + ')' : '') : (s.lot && plan.dir ? '0 lots' : '–'), s: zeroLotMsg }]));
    const why = U.h('div', { class: 'two-col' }, U.h('div', null, U.h('h4', null, 'Reasons for'), U.h('ul', { class: 'clean' }, plan.reasons.slice(0, 10).map((r) => U.h('li', null, r)))), U.h('div', null, U.h('h4', null, 'Against / cautions'), plan.against.length || plan.pattern ? U.h('ul', { class: 'clean' }, plan.against.map((a) => U.h('li', null, a + ' category disagrees')).concat(plan.pattern ? [U.h('li', null, 'Pattern: ' + plan.pattern.type + ' — invalidation ' + U.px(plan.pattern.invalidation))] : [])) : U.h('p', { class: 'muted' }, 'No category disagrees with this view; still respect the stop-loss.')));
    box.appendChild(why);
    box.appendChild(U.h('p', { class: 'hint' }, plan.disclaimer + ' Settings (capital, risk per trade) can be changed on the Signals page.'));
    return box;
  };
})();


// ===== 90-pages-b.js =====
// TradeDesk pages: Patterns, Screener, Signals, Fundamentals.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, P = TD.patterns, A = TD.app, UI = TD.ui, SG = TD.signals, B = TD.bt;
  const PAGES = A.pages;
  const pct = (v, d) => U.pct(v, d);
  const tick = () => new Promise((r) => setTimeout(r, 0));
  // debt / equity of the latest annual statement that has both figures
  function latestDe(f) {
    const rows = (f && f.A) || [];
    for (let i = rows.length - 1; i >= 0; i--) { const r = rows[i]; if (r.debt !== null && r.debt !== undefined && r.eq > 0) return r.debt / r.eq; }
    return null;
  }

  // ======================================================================= PATTERNS
  PAGES.patterns = {
    render(view) {
      view.appendChild(UI.pageHead('Pattern recognition', 'Scans every stock in a universe for ' + P.LIST.length + ' classic chart patterns, marks the breakout level, invalidation, retest zone and follow-through status, and tests how each pattern has performed historically.'));
      view.appendChild(UI.subnav([['pt-scan', 'Scanner'], ['pt-results', 'Results'], ['pt-stats', 'Historical statistics']]));
      const state = { universe: 'n50', tf: '1D', minConf: 40, status: 'all', types: [] };
      const prog = U.h('div', { class: 'progress hidden' }, U.h('div'));
      const status = U.h('span', { class: 'muted' });
      const results = U.h('div', {}, U.h('div', { class: 'empty' }, 'Choose a universe and click Run scan.'));
      const summary = U.h('div', { class: 'row' });
      const uni = UI.universeSelect('n50', (v) => { state.universe = v; });
      const tf = UI.select([['1D', 'Daily'], ['1W', 'Weekly'], ['60m', '1 hour (F&O / NIFTY 50 only)'], ['15m', '15 min (F&O / NIFTY 50 only)']], '1D', (v) => { state.tf = v; });
      const confLbl = U.h('b', null, '40%');
      const conf = U.h('input', { type: 'range', min: 20, max: 80, step: 5, value: 40, oninput: () => { state.minConf = +conf.value; confLbl.textContent = state.minConf + '%'; } });
      const statusSel = UI.select([['all', 'Forming and breakout'], ['forming', 'Forming only'], ['breakout', 'Breakout only']], 'all', (v) => { state.status = v; });
      const typeBox = U.h('div', { class: 'row' }, P.LIST.map((t) => { const cb = U.h('input', { type: 'checkbox', onchange: () => { if (cb.checked) state.types.push(t); else state.types = state.types.filter((x) => x !== t); } }); return U.h('label', { class: 'hint', style: { display: 'inline-flex', gap: '4px', margin: '2px' } }, cb, ' ' + t); }));
      const run = U.h('button', { class: 'btn primary', onclick: async () => {
        const ids = A.universe(state.universe).filter((id) => D.hasTF(id, state.tf));
        run.disabled = true; prog.classList.remove('hidden');
        U.clear(results).append(U.h('div', { class: 'empty' }, 'Scanning ' + ids.length + ' symbols…'));
        const out = [], counts = {};
        for (let k = 0; k < ids.length; k++) {
          const s = D.series(ids[k], state.tf); if (!s || s.n < 60) continue;
          for (const p of P.scan(s)) {
            if (p.confidence < state.minConf) continue;
            if (state.types.length && !state.types.includes(p.type)) continue;
            if (state.status !== 'all' && p.status !== state.status) continue;
            const last = s.c[s.n - 1], dist = p.breakout ? (p.breakout / last - 1) * 100 : null;
            out.push({ id: ids[k], info: D.info(ids[k]), p, dist, last });
            counts[p.type] = (counts[p.type] || 0) + 1;
          }
          prog.firstChild.style.width = ((k + 1) / ids.length * 100) + '%';
          if (k % 10 === 0) { status.textContent = (k + 1) + ' / ' + ids.length; await tick(); }
        }
        out.sort((a, b) => (b.p.status === 'breakout') - (a.p.status === 'breakout') || b.p.confidence - a.p.confidence);
        U.clear(summary).append(U.h('span', { class: 'muted' }, out.length + ' patterns in ' + ids.length + ' symbols · '), ...Object.keys(counts).sort((a, b) => counts[b] - counts[a]).map((t) => U.h('span', { class: 'badge amber' }, t + ' ' + counts[t])));
        const cols = [
          { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) },
          { k: 'type', l: 'Pattern', render: (r) => U.h('b', null, r.p.name || r.p.type) },
          { k: 'dir', l: 'Bias', render: (r) => (r.p.dir > 0 ? U.h('span', { class: 'up' }, 'Bullish') : r.p.dir < 0 ? U.h('span', { class: 'down' }, 'Bearish') : U.h('span', { class: 'muted' }, 'Neutral')) },
          { k: 'status', l: 'Status', render: (r) => U.h('span', { class: 'badge ' + r.p.status }, r.p.status === 'breakout' ? 'Breakout' : 'Forming') },
          { k: 'conf', l: 'Confidence', num: true, render: (r) => r.p.confidence + '%' },
          { k: 'level', l: 'Breakout level', num: true, render: (r) => (r.p.breakout ? U.px(r.p.breakout) : '–') },
          { k: 'dist', l: 'Distance', num: true, render: (r) => (r.dist === null ? '–' : pct(r.dist)) },
          { k: 'inv', l: 'Invalidation', num: true, render: (r) => (r.p.invalidation ? U.px(r.p.invalidation) : '–') },
          { k: 'last', l: 'Last close', num: true, render: (r) => U.px(r.last) },
          { k: 'notes', l: 'Geometry', render: (r) => U.h('span', { class: 'muted' }, r.p.notes.filter(Boolean).join('; ')) }
        ];
        U.clear(results).append(out.length ? UI.table(cols, out, { onRow: (r) => A.go('charts', r.id), compact: true }) : U.h('div', { class: 'empty' }, 'No patterns matched the filters. Lower the minimum confidence or widen the universe.'));
        const csvRows = [['Symbol', 'Name', 'Pattern', 'Bias', 'Status', 'Confidence', 'Breakout', 'Invalidation', 'Last close', 'Distance %']].concat(out.map((r) => [r.id, r.info.n, r.p.type, r.p.dir > 0 ? 'Bullish' : r.p.dir < 0 ? 'Bearish' : 'Neutral', r.p.status, r.p.confidence, r.p.breakout, r.p.invalidation, r.last, r.dist]));
        results.appendChild(U.h('div', { class: 'row', style: { marginTop: '8px' } }, UI.exportBtn('patterns_' + state.universe + '_' + state.tf, csvRows)));
        run.disabled = false; prog.classList.add('hidden'); status.textContent = '';
      } }, 'Run scan');
      view.appendChild(UI.section('pt-scan', 'Scanner settings', U.h('div', { class: 'form-grid' },
        U.h('div', { class: 'field' }, U.h('label', null, 'Universe'), uni),
        U.h('div', { class: 'field' }, U.h('label', null, 'Timeframe'), tf),
        U.h('div', { class: 'field' }, U.h('label', null, 'Minimum confidence'), U.h('div', { class: 'row' }, conf, confLbl)),
        U.h('div', { class: 'field' }, U.h('label', null, 'Status'), statusSel)),
        U.h('details', { style: { marginTop: '8px' } }, U.h('summary', null, 'Pattern types (all selected by default)'), typeBox),
        U.h('div', { class: 'row', style: { marginTop: '10px' } }, run, status), prog));
      view.appendChild(UI.section('pt-results', 'Results', summary, results));

      // ---- historical statistics
      const sState = { universe: 'n50', bars: 250 };
      const sUni = UI.universeSelect('n50', (v) => { sState.universe = v; });
      const sBars = UI.select([['150', 'Last 150 bars (about 7 months)'], ['250', 'Last 250 bars (about 1 year)'], ['500', 'Last 500 bars (about 2 years)']], '250', (v) => { sState.bars = +v; });
      const sProg = U.h('div', { class: 'progress hidden' }, U.h('div'));
      const sStatus = U.h('span', { class: 'muted' });
      const sOut = U.h('div', {}, U.h('div', { class: 'empty' }, 'Run to measure how each pattern behaved after its breakout.'));
      let sRows = [];
      const hcell = (h, max) => (h ? U.h('span', { class: 'row', style: { justifyContent: 'flex-end' } }, h.win.toFixed(0) + '% / ', UI.heat(h.avg, max)) : '–');
      const sRun = U.h('button', { class: 'btn primary', onclick: async () => {
        sRun.disabled = true; sProg.classList.remove('hidden');
        sRows = await B.patternStats(A.universe(sState.universe), { bars: sState.bars, minConf: 40 }, (k, n) => { sProg.firstChild.style.width = (k / n * 100) + '%'; sStatus.textContent = k + ' / ' + n; });
        const cols = [
          { k: 'type', l: 'Pattern', render: (r) => U.h('b', null, r.type) },
          { k: 'n', l: 'Breakouts', num: true },
          { k: 'dirs', l: 'Up / down', render: (r) => (r.dirs.up || 0) + ' / ' + (r.dirs.down || 0) },
          { k: 'h5', l: '5 bars: win / avg', num: true, render: (r) => hcell(r.h[0], 3) },
          { k: 'h10', l: '10 bars: win / avg', num: true, render: (r) => hcell(r.h[1], 5) },
          { k: 'h20', l: '20 bars: win / avg', num: true, render: (r) => hcell(r.h[2], 8) },
          { k: 'med20', l: '20-bar median', num: true, render: (r) => (r.h[2] ? pct(r.h[2].median) : '–') }
        ];
        U.clear(sOut).append(sRows.length ? UI.table(cols, sRows, { compact: true }) : U.h('div', { class: 'empty' }, 'No breakout events found in this window.'));
        if (sRows.randomBaseline && sRows.randomBaseline.length) {
          const rb = sRows.randomBaseline;
          sOut.appendChild(UI.note('Matched-date non-overlapping random entry baseline: ' + rb.map((x) => x.bars + 'b win ' + x.win.toFixed(1) + '% / avg ' + pct(x.avg)).join(' · ') + '.', 'blue'));
        }
        if (sRows.excludedCorporateActions && sRows.excludedCorporateActions.length) {
          sOut.appendChild(UI.note('Excluded ' + sRows.excludedCorporateActions.length + ' symbol(s) with unverified one-day moves > 35% (possible split/corporate action): ' + sRows.excludedCorporateActions.slice(0, 8).map((x) => x.id).join(', ') + '.', 'amber'));
        }
        sOut.appendChild(UI.note('Survivorship bias notice: ' + (sRows.survivorshipNotice || "Today's constituents are survivorship-biased.") + ' Win rate = share of non-overlapping breakouts with positive return after costs. Samples under 30 breakouts are too small to trust.', 'amber'));
        sOut.appendChild(U.h('div', { class: 'row', style: { marginTop: '8px' } }, UI.exportBtn('pattern_stats', [['Pattern', 'Breakouts', 'Up', 'Down', 'Win 5', 'Avg 5', 'Win 10', 'Avg 10', 'Win 20', 'Avg 20', 'Median 20']].concat(sRows.map((r) => [r.type, r.n, r.dirs.up || 0, r.dirs.down || 0].concat(r.h.flatMap((h) => (h ? [h.win, h.avg] : ['', '']))))))));
        sRun.disabled = false; sProg.classList.add('hidden'); sStatus.textContent = '';
      } }, 'Run statistics');
      view.appendChild(UI.section('pt-stats', 'Historical pattern statistics (forward returns after breakout)',
        U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Universe'), sUni), U.h('div', { class: 'field' }, U.h('label', null, 'Window (daily bars)'), sBars)),
        U.h('div', { class: 'row', style: { marginTop: '8px' } }, sRun, sStatus), sProg, U.h('div', { style: { marginTop: '8px' } }, sOut)));
      view.appendChild(UI.note('A pattern is only reported after its swing points are confirmed (three bars on each side), and a breakout needs a close beyond the level. Nothing is redrawn later: the scan you see on a given day is the scan you would have seen that day.', 'green'));
    }
  };

  // ======================================================================= SCREENER
  PAGES.screener = {
    render(view, arg) {
      view.appendChild(UI.pageHead('Screener', 'Filter the NIFTY 500 universe (plus any imported symbols) by price action, technicals, fundamentals, industry, chart patterns and the signal engine.', [U.h('button', { class: 'btn', onclick: () => A.go('data') }, 'Import & export')]));
      const m = A.stockStats();
      const F = { universe: 'n500all', industry: '', trend: '', pattern: '', signal: '', fno: false };
      const EL = {};
      const NUM = [
        ['pmin', 'Price at least (₹)'], ['pmax', 'Price at most (₹)'],
        ['dmin', '1-day change at least (%)'], ['dmax', '1-day change at most (%)'],
        ['rv', 'Volume at least × 20-day average'], ['rmin', 'RSI at least'], ['rmax', 'RSI at most'],
        ['hi', 'Within % of 52-week high'], ['lo', 'Above 52-week low by at least (%)'],
        ['mmin', 'Market cap at least (₹ cr)'], ['mmax', 'Market cap at most (₹ cr)'],
        ['pemin', 'P/E at least'], ['pemax', 'P/E at most'], ['pegmax', 'PEG at most'],
        ['roemin', 'ROE at least (%)'], ['dymin', 'Dividend yield at least (%)'],
        ['gmin', 'Revenue growth at least (%)'], ['demax', 'Debt / equity at most']
      ];
      NUM.forEach(([k]) => { F[k] = null; });
      const industries = [...new Set(Object.values(m).map((s) => s.sector))].sort();
      EL.universe = UI.universeSelect('n500all', (v) => { F.universe = v; });
      EL.industry = UI.select([['', 'All industries']].concat(industries.map((i) => [i, i])), '', (v) => { F.industry = v; });
      EL.trend = UI.select([['', 'Any trend'], ['up', 'Above 50 & 200-day average'], ['down', 'Below 50 & 200-day average'], ['mix50', 'Above 50-day, below 200-day'], ['mix200', 'Below 50-day, above 200-day']], '', (v) => { F.trend = v; });
      EL.pattern = UI.select([['', 'Any pattern'], ['bull', 'Bullish pattern breakout'], ['bear', 'Bearish pattern breakout'], ['form', 'Any pattern forming']], '', (v) => { F.pattern = v; });
      EL.signal = UI.select([['', 'Any signal'], ['BUY', 'Signal: Buy'], ['SELL', 'Signal: Sell'], ['HOLD', 'Signal: Hold']], '', (v) => { F.signal = v; });
      EL.fno = U.h('input', { type: 'checkbox', onchange: () => { F.fno = EL.fno.checked; } });
      const setF = (vals) => {
        Object.keys(vals).forEach((k) => { F[k] = vals[k]; });
        NUM.forEach(([k]) => { const el = EL[k]; if (el) el.value = F[k] === null || F[k] === undefined ? '' : F[k]; });
        ['universe', 'industry', 'trend', 'pattern', 'signal'].forEach((k) => { if (EL[k]) EL[k].value = F[k] || ''; });
        EL.fno.checked = !!F.fno;
      };
      const values = () => { const o = {}; Object.keys(F).forEach((k) => { o[k] = F[k]; }); return o; };
      const out = U.h('div');
      const count = U.h('span', { class: 'muted' });
      const saved = U.h('div', { class: 'row' });
      const apply = async () => {
        count.textContent = 'Running…';
        await tick();
        const ok = (v, lo, hi) => (lo === null || v === null || v === undefined ? lo === null : v >= lo) && (hi === null || v === null || v === undefined ? hi === null : v <= hi);
        let ids = A.universe(F.universe).filter((id) => m[id]);
        ids = ids.filter((id) => {
          const s = m[id], f = s.f;
          if (F.industry && s.sector !== F.industry) return false;
          if (F.fno && !A.isFno(id)) return false;
          if (!ok(s.q.c, F.pmin, F.pmax) || !ok(s.r1, F.dmin, F.dmax) || !ok(s.rsi, F.rmin, F.rmax)) return false;
          if (F.rv !== null && (s.rv || 0) < F.rv) return false;
          if (F.hi !== null && !(s.hi52 > 0 && s.q.c >= s.hi52 * (1 - F.hi / 100))) return false;
          if (F.lo !== null && !(s.lo52 > 0 && s.q.c >= s.lo52 * (1 + F.lo / 100))) return false;
          if (!ok(f.mcap === undefined ? null : f.mcap / 1e7, F.mmin, F.mmax) || !ok(f.pe, F.pemin, F.pemax) || !ok(f.peg, null, F.pegmax)) return false;
          if (!ok(f.roe === undefined ? null : f.roe * 100, F.roemin, null) || !ok(f.dy === undefined ? null : f.dy * 100, F.dymin, null) || !ok(f.revG === undefined ? null : f.revG * 100, F.gmin, null)) return false;
          if (!ok(latestDe(f), null, F.demax)) return false;
          if (F.trend === 'up' && !(s.above50 && s.above200)) return false;
          if (F.trend === 'down' && !(!s.above50 && !s.above200)) return false;
          if (F.trend === 'mix50' && !(s.above50 && !s.above200)) return false;
          if (F.trend === 'mix200' && !(!s.above50 && s.above200)) return false;
          return true;
        });
        if (F.pattern) ids = ids.filter((id) => P.scan(D.series(id, '1D')).some((p) => (F.pattern === 'form' ? p.status === 'forming' : p.status === 'breakout' && (F.pattern === 'bull' ? p.dir > 0 : p.dir < 0))));
        if (F.signal) { const keep = []; for (const id of ids) { const r = SG.evaluate(id, '1D'); if (r && r.action === F.signal) keep.push(id); } ids = keep; }
        const rows = ids.map((id) => ({ id, s: m[id] }));
        count.textContent = rows.length + ' matches';
        const cols = [
          { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) },
          { k: 'sector', l: 'Industry', render: (r) => U.h('span', { class: 'muted' }, r.s.sector) },
          { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.s.q.c) },
          { k: 'r1', l: '1D', num: true, render: (r) => U.h('span', { class: U.cls(r.s.r1) }, pct(r.s.r1)) },
          { k: 'r5', l: '1W', num: true, render: (r) => pct(r.s.r5) },
          { k: 'r21', l: '1M', num: true, render: (r) => pct(r.s.r21) },
          { k: 'rv', l: 'Vol ×', num: true, render: (r) => (r.s.rv ? r.s.rv.toFixed(1) : '–') },
          { k: 'rsi', l: 'RSI', num: true, render: (r) => (r.s.rsi !== null && r.s.rsi !== undefined ? r.s.rsi.toFixed(0) : '–') },
          { k: 'trend', l: 'Trend', render: (r) => (r.s.above50 && r.s.above200 ? U.h('span', { class: 'up' }, 'Up') : !r.s.above50 && !r.s.above200 ? U.h('span', { class: 'down' }, 'Down') : U.h('span', { class: 'muted' }, 'Mixed')) },
          { k: 'mcap', l: 'M-cap', num: true, render: (r) => U.inr(r.s.f.mcap) },
          { k: 'pe', l: 'P/E', num: true, render: (r) => (r.s.f.pe ? r.s.f.pe.toFixed(1) : '–') },
          { k: 'range', l: '52-week range', render: (r) => U.h('div', { class: 'progress', style: { minWidth: '90px', margin: '6px 0' } }, U.h('div', { style: { width: Math.max(0, Math.min(100, A.rangePos(r.id) || 0)) + '%', background: 'var(--amber)' } })) }
        ];
        const exportRows = [['Symbol', 'Name', 'Industry', 'Last', '1D %', '1W %', '1M %', 'Vol x avg', 'RSI', 'Mcap', 'PE']].concat(rows.map((r) => [r.id, r.s.info.n, r.s.sector, r.s.q.c, r.s.r1, r.s.r5, r.s.r21, r.s.rv, r.s.rsi, r.s.f.mcap, r.s.f.pe]));
        U.clear(out).append(rows.length ? UI.table(cols, rows, { onRow: (r) => A.go('charts', r.id), compact: true, max: 300 }) : U.h('div', { class: 'empty' }, 'No stocks match these filters.'));
        out.appendChild(U.h('div', { class: 'row', style: { marginTop: '8px' } },
          UI.exportBtn('screener', exportRows),
          U.h('button', { class: 'btn sm', onclick: () => U.xlsx('screener.xlsx', [{ name: 'Screen results', rows: exportRows }]) }, 'Download Excel'),
          U.h('span', { class: 'muted' }, rows.length > 300 ? 'The table shows the first 300; the download contains all of them.' : '')));
      };
      const renderSaved = () => U.clear(saved).append(U.h('span', { class: 'muted' }, 'Saved screens: '), ...(A.state.screens.length ? A.state.screens.map((sc, i) => U.h('span', { class: 'row' }, U.h('button', { class: 'btn sm', onclick: () => { setF(sc.f); apply(); } }, sc.name), U.h('button', { class: 'link', 'aria-label': 'Delete screen', onclick: () => { A.state.screens.splice(i, 1); A.save(); renderSaved(); } }, '✕'))) : [U.h('span', { class: 'hint' }, 'none yet')]));
      renderSaved();
      const saveName = U.h('input', { placeholder: 'Screen name', style: { width: '160px' }, 'aria-label': 'Screen name' });
      const numFields = NUM.map(([k, l]) => U.h('div', { class: 'field' }, U.h('label', null, l), EL[k] = U.h('input', { type: 'number', step: 'any', placeholder: 'any', oninput: () => { F[k] = EL[k].value === '' ? null : +EL[k].value; } })));
      view.appendChild(UI.section('sc-filters', 'Filters',
        U.h('div', { class: 'form-grid' },
          U.h('div', { class: 'field' }, U.h('label', null, 'Universe'), EL.universe),
          U.h('div', { class: 'field' }, U.h('label', null, 'Industry'), EL.industry),
          U.h('div', { class: 'field' }, U.h('label', null, 'Trend'), EL.trend),
          U.h('div', { class: 'field' }, U.h('label', null, 'Chart pattern'), EL.pattern),
          U.h('div', { class: 'field' }, U.h('label', null, 'Signal'), EL.signal),
          U.h('div', { class: 'field' }, U.h('label', null, 'F&O only'), U.h('label', { class: 'hint', style: { display: 'flex', gap: '6px', alignItems: 'center', minHeight: '38px' } }, EL.fno, ' traded in derivatives')),
          numFields),
        U.h('div', { class: 'row', style: { marginTop: '10px' } },
          U.h('button', { class: 'btn primary', onclick: apply }, 'Run screen'),
          U.h('button', { class: 'btn', onclick: () => { setF({ universe: 'n500all', industry: '', trend: '', pattern: '', signal: '', fno: false }); NUM.forEach(([k]) => { F[k] = null; EL[k].value = ''; }); apply(); } }, 'Clear'),
          count, U.h('span', { class: 'sep' }), saveName,
          U.h('button', { class: 'btn sm', onclick: () => { if (!saveName.value.trim()) return U.toast('Give the screen a name', 'red'); A.state.screens.push({ name: saveName.value.trim(), f: values() }); A.save(); saveName.value = ''; renderSaved(); U.toast('Screen saved on this device', 'green'); } }, 'Save screen'),
          U.h('button', { class: 'btn sm', onclick: () => { setF({ dmin: 4, rv: 1.5, hi: 3, trend: 'up', pattern: '', signal: '' }); apply(); } }, 'Preset: breakout candidates'),
          U.h('button', { class: 'btn sm', onclick: () => { setF({ rmax: 32, trend: '', pattern: '', signal: '' }); apply(); } }, 'Preset: oversold (RSI below 32)'),
          U.h('button', { class: 'btn sm', onclick: () => { setF({ roemin: 15, gmin: 10, demax: 1, trend: 'up', pattern: '', signal: '' }); apply(); } }, 'Preset: quality growth in an uptrend')),
        saved));
      view.appendChild(UI.section('sc-results', 'Results', out));
      view.appendChild(UI.note('Fundamental filters use the latest statements in the embedded snapshot (as of ' + D.asof() + '). Pattern and signal filters evaluate every stock when you click Run, so they take a few seconds on a phone.', 'blue'));
      const sc0 = arg != null ? A.state.screens[+arg] : null;   // opened from a saved-screen link (Research page)
      if (sc0) { setF(sc0.f); U.toast('Loaded saved screen: ' + sc0.name); }
      apply();
    }
  };

  // ======================================================================= SIGNALS
  PAGES.signals = {
    render(view, arg) {
      view.appendChild(UI.pageHead('Signals: buy / sell / hold with a trade plan', 'Each stock is scored on six independent categories. A suggestion needs at least three to agree with a clear majority over the opposing side; otherwise the stock is marked Hold. Every plan carries an entry, three targets, a stop-loss with its basis, reward:risk, confidence, position size and holding period.'));
      const st = A.state.settings;
      const S = { universe: 'n50', tf: '1D', capital: st.capital, riskPct: st.riskPct, minAgree: 3 };
      const uni = UI.universeSelect('n50', (v) => { S.universe = v; });
      const tf = UI.select([['1D', 'Daily (short-term / positional)'], ['1W', 'Weekly (long-term)']], '1D', (v) => { S.tf = v; });
      const capital = U.h('input', { type: 'number', value: st.capital, min: 10000, step: 50000, oninput: () => { S.capital = +capital.value || st.capital; } });
      const risk = U.h('input', { type: 'number', value: st.riskPct, min: 0.1, max: 10, step: 0.25, oninput: () => { S.riskPct = +risk.value || st.riskPct; } });
      const agree = UI.select([['3', '3 of 6 categories'], ['4', '4 of 6'], ['5', '5 of 6']], '3', (v) => { S.minAgree = +v; });
      const prog = U.h('div', { class: 'progress hidden' }, U.h('div'));
      const status = U.h('span', { class: 'muted' });
      const out = U.h('div');
      const filter = UI.select([['all', 'All'], ['BUY', 'Buy'], ['SELL', 'Sell'], ['HOLD', 'Hold']], 'all', () => renderRows());
      const rowsBox = U.h('div');
      let list = [];
      const renderRows = () => {
        const rank = { BUY: 0, SELL: 1, HOLD: 2 };
        const rows = list.filter((r) => filter.value === 'all' || r.action === filter.value).sort((a, b) => rank[a.action] - rank[b.action] || b.confidence - a.confidence);
        const t = (x) => (x ? U.px(x.price) + ' (' + x.rr.toFixed(1) + 'R)' : '–');
        U.clear(rowsBox).append(UI.table([
          { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) },
          { k: 'action', l: 'Action', render: (r) => UI.badgeAction(r.action) },
          { k: 'conf', l: 'Confidence', num: true, render: (r) => r.confidence + '%' },
          { k: 'price', l: 'Last', num: true, render: (r) => U.px(r.price) },
          { k: 'entry', l: 'Entry', num: true, render: (r) => (r.dir ? U.px(r.entry) : '–') },
          { k: 'stop', l: 'Stop', num: true, render: (r) => (r.dir ? U.px(r.stop) : '–') },
          { k: 't1', l: 'Target 1', num: true, render: (r) => t(r.targets[0]) },
          { k: 't2', l: 'Target 2', num: true, render: (r) => t(r.targets[1]) },
          { k: 't3', l: 'Target 3', num: true, render: (r) => t(r.targets[2]) },
          { k: 'horizon', l: 'Horizon', render: (r) => U.h('span', { class: 'muted' }, r.horizon) },
          { k: 'agree', l: 'Bull / bear', num: true, render: (r) => r.agree.bull + ' / ' + r.agree.bear }
        ], rows, { onRow: (r) => openPlan(r), compact: true }));
      };
      const renderAll = () => {
        const n = (a) => list.filter((r) => r.action === a).length;
        const exportRows = [['Symbol', 'Name', 'Action', 'Confidence', 'Last', 'Entry', 'Stop', 'Target 1', 'Target 2', 'Target 3', 'RR target 1', 'Horizon', 'Quantity']].concat(list.map((r) => [r.id, r.name, r.action, r.confidence, r.price, r.entry, r.stop, r.targets[0] && r.targets[0].price, r.targets[1] && r.targets[1].price, r.targets[2] && r.targets[2].price, r.targets[0] && r.targets[0].rr, r.horizon, r.sizing.qty]));
        const head = U.h('div', { class: 'row between', style: { margin: '10px 0 6px' } }, U.h('span', { class: 'muted' }, 'Click a row for the full reasoning and trade plan.'), U.h('label', { class: 'hint', style: { display: 'flex', gap: '6px', alignItems: 'center', margin: 0 } }, 'Show', filter));
        U.clear(out).append(
          UI.stats([{ k: 'Buy', v: n('BUY'), cls: 'up' }, { k: 'Sell', v: n('SELL'), cls: 'down' }, { k: 'Hold', v: n('HOLD') }, { k: 'Universe', v: list.length + ' stocks' }, { k: 'Timeframe', v: A.tfLabel(S.tf) }, { k: 'Data as of', v: D.asof() }]),
          head, rowsBox,
          U.h('div', { class: 'row', style: { marginTop: '8px' } }, UI.exportBtn('signals', exportRows)));
        renderRows();
      };
      const openPlan = (r) => {
        const cats = UI.table([
          { k: 'name', l: 'Category', render: (c) => c.name },
          { k: 'score', l: 'Score (-2 to +2)', num: true, render: (c) => U.h('span', { class: c.score > 0 ? 'up' : c.score < 0 ? 'down' : 'muted' }, c.score === 0 ? (c.na ? 'n/a' : '0') : (c.score > 0 ? '+' : '') + c.score.toFixed(2)) },
          { k: 'reasons', l: 'What it sees', render: (c) => c.reasons.join('; ') }
        ], r.cats, { compact: true });
        const content = U.h('div', { class: 'stack' },
          A.planCard(r),
          U.h('h4', null, 'Category scores'),
          cats,
          U.h('div', { class: 'row' },
            U.h('button', { class: 'btn sm', onclick: () => { if (!A.state.watch.includes(r.id)) { A.state.watch.push(r.id); A.save(); U.toast('Added to the watchlist', 'green'); } } }, '+ Watchlist'),
            U.h('button', { class: 'btn sm', onclick: () => { A.addAlert({ id: r.id, type: 'price_above', v: r.dir > 0 ? r.entry : r.stop, note: 'Signal ' + r.action + ', ' + D.asof() }); U.toast('Alert added', 'green'); } }, '+ Alert at entry / stop'),
            U.h('button', { class: 'btn sm', onclick: () => { A.state.journal.push({ id: r.id, side: r.action, entry: r.entry, stop: r.stop, targets: r.targets.map((x) => x.price), date: D.asof(), qty: r.sizing.qty, note: 'Signal, confidence ' + r.confidence + '%', status: 'open' }); A.save(); U.toast('Idea saved to the trade journal (Portfolio page)', 'green'); } }, 'Save to journal'),
            U.h('button', { class: 'btn sm', onclick: () => A.go('charts', r.id) }, 'Open chart')));
        UI.modal(r.id + ' — ' + r.action + ' · confidence ' + r.confidence + '%', content);
      };
      const key = () => [S.universe, S.tf, S.capital, S.riskPct, S.minAgree].join('|');
      const run = async () => {
        runBtn.disabled = true; prog.classList.remove('hidden');
        A.state.settings.capital = S.capital; A.state.settings.riskPct = S.riskPct; A.save();
        const ids = A.universe(S.universe), res = [];
        for (let k = 0; k < ids.length; k++) {
          const r = SG.evaluate(ids[k], S.tf, undefined, { capital: S.capital, riskPct: S.riskPct, minAgree: S.minAgree });
          if (r) res.push(r);
          prog.firstChild.style.width = ((k + 1) / ids.length * 100) + '%';
          if (k % 10 === 0) { status.textContent = (k + 1) + ' / ' + ids.length; await tick(); }
        }
        list = res; A._signals = { key: key(), list };
        if (S.universe === 'n50' && S.tf === '1D') { A.state.lastScan = list.map((r) => ({ id: r.id, action: r.action, confidence: r.confidence, entry: r.entry, stop: r.stop, targets: r.targets.map((x) => ({ price: x.price, rr: x.rr })) })); A.state.lastScanAt = Date.now(); A.save(); }
        renderAll();
        runBtn.disabled = false; prog.classList.add('hidden'); status.textContent = '';
      };
      const runBtn = U.h('button', { class: 'btn primary', onclick: run }, 'Run signals');
      view.appendChild(UI.section('sg-run', 'Scan settings',
        U.h('div', { class: 'form-grid' },
          U.h('div', { class: 'field' }, U.h('label', null, 'Universe'), uni),
          U.h('div', { class: 'field' }, U.h('label', null, 'Timeframe'), tf),
          U.h('div', { class: 'field' }, U.h('label', null, 'Trading capital (₹)'), capital),
          U.h('div', { class: 'field' }, U.h('label', null, 'Risk per trade (%)'), risk),
          U.h('div', { class: 'field' }, U.h('label', null, 'Agreement needed'), agree)),
        U.h('div', { class: 'row', style: { marginTop: '10px' } }, runBtn, status), prog));
      view.appendChild(UI.section('sg-results', 'Signals', out));

      // position size calculator
      const sq = { cap: U.h('input', { type: 'number', value: 1000000 }), risk: U.h('input', { type: 'number', value: 1, step: 0.25 }), entry: U.h('input', { type: 'number', value: 100 }), stop: U.h('input', { type: 'number', value: 95 }), sym: UI.attachAutocomplete(U.h('input', { value: 'RELIANCE', placeholder: 'Symbol or name…', 'aria-label': 'Symbol' })) };
      const sqOut = U.h('p', { style: { marginTop: '8px' } });
      const sqCalc = () => {
        const cap = +sq.cap.value, riskPct = +sq.risk.value, e = +sq.entry.value, sl = +sq.stop.value;
        if (!(cap > 0) || !(e > 0) || !(sl > 0) || e === sl) { sqOut.textContent = 'Enter capital, risk, entry and a stop different from the entry.'; return; }
        const riskAmt = cap * riskPct / 100, per = Math.abs(e - sl);
        let qty = Math.floor(riskAmt / per);
        const info = D.info(sq.sym.value.trim().toUpperCase());
        const lot = info && info.lot, lots = lot ? Math.floor(qty / lot) : null;
        if (lot) qty = lots * lot;
        const notional = qty * e;
        U.clear(sqOut).append(U.h('span', { class: 'warn' }, 'Risk amount ' + U.inr(riskAmt) + ' · risk per share ' + U.px(per) + ' · quantity ' + U.int(qty)), U.h('span', null, (lot ? ' (' + lots + ' lot' + (lots === 1 ? '' : 's') + ' of ' + lot + ')' : '') + ' · position value ' + U.inr(notional) + ' (' + (notional / cap * 100).toFixed(0) + '% of capital)' + (notional > cap ? ' — larger than your capital: use derivatives or a smaller size.' : '')));
      };
      Object.values(sq).forEach((i) => i.addEventListener('input', sqCalc));
      sqCalc();
      view.appendChild(UI.section('sg-sizing', 'Position size calculator',
        U.h('div', { class: 'form-grid' },
          U.h('div', { class: 'field' }, U.h('label', null, 'Symbol (for lot size)'), sq.sym),
          U.h('div', { class: 'field' }, U.h('label', null, 'Capital (₹)'), sq.cap),
          U.h('div', { class: 'field' }, U.h('label', null, 'Risk per trade (%)'), sq.risk),
          U.h('div', { class: 'field' }, U.h('label', null, 'Entry'), sq.entry),
          U.h('div', { class: 'field' }, U.h('label', null, 'Stop-loss'), sq.stop)),
        sqOut));
      view.appendChild(UI.note('Signals are a disciplined way to structure a trade, not a prediction. The stop-loss sits at the pattern invalidation level, the last swing point or 2 ATR (whichever is valid and not tighter than 0.75 ATR). Size the position so that hitting the stop costs only your chosen risk percentage.', 'red'));

      // first load: reuse an identical scan, otherwise run the default scan right away
      const c = A._signals;
      if (c && c.key === key()) { list = c.list; renderAll(); } else run();
      if (arg) { const r = SG.evaluate(arg, S.tf, undefined, { capital: S.capital, riskPct: S.riskPct, minAgree: S.minAgree }); if (r) openPlan(r); }
    }
  };

  // ======================================================================= FUNDAMENTALS
  // fiscal quarter label, e.g. 2026-09-30 -> FY27Q2
  const fq = (d) => { const y = +d.slice(0, 4), m = +d.slice(5, 7); return (m >= 4 ? y : y - 1) + 'Q' + (m >= 4 ? m - 3 : m + 9); };
  const pc = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : (v * 100).toFixed(d === undefined ? 1 : d) + '%');
  PAGES.fundamentals = {
    render(view, arg) {
      const id = arg && D.info(arg) && D.info(arg).f ? arg : 'RELIANCE';
      const info = D.info(id), f = info.f || {};
      const picker = UI.attachAutocomplete(U.h('input', { placeholder: 'Symbol or company…', value: id, style: { width: '175px' }, 'aria-label': 'Company symbol' }), { filter: (it) => !!(it.s && it.s.f), onSelect: (v) => A.go('fundamentals', v) });
      picker.addEventListener('change', () => { const v = picker.value.trim().toUpperCase(); if (D.info(v) && D.info(v).f) A.go('fundamentals', v); else U.toast('No fundamental data for ' + v, 'red'); });
      view.appendChild(UI.pageHead(info.n, [info.i, f.ind2, 'NSE: ' + id].filter(Boolean).join(' · '), [picker, U.h('button', { class: 'btn sm', onclick: () => A.go('charts', id) }, 'Chart'), U.h('button', { class: 'btn sm', onclick: () => A.go('signals', id) }, 'Signal')]));
      view.appendChild(UI.subnav([['fu-over', 'Overview'], ['fu-annual', 'Annual'], ['fu-quarter', 'Quarterly'], ['fu-val', 'Valuation & DCF'], ['fu-peers', 'Peers'], ['fu-profile', 'Profile']]));
      const q = D.quote(id);
      const Aa = f.A || [], Qq = f.Q || [];
      const latest = Aa.length ? Aa[Aa.length - 1] : null;
      const netDebt = latest && latest.nd !== null && latest.nd !== undefined ? latest.nd : (f.debt || 0) - (f.cash || 0);
      const g = (a, b) => (a !== null && a !== undefined && b > 0 ? (a / b - 1) * 100 : null);
      const pos = A.rangePos(id);
      view.appendChild(UI.section('fu-over', 'Key metrics', UI.stats([
        { k: 'Price', v: q ? U.px(q.c) : '–', s: 'close of ' + D.asof() },
        { k: 'Market cap', v: U.inr(f.mcap), s: U.int(f.so) + ' shares' },
        { k: 'P/E (TTM)', v: f.pe ? f.pe.toFixed(1) : '–', s: 'forward P/E ' + (f.fpe ? f.fpe.toFixed(1) : '–') },
        { k: 'P/B', v: f.pb ? f.pb.toFixed(2) : '–', s: 'book value ' + U.px(f.bvps) + ' per share' },
        { k: 'EPS (TTM)', v: f.eps ? U.px(f.eps) : '–', s: 'dividend yield ' + pc(f.dy, 2) },
        { k: 'EV / EBITDA', v: f.evebitda ? f.evebitda.toFixed(1) : '–', s: 'PEG ' + (f.peg ? f.peg.toFixed(2) : '–') },
        { k: 'ROE', v: pc(f.roe), s: 'ROA ' + pc(f.roa) },
        { k: 'Revenue growth (YoY)', v: pc(f.revG), cls: U.cls(f.revG || 0), s: 'earnings growth ' + pc(f.earnG) },
        { k: 'Debt', v: U.inr(f.debt), s: 'cash ' + U.inr(f.cash) + ', net debt ' + U.inr(netDebt) },
        { k: 'Free cash flow (TTM)', v: U.inr(f.fcf), cls: U.cls(f.fcf || 0) },
        { k: 'Held by institutions', v: pc(f.inst), s: 'insiders ' + pc(f.ins) },
        { k: '52-week range', v: U.px(f.lo52) + ' – ' + U.px(f.hi52), s: pos === null ? '' : 'currently ' + pos.toFixed(0) + '% up the range' }
      ])));
      const de = latestDe(f);
      view.appendChild(UI.card('Profitability, margins and balance sheet',
        UI.stats([
          { k: 'Gross margin', v: pc(f.gpm) }, { k: 'Operating margin', v: pc(f.opm) }, { k: 'EBITDA margin', v: pc(f.ebitm) }, { k: 'Net margin', v: pc(f.npm) },
          { k: 'Debt / equity', v: de === null ? '–' : de.toFixed(2) }, { k: 'Current ratio', v: f.cur ? f.cur.toFixed(2) : '–' }, { k: 'Interest coverage', v: latest && latest.int > 0 && latest.ebit !== null && latest.ebit !== undefined ? (latest.ebit / latest.int).toFixed(1) + '×' : '–', s: 'EBIT / interest, latest year' }, { k: 'Payout ratio', v: pc(f.payout, 0) }
        ]),
        U.h('h4', { style: { marginTop: '12px' } }, 'Quick quality checks (latest reported figures)'),
        U.h('div', { class: 'row' }, [
          ['ROE above 12%', f.roe !== undefined && f.roe >= 0.12],
          ['Positive free cash flow', f.fcf > 0],
          ['Revenue growing', f.revG > 0],
          ['Earnings growing', f.earnG > 0],
          ['Debt below equity', de !== null && de < 1],
          ['Net margin above 10%', f.npm > 0.1]
        ].map(([t, ok]) => U.h('span', { class: 'badge ' + (ok ? 'breakout' : 'failed') }, (ok ? '✓ ' : '✗ ') + t))),
        U.h('p', { class: 'hint' }, 'Banks and insurers normally fail the debt and free-cash-flow checks because lending is their business, so read those together with the statements below.')));
      // ---- annual
      if (Aa.length) {
        const money = (v) => (v === null || v === undefined ? '–' : U.inr(v));
        const growthCell = (v, prev) => { const gr = g(v, prev); return U.h('span', null, money(v), gr !== null && isFinite(gr) ? U.h('small', { class: U.cls(gr) }, ' ' + pct(gr, 0)) : null); };
        const KEYS = ['rev', 'ebitda', 'ebit', 'int', 'pbt', 'np', 'ocf', 'capex', 'fcf', 'ta', 'eq', 'debt', 'nd', 'cst'];
        const LABELS = ['Revenue', 'EBITDA', 'EBIT (operating profit)', 'Interest expense', 'Pre-tax profit', 'Net profit', 'Operating cash flow', 'Capital expenditure', 'Free cash flow', 'Total assets', 'Shareholders\' equity', 'Total debt', 'Net debt', 'Cash & investments'];
        const line = (label, key) => ({ label, key, cells: Aa.map((r, i) => growthCell(r[key], i > 0 ? Aa[i - 1][key] : null)) });
        const ratio = (label, fn) => ({ label, key: null, cells: Aa.map((r) => { const v = fn(r); return v === null ? '–' : v; }) });
        const rowsA = [
          line(LABELS[0], KEYS[0]), line(LABELS[1], KEYS[1]), line(LABELS[2], KEYS[2]), line(LABELS[3], KEYS[3]), line(LABELS[4], KEYS[4]), line(LABELS[5], KEYS[5]),
          ratio('EBITDA margin', (r) => (r.ebitda !== null && r.ebitda !== undefined && r.rev ? (r.ebitda / r.rev * 100).toFixed(1) + '%' : null)),
          ratio('Net margin', (r) => (r.np !== null && r.np !== undefined && r.rev ? (r.np / r.rev * 100).toFixed(1) + '%' : null)),
          line(LABELS[6], KEYS[6]), line(LABELS[7], KEYS[7]), line(LABELS[8], KEYS[8]),
          line(LABELS[9], KEYS[9]), line(LABELS[10], KEYS[10]), line(LABELS[11], KEYS[11]), line(LABELS[12], KEYS[12]), line(LABELS[13], KEYS[13]),
          ratio('Debt / equity', (r) => (r.debt !== null && r.debt !== undefined && r.eq > 0 ? (r.debt / r.eq).toFixed(2) : null)),
          ratio('ROE', (r) => (r.np !== null && r.np !== undefined && r.eq > 0 ? (r.np / r.eq * 100).toFixed(1) + '%' : null))
        ];
        view.appendChild(UI.section('fu-annual', 'Annual financials (₹; small figure = growth vs the previous year)',
          UI.table([{ k: 'label', l: '₹, year ending March' }].concat(Aa.map((r, i) => ({ k: 'y' + i, l: 'FY ' + r.d.slice(0, 4), render: (x) => x.cells[i] }))), rowsA, { compact: true }),
          U.h('div', { class: 'row', style: { marginTop: '8px' } }, UI.exportBtn('annual_' + id, [['Line'].concat(Aa.map((r) => 'FY ' + r.d.slice(0, 4)))].concat(rowsA.map((r) => [r.label].concat(Aa.map((a) => (r.key ? a[r.key] : '')))))))));
      } else view.appendChild(UI.section('fu-annual', 'Annual financials', U.h('div', { class: 'empty' }, 'No annual statements are available for this symbol.')));
      // ---- quarterly
      if (Qq.length) {
        const qCell = (r, key) => {
          const prevFy = fq(r.d).replace(/^\d{4}/, (y) => String(+y - 1));
          const p = Qq.find((x) => fq(x.d) === prevFy), idx = Qq.indexOf(r), seq = idx > 0 ? Qq[idx - 1] : null;
          const gr = g(r[key], p ? p[key] : null);
          let small = null;
          if (gr !== null && isFinite(gr)) small = U.h('small', { class: U.cls(gr) }, ' YoY ' + pct(gr, 0));
          else if (seq) { const sq = g(r[key], seq[key]); if (sq !== null && isFinite(sq)) small = U.h('small', { class: U.cls(sq) }, ' QoQ ' + pct(sq, 0)); }
          return U.h('span', null, U.inr(r[key]), small);
        };
        const plain = (r, key) => (r[key] === null || r[key] === undefined ? '–' : U.inr(r[key]));
        view.appendChild(UI.section('fu-quarter', 'Quarterly financials (₹; YoY when the same quarter a year earlier is in the data, otherwise QoQ vs the previous quarter)',
          UI.table([{ k: 'label', l: 'Quarter ended' }].concat(Qq.map((r, i) => ({ k: 'q' + i, l: r.d, render: (x) => x.cells[i] }))), [
            { label: 'Revenue', cells: Qq.map((r) => qCell(r, 'rev')) },
            { label: 'EBITDA', cells: Qq.map((r) => plain(r, 'ebitda')) },
            { label: 'EBIT (operating profit)', cells: Qq.map((r) => plain(r, 'ebit')) },
            { label: 'Interest expense', cells: Qq.map((r) => plain(r, 'int')) },
            { label: 'Net profit', cells: Qq.map((r) => qCell(r, 'np')) },
            { label: 'Net margin', cells: Qq.map((r) => (r.np !== null && r.np !== undefined && r.rev ? (r.np / r.rev * 100).toFixed(1) + '%' : '–')) },
            { label: 'Equity', cells: Qq.map((r) => plain(r, 'eq')) },
            { label: 'Net debt', cells: Qq.map((r) => plain(r, 'nd')) }
          ], { compact: true })));
      } else view.appendChild(UI.section('fu-quarter', 'Quarterly financials', U.h('div', { class: 'empty' }, 'No quarterly statements are available for this symbol.')));
      // ---- DCF
      const d = { gr: U.h('input', { type: 'number', value: 10, step: 1 }), term: U.h('input', { type: 'number', value: 5, step: 0.5 }), rate: U.h('input', { type: 'number', value: 12, step: 0.5 }), fcf: U.h('input', { type: 'number', value: Math.round((f.fcf || 0) / 1e7), step: 1 }) };
      const dcfOut = U.h('div');
      const dcfCalc = () => {
        const fcf = +d.fcf.value * 1e7, gr = +d.gr.value / 100, term = +d.term.value / 100, r = +d.rate.value / 100;
        if (!(fcf > 0) || !(r > term)) { U.clear(dcfOut).append(U.h('p', { class: 'warn' }, 'The model needs a positive free cash flow and a discount rate above the growth rate used after year 5.')); return; }
        let pv = 0, last = fcf;
        for (let t = 1; t <= 5; t++) { last *= 1 + gr; pv += last / Math.pow(1 + r, t); }
        const ev = pv + last * (1 + term) / (r - term) / Math.pow(1 + r, 5), eqv = ev - netDebt, fair = f.so ? eqv / f.so : null;
        const up = q && fair ? (fair / q.c - 1) * 100 : null;
        U.clear(dcfOut).append(UI.stats([
          { k: 'Enterprise value', v: U.inr(ev) },
          { k: 'Equity value (EV − net debt)', v: U.inr(eqv) },
          { k: 'Fair value per share', v: fair ? U.px(fair) : '–' },
          { k: 'Vs last close', v: pct(up), cls: U.cls(up) }
        ]), U.h('p', { class: 'hint' }, 'Assumptions: free cash flow grows ' + (gr * 100).toFixed(0) + '% a year for five years, then ' + (term * 100).toFixed(1) + '% forever, discounted at ' + (r * 100).toFixed(1) + '% (roughly the 10-year G-sec yield plus an equity risk premium). Net debt ' + U.inr(netDebt) + '. Change any input to see how sensitive the answer is: a DCF is only as good as its assumptions.'));
      };
      Object.values(d).forEach((i) => i.addEventListener('input', dcfCalc));
      dcfCalc();
      view.appendChild(UI.section('fu-val', 'Simple DCF (free cash flow to the firm)',
        U.h('div', { class: 'form-grid' },
          U.h('div', { class: 'field' }, U.h('label', null, 'Free cash flow (₹ cr a year)'), d.fcf),
          U.h('div', { class: 'field' }, U.h('label', null, 'Growth for 5 years (%)'), d.gr),
          U.h('div', { class: 'field' }, U.h('label', null, 'Growth after year 5 (%)'), d.term),
          U.h('div', { class: 'field' }, U.h('label', null, 'Discount rate (%)'), d.rate)),
        dcfOut,
        UI.note('The starting cash flow is the latest annual free cash flow (operating cash flow less capital expenditure) from the statements above. For banks and financial companies use P/E and P/B instead of a DCF.', 'blue')));
      // ---- peers
      const peers = D.stocks().filter((k) => k !== id && D.info(k).i === info.i && D.info(k).f).map((k) => ({ id: k, f: D.info(k).f }));
      view.appendChild(UI.section('fu-peers', 'Peer comparison: ' + (info.i || 'industry'),
        peers.length ? UI.table([
          { k: 'id', l: 'Company', render: (r) => UI.sym(r.id) },
          { k: 'mcap', l: 'M-cap', num: true, render: (r) => U.inr(r.f.mcap) },
          { k: 'pe', l: 'P/E', num: true, render: (r) => (r.f.pe ? r.f.pe.toFixed(1) : '–') },
          { k: 'pb', l: 'P/B', num: true, render: (r) => (r.f.pb ? r.f.pb.toFixed(2) : '–') },
          { k: 'roe', l: 'ROE', num: true, render: (r) => pc(r.f.roe, 0) },
          { k: 'revG', l: 'Revenue growth', num: true, render: (r) => pc(r.f.revG, 0) },
          { k: 'earnG', l: 'Earnings growth', num: true, render: (r) => pc(r.f.earnG, 0) },
          { k: 'dy', l: 'Dividend yield', num: true, render: (r) => pc(r.f.dy, 1) },
          { k: 'npm', l: 'Net margin', num: true, render: (r) => pc(r.f.npm, 0) },
          { k: 'r21', l: '1M price change', num: true, render: (r) => pct(A.perf(r.id, 21)) }
        ], peers.sort((a, b) => (b.f.mcap || 0) - (a.f.mcap || 0)), { compact: true, onRow: (r) => A.go('fundamentals', r.id) }) : U.h('div', { class: 'empty' }, 'No other company in the universe shares this NSE industry classification.')));
      // ---- profile
      view.appendChild(UI.section('fu-profile', 'Company profile',
        U.h('p', null, f.desc || 'No description is available.'),
        U.h('div', { class: 'kv' },
          U.h('div', null, 'Website'), U.h('div', null, f.web ? U.h('a', { href: f.web, target: '_blank', rel: 'noopener noreferrer' }, f.web) : '–'),
          U.h('div', null, 'Headquarters'), U.h('div', null, f.city || '–'),
          U.h('div', null, 'Employees'), U.h('div', null, f.emp ? U.int(f.emp) : '–'),
          U.h('div', null, 'Industry'), U.h('div', null, f.ind2 || info.i || '–'),
          U.h('div', null, 'Last stock split'), U.h('div', null, Array.isArray(f.split) && f.split.length > 1 ? f.split[0] + ' on ' + f.split[1] : '–'),
          U.h('div', null, 'Analyst view (Yahoo)'), U.h('div', null, Array.isArray(f.rec) && f.rec.length > 3 ? f.rec[1].replace(/_/g, ' ') + ' · mean target ' + U.px(f.rec[3]) + ' from ' + U.int(f.rec[2]) + ' analysts' : '–')),
        Array.isArray(f.off) && f.off.length ? U.h('div', null, U.h('h4', { style: { marginTop: '12px' } }, 'Key people'), U.h('ul', { class: 'clean' }, f.off.map((o) => U.h('li', null, o.n + ' — ' + o.t + (o.a ? ' (' + o.a + ')' : ''))))) : null));
      view.appendChild(UI.note('Fundamentals come from Yahoo Finance company statements (as of ' + D.asof() + '), which in turn source exchange filings. Amounts are in rupees; "L cr" means lakh crore and "cr" means crore. Confirm figures against the company\'s own annual report before investing.', 'blue'));
    }
  };
})();


// ===== 90-pages-c.js =====
// TradeDesk pages: Derivatives and Backtesting.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, P = TD.patterns, A = TD.app, UI = TD.ui, B = TD.bt, O = TD.opt;
  const PAGES = A.pages;
  const pct = (v, d) => U.pct(v, d);
  const tick = () => new Promise((r) => setTimeout(r, 0));

  // simple multi-line canvas chart: series [{ys, color, width, label}]
  function drawLines(cv, series, opts) {
    opts = opts || {};
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 600, H = 220;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const pad = { l: 58, r: 14, t: 22, b: 22 };
    const all = series.flatMap((x) => x.ys);
    let lo = Math.min(...all), hi = Math.max(...all);
    if (opts.zero) lo = Math.min(lo, 0);
    if (lo === hi) { lo -= 1; hi += 1; }
    const N = Math.max(...series.map((x) => x.ys.length));
    const X = (i) => pad.l + i / Math.max(1, N - 1) * (W - pad.l - pad.r), Y = (v) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const fmt = opts.fmt || ((v) => U.int(v));
    g.font = '11px sans-serif'; g.textAlign = 'right'; g.lineWidth = 1;
    for (let k = 0; k <= 4; k++) { const v = lo + (hi - lo) * k / 4; g.strokeStyle = '#24324d'; g.fillStyle = '#94a3b8'; g.beginPath(); g.moveTo(pad.l, Y(v)); g.lineTo(W - pad.r, Y(v)); g.stroke(); g.fillText(fmt(v), pad.l - 6, Y(v) + 4); }
    if (opts.zero) { g.strokeStyle = '#475569'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(pad.l, Y(0)); g.lineTo(W - pad.r, Y(0)); g.stroke(); g.setLineDash([]); }
    series.forEach((sr) => { g.strokeStyle = sr.color; g.lineWidth = sr.width || 1.8; g.beginPath(); sr.ys.forEach((v, i) => (i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)))); g.stroke(); });
    g.textAlign = 'left'; g.font = 'bold 11px sans-serif';
    series.forEach((sr, i) => { g.fillStyle = sr.color; g.fillText(sr.label || '', pad.l + 4 + i * 110, 13); });
  }
  function heatStyle(v, lo, hi) {
    if (v === null || v === undefined || !isFinite(v)) return '';
    const neg = v < 0, span = neg ? Math.abs(lo) || 1 : hi || 1, t = Math.min(1, Math.abs(v) / span);
    return 'background:rgba(' + (neg ? '239,68,68,' : '34,197,94,') + (0.1 + 0.55 * t) + ')';
  }
  UI.drawLines = drawLines;
  UI.heatStyle = heatStyle;

  // ======================================================================= DERIVATIVES
  PAGES.derivatives = {
    render(view, arg) {
      const ids = ['NIFTY50', 'NIFTYBANK', 'NIFTYNXT50', 'NIFTYMID50'].concat(D.stocks().filter((id) => A.isFno(id)));
      const S = { id: arg && ids.includes(arg) ? arg : 'NIFTY50', iv: null, exp: 0, preset: 0, legs: null };
      view.appendChild(UI.pageHead('Derivatives and options analytics', 'Option chains with Greeks, open-interest analytics (PCR, max pain, OI buildup), a payoff and strategy builder, and futures basis and rollover maths. The built-in chain is a modelled chain; import a broker or NSE chain for real open interest.'));
      view.appendChild(UI.subnav([['dv-chain', 'Option chain'], ['dv-oi', 'Open interest'], ['dv-payoff', 'Payoff builder'], ['dv-fut', 'Futures basis']]));
      const ivInp = U.h('input', { type: 'number', step: '0.5', min: '5', max: '150', placeholder: 'auto', style: { width: '110px' }, 'aria-label': 'Implied volatility', oninput: U.debounce(() => { S.iv = ivInp.value === '' ? null : +ivInp.value; renderChain(); renderPayoff(); }, 250) });
      const sel = UI.select(ids.map((id) => [id, D.name(id)]), S.id, (v) => { S.id = v; S.legs = null; renderChain(); renderOi(); renderPayoff(); renderFut(); });
      const chainBox = U.h('div'), oiBox = U.h('div'), payoffBox = U.h('div'), futBox = U.h('div');
      const expSel = UI.select([['0', 'Nearest expiry']], '0', (v) => { S.exp = +v; renderChain(); renderPayoff(); });
      const presetSel = UI.select(O.PRESETS.map((p, i) => [String(i), p[0]]), '0', (v) => { S.preset = +v; S.legs = null; renderPayoff(); });
      const f = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : Number(v).toFixed(d === undefined ? 2 : d));
      let chain = null;

      const renderChain = () => {
        chain = O.modelChain(S.id, { iv: S.iv === null ? undefined : S.iv });
        if (!chain) { U.clear(chainBox).append(U.h('div', { class: 'empty' }, 'No price data for this instrument.')); return; }
        const e = Math.min(S.exp, chain.expiries.length - 1), asofMs = (D.quote(S.id) || {}).t + 570 * 60000;
        U.clear(expSel).append(...chain.expiries.map((x, i) => U.h('option', { value: String(i), selected: i === S.exp }, x + ' (' + Math.round(O.daysToExpiry(x, asofMs)) + ' days)')));
        U.clear(chainBox).append(
          UI.stats([
            { k: 'Underlying', v: D.name(S.id), s: 'spot ' + U.px(chain.spot) + ' as of ' + chain.asof },
            { k: 'Volatility used (annual)', v: chain.iv.toFixed(1) + '%', s: S.iv === null ? '60-day realised ' + chain.hv.toFixed(1) + '% × 1.1' : 'your input' },
            { k: 'Risk-free rate', v: (chain.r * 100).toFixed(2) + '%', s: 'RBI repo rate' },
            { k: 'Lot size', v: chain.lot ? U.int(chain.lot) : '–', s: chain.isIdx ? 'index option' : ('stock option · dataset ' + ((D.S && D.S.meta && D.S.meta.built) || '–')) },
            { k: 'Expiry shown', v: chain.expiries[e], s: 'expiries from the NSE list embedded in the snapshot' }
          ]),
          UI.note('Modelled chain: prices and Greeks are computed with Black-Scholes from a historical-volatility proxy, not from live option prices. Open interest, volumes and market-implied volatility need a chain import (next section). Data as of ' + chain.asof + '.', 'blue'),
          UI.table([
            { k: 'strike', l: 'Strike', num: true, render: (r) => U.h('b', null, U.px(r.strike)) },
            { k: 'itm', l: 'ITM', render: (r) => (r.itm === 'CE' ? 'CE' : 'PE') },
            { k: 'ceL', l: 'Call price', num: true, render: (r) => f(r['ce' + e].price) },
            { k: 'ceD', l: 'Call delta', num: true, render: (r) => f(r['ce' + e].delta) },
            { k: 'ceG', l: 'Call gamma', num: true, render: (r) => f(r['ce' + e].gamma, 4) },
            { k: 'ceT', l: 'Call theta / day', num: true, render: (r) => f(r['ce' + e].theta) },
            { k: 'ceV', l: 'Call vega / pt', num: true, render: (r) => f(r['ce' + e].vega, 3) },
            { k: 'peL', l: 'Put price', num: true, render: (r) => f(r['pe' + e].price) },
            { k: 'peD', l: 'Put delta', num: true, render: (r) => f(r['pe' + e].delta) },
            { k: 'peG', l: 'Put gamma', num: true, render: (r) => f(r['pe' + e].gamma, 4) },
            { k: 'peT', l: 'Put theta / day', num: true, render: (r) => f(r['pe' + e].theta) },
            { k: 'peV', l: 'Put vega / pt', num: true, render: (r) => f(r['pe' + e].vega, 3) }
          ], chain.rows, { compact: true }));
      };

      const renderOi = () => {
        const imp = A.state.imports.chain;
        U.clear(oiBox);
        if (!imp) { oiBox.append(UI.note('Import an NSE or broker option-chain CSV with open interest to see put-call ratio, max pain and OI buildup. Required columns: Strike Price, CE OI, PE OI. Optional: Expiry, CE/PE change in OI, volume, LTP, IV.'), U.h('div', { class: 'row' }, U.h('button', { class: 'btn primary', onclick: () => A.pages.data.importDialog('chain') }, 'Import option chain CSV'), U.h('button', { class: 'btn', onclick: () => U.csv('option_chain_template.csv', [['Expiry', 'Strike Price', 'CE OI', 'CE Chng in OI', 'CE Volume', 'CE LTP', 'CE IV', 'PE OI', 'PE Chng in OI', 'PE Volume', 'PE LTP', 'PE IV'], ['2026-12-29', 25000, 1234567, 12345, 23456, 120.5, 12.5, 987654, -4321, 21000, 110.25, 13.1], ['2026-12-29', 25100, 1122334, 9876, 22000, 95.5, 12.3, 876543, 2345, 20000, 135.75, 13.0]]) }, 'Download CSV template'))); return; }
        const rows = imp.rows, spot = imp.spot || (D.quote(imp.id || S.id) || {}).c;
        const st = O.chainStats(rows, spot);
        oiBox.append(UI.stats([
          { k: 'Put / call OI', v: st.pcr === null ? '–' : st.pcr.toFixed(2), s: st.pcr > 1 ? 'more put open interest' : st.pcr < 0.7 ? 'more call open interest' : 'balanced' },
          { k: 'Max pain strike', v: st.maxPain === null ? '–' : U.px(st.maxPain), s: 'expiry price that hurts option writers least' },
          { k: 'Spot', v: spot ? U.px(spot) : '–', s: imp.id || '' },
          { k: 'Total CE OI', v: U.int(st.ceOi), s: 'change ' + U.int(st.ceChg) },
          { k: 'Total PE OI', v: U.int(st.peOi), s: 'change ' + U.int(st.peChg) },
          { k: 'Largest CE OI', v: st.maxCe ? U.px(st.maxCe) : '–', s: 'possible resistance' },
          { k: 'Largest PE OI', v: st.maxPe ? U.px(st.maxPe) : '–', s: 'possible support' }
        ]), U.h('h4', { style: { marginTop: '12px' } }, 'Open interest by strike (imported ' + (imp.name || 'chain') + ')'),
        UI.table([
          { k: 'strike', l: 'Strike', num: true, render: (r) => U.h('b', null, U.px(r.strike)) },
          { k: 'ceOi', l: 'CE OI', num: true, render: (r) => U.int(r.ceOi) },
          { k: 'ceChg', l: 'CE OI change', num: true, render: (r) => U.h('span', { class: U.cls(r.ceChg || 0) }, U.int(r.ceChg)) },
          { k: 'ceLtp', l: 'Call LTP', num: true, render: (r) => (r.ceLtp === null || r.ceLtp === undefined ? '–' : U.px(r.ceLtp)) },
          { k: 'peOi', l: 'PE OI', num: true, render: (r) => U.int(r.peOi) },
          { k: 'peChg', l: 'PE OI change', num: true, render: (r) => U.h('span', { class: U.cls(r.peChg || 0) }, U.int(r.peChg)) },
          { k: 'peLtp', l: 'Put LTP', num: true, render: (r) => (r.peLtp === null || r.peLtp === undefined ? '–' : U.px(r.peLtp)) }
        ], rows.filter((r) => spot === null || spot === undefined || Math.abs(r.strike - spot) <= spot * 0.1 || r === rows[0]).sort((a, b) => a.strike - b.strike), { compact: true }),
        U.h('p', { class: 'hint' }, 'The table shows strikes within 10% of the spot price. Rising open interest at a strike means new positions were added there (a level the market is defending); falling open interest means positions were closed. For the classic buildup readings (long buildup, short covering and so on) compare the change in open interest with the option price change on the same day.'),
        U.h('div', { class: 'row', style: { marginTop: '8px' } }, U.h('button', { class: 'btn sm', onclick: () => A.pages.data.importDialog('chain') }, 'Import another chain'), U.h('button', { class: 'btn sm', onclick: () => { A.state.imports.chain = null; A.save(); renderOi(); } }, 'Remove imported chain')));
      };

      const renderPayoff = () => {
        U.clear(payoffBox);
        if (!chain) return;
        if (!S.legs) S.legs = O.buildPreset(chain, S.preset);
        const legs = S.legs, cv = U.h('canvas', { class: 'mini', style: { height: '260px' } });
        const redraw = () => {
          const po = O.payoff(legs, chain.spot, chain.lot);
          U.clear(statsBox).append(po ? UI.stats([
            { k: 'Maximum profit', v: po.maxProfit > 1e9 ? 'Unlimited' : U.px(po.maxProfit), cls: 'up' },
            { k: 'Maximum loss', v: po.maxLoss < -1e9 ? 'Unlimited' : U.px(po.maxLoss), cls: 'down' },
            { k: 'Net premium', v: U.px(po.premium), s: po.premium >= 0 ? 'paid' : 'received' },
            { k: 'Reward : risk', v: po.rr === null ? '–' : po.rr.toFixed(2) + ' : 1' },
            { k: 'Break-even', v: po.breakevens.map((b) => U.px(b)).join(', ') || '–', s: 'at expiry' },
            { k: 'Per lot', v: 'multiply by ' + U.int(chain.lot || 1) + ' (lot size)' }
          ]) : U.h('p', { class: 'muted' }, 'Add a leg to see the payoff.'));
          if (po) setTimeout(() => O.drawPayoff(cv, po, chain.spot, legs), 0);
        };
        const statsBox = U.h('div');
        const legRows = legs.map((leg, i) => ({ leg, i }));
        const table = UI.table([
          { k: 'type', l: 'Leg', render: (r) => U.h('b', null, r.leg.type === 'STOCK' ? 'Stock' : r.leg.type) },
          { k: 'strike', l: 'Strike', num: true, render: (r) => U.px(r.leg.strike) },
          { k: 'qty', l: 'Quantity (+ buy / − sell)', render: (r) => U.h('input', { type: 'number', step: '1', value: r.leg.qty, style: { width: '90px' }, 'aria-label': 'Quantity', oninput: (e) => { r.leg.qty = +e.target.value || 0; redraw(); } }) },
          { k: 'premium', l: 'Premium', num: true, render: (r) => U.h('input', { type: 'number', step: '0.05', value: Math.round(r.leg.premium * 100) / 100, style: { width: '100px' }, 'aria-label': 'Premium', oninput: (e) => { r.leg.premium = +e.target.value || 0; redraw(); } }) },
          { k: 'x', l: '', render: (r) => U.h('button', { class: 'link', onclick: () => { legs.splice(r.i, 1); renderPayoff(); } }, 'Remove') }
        ], legRows, { compact: true });
        const addType = UI.select([['CE', 'Call'], ['PE', 'Put'], ['STOCK', 'Stock / future']], 'CE');
        const addStrike = U.h('input', { type: 'number', step: chain.strikeInterval, value: chain.rows[Math.floor(chain.rows.length / 2)].strike, style: { width: '110px' }, 'aria-label': 'Strike' });
        const addQty = U.h('input', { type: 'number', value: 1, style: { width: '80px' }, 'aria-label': 'Quantity' });
        payoffBox.append(
          U.h('div', { class: 'row', style: { marginBottom: '8px' } }, U.h('label', { class: 'hint', style: { margin: 0 } }, 'Preset'), presetSel, U.h('label', { class: 'hint', style: { margin: 0 } }, 'Expiry'), expSel, U.h('span', { class: 'muted' }, 'Prices: modelled (expiry ' + chain.expiries[Math.min(S.exp, chain.expiries.length - 1)] + ')')),
          table,
          U.h('div', { class: 'row', style: { margin: '8px 0' } }, addType, U.h('label', { class: 'hint', style: { margin: 0 } }, 'Strike'), addStrike, U.h('label', { class: 'hint', style: { margin: 0 } }, 'Qty'), addQty, U.h('button', { class: 'btn sm', onclick: () => { const K = +addStrike.value, t = addType.value, row = chain.rows.reduce((a, r) => (Math.abs(r.strike - K) < Math.abs(a.strike - K) ? r : a), chain.rows[0]); const price = t === 'STOCK' ? chain.spot : t === 'CE' ? row.ce0.price : row.pe0.price; legs.push({ type: t, strike: t === 'STOCK' ? chain.spot : K, qty: +addQty.value || 1, premium: price, model: true }); renderPayoff(); } }, 'Add leg'),
            U.h('button', { class: 'btn sm', onclick: () => { S.legs = null; renderPayoff(); } }, 'Reset to preset')),
          U.h('div', { style: { position: 'relative' } }, cv), statsBox,
          U.h('p', { class: 'hint' }, 'Payoff at expiry in rupees per share, before brokerage and taxes. Quantity is negative for sold legs. Stock legs assume one share per quantity; multiply by the lot size for a lot-level view.'));
        redraw();
      };

      const renderFut = () => {
        U.clear(futBox);
        if (!chain) return;
        const days0 = Math.max(1, Math.round(O.daysToExpiry(chain.expiries[0], Date.parse(D.asof()) + 570 * 60000)));
        const inp = { spot: U.h('input', { type: 'number', value: Math.round(chain.spot * 100) / 100 }), days: U.h('input', { type: 'number', value: days0 }), rate: U.h('input', { type: 'number', value: (chain.r * 100).toFixed(2), step: 0.1 }), yld: U.h('input', { type: 'number', value: 0, step: 0.1 }) };
        const out = U.h('div'), out2 = U.h('div');
        const calc = () => {
          const r = O.futures(+inp.spot.value, +inp.days.value, +inp.rate.value / 100, +inp.yld.value);
          U.clear(out).append(UI.stats([{ k: 'Fair futures price', v: U.px(r.fair) }, { k: 'Fair basis (₹)', v: U.px(r.basis) }, { k: 'Fair basis (%)', v: pct(r.basisPct) }, { k: 'Annualised', v: pct(r.annualised) }]));
          const n = +rn.value || 0, x = +rx.value || 0, sp = +rs.value || 0, dn = +rdn.value || 0, dx = +rdx.value || 0;
          if (n > 0 && x > 0 && sp > 0 && dx > dn) { const ro = O.rollover(sp, n, x, dn, dx); U.clear(out2).append(UI.stats([{ k: 'Rollover cost (₹)', v: U.px(ro.cost), cls: U.cls(ro.cost) }, { k: 'As % of spot', v: pct(ro.pct) }, { k: 'Annualised cost of carry', v: pct(ro.annualised) }, { k: 'Interpretation', v: ro.cost > 0 ? 'Next contract trades at a premium (contango): longs pay to roll.' : 'Next contract trades at a discount (backwardation): longs are paid to roll.', s: 'roll ' + dn + ' → ' + dx + ' days to expiry' }])); } else U.clear(out2).append(U.h('p', { class: 'muted' }, 'Enter near and next contract prices to compute the rollover cost.'));
        };
        const rn = U.h('input', { type: 'number', value: Math.round(chain.spot * 1.002 * 100) / 100, step: 'any' }), rx = U.h('input', { type: 'number', value: Math.round(chain.spot * 1.006 * 100) / 100, step: 'any' }), rs = U.h('input', { type: 'number', value: Math.round(chain.spot * 100) / 100, step: 'any' }), rdn = U.h('input', { type: 'number', value: days0 }), rdx = U.h('input', { type: 'number', value: days0 + 30 });
        Object.values(inp).concat([rn, rx, rs, rdn, rdx]).forEach((i) => i.addEventListener('input', calc));
        futBox.append(
          UI.card('Fair value of a futures contract', U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Spot price'), inp.spot), U.h('div', { class: 'field' }, U.h('label', null, 'Days to expiry'), inp.days), U.h('div', { class: 'field' }, U.h('label', null, 'Financing rate (%)'), inp.rate), U.h('div', { class: 'field' }, U.h('label', null, 'Dividend yield (%)'), inp.yld)), out, U.h('p', { class: 'hint' }, 'Fair value = spot × e^((rate − yield) × days/365). A traded futures price above the fair value is rich; below it is cheap.')),
          UI.card('Rollover cost (near to next contract)', U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Spot price'), rs), U.h('div', { class: 'field' }, U.h('label', null, 'Near contract price'), rn), U.h('div', { class: 'field' }, U.h('label', null, 'Next contract price'), rx), U.h('div', { class: 'field' }, U.h('label', null, 'Days to near expiry'), rdn), U.h('div', { class: 'field' }, U.h('label', null, 'Days to next expiry'), rdx)), out2, U.h('p', { class: 'hint' }, 'Enter the prices you actually see for the two contracts (from your broker terminal). The snapshot does not contain live futures prices.')));
        calc();
      };

      view.appendChild(UI.section('dv-chain', 'Option chain (modelled)', U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Underlying'), sel), U.h('div', { class: 'field' }, U.h('label', null, 'Expiry'), expSel), U.h('div', { class: 'field' }, U.h('label', null, 'Volatility override (%)'), ivInp)), chainBox));
      view.appendChild(UI.section('dv-oi', 'Open interest analytics (PCR, max pain, buildup)', oiBox));
      view.appendChild(UI.section('dv-payoff', 'Payoff and strategy builder', payoffBox));
      view.appendChild(UI.section('dv-fut', 'Futures basis and rollover', U.h('div', { class: 'grid two' }, futBox)));
      renderChain(); renderOi(); renderPayoff(); renderFut();
    }
  };

  // ======================================================================= BACKTEST
  PAGES.backtest = {
    render(view, arg) {
      const BT = { id: arg && (D.S.s[arg] || D.user[arg]) ? arg : 'NIFTY50', tf: '1D', strat: 'sma_cross', params: {}, custom: { longRules: [{ type: 'cross_above_sma', n: 50 }], longLogic: 'AND', shortRules: [], shortLogic: 'AND', exitRules: [], exitLogic: 'OR' }, capital: 1000000, product: 'delivery', allowShort: false, stopPct: 0, rr: 0, atrStop: 0, atrTrail: 0, hold: 0, years: 5, costs: {} };
      view.appendChild(UI.pageHead('Backtesting', 'Test strategies and chart patterns on historical data with realistic Indian market costs, optimise parameters, and check them out-of-sample and with walk-forward analysis. Signals form on the close of a bar and fill at the next open; nothing looks ahead.'));
      view.appendChild(UI.subnav([['bt-run', 'Strategy test'], ['bt-opt', 'Optimisation & walk-forward'], ['bt-custom', 'Custom rule builder']]));
      const sym = UI.attachAutocomplete(U.h('input', { value: BT.id, placeholder: 'Symbol or name…', style: { width: '175px' }, 'aria-label': 'Symbol' }), { onSelect: (v) => { BT.id = v; } });
      sym.addEventListener('change', () => { const v = sym.value.trim().toUpperCase(); if (D.S.s[v] || D.user[v]) BT.id = v; else U.toast('Unknown symbol ' + v, 'red'); });
      const tfSel = UI.select([['1D', 'Daily'], ['1W', 'Weekly'], ['60m', '1 hour (F&O / NIFTY 50 only)'], ['15m', '15 min (F&O / NIFTY 50 only)']], '1D', (v) => { BT.tf = v; });
      const stratSel = UI.select(B.STRATEGIES.map((s) => [s.id, s.name]), BT.strat, (v) => { BT.strat = v; BT.params = {}; renderParams(); });
      const capInp = U.h('input', { type: 'number', value: BT.capital, step: 100000, min: 10000, oninput: () => { BT.capital = +capInp.value || 1000000; } });
      const shortCb = U.h('input', { type: 'checkbox', checked: false, disabled: true, onchange: () => { BT.allowShort = shortCb.checked; } });
      const syncShort = () => {
        const isDelivery = BT.product === 'delivery';
        shortCb.disabled = isDelivery;
        if (isDelivery) { shortCb.checked = false; BT.allowShort = false; }
      };
      const prodSel = UI.select([['delivery', 'Delivery (no brokerage, STT 0.1% both sides)'], ['intraday', 'Intraday equity'], ['futures', 'Futures'], ['options', 'Options']], 'delivery', (v) => { BT.product = v; syncShort(); });
      const yearsSel = UI.select([['2', 'Last 2 years'], ['5', 'Last 5 years'], ['10', 'Last 10 years'], ['0', 'All available history']], '5', (v) => { BT.years = +v; });
      const stopInp = U.h('input', { type: 'number', value: 0, step: 0.5, min: 0, oninput: () => { BT.stopPct = +stopInp.value || 0; } });
      const rrInp = U.h('input', { type: 'number', value: 0, step: 0.25, min: 0, oninput: () => { BT.rr = +rrInp.value || 0; } });
      const atrInp = U.h('input', { type: 'number', value: 0, step: 0.25, min: 0, oninput: () => { BT.atrStop = +atrInp.value || 0; } });
      const trailInp = U.h('input', { type: 'number', value: 0, step: 0.25, min: 0, oninput: () => { BT.atrTrail = +trailInp.value || 0; } });
      const holdInp = U.h('input', { type: 'number', value: 0, step: 1, min: 0, oninput: () => { BT.hold = +holdInp.value || 0; } });
      const costBox = U.h('div', { class: 'form-grid' });
      [['brokerageFlat', 'Brokerage per order (₹, intraday/F&O)'], ['brokeragePct', 'Brokerage (% of turnover)'], ['sttDelivery', 'STT delivery (%)'], ['sttIntradaySell', 'STT intraday sell (%)'], ['exchangeEq', 'Exchange charges equity (%)'], ['gst', 'GST (%)'], ['slippagePct', 'Slippage each side (%)']].forEach(([k, l]) => { const i = U.h('input', { type: 'number', step: 'any', value: B.COSTS[k], oninput: () => { BT.costs[k] = +i.value || 0; } }); costBox.appendChild(U.h('div', { class: 'field' }, U.h('label', null, l), i)); });
      const paramsBox = U.h('div', { class: 'form-grid' });
      const renderParams = () => {
        const st = B.byId(BT.strat);
        U.clear(paramsBox);
        if (!st.params.length) { paramsBox.appendChild(U.h('p', { class: 'muted' }, st.custom ? 'Rules are set in the custom rule builder below.' : 'No parameters.')); return; }
        st.params.forEach((p) => {
          if (BT.params[p.k] === undefined) BT.params[p.k] = p.d;
          const i = U.h('input', { type: 'number', step: p.step || 1, min: p.min, max: p.max, value: BT.params[p.k], oninput: () => { BT.params[p.k] = +i.value || p.d; } });
          paramsBox.appendChild(U.h('div', { class: 'field' }, U.h('label', null, p.l), i));
        });
      };
      const resultBox = U.h('div', {}, U.h('div', { class: 'empty' }, 'Choose a strategy and click Run backtest.'));
      let last = null;
      const seriesFor = () => { const s = D.series(BT.id, BT.tf); if (!s) throw new Error('No price data for ' + BT.id + ' on this timeframe'); return s; };
      const fromIdx = (s) => { if (!BT.years) return 1; const cut = s.t[s.n - 1] - BT.years * 365.25 * 86400000; let i = 0; while (i < s.n - 1 && s.t[i] < cut) i++; return Math.max(1, i); };
      const optFor = (s, st) => ({ from: fromIdx(s), to: s.n - 1, capital: BT.capital, product: BT.product, allowShort: BT.product === 'delivery' ? false : (st.custom ? BT.allowShort : st.short ? BT.allowShort : false), stopPct: BT.stopPct, rr: BT.rr, atrStop: BT.atrStop, atrTrail: BT.atrTrail, hold: BT.hold, costs: Object.assign({}, BT.costs) });
      const paramsFor = (st) => (st.custom ? JSON.parse(JSON.stringify(BT.custom)) : Object.assign({}, BT.params));
      const drawResult = (r, s, box, title) => {
        const eq = r.equity, c = Array.from(s.c).slice(r.from, r.to + 1), bh = c.map((x) => r.capital * x / c[0]);
        let peak = -Infinity; const dd = eq.map((v) => { peak = Math.max(peak, v); return (v / peak - 1) * 100; });
        const cv1 = U.h('canvas', { class: 'mini' }), cv2 = U.h('canvas', { class: 'mini' });
        const inf = isFinite(r.profitFactor);
        if (r.sampleWarning) box.appendChild(UI.note(r.sampleWarning, 'amber'));
        if (r.corporateActionFlags && r.corporateActionFlags.length) {
          box.appendChild(UI.note('Corporate-action warning: ' + r.corporateActionFlags.length + ' one-day move(s) > 35% detected (' + r.corporateActionFlags.slice(0, 5).map((f) => f.date + ': ' + pct(f.pct)).join(', ') + '). Verify split/bonus adjustments before trusting backtest.', 'red'));
        }
        box.append(UI.stats([
          { k: 'Total return', v: pct(r.totalReturn), cls: U.cls(r.totalReturn) }, { k: 'CAGR', v: pct(r.cagr), cls: U.cls(r.cagr) }, { k: 'Buy & hold', v: pct(r.buyHold), cls: U.cls(r.buyHold) },
          { k: 'NIFTY 50 benchmark', v: r.benchmarkReturn !== null && r.benchmarkReturn !== undefined ? pct(r.benchmarkReturn) : '–', s: 'matched dates', cls: r.benchmarkReturn !== null && r.benchmarkReturn !== undefined ? U.cls(r.benchmarkReturn) : '' },
          { k: 'Maximum drawdown', v: pct(-r.maxDD), cls: 'down' }, { k: 'Sharpe ratio', v: r.sharpe.toFixed(2), s: 'daily bars, annualised' }, { k: 'Sortino ratio', v: r.sortino.toFixed(2) },
          { k: 'Volatility (annual)', v: pct(r.volatility) }, { k: 'Trades', v: r.nTrades, s: 'average hold ' + r.avgBars.toFixed(1) + ' bars' }, { k: 'Win rate', v: r.winRate.toFixed(1) + '%' },
          { k: 'Avg trade return (95% CI)', v: r.avgTradeReturnCi95 ? pct(r.avgTradeReturnCi95.mean) : '–', s: r.avgTradeReturnCi95 ? pct(r.avgTradeReturnCi95.lo) + ' to ' + pct(r.avgTradeReturnCi95.hi) : 'need ≥2 trades' },
          { k: 'Profit factor', v: inf ? r.profitFactor.toFixed(2) : '∞', s: 'gross profit ÷ gross loss' }, { k: 'Expectancy per trade', v: U.inr(r.expectancy), cls: U.cls(r.expectancy) }, { k: 'Time in market', v: r.exposure.toFixed(0) + '%' },
          { k: 'Charges paid', v: U.inr(r.charges), s: 'brokerage, STT, exchange, GST, stamp' }, { k: 'Average win / loss', v: U.inr(r.avgWin) + ' / ' + U.inr(r.avgLoss) }, { k: 'Period', v: D.dmy(new Date(s.t[r.from])) + ' → ' + D.dmy(new Date(s.t[r.to])), s: (r.to - r.from + 1) + ' bars' }
        ]), U.h('h4', { style: { marginTop: '12px' } }, 'Equity curve (strategy versus buying and holding the same symbol)'), cv1, U.h('h4', null, 'Drawdown from the equity peak (%)'), cv2,
        U.h('h4', null, 'Trades (' + r.trades.length + ')'),
        r.trades.length ? UI.table([
          { k: 'n', l: '#', num: true, render: (t) => r.trades.indexOf(t) + 1 }, { k: 'dir', l: 'Side', render: (t) => (t.dir > 0 ? U.h('span', { class: 'up' }, 'Long') : U.h('span', { class: 'down' }, 'Short')) },
          { k: 'entryD', l: 'Entry date', render: (t) => D.barDate(s, t.entryI) }, { k: 'entry', l: 'Entry', num: true, render: (t) => U.px(t.entry) }, { k: 'exitD', l: 'Exit date', render: (t) => D.barDate(s, t.exitI) }, { k: 'exit', l: 'Exit', num: true, render: (t) => U.px(t.exit) },
          { k: 'qty', l: 'Quantity', num: true, render: (t) => U.int(t.qty) }, { k: 'bars', l: 'Bars', num: true }, { k: 'reason', l: 'Exit reason', render: (t) => U.h('span', { class: 'muted' }, t.reason) },
          { k: 'pnl', l: 'P&L (₹)', num: true, render: (t) => U.h('span', { class: U.cls(t.pnl) }, U.inr(t.pnl)) }, { k: 'tpct', l: 'P&L %', num: true, render: (t) => pct(t.pct) }
        ], r.trades, { compact: true, max: 200 }) : U.h('p', { class: 'muted' }, 'No trades were generated in this period.'));
        setTimeout(() => { drawLines(cv1, [{ ys: eq, color: '#f59e0b', width: 2.2, label: title || 'Strategy' }, { ys: bh, color: '#60a5fa', width: 1.4, label: 'Buy & hold' }], { fmt: (v) => U.inr(v, false) }); drawLines(cv2, [{ ys: dd, color: '#ef4444', width: 1.6, label: 'Drawdown' }], { zero: true, fmt: (v) => v.toFixed(0) + '%' }); }, 0);
      };
      const runBtn = U.h('button', { class: 'btn primary', onclick: async () => {
        runBtn.disabled = true; status.textContent = 'Running…'; await tick();
        try {
          const s = seriesFor(), st = B.byId(BT.strat), baseOpt = optFor(s, st), p = paramsFor(st);
          const caFlags = B.checkCorporateActions(s);
          if (caFlags.length > 0 && BT.strat !== 'buyhold') {
            U.clear(resultBox).append(UI.note('Excluded from backtest: ' + BT.id + ' has ' + caFlags.length + ' unverified one-day move(s) > 35% (' + caFlags.slice(0, 5).map((f) => f.date + ': ' + pct(f.pct)).join(', ') + '). Verify corporate actions before backtesting.', 'red'));
            runBtn.disabled = false; status.textContent = ''; return;
          }
          const r = B.run(s, st, p, baseOpt);
          const sens = B.costSensitivity(s, st, p, baseOpt);
          last = { r, s };
          U.clear(resultBox);
          drawResult(r, s, resultBox, st.name);
          resultBox.appendChild(U.h('h4', { style: { marginTop: '12px' } }, 'Cost & slippage sensitivity (0× / 1× / 2×)'));
          resultBox.appendChild(UI.table([
            { k: 'mult', l: 'Cost multiplier' },
            { k: 'totalReturn', l: 'Total return', num: true, render: (x) => pct(x.totalReturn) },
            { k: 'cagr', l: 'CAGR', num: true, render: (x) => pct(x.cagr) },
            { k: 'maxDD', l: 'Max DD', num: true, render: (x) => pct(-x.maxDD) },
            { k: 'sharpe', l: 'Sharpe', num: true, render: (x) => x.sharpe.toFixed(2) },
            { k: 'charges', l: 'Charges', num: true, render: (x) => U.inr(x.charges) },
          ], sens, { compact: true }));
          const rows = [['#', 'Side', 'Entry date', 'Entry', 'Exit date', 'Exit', 'Quantity', 'Bars', 'Exit reason', 'P&L', 'P&L %']].concat(r.trades.map((t, i) => [i + 1, t.dir > 0 ? 'Long' : 'Short', D.barDate(s, t.entryI), t.entry, D.barDate(s, t.exitI), t.exit, t.qty, t.bars, t.reason, t.pnl, t.pct]));
          resultBox.appendChild(U.h('div', { class: 'row', style: { marginTop: '8px' } },
            UI.exportBtn('backtest_trades_' + BT.id, rows),
            U.h('button', { class: 'btn sm', onclick: () => U.csv('backtest_equity_' + BT.id + '.csv', [['Date', 'Strategy equity', 'Buy & hold value']].concat(Array.from({ length: r.equity.length }, (_, i) => [D.dmy(new Date(s.t[r.from + i])), r.equity[i], s.c[r.from + i] / s.c[r.from] * r.capital]))) }, 'Download equity curve'),
            U.h('button', { class: 'btn sm', onclick: () => U.json('backtest_report_' + BT.id + '.json', { symbol: BT.id, timeframe: BT.tf, strategy: st.name, product: BT.product, totalReturn: r.totalReturn, cagr: r.cagr, buyHold: r.buyHold, benchmarkReturn: r.benchmarkReturn, avgTradeReturnCi95: r.avgTradeReturnCi95, sampleWarning: r.sampleWarning, costSensitivity: sens, maxDD: r.maxDD, sharpe: r.sharpe, sortino: r.sortino, nTrades: r.nTrades, winRate: r.winRate, profitFactor: isFinite(r.profitFactor) ? r.profitFactor : null, expectancy: r.expectancy, charges: r.charges, trades: r.trades }) }, 'Export JSON Report'),
            U.h('button', { class: 'btn sm', onclick: () => { const eqCv = resultBox.querySelector('canvas.mini'); if (eqCv) U.canvasPng(eqCv, 'backtest_equity_' + BT.id + '.png'); } }, 'Equity PNG')
          ));
        } catch (e) { U.clear(resultBox).append(UI.note('Backtest failed: ' + e.message, 'red')); }
        runBtn.disabled = false; status.textContent = '';
      } }, 'Run backtest');
      const status = U.h('span', { class: 'muted' });
      view.appendChild(UI.section('bt-run', 'Strategy test',
        U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Symbol'), sym, U.h('div', { class: 'row', style: { marginTop: '4px' } }, ['NIFTY50', 'NIFTYBANK', 'RELIANCE', 'HDFCBANK', 'TCS', 'INFY'].map((id) => U.h('button', { class: 'btn sm', onclick: () => { sym.value = id; BT.id = id; } }, id)))), U.h('div', { class: 'field' }, U.h('label', null, 'Timeframe'), tfSel), U.h('div', { class: 'field' }, U.h('label', null, 'Strategy'), stratSel), U.h('div', { class: 'field' }, U.h('label', null, 'Period'), yearsSel), U.h('div', { class: 'field' }, U.h('label', null, 'Starting capital (₹)'), capInp), U.h('div', { class: 'field' }, U.h('label', null, 'Product'), prodSel)),
        U.h('h4', { style: { marginTop: '10px' } }, 'Strategy parameters'), paramsBox,
        U.h('details', { style: { marginTop: '10px' } }, U.h('summary', null, 'Risk management and costs'), U.h('div', { class: 'form-grid', style: { marginTop: '8px' } },
          U.h('div', { class: 'field' }, U.h('label', null, 'Allow short trades'), U.h('label', { class: 'hint', style: { display: 'flex', gap: '6px', alignItems: 'center', minHeight: '38px' } }, shortCb, ' short-capable strategies only')),
          U.h('div', { class: 'field' }, U.h('label', null, 'Stop-loss (%)'), stopInp), U.h('div', { class: 'field' }, U.h('label', null, 'Target: reward ÷ risk'), rrInp), U.h('div', { class: 'field' }, U.h('label', null, 'Stop at entry − N × ATR'), atrInp), U.h('div', { class: 'field' }, U.h('label', null, 'Trailing stop (N × ATR)'), trailInp), U.h('div', { class: 'field' }, U.h('label', null, 'Exit after (bars)'), holdInp),
          U.h('h4', null, 'Costs (typical discount broker; edit to match yours)'), costBox)),
        U.h('div', { class: 'row', style: { marginTop: '10px' } }, runBtn, status, U.h('button', { class: 'btn', onclick: () => A.go('patterns') }, 'Pattern statistics')),
        resultBox));

      // ---- optimisation and walk-forward
      const paSel = U.h('select', { 'aria-label': 'Parameter A' }), pbSel = U.h('select', { 'aria-label': 'Parameter B' });
      const fillOpt = () => { const st = B.byId(BT.strat); const opts = st.params.map((p) => [p.k, p.l]); U.clear(paSel).append(...opts.map(([v, l]) => U.h('option', { value: v }, l))); U.clear(pbSel).append(U.h('option', { value: '' }, 'None (one parameter)'), ...opts.map(([v, l]) => U.h('option', { value: v }, l))); if (opts.length > 1) pbSel.value = opts[1][0]; };
      fillOpt();
      const stepsSel = UI.select([['5', '5 values'], ['7', '7 values'], ['9', '9 values']], '5', null);
      const objSel = UI.select([['sharpe', 'Sharpe ratio'], ['cagr', 'CAGR'], ['ret', 'Total return'], ['dd', 'Smallest drawdown']], 'sharpe', null);
      const splitSel = UI.select([['0.7', '70% in-sample / 30% out-of-sample'], ['0.6', '60% / 40%'], ['0.8', '80% / 20%']], '0.7', null);
      const foldsSel = UI.select([['3', '3 folds'], ['4', '4 folds'], ['6', '6 folds'], ['8', '8 folds']], '4', null);
      const oosFracSel = UI.select([['0.1', '10% each'], ['0.15', '15% each'], ['0.2', '20% each']], '0.15', null);
      const optBox = U.h('div', {}, U.h('div', { class: 'empty' }, 'Run an optimisation to see the parameter surface and out-of-sample results.'));
      const values = (p, n) => { const out = []; for (let i = 0; i < n; i++) { let v = p.min + (p.max - p.min) * i / (n - 1); if (p.step) v = Math.round(v / p.step) * p.step; out.push(Math.round(v * 1000) / 1000); } return out; };
      const showGrid = (rows, pa, pb, objective, box, label) => {
        const key = objective === 'dd' ? 'dd' : objective;
        const vals = rows.map((r) => r[key]), lo = Math.min(...vals), hi = Math.max(...vals);
        const best = rows.slice().sort((a, b) => (objective === 'dd' ? a.dd - b.dd : b[key] - a[key]))[0];
        if (pb) {
          const as = [...new Set(rows.map((r) => r.a))], bs = [...new Set(rows.map((r) => r.b))];
          const tbl = U.h('table', { class: 'tbl compact' }, U.h('thead', null, U.h('tr', null, U.h('th', null, pa + ' ↓ / ' + pb + ' →'), bs.map((b) => U.h('th', { class: 'num' }, String(b))))), U.h('tbody', null, as.map((a) => U.h('tr', null, U.h('th', null, String(a)), bs.map((b) => { const r = rows.find((x) => x.a === a && x.b === b); return U.h('td', { class: 'num', style: heatStyle(r[key], lo, hi) }, key === 'dd' ? r.dd.toFixed(1) : key === 'sharpe' ? r.sharpe.toFixed(2) : r[key].toFixed(1) + '%'); })))));
          box.appendChild(U.h('div', { class: 'tbl-wrap' }, tbl));
        } else box.appendChild(UI.table([{ k: 'a', l: pa, num: true }, { k: 'ret', l: 'Return', num: true, render: (r) => pct(r.ret) }, { k: 'cagr', l: 'CAGR', num: true, render: (r) => pct(r.cagr) }, { k: 'sharpe', l: 'Sharpe', num: true, render: (r) => r.sharpe.toFixed(2) }, { k: 'dd', l: 'Max DD', num: true, render: (r) => pct(-r.dd) }, { k: 'trades', l: 'Trades', num: true }, { k: 'win', l: 'Win rate', num: true, render: (r) => r.win.toFixed(0) + '%' }], rows, { compact: true }));
        box.appendChild(U.h('p', { style: { marginTop: '6px' } }, U.h('b', null, label + ': best ' + pa + ' = ' + best.a + (pb ? ', ' + pb + ' = ' + best.b : '') + ' → '), U.h('span', null, 'CAGR ' + pct(best.cagr) + ', Sharpe ' + best.sharpe.toFixed(2) + ', max drawdown ' + pct(-best.dd) + ', ' + best.trades + ' trades, win rate ' + best.win.toFixed(0) + '%.')));
        return best;
      };
      const optBtn = U.h('button', { class: 'btn primary', onclick: async () => {
        optBtn.disabled = true; optStatus.textContent = 'Running…'; await tick();
        try {
          const s = seriesFor(), st = B.byId(BT.strat);
          if (!st.params.length) throw new Error('This strategy has no parameters to optimise.');
          const pa = paSel.value, pb = pbSel.value || null, pdef = st.params.find((p) => p.k === pa), qdef = pb ? st.params.find((p) => p.k === pb) : null;
          if (pb && pa === pb) throw new Error('Choose two different parameters.');
          const n = +stepsSel.value, va = values(pdef, n), vb = qdef ? values(qdef, n) : null, base = paramsFor(st), objective = objSel.value, split = +splitSel.value;
          const from = fromIdx(s), cut = Math.floor(from + (s.n - 1 - from) * split);
          U.clear(optBox);
          const isRows = B.grid(s, st, base, pa, va, pb, vb, Object.assign(optFor(s, st), { from, to: cut }));
          const best = showGrid(isRows, pa, pb, objective, optBox, 'In-sample (' + D.dmy(new Date(s.t[from])) + ' to ' + D.dmy(new Date(s.t[cut])) + ')');
          const oos = B.run(s, st, best.params, Object.assign(optFor(s, st), { from: cut + 1, to: s.n - 1 }));
          const isBest = B.run(s, st, best.params, Object.assign(optFor(s, st), { from, to: cut }));
          optBox.append(UI.stats([
            { k: 'In-sample CAGR (best)', v: pct(isBest.cagr), cls: U.cls(isBest.cagr) }, { k: 'Out-of-sample CAGR (same parameters)', v: pct(oos.cagr), cls: U.cls(oos.cagr) },
            { k: 'In-sample Sharpe', v: isBest.sharpe.toFixed(2) }, { k: 'Out-of-sample Sharpe', v: oos.sharpe.toFixed(2) },
            { k: 'Out-of-sample max drawdown', v: pct(-oos.maxDD), cls: 'down' }, { k: 'Out-of-sample buy & hold', v: pct(oos.buyHold), cls: U.cls(oos.buyHold) }
          ]), UI.note('Out-of-sample period: ' + D.dmy(new Date(s.t[cut + 1])) + ' to ' + D.dmy(new Date(s.t[s.n - 1])) + '. A strategy that only works on the data it was tuned on (good in-sample, poor out-of-sample) is over-fitted. Prefer parameters in a stable plateau of the table over a single best cell.', 'blue'),
          U.h('h4', { style: { marginTop: '10px' } }, 'Out-of-sample equity curve with the best in-sample parameters'), (() => { const b = U.h('div'); drawResult(oos, s, b, 'Out of sample'); return b; })());
        } catch (e) { U.clear(optBox).append(UI.note('Optimisation failed: ' + e.message, 'red')); }
        optBtn.disabled = false; optStatus.textContent = '';
      } }, 'Run optimisation with out-of-sample test');
      const optStatus = U.h('span', { class: 'muted' });
      const wfBtn = U.h('button', { class: 'btn primary', onclick: async () => {
        wfBtn.disabled = true; optStatus.textContent = 'Running…'; await tick();
        try {
          const s = seriesFor(), st = B.byId(BT.strat);
          if (!st.params.length) throw new Error('This strategy has no parameters to walk-forward.');
          const pa = paSel.value, pb = pbSel.value || null, pdef = st.params.find((p) => p.k === pa), qdef = pb ? st.params.find((p) => p.k === pb) : null, n = +stepsSel.value;
          const wf = B.walkForward(s, st, paramsFor(st), pa, values(pdef, n), pb, qdef ? values(qdef, n) : null, Object.assign(optFor(s, st), { from: fromIdx(s), folds: +foldsSel.value, oosFrac: +oosFracSel.value, objective: objSel.value }));
          const cv = U.h('canvas', { class: 'mini' });
          U.clear(optBox).append(
            UI.stats([{ k: 'Average in-sample CAGR', v: pct(wf.avgIsCagr) }, { k: 'Walk-forward (out-of-sample) return', v: pct(wf.oosTotal), cls: U.cls(wf.oosTotal) }, { k: 'Walk-forward CAGR', v: pct(wf.oosCagr), cls: U.cls(wf.oosCagr) }, { k: 'Efficiency (OOS ÷ in-sample)', v: wf.efficiency.toFixed(0) + '%', s: 'over 70% is healthy; under 30% suggests over-fitting' }, { k: 'Folds', v: wf.folds.length }]),
            UI.table([{ k: 'fold', l: 'Fold', num: true }, { k: 'is', l: 'Optimised on', render: (f) => D.dmy(new Date(s.t[f.isFrom])) + ' → ' + D.dmy(new Date(s.t[f.isTo])) }, { k: 'best', l: 'Best parameters', render: (f) => U.h('code', null, JSON.stringify(f.best)) }, { k: 'isCagr', l: 'In-sample CAGR', num: true, render: (f) => pct(f.isCagr) }, { k: 'oos', l: 'Tested on', render: (f) => D.dmy(new Date(s.t[f.oosFrom])) + ' → ' + D.dmy(new Date(s.t[f.oosTo])) }, { k: 'oosRet', l: 'Out-of-sample return', num: true, render: (f) => U.h('span', { class: U.cls(f.oosRet) }, pct(f.oosRet)) }, { k: 'oosDD', l: 'OOS max DD', num: true, render: (f) => pct(-f.oosDD) }, { k: 'oosTr', l: 'OOS trades', num: true }, { k: 'oosWin', l: 'OOS win rate', num: true, render: (f) => f.oosWin.toFixed(0) + '%' }], wf.folds, { compact: true }),
            U.h('h4', { style: { marginTop: '10px' } }, 'Stitched out-of-sample equity (each segment uses only parameters chosen on earlier data)'), cv);
          setTimeout(() => drawLines(cv, [{ ys: wf.stitched, color: '#f59e0b', width: 2.2, label: 'Walk-forward equity' }], { fmt: (v) => U.inr(v, false) }), 0);
        } catch (e) { U.clear(optBox).append(UI.note('Walk-forward failed: ' + e.message, 'red')); }
        wfBtn.disabled = false; optStatus.textContent = '';
      } }, 'Run walk-forward analysis');
      stratSel.addEventListener('change', fillOpt);
      view.appendChild(UI.section('bt-opt', 'Optimisation, out-of-sample and walk-forward',
        U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Parameter A'), paSel), U.h('div', { class: 'field' }, U.h('label', null, 'Parameter B'), pbSel), U.h('div', { class: 'field' }, U.h('label', null, 'Values per parameter'), stepsSel), U.h('div', { class: 'field' }, U.h('label', null, 'Objective'), objSel), U.h('div', { class: 'field' }, U.h('label', null, 'In-sample share'), splitSel), U.h('div', { class: 'field' }, U.h('label', null, 'Walk-forward folds'), foldsSel), U.h('div', { class: 'field' }, U.h('label', null, 'Out-of-sample share per fold'), oosFracSel)),
        U.h('div', { class: 'row', style: { marginTop: '10px' } }, optBtn, wfBtn, optStatus), optBox));

      // ---- custom rule builder
      const ruleRow = (list, r, onChange) => {
        const argOf = (t) => { const c = B.CONDITIONS.find((x) => x[0] === t); return c ? c[2] : null; };
        const type = UI.select(B.CONDITIONS.map((c) => [c[0], c[1]]), r.type, (v) => { r.type = v; sync(); onChange(); });
        const n = U.h('input', { type: 'number', value: r.n === undefined ? 50 : r.n, min: 2, step: 1, style: { width: '90px' }, 'aria-label': 'Period or bars', oninput: () => { r.n = +n.value; onChange(); } });
        const v = U.h('input', { type: 'number', value: r.v === undefined ? 50 : r.v, step: 'any', style: { width: '90px' }, 'aria-label': 'Value', oninput: () => { r.v = +v.value; onChange(); } });
        const sync = () => { const a = argOf(r.type); n.classList.toggle('hidden', a !== 'n'); v.classList.toggle('hidden', a !== 'v'); if (a === 'n' && r.n === undefined) r.n = +n.value; if (a === 'v' && r.v === undefined) r.v = +v.value; };
        sync();
        return U.h('div', { class: 'row' }, type, n, v, U.h('button', { class: 'link', onclick: () => { list.splice(list.indexOf(r), 1); rebuild(); onChange(); } }, 'Remove'));
      };
      const customBox = U.h('div', { class: 'form-grid' });
      const setLogic = (k, v) => { BT.custom[k] = v; };
      const mk = (k, list, label) => { const list2 = BT.custom[list]; const logicKey = list.replace('Rules', 'Logic'); const box = U.h('div', { class: 'stack' }); const rebuild = () => { U.clear(box); list2.forEach((r) => box.appendChild(ruleRow(list2, r, () => { rebuild(); }))); if (!list2.length) box.appendChild(U.h('span', { class: 'hint' }, 'No rules')); }; rebuild(); const logicSel = UI.select([['AND', 'All rules true'], ['OR', 'Any rule true']], BT.custom[logicKey], (x) => setLogic(logicKey, x)); return U.h('div', { class: 'field' }, U.h('label', null, label), box, U.h('div', { class: 'row', style: { marginTop: '6px' } }, U.h('button', { class: 'btn sm', onclick: () => { list2.push({ type: 'cross_above_sma', n: 50 }); rebuild(); } }, 'Add rule'), logicSel)); };
      customBox.append(mk('long', 'longRules', 'Long entry rules'), mk('short', 'shortRules', 'Short entry rules'), mk('exit', 'exitRules', 'Exit rules (optional; stops and targets still apply)'));
      const customOut = U.h('div', {}, U.h('div', { class: 'empty' }, 'Build a strategy from rules and click Run custom strategy.'));
      const customBtn = U.h('button', { class: 'btn primary', onclick: async () => {
        customBtn.disabled = true; customStatus.textContent = 'Running…'; await tick();
        try { const s = seriesFor(), st = B.byId('custom'); const r = B.run(s, st, paramsFor(st), optFor(s, st)); U.clear(customOut); drawResult(r, s, customOut, 'Custom strategy'); } catch (e) { U.clear(customOut).append(UI.note('Custom strategy failed: ' + e.message, 'red')); }
        customBtn.disabled = false; customStatus.textContent = '';
      } }, 'Run custom strategy');
      const customStatus = U.h('span', { class: 'muted' });
      view.appendChild(UI.section('bt-custom', 'Custom strategy (rule builder)',
        UI.note('A trade opens at the next open after a bar where the entry rules are true (short rules take priority if both are true) and closes on an exit rule, the stop, the target or the time limit set above. Rules are evaluated on information available at the close of each bar.', ''),
        customBox, U.h('div', { class: 'row', style: { marginTop: '10px' } }, customBtn, customStatus), customOut));
      view.appendChild(UI.note('Backtests are a research tool, not a forecast. Results depend on the period, the costs you entered and the assumptions of the model (fills at the next open plus slippage, one position at a time, all capital deployed); they ignore liquidity, impact, taxes and the possibility that you would have traded differently.', 'red'));
    }
  };
})();


// ===== 90-pages-d.js =====
// TradeDesk pages: Portfolio and Alerts.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, A = TD.app, UI = TD.ui;
  const PAGES = A.pages;
  const pct = (v, d) => U.pct(v, d);

  // ======================================================================= PORTFOLIO
  PAGES.portfolio = {
    render(view) {
      view.appendChild(UI.pageHead('Portfolio and risk', 'Holdings with live mark-to-market on the embedded closing prices, allocation, performance against the NIFTY 50, correlation and beta, position sizing and a trade journal. Everything on this page is stored only in this browser.'));
      view.appendChild(UI.subnav([['pf-hold', 'Holdings'], ['pf-alloc', 'Allocation'], ['pf-perf', 'Performance and risk'], ['pf-size', 'Position sizing'], ['pf-journal', 'Trade journal']]));
      const holdBox = U.h('div'), allocBox = U.h('div'), perfBox = U.h('div');
      const val = () => A.state.holdings.reduce((a, h) => { const q = D.quote(h.id); return a + (q ? q.c * h.qty : 0); }, 0);
      const renderHold = () => {
        U.clear(holdBox);
        const H = A.state.holdings;
        let invested = 0, value = 0, day = 0, total = val();
        const rows = H.map((h, i) => {
          const q = D.quote(h.id), info = D.info(h.id);
          const cost = h.avg * h.qty, v = q ? q.c * h.qty : 0;
          invested += cost; value += v; day += q ? q.chg * h.qty : 0;
          return { h, i, q, info, cost, v, pnl: v - cost, day: q ? q.chg * h.qty : 0, weight: total > 0 ? v / total * 100 : 0 };
        });
        const tot = { h: { id: 'Total', qty: '' }, q: null, cost: invested, v: value, pnl: value - invested, day, weight: 100 };
        const cols = [
          { k: 'id', l: 'Symbol', render: (r) => (r.info ? UI.sym(r.h.id) : U.h('b', null, r.h.id)) },
          { k: 'qty', l: 'Quantity', num: true, render: (r) => (r === tot ? '' : U.h('input', { type: 'number', step: 'any', value: r.h.qty, style: { width: '90px' }, 'aria-label': 'Quantity', oninput: (e) => { r.h.qty = +e.target.value || 0; A.save(); renderHold(); renderAlloc(); } })) },
          { k: 'avg', l: 'Average price', num: true, render: (r) => (r === tot ? '' : U.h('input', { type: 'number', step: 'any', value: r.h.avg, style: { width: '100px' }, 'aria-label': 'Average price', oninput: (e) => { r.h.avg = +e.target.value || 0; A.save(); renderHold(); renderAlloc(); } })) },
          { k: 'last', l: 'Last', num: true, render: (r) => (r.q ? U.px(r.q.c) : '–') },
          { k: 'day', l: 'Day change (₹)', num: true, render: (r) => U.h('span', { class: U.cls(r.day) }, U.inr(r.day)) },
          { k: 'v', l: 'Value', num: true, render: (r) => U.inr(r.v) },
          { k: 'pnl', l: 'P&L (₹)', num: true, render: (r) => U.h('span', { class: U.cls(r.pnl) }, U.inr(r.pnl)) },
          { k: 'pct', l: 'P&L %', num: true, render: (r) => (r.cost > 0 ? U.h('span', { class: U.cls(r.pnl) }, pct(r.pnl / r.cost * 100)) : '–') },
          { k: 'w', l: 'Weight', num: true, render: (r) => r.weight.toFixed(1) + '%' },
          { k: 'x', l: '', render: (r) => (r === tot ? '' : U.h('button', { class: 'link', onclick: () => { A.state.holdings.splice(r.i, 1); A.save(); renderHold(); renderAlloc(); } }, 'Remove')) }
        ];
        holdBox.append(UI.stats([
          { k: 'Invested', v: U.inr(invested) }, { k: 'Current value', v: U.inr(value), s: 'closing prices of ' + D.asof() }, { k: 'Total P&L', v: U.inr(value - invested), cls: U.cls(value - invested) },
          { k: 'Total P&L %', v: invested > 0 ? pct((value / invested - 1) * 100) : '–', cls: U.cls(value - invested) }, { k: 'Day change', v: U.inr(day), cls: U.cls(day) }, { k: 'Holdings', v: H.length }
        ]), U.h('h4', { style: { marginTop: '12px' } }, 'Holdings'));
        holdBox.appendChild(H.length ? UI.table(cols, rows, { compact: true, total: tot }) : U.h('div', { class: 'empty' }, 'No holdings yet. Add a symbol below or import a CSV from your broker.'));
        // add form
        const sym = UI.attachAutocomplete(U.h('input', { placeholder: 'Symbol or company…', style: { width: '190px' }, 'aria-label': 'Symbol' }));
        const qty = U.h('input', { type: 'number', placeholder: 'Quantity', style: { width: '110px' }, 'aria-label': 'Quantity' });
        const avg = U.h('input', { type: 'number', step: 'any', placeholder: 'Average price', style: { width: '130px' }, 'aria-label': 'Average price' });
        const add = () => {
          const id = sym.value.trim().toUpperCase();
          if (!D.S.s[id] && !D.user[id]) return U.toast('Unknown symbol ' + id + '. Import its prices first (Data page).', 'red');
          if (!(+qty.value > 0) || !(+avg.value > 0)) return U.toast('Enter quantity and average price', 'red');
          const ex = A.state.holdings.find((h) => h.id === id);
          if (ex) { ex.avg = (ex.avg * ex.qty + +avg.value * +qty.value) / (ex.qty + +qty.value); ex.qty += +qty.value; } else A.state.holdings.push({ id, qty: +qty.value, avg: +avg.value });
          A.save(); sym.value = ''; qty.value = ''; avg.value = ''; renderHold(); renderAlloc(); U.toast('Holding added', 'green');
        };
        const file = UI.file('Import holdings (CSV or Excel: Symbol, Quantity, Average price)', '.csv,.xlsx,.xls', (f) => {
          try {
            const rows = f.rows || U.csvParse(f.text);
            const head = rows[0].map((x) => String(x).toLowerCase().replace(/[^a-z]/g, ''));
            const ci = { sym: head.findIndex((x) => x === 'symbol' || x === 'stock' || x === 'scrip' || x === 'tradingsymbol' || x === 'ticker'), qty: head.findIndex((x) => x.includes('qty') || x === 'quantity' || x === 'shares'), avg: head.findIndex((x) => x.includes('avg') || x.includes('average') || x.includes('buyprice') || x === 'price') };
            if (ci.sym < 0 || ci.qty < 0 || ci.avg < 0) throw new Error('Need Symbol, Quantity and Average price columns');
            let n = 0;
            for (let r = 1; r < rows.length; r++) {
              const id = String(rows[r][ci.sym]).trim().toUpperCase(), q = parseFloat(String(rows[r][ci.qty]).replace(/,/g, '')), p = parseFloat(String(rows[r][ci.avg]).replace(/,/g, ''));
              if (!id || !(q > 0) || !(p > 0)) continue;
              const ex = A.state.holdings.find((h) => h.id === id);
              if (ex) { ex.avg = (ex.avg * ex.qty + p * q) / (ex.qty + q); ex.qty += q; } else A.state.holdings.push({ id, qty: q, avg: p });
              n++;
            }
            A.save(); renderHold(); renderAlloc(); U.toast(n + ' holdings imported', 'green');
          } catch (e) { U.toast('Import failed: ' + e.message, 'red'); }
        });
        holdBox.appendChild(U.h('div', { class: 'row', style: { marginTop: '10px' } }, sym, qty, avg, U.h('button', { class: 'btn primary sm', onclick: add }, 'Add holding'), file,
          UI.exportBtn('holdings', [['Symbol', 'Name', 'Quantity', 'Average price', 'Last', 'Value', 'P&L', 'P&L %']].concat(rows.map((r) => [r.h.id, r.info ? r.info.n : '', r.h.qty, r.h.avg, r.q ? r.q.c : '', r.v, r.pnl, r.cost > 0 ? r.pnl / r.cost * 100 : '']))),
          U.h('button', { class: 'btn sm danger', onclick: () => { let close; close = UI.modal('Clear all holdings?', U.h('div', { class: 'stack' }, U.h('p', { class: 'muted' }, 'This will remove all ' + A.state.holdings.length + ' holdings from your local portfolio.'), U.h('div', { class: 'row' }, U.h('button', { class: 'btn danger sm', onclick: () => { A.state.holdings = []; A.save(); renderHold(); renderAlloc(); close(); } }, 'Remove all'), U.h('button', { class: 'btn sm', onclick: () => close() }, 'Cancel')))); } }, 'Clear all')));
      };
      const renderAlloc = () => {
        U.clear(allocBox);
        const H = A.state.holdings, total = val();
        if (!H.length || total <= 0) { allocBox.appendChild(U.h('div', { class: 'empty' }, 'Add holdings to see allocation.')); return; }
        const by = {};
        H.forEach((h) => { const q = D.quote(h.id); if (!q) return; const sec = A.sector(h.id); by[sec] = (by[sec] || 0) + q.c * h.qty; });
        const bars = (obj) => Object.entries(obj).sort((a, b) => b[1] - a[1]).map(([k, v]) => U.h('div', { class: 'row between', style: { gap: '8px', margin: '4px 0' } }, U.h('span', { style: { flex: '0 0 38%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, k), U.h('div', { class: 'progress grow' }, U.h('div', { style: { width: Math.min(100, v / total * 100) + '%' } })), U.h('span', { class: 'num', style: { flex: '0 0 60px' } }, (v / total * 100).toFixed(1) + '%')));
        const hv = {};
        H.forEach((h) => { const q = D.quote(h.id); if (q) hv[h.id] = q.c * h.qty; });
        const top = Math.max(...Object.values(hv)) / total * 100;
        allocBox.append(UI.stats([{ k: 'Largest position', v: top.toFixed(1) + '%', s: top > 40 ? 'concentrated: one stock dominates the portfolio' : 'diversified across positions' }, { k: 'Sectors held', v: Object.keys(by).length, s: Object.keys(by).length < 4 && H.length > 3 ? 'few sectors: consider diversifying' : '' }, { k: 'Positions', v: H.length }]),
          U.h('div', { class: 'grid two' }, U.h('div', null, U.h('h4', null, 'By holding'), bars(hv)), U.h('div', null, U.h('h4', null, 'By sector'), bars(by))));
      };
      const renderPerf = () => {
        U.clear(perfBox);
        const H = A.state.holdings;
        const idx = D.series('NIFTY50', '1D');
        if (!H.length || !idx) { perfBox.appendChild(U.h('div', { class: 'empty' }, 'Add holdings to compare the portfolio with the NIFTY 50.')); return; }
        const N = Math.min(252, idx.n - 1), from = idx.n - 1 - N;
        const cache = {};
        const priceAt = (id, t) => {
          const s = D.series(id, '1D'); if (!s) return null;
          let c = cache[id]; if (!c) { c = cache[id] = new Map(); for (let i = 0; i < s.n; i++) c.set(s.t[i], s.c[i]); }
          if (c.has(t)) return c.get(t);
          const ks = [...c.keys()]; let lo = 0, hi = ks.length - 1, best = null;
          while (lo <= hi) { const m = (lo + hi) >> 1; if (ks[m] < t) { best = ks[m]; lo = m + 1; } else hi = m - 1; }
          return best === null ? null : c.get(best);
        };
        const dates = Array.from(idx.t.subarray(from)), ic = Array.from(idx.c.subarray(from));
        const pv = dates.map((t) => H.reduce((a, h) => { const p = priceAt(h.id, t); return a + (p || 0) * h.qty; }, 0));
        const p0 = pv[0], i0 = ic[0];
        const port = pv.map((x) => x / p0 * 100), bench = ic.map((x) => x / i0 * 100);
        const cv = U.h('canvas', { class: 'mini' });
        const rets = (arr) => arr.slice(1).map((x, i) => x / arr[i] - 1);
        const pr = rets(pv), ir = rets(ic), n = Math.min(pr.length, 126);
        const beta = I.beta(pv.slice(pv.length - n - 1), ic.slice(ic.length - n - 1), n);
        const corr = I.corr(pv.slice(pv.length - n - 1), ic.slice(ic.length - n - 1), n);
        const vol = (() => { const r = pr.slice(-n); const m = r.reduce((a, b) => a + b, 0) / r.length; return Math.sqrt(r.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, r.length - 1)) * Math.sqrt(252) * 100; })();
        const dd = (() => { let pk = -Infinity, m = 0; pv.forEach((x) => { pk = Math.max(pk, x); m = Math.max(m, 1 - x / pk); }); return m * 100; })();
        perfBox.append(UI.stats([
          { k: 'Portfolio, 1 year', v: pct(port[port.length - 1] - 100), cls: U.cls(port[port.length - 1] - 100), s: 'with the quantities you hold today' },
          { k: 'NIFTY 50, 1 year', v: pct(bench[bench.length - 1] - 100), cls: U.cls(bench[bench.length - 1] - 100) },
          { k: 'Excess return', v: pct(port[port.length - 1] - bench[bench.length - 1]), cls: U.cls(port[port.length - 1] - bench[bench.length - 1]) },
          { k: 'Beta to NIFTY 50', v: beta === null ? '–' : beta.toFixed(2), s: beta === null ? '' : beta > 1 ? 'moves more than the market' : 'moves less than the market' },
          { k: 'Correlation with NIFTY 50', v: corr === null ? '–' : corr.toFixed(2), s: 'daily returns, 6 months' },
          { k: 'Volatility (annual)', v: pct(vol) },
          { k: 'Maximum drawdown, 1 year', v: pct(-dd), cls: 'down' },
          { k: 'Data as of', v: D.asof() }
        ]), U.h('h4', { style: { marginTop: '12px' } }, 'Portfolio value versus the NIFTY 50 (both set to 100 one year ago)'), cv,
        U.h('p', { class: 'hint' }, 'The portfolio line applies today\'s quantities to past closing prices; it does not know when you actually bought. Beta and correlation use the last six months of daily returns.'));
        setTimeout(() => UI.drawLines(cv, [{ ys: port, color: '#f59e0b', width: 2.2, label: 'Portfolio' }, { ys: bench, color: '#60a5fa', width: 1.5, label: 'NIFTY 50' }], { fmt: (v) => v.toFixed(0) }), 0);
      };
      // position sizing
      const sq = { cap: U.h('input', { type: 'number', value: A.state.settings.capital }), risk: U.h('input', { type: 'number', value: A.state.settings.riskPct, step: 0.25 }), entry: U.h('input', { type: 'number', value: 100 }), stop: U.h('input', { type: 'number', value: 95 }), sym: UI.attachAutocomplete(U.h('input', { value: 'RELIANCE', placeholder: 'Symbol or name…', 'aria-label': 'Symbol' })) };
      const sqOut = U.h('p', { style: { marginTop: '8px' } });
      const sqCalc = () => {
        const cap = +sq.cap.value, riskPct = +sq.risk.value, e = +sq.entry.value, sl = +sq.stop.value;
        if (!(cap > 0) || !(e > 0) || !(sl > 0) || e === sl) { sqOut.textContent = 'Enter capital, risk, entry and a stop different from the entry.'; return; }
        const riskAmt = cap * riskPct / 100, per = Math.abs(e - sl);
        let qty = Math.floor(riskAmt / per);
        const info = D.info(sq.sym.value.trim().toUpperCase());
        const lot = info && info.lot, lots = lot ? Math.floor(qty / lot) : null;
        if (lot) qty = lots * lot;
        const notional = qty * e, w = val() > 0 ? notional / (val() + cap) * 100 : notional / cap * 100;
        U.clear(sqOut).append(U.h('span', { class: 'warn' }, 'Risk amount ' + U.inr(riskAmt) + ' · risk per share ' + U.px(per) + ' · quantity ' + U.int(qty)), U.h('span', null, (lot ? ' (' + lots + ' lot' + (lots === 1 ? '' : 's') + ' of ' + lot + ')' : '') + ' · position value ' + U.inr(notional) + ' · about ' + w.toFixed(1) + '% of capital plus holdings' + (notional > cap ? ' — larger than your capital: use derivatives or a smaller size.' : '')));
      };
      Object.values(sq).forEach((i) => i.addEventListener('input', sqCalc));
      sqCalc();
      // journal
      const jBox = U.h('div');
      const renderJournal = () => {
        U.clear(jBox);
        const J = A.state.journal;
        const sym = UI.attachAutocomplete(U.h('input', { placeholder: 'Symbol or name…', style: { width: '155px' }, 'aria-label': 'Symbol' }));
        const side = UI.select([['BUY', 'Buy / long'], ['SELL', 'Sell / short']], 'BUY');
        const entry = U.h('input', { type: 'number', step: 'any', placeholder: 'Entry', style: { width: '110px' }, 'aria-label': 'Entry' });
        const stop = U.h('input', { type: 'number', step: 'any', placeholder: 'Stop', style: { width: '110px' }, 'aria-label': 'Stop' });
        const qty = U.h('input', { type: 'number', placeholder: 'Quantity', style: { width: '100px' }, 'aria-label': 'Quantity' });
        const note = U.h('input', { placeholder: 'Reason for the trade', style: { width: '200px' }, 'aria-label': 'Note' });
        jBox.append(J.length ? UI.table([
          { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) },
          { k: 'side', l: 'Side', render: (r) => UI.badgeAction(r.side) },
          { k: 'date', l: 'Opened' },
          { k: 'entry', l: 'Entry', num: true, render: (r) => U.px(r.entry) },
          { k: 'stop', l: 'Stop', num: true, render: (r) => U.px(r.stop) },
          { k: 'targets', l: 'Targets', render: (r) => (r.targets || []).map((t) => U.px(t)).join(', ') || '–' },
          { k: 'qty', l: 'Quantity', num: true },
          { k: 'status', l: 'Status', render: (r) => (r.status === 'open' ? U.h('span', { class: 'badge forming' }, 'Open') : U.h('span', { class: 'badge ' + (r.pnl >= 0 ? 'breakout' : 'failed') }, 'Closed')) },
          { k: 'exit', l: 'Exit', num: true, render: (r) => (r.status === 'open' ? U.h('input', { type: 'number', step: 'any', placeholder: 'Exit price', style: { width: '110px' }, 'aria-label': 'Exit price', oninput: (e) => { r._exit = +e.target.value; } }) : U.px(r.exit)) },
          { k: 'pnl', l: 'P&L (₹)', num: true, render: (r) => (r.status === 'open' ? U.h('button', { class: 'btn sm', onclick: () => { if (!(r._exit > 0)) return U.toast('Enter an exit price first', 'red'); r.exit = r._exit; r.status = 'closed'; r.pnl = (r.side === 'BUY' ? r.exit - r.entry : r.entry - r.exit) * (r.qty || 0); r.closed = D.asof(); A.save(); renderJournal(); } }, 'Close trade') : U.h('span', { class: U.cls(r.pnl) }, U.inr(r.pnl))) },
          { k: 'note', l: 'Notes', render: (r) => U.h('span', { class: 'muted' }, r.note || '') },
          { k: 'x', l: '', render: (r) => U.h('button', { class: 'link', onclick: () => { A.state.journal.splice(A.state.journal.indexOf(r), 1); A.save(); renderJournal(); } }, '✕') }
        ], J.slice().reverse(), { compact: true }) : U.h('div', { class: 'empty' }, 'No journal entries. Save trade ideas from the Signals page or add a trade below.'));
        const closed = J.filter((j) => j.status === 'closed');
        jBox.append(...(closed.length ? [UI.stats([{ k: 'Closed trades', v: closed.length }, { k: 'Winners', v: closed.filter((j) => j.pnl > 0).length, cls: 'up' }, { k: 'Losers', v: closed.filter((j) => j.pnl <= 0).length, cls: 'down' }, { k: 'Realised P&L', v: U.inr(closed.reduce((a, j) => a + j.pnl, 0)), cls: U.cls(closed.reduce((a, j) => a + j.pnl, 0)) }])] : []),
          U.h('div', { class: 'row', style: { marginTop: '10px' } }, sym, side, entry, stop, qty, note, U.h('button', { class: 'btn primary sm', onclick: () => { const id = sym.value.trim().toUpperCase(); if (!D.S.s[id] && !D.user[id]) return U.toast('Unknown symbol', 'red'); if (!(+entry.value > 0)) return U.toast('Enter an entry price', 'red'); A.state.journal.push({ id, side: side.value, entry: +entry.value, stop: +stop.value || 0, targets: [], qty: +qty.value || 0, note: note.value, date: D.asof(), status: 'open' }); A.save(); renderJournal(); } }, 'Add trade'),
          UI.exportBtn('trade_journal', [['Symbol', 'Side', 'Opened', 'Entry', 'Stop', 'Targets', 'Quantity', 'Status', 'Exit', 'P&L', 'Notes']].concat(J.map((j) => [j.id, j.side, j.date, j.entry, j.stop, (j.targets || []).join(' '), j.qty, j.status, j.exit, j.pnl, j.note])))));
      };
      renderJournal();
      view.appendChild(UI.section('pf-hold', 'Holdings', holdBox));
      view.appendChild(UI.section('pf-alloc', 'Allocation', allocBox));
      view.appendChild(UI.section('pf-perf', 'Performance and risk against the NIFTY 50', perfBox));
      view.appendChild(UI.section('pf-size', 'Position size for the next trade', U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Symbol (for lot size)'), sq.sym), U.h('div', { class: 'field' }, U.h('label', null, 'Cash to deploy (₹)'), sq.cap), U.h('div', { class: 'field' }, U.h('label', null, 'Risk per trade (%)'), sq.risk), U.h('div', { class: 'field' }, U.h('label', null, 'Entry'), sq.entry), U.h('div', { class: 'field' }, U.h('label', null, 'Stop-loss'), sq.stop)), sqOut));
      view.appendChild(UI.section('pf-journal', 'Trade journal', jBox));
      view.appendChild(UI.note('Prices are end-of-day closing prices as of ' + D.asof() + ', so the day change and P&L are not live. Portfolio data never leaves this browser; clearing the browser\'s site data removes it, so use the backup download on the Data page.', 'blue'));
      renderHold(); renderAlloc(); renderPerf();
    }
  };

  // ======================================================================= ALERTS
  PAGES.alerts = {
    render(view) {
      view.appendChild(UI.pageHead('Alerts and automation', 'Alerts are checked against the latest closing data every time you open TradeDesk and whenever you click Check now. They are stored in this browser; there is no server to notify you when the page is closed.'));
      const box = U.h('div');
      const render = () => {
        U.clear(box);
        const list = A.state.alerts;
        box.append(list.length ? UI.table([
          { k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) },
          { k: 'what', l: 'Condition', render: (r) => conditionText(r) },
          { k: 'status', l: 'Status', render: (r) => (r.status === 'active' ? U.h('span', { class: 'badge forming' }, 'Active') : U.h('span', { class: 'badge breakout' }, 'Triggered')) },
          { k: 'text', l: 'Result', render: (r) => U.h('span', { class: r.status === 'triggered' ? '' : 'muted' }, r.status === 'triggered' ? r.triggeredText : (lastText(r) || 'Not yet met')) },
          { k: 'created', l: 'Created', render: (r) => new Date(r.created).toLocaleDateString('en-IN') },
          { k: 'x', l: '', render: (r) => U.h('span', { class: 'row' }, r.status === 'triggered' ? U.h('button', { class: 'btn sm', onclick: () => { r.status = 'active'; delete r.triggeredAt; A.save(); render(); } }, 'Re-arm') : null, U.h('button', { class: 'link', onclick: () => { A.state.alerts.splice(A.state.alerts.indexOf(r), 1); A.save(); render(); } }, 'Delete')) }
        ], list.slice().sort((a, b) => (a.status === 'triggered') < (b.status === 'triggered') ? 1 : -1).map((x) => x), { compact: true }) : U.h('div', { class: 'empty' }, 'No alerts yet. Create one below.'));
        const nAct = list.filter((a) => a.status === 'active').length, nTr = list.filter((a) => a.status === 'triggered').length;
        box.prepend(UI.stats([{ k: 'Active', v: nAct }, { k: 'Triggered', v: nTr, cls: nTr ? 'up' : '' }, { k: 'Data checked', v: D.asof(), s: 'closing prices (EOD)' }]));
      };
      const conditionText = (r) => { const t = A.ALERT_TYPES.find((x) => x[0] === r.type); return t ? t[1] + ' ' + r.v : r.type; };
      const lastText = (r) => { try { return A.testAlert(r); } catch (e) { return null; } };
      const sym = UI.attachAutocomplete(U.h('input', { placeholder: 'Symbol or name…', value: 'RELIANCE', style: { width: '190px' }, 'aria-label': 'Symbol' }));
      const typeSel = UI.select(A.ALERT_TYPES.map((t) => [t[0], t[1]]), 'price_above', (v) => syncType());
      const valInp = U.h('input', { type: 'number', step: 'any', style: { width: '130px' }, 'aria-label': 'Value' });
      const valSel = UI.select([], '', null);
      const note = U.h('input', { placeholder: 'Optional note', style: { width: '220px' }, 'aria-label': 'Note' });
      const syncType = () => {
        const t = A.ALERT_TYPES.find((x) => x[0] === typeSel.value), isSel = typeSel.value === 'signal' || typeSel.value === 'pattern';
        valInp.classList.toggle('hidden', !!isSel); valSel.classList.toggle('hidden', !isSel);
        U.clear(valSel).append(...(typeSel.value === 'signal' ? [['BUY', 'BUY'], ['SELL', 'SELL']] : TD.patterns.LIST.map((p) => [p, p])).map(([v, l]) => U.h('option', { value: v }, l)));
      };
      syncType();
      const lastPx = () => { const q = D.quote(sym.value.trim().toUpperCase()); if (q) valInp.placeholder = 'last close ' + U.px(q.c); };
      sym.addEventListener('change', lastPx); lastPx();
      view.appendChild(UI.section('al-list', 'Your alerts', U.h('div', { class: 'row', style: { marginBottom: '10px' } }, U.h('button', { class: 'btn primary', onclick: () => { const hit = A.checkAlerts(); render(); if (!hit.length) U.toast('No alert conditions are met on the latest data'); } }, 'Check now'), U.h('span', { class: 'muted' }, 'Checks use the closing data of ' + D.asof() + '.')), box));
      view.appendChild(UI.section('al-new', 'Create an alert',
        U.h('div', { class: 'form-grid' }, U.h('div', { class: 'field' }, U.h('label', null, 'Symbol'), sym), U.h('div', { class: 'field' }, U.h('label', null, 'Condition'), typeSel), U.h('div', { class: 'field' }, U.h('label', null, 'Value'), U.h('div', { class: 'row' }, valInp, valSel)), U.h('div', { class: 'field' }, U.h('label', null, 'Note'), note)),
        U.h('div', { class: 'row', style: { marginTop: '10px' } }, U.h('button', { class: 'btn primary', onclick: () => {
          const id = sym.value.trim().toUpperCase();
          if (!D.S.s[id] && !D.user[id]) return U.toast('Unknown symbol ' + id, 'red');
          const v = typeSel.value === 'signal' || typeSel.value === 'pattern' ? valSel.value : valInp.value;
          if (v === '' || v === undefined) return U.toast('Enter a value for the condition', 'red');
          A.addAlert({ id, type: typeSel.value, v, note: note.value });
          render(); U.toast('Alert saved', 'green');
        } }, 'Save alert'), U.h('button', { class: 'btn', onclick: () => { const q = D.quote(sym.value.trim().toUpperCase()); if (q) { valInp.value = q.c; } } }, 'Use last close as value')),
        UI.note('Condition types: price above or below a level; a daily move of at least x%; RSI(14) above or below a level; a close crossing above its n-day average; a close above the highest high of the previous n bars; the signal engine saying BUY or SELL; or a breakout of a named chart pattern. A price alert is met only on a closing basis (the data is end-of-day).', 'blue')));
      view.appendChild(UI.note('Automation is limited to alerts inside the app. Order placement, live push notifications and broker integration are not included: they need a broker API account (Zerodha Kite Connect, Upstox, Angel One and others offer these as paid developer APIs) and are not part of a static page.', ''));
      render();
    }
  };
})();


// ===== 90-pages-e.js =====
// TradeDesk pages: Research (global dashboard, rates, FX, relative strength, correlation, flows).
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, P = TD.patterns, A = TD.app, UI = TD.ui;
  const PAGES = (A.pages = A.pages || {});

  const day = (id) => { const q = D.quote(id); return q ? { id, c: q.c, r1: q.pct, r5: A.perf(id, 5), r21: A.perf(id, 21), r63: A.perf(id, 63), ytd: A.ytd(id) } : null; };
  const cell = (v) => U.h('span', { class: U.cls(v) }, U.pct(v));
  const perfCols = () => [
    { k: 'id', l: 'Market', render: (r) => UI.sym(r.id) }, { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.c) },
    { k: 'r1', l: '1D', num: true, render: (r) => cell(r.r1) }, { k: 'r5', l: '1W', num: true, render: (r) => cell(r.r5) },
    { k: 'r21', l: '1M', num: true, render: (r) => cell(r.r21) }, { k: 'r63', l: '3M', num: true, render: (r) => cell(r.r63) },
    { k: 'ytd', l: 'YTD', num: true, render: (r) => cell(r.ytd) }, { k: 'sp', l: '3M trend', render: (r) => UI.spark(r.id, 63) || '' }
  ];
  const chartBox = (series, opts) => { const cv = U.h('canvas', { class: 'mini' }); setTimeout(() => UI.drawLines(cv, series, opts), 0); return cv; };
  const heatBg = (v, span) => { if (v === null || v === undefined || !isFinite(v)) return ''; const t = Math.min(1, Math.abs(v) / (span || 1)); return 'rgba(' + (v < 0 ? '239,68,68,' : '34,197,94,') + (0.1 + 0.5 * t).toFixed(2) + ')'; };
  const ret = (c, n) => (c.length > n ? (c[c.length - 1] / c[c.length - 1 - n] - 1) * 100 : null);

  const REGIONS = [
    ['India', ['NIFTY50', 'NIFTYBANK', 'SENSEX', 'INDIAVIX']],
    ['Americas', ['SP500', 'DJI', 'NASDAQ', 'RUSSELL2K', 'VIX', 'IBOVESPA']],
    ['Europe', ['FTSE100', 'DAX', 'CAC40', 'EUROSTOXX50']],
    ['Asia-Pacific', ['NIKKEI225', 'HANGSENG', 'SSECOMP', 'KOSPI', 'STI', 'ASX200']]
  ];
  const TENORS = ['1 Mo', '1.5 Mo', '2 Mo', '3 Mo', '4 Mo', '6 Mo', '1 Yr', '2 Yr', '3 Yr', '5 Yr', '7 Yr', '10 Yr', '20 Yr', '30 Yr'];
  const PERIODS = [[21, '1 month (21 bars)'], [63, '3 months (63 bars)'], [126, '6 months (126 bars)'], [252, '1 year (252 bars)']];

  PAGES.research = {
    render(view) {
      const S = D.S, pol = S.policy, ust = S.ust, last = ust[ust.length - 1], first = ust[0], three = ust[Math.max(0, ust.length - 64)];
      view.appendChild(UI.pageHead('Research', 'Global markets, rates, currencies, relative strength and correlation, all computed from the embedded public data as of ' + D.asof() + ' (end-of-day, delayed).', [U.h('button', { class: 'btn', onclick: () => A.go('data') }, 'Data sources')]));
      view.appendChild(UI.subnav([['rs-global', 'Global dashboard'], ['rs-rates', 'Rates & yields'], ['rs-fx', 'FX & commodities'], ['rs-rs', 'Relative strength'], ['rs-corr', 'Correlation & beta'], ['rs-flows', 'Flows & saved screens']]));

      // ---- global dashboard --------------------------------------------------------------------------
      const globalBox = U.h('div');
      for (const [label, ids] of REGIONS) {
        const rows = ids.map(day).filter(Boolean);
        const up = rows.filter((r) => r.r1 > 0).length, mid = rows.reduce((a, r) => a + (r.r21 || 0), 0) / rows.length;
        globalBox.appendChild(UI.section(null, label + ' · ' + up + ' of ' + rows.length + ' up on the day · average 1M ' + U.pct(mid), UI.table(perfCols(), rows, { onRow: (r) => A.go('charts', r.id), compact: true })));
      }
      globalBox.appendChild(U.h('p', { class: 'hint' }, 'Global indices are Yahoo Finance daily closes in local currency; NSE/BSE indices in INR. Each row opens the chart. Figures are as of the last trading day in the snapshot, not live.'));
      view.appendChild(globalBox);

      // ---- rates & yields ----------------------------------------------------------------------------
      const tenRows = TENORS.map((t, i) => ({ t, now: last[i + 1], chg3: last[i + 1] - three[i + 1], chg6: last[i + 1] - first[i + 1] }));
      const evs = S.ev.slice().sort((a, b) => a.d.localeCompare(b.d)).map((e) => ({ ...e, past: e.d < D.asof() }));
      const wbVal = (k, v) => (v === null || v === undefined ? '–' : k === 'usd' ? '$' + (v / 1e12).toFixed(2) + ' T' : Number(v).toFixed(2) + '%');
      const wbRows = S.wb.map((w) => { const v = w.v.filter((x) => x.v !== null && x.v !== undefined); const lt = v[v.length - 1], pv = v[v.length - 2] || null; return { n: w.n, y: lt ? lt.y : '–', v: lt ? lt.v : null, k: w.k, py: pv ? pv.y : null, pv: pv ? pv.v : null, hist: v.slice(-6).map((x) => x.y + ': ' + wbVal(w.k, x.v)).join(' · ') }; });
      view.appendChild(UI.section('rs-rates', 'Policy rates, yield curve and macro indicators',
        UI.stats([{ k: 'RBI repo rate', v: pol.rbi.repo.toFixed(2) + '%', s: 'SDF ' + pol.rbi.sdf.toFixed(2) + '% · MSF ' + pol.rbi.msf.toFixed(2) + '%' }, { k: 'RBI CRR / SLR', v: pol.rbi.crr.toFixed(1) + '% / ' + pol.rbi.slr.toFixed(1) + '%', s: 'Reserve Bank of India' }, { k: 'US Fed target range', v: pol.fed.lo.toFixed(2) + '–' + pol.fed.hi.toFixed(2) + '%', s: (pol.fed.act === 'raise' ? 'Raised' : 'Changed') + ' on ' + pol.fed.d }, { k: 'US 10Y / 2Y Treasury', v: last[12].toFixed(2) + '% / ' + last[8].toFixed(2) + '%', s: '2s10s ' + (last[12] - last[8]).toFixed(2) + ' pts · ' + last[0] }]),
        U.h('div', { class: 'two-col' },
          U.h('div', null, U.h('h4', null, 'US Treasury par yield curve'), UI.table([{ k: 't', l: 'Tenor' }, { k: 'now', l: 'Yield', num: true, render: (r) => r.now.toFixed(2) + '%' }, { k: 'chg3', l: 'Change vs 3 months', num: true, render: (r) => U.h('span', { class: U.cls(r.chg3) }, (r.chg3 > 0 ? '+' : '') + r.chg3.toFixed(2)) }, { k: 'chg6', l: 'Change vs 6 months', num: true, render: (r) => U.h('span', { class: U.cls(r.chg6) }, (r.chg6 > 0 ? '+' : '') + r.chg6.toFixed(2)) }], tenRows, { compact: true })),
          U.h('div', null, U.h('h4', null, '2-year and 10-year yield, last 6 months'), chartBox([{ ys: ust.map((r) => r[12]), color: '#f59e0b', label: '10 Yr' }, { ys: ust.map((r) => r[8]), color: '#60a5fa', label: '2 Yr' }], { fmt: (v) => v.toFixed(1) + '%' }), U.h('p', { class: 'hint' }, 'Source: US Treasury daily par yield curve rates, ' + first[0] + ' to ' + last[0] + ' (' + ust.length + ' rows). India\'s 10-year G-sec yield is not available from a free machine-readable source, so it is not shown.'))),
        U.h('h4', null, 'Central bank calendar'), UI.table([{ k: 'd', l: 'Date', render: (r) => (r.d2 && r.d2 !== r.d ? r.d + ' – ' + r.d2 : r.d) }, { k: 't', l: 'Event' }, { k: 'src', l: 'Source', render: (r) => U.h('a', { href: r.u, target: '_blank', rel: 'noopener' }, r.src) }, { k: 'past', l: 'Status', render: (r) => U.h('span', { class: 'badge ' + (r.past ? 'hold' : 'buy') }, r.past ? 'Completed' : 'Upcoming') }], evs, { compact: true }),
        U.h('h4', null, 'India: World Bank indicators'), UI.table([{ k: 'n', l: 'Indicator' }, { k: 'y', l: 'Latest year', num: true }, { k: 'v', l: 'Latest', num: true, render: (r) => U.h('b', null, wbVal(r.k, r.v)) }, { k: 'pv', l: 'Prior year', num: true, render: (r) => r.py + ': ' + wbVal(r.k, r.pv) }, { k: 'hist', l: 'Recent years', render: (r) => U.h('span', { class: 'muted' }, r.hist) }], wbRows, { compact: true }),
        U.h('p', { class: 'hint' }, 'World Bank World Development Indicators for India (annual; the latest published year is shown). Event dates come from the Federal Reserve FOMC calendar and the Reserve Bank of India; "Completed" means the date is before the snapshot as-of date.')));

      // ---- FX & commodities --------------------------------------------------------------------------
      const ecb = S.ecb, ser = S.ecbSeries, dts = Object.keys(ser.rates).sort(), prev = ser.rates[dts[dts.length - 2]] || {}, start = ser.rates[dts[0]] || {};
      const fxRow = (label, cur, inv) => { const now = ecb.rates[cur], p = prev[cur], s0 = start[cur]; const val = inv ? 1 / now : now; return { label, now: val, d1: p ? ((inv ? 1 / p : p) / val - 1) * 100 : null, y1: s0 ? ((inv ? 1 / s0 : s0) / val - 1) * 100 : null }; };
      const fxRows = [fxRow('USD/INR (INR per USD)', 'INR'), fxRow('EUR/USD (USD per EUR)', 'EUR', true), fxRow('GBP/USD (USD per GBP)', 'GBP', true), fxRow('USD/JPY (JPY per USD)', 'JPY'), fxRow('USD/CNY (CNY per USD)', 'CNY')];
      const inr = dts.map((d) => ser.rates[d].INR);
      view.appendChild(UI.section('rs-fx', 'Currencies and commodities',
        U.h('h4', null, 'ECB reference rates · ' + ecb.date + ' (1 USD)'), UI.stats(fxRows.map((r) => ({ k: r.label, v: r.now.toFixed(r.now > 50 ? 2 : 4), s: 'vs previous day ' + U.pct(r.d1, 2) + ' · vs ' + dts[0] + ' ' + U.pct(r.y1, 2), cls: U.sgn(r.y1) }))),
        U.h('div', { class: 'two-col' }, U.h('div', null, U.h('h4', null, 'USD/INR, ECB reference rate'), chartBox([{ ys: inr, color: '#60a5fa', label: 'INR per USD' }], { fmt: (v) => v.toFixed(1) }), U.h('p', { class: 'hint' }, 'ECB reference rates are published around 16:00 CET each working day; ' + dts.length + ' business days from ' + dts[0] + ' to ' + dts[dts.length - 1] + '. A rising line means a weaker rupee.')),
          U.h('div', null, U.h('h4', null, 'Commodities (front-month futures, USD)'), UI.table([{ k: 'id', l: 'Contract', render: (r) => UI.sym(r.id) }, { k: 'c', l: 'Last', num: true, render: (r) => U.num(r.c, 2) }, { k: 'r1', l: '1D', num: true, render: (r) => cell(r.r1) }, { k: 'r21', l: '1M', num: true, render: (r) => cell(r.r21) }, { k: 'r63', l: '3M', num: true, render: (r) => cell(r.r63) }, { k: 'ytd', l: 'YTD', num: true, render: (r) => cell(r.ytd) }], ['GOLD', 'SILVER', 'COPPER', 'WTI', 'BRENT', 'NATGAS', 'CORN', 'COCOA'].map(day).filter(Boolean), { onRow: (r) => A.go('charts', r.id), compact: true }))),
        U.h('h4', null, 'Yahoo Finance daily closes'), UI.table([{ k: 'id', l: 'Pair', render: (r) => UI.sym(r.id) }, { k: 'c', l: 'Last', num: true, render: (r) => U.num(r.c, 4) }, { k: 'r1', l: '1D', num: true, render: (r) => cell(r.r1) }, { k: 'r5', l: '1W', num: true, render: (r) => cell(r.r5) }, { k: 'r21', l: '1M', num: true, render: (r) => cell(r.r21) }, { k: 'r63', l: '3M', num: true, render: (r) => cell(r.r63) }, { k: 'ytd', l: 'YTD', num: true, render: (r) => cell(r.ytd) }], ['USDINR', 'EURINR', 'GBPINR', 'JPYINR', 'EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'USDCAD', 'DXY'].map(day).filter(Boolean), { onRow: (r) => A.go('charts', r.id), compact: true }),
        U.h('p', { class: 'hint' }, 'Gold and silver in USD per troy ounce, copper in USD per pound, crude in USD per barrel, natural gas in USD per MMBtu, corn in US cents per bushel, cocoa in USD per tonne. Values are front-month futures closes from Yahoo Finance and can differ from spot prices.')));

      // ---- relative strength -------------------------------------------------------------------------
      const RS = { uni: 'n50', bench: 'NIFTY50', n: 63, top: 15 };
      const rsBox = U.h('div'), rsSel = UI.universeSelect(RS.uni, (v) => { RS.uni = v; renderRs(); }), benchSel = UI.select([['NIFTY50', 'NIFTY 50'], ['NIFTY100', 'NIFTY 100'], ['NIFTY500', 'NIFTY 500'], ['NIFTYBANK', 'NIFTY Bank'], ['SENSEX', 'SENSEX']], RS.bench, (v) => { RS.bench = v; renderRs(); }), perSel = UI.select(PERIODS, RS.n, (v) => { RS.n = +v; renderRs(); }), topSel = UI.select([[10, 'Top and bottom 10'], [15, 'Top and bottom 15'], [25, 'Top and bottom 25'], [0, 'All stocks']], RS.top, (v) => { RS.top = +v; renderRs(); });
      const renderRs = () => {
        U.clear(rsBox);
        const ids = A.universe(RS.uni).filter((id) => D.isStock(id)), bs = D.series(RS.bench, '1D');
        if (!bs) { rsBox.appendChild(UI.note('Benchmark data unavailable', 'red')); return; }
        const bc = Array.from(bs.c), key = 'r' + RS.n, m = bs.n - RS.n - 1;
        const rows = ids.map((id) => {
          const s = D.series(id, '1D'); if (!s || s.n < 30) return null;
          const c = Array.from(s.c), o = { id, c: c[c.length - 1] };
          for (const [n] of PERIODS) { const a = ret(c, n), b = ret(bc, n); o['r' + n] = a === null || b === null ? null : ((1 + a / 100) / (1 + b / 100) - 1) * 100; }
          if (m >= 0 && s.n >= RS.n + 1) { const k0 = s.n - RS.n - 1, line = []; for (let i = 0; i <= RS.n; i++) line.push((c[k0 + i] / c[k0]) / (bc[m + i] / bc[m])); o.line = line; }
          return o;
        }).filter(Boolean);
        rows.sort((x, y) => (y[key] === null ? -Infinity : y[key]) - (x[key] === null ? -Infinity : x[key]));
        const shown = RS.top ? rows.slice(0, RS.top).concat(rows.length > RS.top * 2 ? rows.slice(-RS.top) : []) : rows;
        const maxAbs = Math.max(1, ...shown.map((r) => Math.abs(r[key] || 0)));
        rsBox.append(UI.stats([{ k: 'Universe', v: ids.length + ' stocks' }, { k: 'Benchmark', v: D.name(RS.bench) }, { k: 'Sorting period', v: PERIODS.find((p) => p[0] === RS.n)[1] }, { k: 'Benchmark return in period', v: U.pct(ret(bc, RS.n)) }]),
          UI.table([{ k: 'id', l: 'Symbol', render: (r) => UI.sym(r.id) }, { k: 'c', l: 'Last', num: true, render: (r) => U.px(r.c) }, { k: 'r21', l: '1M', num: true, render: (r) => cell(r.r21) }, { k: 'r63', l: '3M', num: true, render: (r) => cell(r.r63) }, { k: 'r126', l: '6M', num: true, render: (r) => cell(r.r126) }, { k: 'r252', l: '1Y', num: true, render: (r) => cell(r.r252) },
            { k: 'bar', l: 'Relative ' + (RS.n === 21 ? '1M' : RS.n === 63 ? '3M' : RS.n === 126 ? '6M' : '1Y'), render: (r) => U.h('div', { style: { position: 'relative', height: '12px', minWidth: '80px', background: 'var(--bg2)', borderRadius: '6px', overflow: 'hidden' } }, U.h('div', { style: { position: 'absolute', top: 0, bottom: 0, left: r[key] >= 0 ? '50%' : 'auto', right: r[key] >= 0 ? 'auto' : '50%', width: (Math.abs(r[key] || 0) / maxAbs * 50) + '%', background: r[key] >= 0 ? 'var(--up)' : 'var(--dn)' } })) },
            { k: 'line', l: 'RS line (period)', render: (r) => { if (!r.line) return ''; const cv = U.h('canvas', { class: 'spark', width: 110, height: 34 }); setTimeout(() => TD.chart.spark(cv, r.line.map((v) => (v - 1) * 100), r.line[r.line.length - 1] >= 1 ? '#22c55e' : '#ef4444'), 0); return cv; } }], shown, { onRow: (r) => A.go('charts', r.id), compact: true }),
          U.h('p', { class: 'hint' }, 'Relative strength = (1 + stock return) ÷ (1 + benchmark return) − 1, shown in percentage points: +5.0% means the stock beat ' + RS.bench + ' by five points over the period. The RS line plots the same ratio bar by bar across the sorting period (flat line = moving with the index).'));
      };
      renderRs();
      view.appendChild(UI.section('rs-rs', 'Relative strength versus an index', U.h('div', { class: 'row' }, U.h('label', { class: 'muted' }, 'Universe'), rsSel, U.h('label', { class: 'muted' }, 'Benchmark'), benchSel, U.h('label', { class: 'muted' }, 'Period'), perSel, U.h('label', { class: 'muted' }, 'Show'), topSel), rsBox));

      // ---- correlation & beta ------------------------------------------------------------------------
      const CR = { syms: 'RELIANCE, TCS, HDFCBANK, INFY, ICICIBANK', n: 126, bench: 'NIFTY50' };
      const corBox = U.h('div'), symInp = UI.attachAutocomplete(U.h('input', { value: CR.syms, placeholder: 'RELIANCE, TCS, HDFCBANK, ...', style: { minWidth: '250px' } }), { multi: true }), corNSel = UI.select([[63, '63 days (3 months)'], [126, '126 days (6 months)'], [252, '252 days (1 year)']], CR.n, (v) => { CR.n = +v; renderCor(); }), corBSel = UI.select([['NIFTY50', 'NIFTY 50'], ['NIFTY500', 'NIFTY 500'], ['NIFTYBANK', 'NIFTY Bank'], ['SENSEX', 'SENSEX']], CR.bench, (v) => { CR.bench = v; renderCor(); });
      const renderCor = () => {
        CR.syms = symInp.value.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter((x) => D.S.s[x]);
        U.clear(corBox);
        if (CR.syms.length < 2) { corBox.appendChild(UI.note('Enter at least two symbols that exist in the universe (for example RELIANCE, TCS, HDFCBANK, INFY).', 'red')); return; }
        const arr = {}, ok = CR.syms.filter((id) => { const s = D.series(id, '1D'); if (s && s.n > CR.n) arr[id] = Array.from(s.c); return !!arr[id]; });
        const bs = D.series(CR.bench, '1D'), bc = bs ? Array.from(bs.c) : null;
        const rows = ok.map((id) => { const o = { id, beta: bc ? I.beta(arr[id], bc, CR.n) : null }; for (const j of ok) o['c_' + j] = I.corr(arr[id], arr[j], CR.n); return o; });
        corBox.append(UI.stats([{ k: 'Window', v: CR.n + ' daily returns' }, { k: 'Symbols', v: ok.length }, { k: 'Beta benchmark', v: D.name(CR.bench) }]),
          U.h('div', { class: 'tbl-wrap' }, U.h('table', { class: 'tbl' }, U.h('thead', null, U.h('tr', null, U.h('th', null, 'Correlation'), ok.map((j) => U.h('th', { class: 'num' }, j)), U.h('th', { class: 'num' }, 'Beta vs ' + CR.bench))), U.h('tbody', null, rows.map((r) => U.h('tr', null, U.h('td', null, UI.sym(r.id)), ok.map((j) => U.h('td', { class: 'num', style: { background: heatBg(r['c_' + j], 1) } }, r['c_' + j] === null ? '–' : r['c_' + j].toFixed(2))), U.h('td', { class: 'num', style: { background: heatBg((r.beta || 0) - 1, 1) } }, r.beta === null ? '–' : r.beta.toFixed(2))))))),
          U.h('p', { class: 'hint' }, 'Correlation of daily returns over the last ' + CR.n + ' trading days (green = positive, red = negative). Beta measures how much a stock moves with ' + CR.bench + ' (1 = in line with the index, above 1 = more volatile). Each series uses its own last ' + CR.n + ' closes, so a stock with missing days is slightly misaligned.'));
      };
      renderCor();
      view.appendChild(UI.section('rs-corr', 'Correlation matrix and beta', U.h('div', { class: 'row' }, symInp, U.h('button', { class: 'btn sm', onclick: renderCor }, 'Update'), corNSel, corBSel), corBox));

      // ---- flows & saved screens ---------------------------------------------------------------------
      const flowBox = U.h('div');
      const renderFlows = () => {
        U.clear(flowBox);
        const fii = A.state.imports.fii;
        if (fii && fii.length) {
          const rows = fii.slice().sort((a, b) => a.d.localeCompare(b.d)).map((r) => ({ ...r, fnet: r.fbuy - r.fsell, dnet: r.dbuy - r.dsell }));
          let cf = 0, cd = 0; const cfLine = [], cdLine = [];
          for (const r of rows) { cf += r.fnet; cd += r.dnet; cfLine.push(cf / 1e7); cdLine.push(cd / 1e7); }
          const tot = rows.reduce((a, r) => ({ f: a.f + r.fnet, d: a.d + r.dnet }), { f: 0, d: 0 });
          flowBox.append(UI.stats([{ k: 'Period', v: rows[0].d + ' to ' + rows[rows.length - 1].d + ' (' + rows.length + ' days)' }, { k: 'FII net', v: U.inr(tot.f), cls: U.sgn(tot.f) }, { k: 'DII net', v: U.inr(tot.d), cls: U.sgn(tot.d) }, { k: 'FII + DII', v: U.inr(tot.f + tot.d), cls: U.sgn(tot.f + tot.d) }]),
            U.h('h4', null, 'Cumulative net investment since the start of the imported period (₹ crore)'), chartBox([{ ys: cfLine, color: '#f59e0b', label: 'FII cumulative' }, { ys: cdLine, color: '#60a5fa', label: 'DII cumulative' }], { zero: true, fmt: (v) => U.int(v) }),
            UI.table([{ k: 'd', l: 'Date' }, { k: 'fbuy', l: 'FII buy', num: true, render: (r) => U.inr(r.fbuy) }, { k: 'fsell', l: 'FII sell', num: true, render: (r) => U.inr(r.fsell) }, { k: 'fnet', l: 'FII net', num: true, render: (r) => U.h('span', { class: U.cls(r.fnet) }, U.inr(r.fnet)) }, { k: 'dnet', l: 'DII net', num: true, render: (r) => U.h('span', { class: U.cls(r.dnet) }, U.inr(r.dnet)) }], rows.slice(-15).reverse(), { compact: true }));
        } else flowBox.appendChild(UI.note('FII and DII cash-market flows are published by NSE, which blocks automated access from this app. Import the NSE or broker CSV on the Data page (columns: Date, FII Buy, FII Sell, DII Buy, DII Sell, values in ₹ crore) to see cumulative flows here.', ''));
        flowBox.appendChild(U.h('div', { class: 'row' }, U.h('button', { class: 'btn sm', onclick: () => A.pages.data.importDialog('fii') }, 'Import FII/DII CSV'), fii ? U.h('button', { class: 'btn sm', onclick: () => { A.state.imports.fii = null; A.save(); renderFlows(); } }, 'Remove imported flows') : null));
      };
      renderFlows();
      view.appendChild(UI.section(null, 'Institutional flows (imported)', flowBox));
      const scr = A.state.screens || [];
      view.appendChild(UI.section('rs-flows', 'Saved screens', scr.length ? UI.table([{ k: 'name', l: 'Screen' }, { k: 'universe', l: 'Universe', render: (r) => (A.UNIVERSES.find((u) => u[0] === r.f.universe) || ['', r.f.universe])[1] }, { k: 'n', l: 'Active filters', num: true }, { k: 'go', l: '', render: (r) => U.h('button', { class: 'btn sm', onclick: () => A.go('screener', String(r.i)) }, 'Open in screener') }], scr.map((s, i) => ({ i, name: s.name, f: s.f, n: Object.keys(s.f).filter((k) => s.f[k] !== '' && s.f[k] !== null && s.f[k] !== false && !(k === 'universe')).length })), { compact: true }) : UI.note('No saved screens yet. Build a screen on the Screener page and click "Save screen"; it will appear here.', 'blue'), U.h('div', { class: 'row' }, U.h('button', { class: 'btn sm', onclick: () => A.go('screener') }, 'Open the screener'), U.h('button', { class: 'btn sm', onclick: () => A.go('research') }, 'Refresh list'))));
      view.appendChild(U.h('div', { class: 'footer-note' }, 'Every figure on this page is derived from the embedded snapshot (as of ' + D.asof() + ') or from files you imported yourself. Sources and timestamps: Data page.'));
    }
  };
})();


// ===== 90-pages-f.js =====
// TradeDesk pages: Data & Reports (snapshot facts, sources, imports, exports, downloadable reports) and Help.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, I = TD.ind, P = TD.patterns, A = TD.app, UI = TD.ui, SG = TD.signals, O = TD.opt;
  const PAGES = (A.pages = A.pages || {});
  const esc = U.esc;

  const norm = (x) => String(x).toLowerCase().replace(/[^a-z0-9]/g, '');
  const num = (v) => { const x = parseFloat(String(v === undefined || v === null ? '' : v).replace(/,/g, '').replace(/^₹/, '')); return isFinite(x) ? x : null; };
  function parseDate(v) {
    v = String(v === undefined || v === null ? '' : v).trim();
    let d = Date.parse(v.replace(/\//g, '-'));
    if (isNaN(d)) { const p = v.split(/[-\/.]/); if (p.length === 3) d = Date.UTC(+p[2], +p[1] - 1, +p[0]); }
    return isNaN(d) ? null : new Date(d).toISOString().slice(0, 10);
  }
  const col = (head, names) => { for (const nm of names) { const i = head.findIndex((h) => h === nm); if (i >= 0) return i; } return -1; };
  const link = (u, t) => U.h('a', { href: u, target: '_blank', rel: 'noopener' }, t || u);
  // CSV of the last (or a fresh NIFTY 50) signal scan
  function exportSignals(sig) {
    const list = sig && sig.list ? sig.list : A.universe('n50').map((id) => SG.evaluate(id, '1D', undefined, { capital: A.state.settings.capital, riskPct: A.state.settings.riskPct })).filter(Boolean);
    const t = (r, i) => (r.targets && r.targets[i] ? r.targets[i].price : '');
    U.csv('signals.csv', [['Symbol', 'Action', 'Confidence', 'Last', 'Entry', 'Stop', 'Target 1', 'Target 2', 'Target 3', 'T1 R multiple', 'Horizon']]
      .concat(list.map((r) => [r.id, r.action, r.confidence, r.price, r.entry, r.stop, t(r, 0), t(r, 1), t(r, 2), r.targets && r.targets[0] ? r.targets[0].rr.toFixed(2) : '', r.horizon])));
  }

  // ---- import definitions -------------------------------------------------------------------------------
  // kind -> { title, what, template: [head, sample], needs: 'symbol' | 'unit' | null }
  const IMPORTS = {
    fii: { title: 'Import FII / DII cash-market flows', what: 'Daily purchase and sale values of foreign portfolio investors (FII) and domestic institutional investors (DII) in the Indian cash market. Works with the NSE "FII/DII" export (Date, Category, Buy value, Sell value) or a wide layout with FII and DII columns.', template: [['Date', 'Category', 'Buy value', 'Sell value'], ['2026-12-18', 'FII', 8123.45, 7450.10], ['2026-12-18', 'DII', 6220.00, 5890.75]], needs: 'unit', unitLabel: 'Values in the file are in' },
    deals: { title: 'Import bulk / block deals', what: 'Exchange-published bulk and block deals. Required columns: Date, Symbol, Quantity, Price. The Client column is optional and can hold the buyer and seller names.', template: [['Date', 'Symbol', 'Client', 'Quantity', 'Price'], ['2026-12-18', 'RELIANCE', 'Client A sold / Client B bought', 100000, 1450.25]], needs: null },
    chain: { title: 'Import an option chain', what: 'NSE or broker option-chain export with open interest. Required: Strike Price, CE OI, PE OI. Optional: Expiry, CE/PE change in OI, volume, LTP, IV. The chain is used for put-call ratio, max pain and OI buildup on the Derivatives page.', template: [['Expiry', 'Strike Price', 'CE OI', 'CE Chng in OI', 'CE Volume', 'CE LTP', 'CE IV', 'PE OI', 'PE Chng in OI', 'PE Volume', 'PE LTP', 'PE IV'], ['2026-12-29', 25000, 1234567, 12345, 23456, 120.5, 12.5, 987654, -4321, 21000, 95.25, 13.0]], needs: 'symbol' },
    holdings: { title: 'Import holdings', what: 'Your portfolio. Required columns: Symbol, Quantity, Average price. Symbols already in the portfolio are updated; new ones are added.', template: [['Symbol', 'Quantity', 'Average price'], ['RELIANCE', 10, 2450.5], ['TCS', 5, 3820.0]], needs: null },
    prices: { title: 'Import daily prices for a symbol', what: 'Daily OHLCV history from your broker or data vendor (Date, Open, High, Low, Close, Volume; at least Date and Close). Importing a symbol that already exists replaces the embedded daily series with your file for every calculation; a new symbol becomes available under the "Imported symbols" universe.', template: [['Date', 'Open', 'High', 'Low', 'Close', 'Volume'], ['2026-12-18', 1445.0, 1462.1, 1441.3, 1455.6, 1234567]], needs: 'symbol' },
    watch: { title: 'Import a watchlist', what: 'A CSV or text file with one symbol per line, or a column named Symbol. Only symbols that exist in the universe (or that you imported prices for) are added.', template: [['Symbol'], ['RELIANCE'], ['TCS']], needs: null },
    backup: { title: 'Restore a backup', what: 'A TradeDesk backup JSON file (watchlist, portfolio, journal, alerts, saved screens, settings, imported flows and imported prices). It replaces the data currently stored in this browser.', template: null, needs: null }
  };

  function parseFii(text, unit) {
    const rows = U.csvParse(text);
    if (rows.length < 2) throw new Error('No rows found');
    const head = rows[0].map(norm), cd = col(head, ['date', 'datetime']);
    if (cd < 0) throw new Error('A Date column is required');
    const cat = col(head, ['category', 'type', 'investor', 'investortype']);
    const out = {}, order = [];
    const add = (d, k, v) => { if (!out[d]) { out[d] = { d, fbuy: 0, fsell: 0, dbuy: 0, dsell: 0 }; order.push(d); } out[d][k] += (v || 0) * unit; };
    // one side (f = FII, d = DII) from whatever of buy / sell / net the file provides
    const addSide = (d, p, buy, sell, net) => {
      if (buy !== null && sell !== null) { add(d, p + 'buy', buy); add(d, p + 'sell', sell); }
      else if (buy !== null && net !== null) { add(d, p + 'buy', buy); add(d, p + 'sell', Math.max(0, buy - net)); }
      else if (net !== null) { if (net >= 0) add(d, p + 'buy', net); else add(d, p + 'sell', -net); }
      else if (buy !== null) add(d, p + 'buy', buy);
      else if (sell !== null) add(d, p + 'sell', sell);
    };
    if (cat >= 0) {
      const cb = col(head, ['buyvalue', 'buy', 'purchasevalue', 'purchase']), cs = col(head, ['sellvalue', 'sell', 'salesvalue', 'sale']), cn = col(head, ['netvalue', 'net']);
      if (cb < 0) throw new Error('Need a "Buy value" column (and ideally "Sell value") next to Category');
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r], d = parseDate(row[cd]); if (!d) continue;
        const c = norm(row[cat]), isD = c.startsWith('dii') || c.includes('domestic');
        if (!isD && !(c.startsWith('fii') || c.startsWith('fpi') || c.includes('foreign'))) continue;
        addSide(d, isD ? 'd' : 'f', num(row[cb]), cs >= 0 ? num(row[cs]) : null, cn >= 0 ? num(row[cn]) : null);
      }
    } else {
      const cb = (names) => col(head, names), fb = cb(['fiibuy', 'fiibuyvalue', 'fpibuy', 'fpibuyvalue', 'buyvaluefii', 'buyfii']), fs = cb(['fiisell', 'fiisellvalue', 'fpisell', 'fpisellvalue', 'sellvaluefii', 'sellfii']), fn = cb(['fiinet', 'fiinetvalue', 'fpinet', 'netfii', 'netvaluefii']);
      const db = cb(['diibuy', 'diibuyvalue', 'buyvaluedii', 'buydii']), ds = cb(['diisell', 'diisellvalue', 'sellvaluedii', 'selldii']), dn = cb(['diinet', 'diinetvalue', 'netdii', 'netvaluedii']);
      if (fb < 0 && fn < 0 && db < 0 && dn < 0) throw new Error('Could not find FII/DII columns. Expected "Category, Buy value, Sell value" or "FII Buy, FII Sell, DII Buy, DII Sell" (see the template)');
      for (let r = 1; r < rows.length; r++) {
        const row = rows[r], d = parseDate(row[cd]); if (!d) continue;
        const g = (i) => (i >= 0 ? num(row[i]) : null);
        addSide(d, 'f', g(fb), g(fs), g(fn)); addSide(d, 'd', g(db), g(ds), g(dn));
      }
    }
    const list = order.sort().map((d) => out[d]);
    if (!list.length) throw new Error('No rows with a readable date');
    return list;
  }
  function parseDeals(text) {
    const rows = U.csvParse(text);
    if (rows.length < 2) throw new Error('No rows found');
    const head = rows[0].map(norm), cd = col(head, ['date', 'datetime', 'tradingdate']), cs = col(head, ['symbol', 'scrip', 'security', 'name', 'stock']), cq = col(head, ['quantity', 'qty', 'tradedquantity']), cp = col(head, ['price', 'tradedprice', 'avgprice', 'averageprice']), cc = col(head, ['client', 'clients', 'buyer', 'seller', 'buyerclient', 'parties']);
    if (cd < 0 || cs < 0 || cq < 0 || cp < 0) throw new Error('Need Date, Symbol, Quantity and Price columns (see the template)');
    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const row = rows[r], d = parseDate(row[cd]), q = num(row[cq]), p = num(row[cp]), sym = String(row[cs] || '').trim().toUpperCase().replace(/\.NSE$|\.NS$/, '');
      if (!d || q === null || p === null) continue;
      out.push({ d, sym, client: cc >= 0 ? String(row[cc]) : '', qty: q, price: p });
    }
    if (!out.length) throw new Error('No deals could be read');
    return out;
  }
  function parseHoldings(text) {
    const rows = U.csvParse(text);
    if (rows.length < 2) throw new Error('No rows found');
    const head = rows[0].map(norm), cs = col(head, ['symbol', 'scrip', 'security', 'stock', 'name', 'ticker']), cq = col(head, ['quantity', 'qty', 'shares', 'heldquantity']), cp = col(head, ['averageprice', 'avgprice', 'avg', 'buyprice', 'buyavgprice', 'averagebuyprice', 'price', 'average']);
    if (cs < 0 || cq < 0 || cp < 0) throw new Error('Need Symbol, Quantity and Average price columns (see the template)');
    const out = [], bad = [];
    for (let r = 1; r < rows.length; r++) {
      const sym = String(rows[r][cs] || '').trim().toUpperCase().replace(/\.NSE$|\.NS$/, ''), q = num(rows[r][cq]), p = num(rows[r][cp]);
      if (!sym) continue;
      if (!D.isStock(sym) && !D.user[sym]) { bad.push(sym); continue; }
      if (q === null || p === null) throw new Error('Quantity and average price must be numbers for ' + sym);
      out.push({ id: sym, qty: q, avg: p });
    }
    if (!out.length) throw new Error(bad.length ? 'None of the symbols (' + bad.slice(0, 6).join(', ') + ') are in the universe' : 'No holdings could be read');
    return { list: out, bad };
  }
  function parseWatch(text) {
    const syms = [];
    for (const l of text.split(/\r?\n/)) {
      const first = l.split(/[,\t;]/)[0].trim().toUpperCase().replace(/^"|"$/g, '');
      if (/^(SYMBOL|SCRIP|TICKER)$/.test(first)) continue;
      if (/^[A-Z0-9&\-_.]{1,20}$/.test(first)) syms.push(first.replace(/\.NS$/, ''));
    }
    return syms;
  }

  // open the import dialog for a kind: fii | deals | chain | holdings | prices | watch | backup
  A.pages.data = {
    importDialog(kind) {
      const def = IMPORTS[kind];
      if (!def) return;
      const body = U.h('div');
      body.appendChild(U.h('p', null, def.what));
      const fileBox = U.h('div');
      let sym = 'NIFTY50', unit = 1e7;
      const symbolPicker = () => {
        const ids = ['NIFTY50', 'NIFTYBANK', 'NIFTYNXT50', 'NIFTYMID50'].concat(D.stocks().filter((id) => A.isFno(id)));
        const wrap = U.h('div', { class: 'field' }, U.h('label', null, kind === 'prices' ? 'Symbol (existing or new, e.g. MYSTOCK)' : 'Underlying'));
        if (kind === 'chain') wrap.appendChild(UI.select(ids.map((id) => [id, D.name(id)]), sym, (v) => { sym = v; }));
        else { const inp = UI.attachAutocomplete(U.h('input', { value: sym, placeholder: 'SYMBOL or name…' }), { onSelect: (v) => { sym = v; } }); inp.oninput = () => { sym = inp.value.trim().toUpperCase(); }; wrap.appendChild(inp); }
        return wrap;
      };
      const finish = (msg, after) => { U.toast(msg, 'green'); close(); if (after) after(); };
      const go = async (f) => {
        try {
          if (kind === 'backup') {
            const j = JSON.parse(await f.text());
            if (!j || typeof j !== 'object' || !j.state) throw new Error('Not a TradeDesk backup file');
            A.state = Object.assign(U.copy(A.state), j.state); A.state.settings = Object.assign({}, A.state.settings, j.state.settings || {}); A.state.imports = Object.assign({}, A.state.imports, j.state.imports || {});
            A.saveNow();
            if (j.userSeries) { U.store.set('userSeries', j.userSeries); D.loadUser(); D.cache.clear(); }
            finish('Backup restored (' + f.name + ')', () => A.route());
            return;
          }
          if (kind === 'prices') {
            if (!sym || !/^[A-Z0-9&\-_.]{1,20}$/.test(sym)) throw new Error('Type a symbol (letters and numbers)');
            const n = D.importPrices(sym, f.rows ? U.csvStringify(f.rows) : await f.text());
            const saved = D.saveUser();
            finish('Imported ' + n + ' daily bars for ' + sym + (saved ? '' : ' (could not be saved in this browser; available for this session only)'), () => { A._stats = null; A.route(); });
            return;
          }
          if (!f.rows && !f.text) throw new Error('Could not read the file');
          const text = f.rows ? U.csvStringify(f.rows) : f.text;
          if (kind === 'fii') { const list = parseFii(text, unit); A.state.imports.fii = list; A.saveNow(); finish('Imported FII/DII flows for ' + list.length + ' days (' + list[0].d + ' to ' + list[list.length - 1].d + ')', () => A.route()); }
          else if (kind === 'deals') { const list = parseDeals(text); A.state.imports.deals = list; A.saveNow(); finish('Imported ' + list.length + ' bulk/block deals', () => A.route()); }
          else if (kind === 'chain') { const rows = O.parseChain(text); A.state.imports.chain = { id: sym, rows, name: f.name }; A.state.imports.chainMeta = { name: f.name, at: new Date().toISOString(), n: rows.length }; A.saveNow(); finish('Imported option chain for ' + sym + ' (' + rows.length + ' strikes) from ' + f.name, () => A.go('derivatives')); }
          else if (kind === 'holdings') { const r = parseHoldings(text); for (const h of r.list) { const ex = A.state.holdings.find((x) => x.id === h.id); if (ex) { ex.qty = h.qty; ex.avg = h.avg; } else A.state.holdings.push(h); } A.saveNow(); finish('Imported ' + r.list.length + ' holdings' + (r.bad.length ? '; skipped ' + r.bad.length + ' unknown symbols (' + r.bad.slice(0, 5).join(', ') + ')' : ''), () => A.go('portfolio')); }
          else if (kind === 'watch') { const syms = parseWatch(text), ok = syms.filter((s) => D.S.s[s] || D.user[s]); let added = 0; for (const s of ok) if (!A.state.watch.includes(s)) { A.state.watch.push(s); added++; } A.saveNow(); finish('Added ' + added + ' symbols to the watchlist (' + (syms.length - ok.length) + ' not in the universe were skipped)', () => A.route()); }
        } catch (err) { U.toast('Import failed: ' + err.message, 'red'); }
      };
      if (def.template) {
        body.appendChild(U.h('div', { class: 'row' }, U.h('button', { class: 'btn sm', onclick: () => U.csv(def.template[0][0] === 'Expiry' ? 'option_chain_template.csv' : kind + '_template.csv', def.template) }, 'Download template CSV'), U.h('span', { class: 'muted' }, 'Columns: ' + def.template[0].join(', '))));
      }
      if (def.needs === 'unit') {
        const wrap = U.h('div', { class: 'field' }, U.h('label', null, def.unitLabel), UI.select([['1e7', '₹ crore'], ['1e5', '₹ lakh'], ['1', '₹']], '1e7', (v) => { unit = +v; }));
        body.appendChild(wrap);
      }
      if (def.needs === 'symbol') body.appendChild(symbolPicker());
      body.appendChild(UI.file('Choose file (' + (kind === 'backup' ? 'JSON' : 'CSV or Excel') + ')', kind === 'backup' ? '.json,application/json' : '.csv,text/csv,.xlsx,.xls,.txt', go));
      const close = UI.modal(def.title, body);
    },

    render(view) {
      const S = D.S, m = S.meta, kinds = {}, syms = S.s;
      for (const id in syms) kinds[syms[id].k] = (kinds[syms[id].k] || 0) + 1;
      const news = S.news || [], nd = news.map((x) => Date.parse(x.d)).filter((x) => !isNaN(x));
      const intraday = Object.keys(syms).filter((id) => D.hasTF(id, '15m')).length;
      const withF = D.stocks().filter((id) => syms[id].f).length;
      const bars = (id) => { const s = D.series(id, '1D'); return s ? s.n : 0; };
      const firstBar = (id) => { const s = D.series(id, '1D'); return s ? D.barDate(s, 0) : '–'; };
      const n50 = A.universe('n50'), fno = A.universe('fno');
      view.appendChild(UI.pageHead('Data & Reports', 'What is inside the file, where it comes from, how fresh it is, and how to bring in your own data or take results out.', null));
      view.appendChild(UI.subnav([['dt-snap', 'Snapshot'], ['dt-src', 'Sources & freshness'], ['dt-imp', 'Import'], ['dt-exp', 'Export'], ['dt-rep', 'Reports']]));

      // ---- snapshot --------------------------------------------------------------------------------
      view.appendChild(UI.section('dt-snap', 'Embedded market snapshot',
        UI.stats([{ k: 'Data as of', v: D.asof(), s: 'last trading day in the file' }, { k: 'File built', v: m.built || '–', s: 'prices and fundamentals downloaded on this date' }, { k: 'Symbols', v: Object.keys(syms).length + '', s: (kinds.eq || 0) + ' stocks · ' + (Object.keys(syms).length - (kinds.eq || 0)) + ' indices, FX, commodities and rates' }, { k: 'Fundamentals', v: withF + ' stocks', s: 'annual and quarterly statements from Yahoo Finance' }]),
        UI.table([{ k: 'k', l: 'Data set' }, { k: 'n', l: 'Count', num: true }, { k: 'note', l: 'Detail' }], [
          { k: 'Stocks (equity)', n: kinds.eq || 0, note: 'NIFTY 500 universe plus F&O stocks outside the index; daily OHLCV from ' + firstBar('NIFTY50') + ', ' + bars('NIFTY50') + ' bars for the index' },
          { k: 'Intraday (15-minute and hourly)', n: intraday, note: 'F&O stocks, NIFTY 50 members and market instruments; about one month of bars' },
          { k: 'Indian indices', n: kinds.in_idx || 0, note: 'NIFTY 50, NIFTY Bank, NIFTY Next 50, NIFTY Midcap 50, NIFTY 100, NIFTY 500, SENSEX, India VIX' },
          { k: 'Sectoral indices', n: kinds.in_sec || 0, note: 'NSE sector indices used for sector rotation' },
          { k: 'Global indices', n: kinds.global || 0, note: 'US, Europe, Asia-Pacific and Brazil' },
          { k: 'Currencies', n: kinds.fx || 0, note: 'USD/INR and major pairs, plus the US Dollar Index' },
          { k: 'Commodities', n: kinds.cmdty || 0, note: 'Gold, silver, copper, crude (WTI and Brent), natural gas, corn, cocoa' },
          { k: 'Exchange-traded funds', n: kinds.in_etf || 0, note: 'Nippon India ETF Gold BeES and Nifty BeES' },
          { k: 'US Treasury yields', n: kinds.yield || 0, note: 'Yahoo daily quotes for 13-week, 5-year, 10-year and 30-year, plus the full par curve (' + S.ust.length + ' rows from ' + S.ust[0][0] + ')' },
          { k: 'News items', n: news.length, note: nd.length ? 'published ' + U.dmy(Math.min(...nd)) + ' to ' + U.dmy(Math.max(...nd)) + ' from CNBC and The Economic Times RSS feeds' : 'none' },
          { k: 'Central bank events', n: S.ev.length, note: 'FOMC and RBI meeting dates with source links' },
          { k: 'NIFTY 50 members', n: n50.length + '', note: 'used as the default signal and relative-strength universe' },
          { k: 'F&O stocks', n: fno.length + '', note: 'lot sizes from the Dhan scrip master' }
        ], { compact: true }),
        UI.note('Universe: ' + m.universe + '. Symbols without usable price history were dropped: ' + (m.dropped && m.dropped.length ? m.dropped.join(', ') : 'none') + '.', 'blue')));

      // ---- sources ---------------------------------------------------------------------------------
      const srcRows = [
        { d: 'Stock, index, FX and commodity prices (daily, weekly, 15-minute, hourly)', s: 'Yahoo Finance', url: 'https://finance.yahoo.com/', mode: 'End-of-day, delayed', fresh: 'As of ' + D.asof() + '; refreshed whenever the file is rebuilt', note: 'NSE and BSE quote pages block automated access, so prices come from Yahoo\'s delayed feed. Intraday covers about one month; daily history about three years.' },
        { d: 'NIFTY 500 constituent list', s: 'Wikipedia NIFTY 500 article (reproducing the NSE list)', url: 'https://en.wikipedia.org/wiki/NIFTY_500', mode: 'Static', fresh: 'Constituents as of 30 June 2026', note: 'Company name, NSE industry and ISIN.' },
        { d: 'NIFTY 50 membership', s: 'Yahoo Finance (^NSEI components)', url: 'https://finance.yahoo.com/quote/%5ENSEI/', mode: 'Static', fresh: 'As of the build date', note: 'Used for the default signal universe.' },
        { d: 'F&O stock list and lot sizes', s: 'Dhan scrip master', url: 'https://images.dhan.co/api-data/api-scrip-master.csv', mode: 'Static', fresh: 'As of the build date', note: 'Lot sizes for position sizing and the modelled option chain.' },
        { d: 'Fundamentals: annual and quarterly statements, ratios, shareholding, company profile', s: 'Yahoo Finance (quoteSummary and fundamentals timeseries)', url: 'https://finance.yahoo.com/', mode: 'End-of-day', fresh: 'Latest reported period per company; up to 4 annual and 5 quarterly rows', note: 'Ratios (PE, ROE, debt/equity and so on) are Yahoo\'s reported values; margins and growth are computed from the statements.' },
        { d: 'RBI policy rates (repo, SDF, MSF, bank rate, CRR, SLR)', s: 'Reserve Bank of India', url: 'https://www.rbi.org.in/', mode: 'Static', fresh: 'As of the build date', note: 'Repo ' + S.policy.rbi.repo.toFixed(2) + '%; see the Data page note for the current rate.' },
        { d: 'US Federal Reserve target range and FOMC calendar', s: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm', mode: 'Static', fresh: 'FOMC statement of ' + S.policy.fed.d, note: 'Target range ' + S.policy.fed.lo.toFixed(2) + '–' + S.policy.fed.hi.toFixed(2) + '%.' },
        { d: 'US Treasury par yield curve', s: 'US Department of the Treasury', url: 'https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/2026/all?type=daily_treasury_yield_curve&field_tdr_date_value=2026&page&_format=csv', mode: 'End-of-day', fresh: S.ust[0][0] + ' to ' + S.ust[S.ust.length - 1][0] + ' (' + S.ust.length + ' rows)', note: 'Daily par yields for 14 tenors.' },
        { d: 'ECB reference rates (USD/INR and majors)', s: 'European Central Bank via the Frankfurter API', url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR,EUR,GBP,JPY,CNY', mode: 'Daily reference rate', fresh: 'Embedded ' + S.ecb.date + '; live refresh available on the Markets page', note: 'Published around 16:00 CET on working days.' },
        { d: 'India macro indicators (GDP growth, CPI inflation, GDP in USD, exports)', s: 'World Bank World Development Indicators (API)', url: 'https://api.worldbank.org/v2/country/IND/indicator/NY.GDP.MKTP.KD.ZG?format=json', mode: 'Annual', fresh: 'Latest published year per indicator', note: 'Annual values; the latest year available in the file is shown on the Research page.' },
        { d: 'Market and stock news', s: 'CNBC and The Economic Times RSS feeds', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', mode: 'Delayed', fresh: 'Latest item ' + (nd.length ? U.dmy(Math.max(...nd)) : '–'), note: 'Headlines and links only; the text stays on the publisher\'s site.' },
        { d: 'Option chain open interest, IV, FII/DII flows, bulk/block deals, live depth', s: 'Your broker or NSE export (CSV)', url: '', mode: 'User-imported', fresh: 'Whatever date your file carries', note: 'NSE blocks automated downloads, so these are imported on this page. The built-in chain is a modelled chain, clearly labelled.' },
        { d: 'Live ECB foreign-exchange rates', s: 'European Central Bank (browser fetch)', url: 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR,EUR,GBP,JPY,CNY', mode: 'Live when online', fresh: 'Fetched on request', note: 'The only call the page makes at run time; everything else works offline.' }
      ];
      view.appendChild(UI.section('dt-src', 'Sources and freshness', UI.table([{ k: 'd', l: 'Data set' }, { k: 's', l: 'Source', render: (r) => (r.url ? link(r.url, r.s) : r.s) }, { k: 'mode', l: 'Mode' }, { k: 'fresh', l: 'As of / refresh' }, { k: 'note', l: 'Notes' }], srcRows, { compact: true }),
        UI.note('Labels used throughout the app: "EOD delayed" = end-of-day data from a delayed feed, not a live quote; "modelled" = computed by TradeDesk from public inputs (option prices, Greeks, signals); "imported" = a file you supplied. No data on this page is real-time.', 'blue')));

      // ---- import ----------------------------------------------------------------------------------
      const impBox = U.h('div', { class: 'form-grid' });
      for (const k of ['fii', 'deals', 'chain', 'holdings', 'prices', 'watch', 'backup']) {
        const def = IMPORTS[k];
        impBox.appendChild(U.h('div', { class: 'field', style: { display: 'flex', flexDirection: 'column', gap: '6px' } }, U.h('label', null, def.title.replace(/^Import /, '').replace(/^Restore /, '')), U.h('span', { class: 'muted', style: { fontSize: '.82rem' } }, def.what.split('.')[0] + '.'), U.h('div', { class: 'row' }, U.h('button', { class: 'btn', onclick: () => A.pages.data.importDialog(k) }, def.template ? 'Import file' : 'Choose backup file'), def.template ? U.h('button', { class: 'btn sm', onclick: () => U.csv(k === 'chain' ? 'option_chain_template.csv' : k + '_template.csv', def.template) }, 'Template') : null)));
      }
      const imported = [];
      if (A.state.imports.fii) imported.push('FII/DII flows: ' + A.state.imports.fii.length + ' days');
      if (A.state.imports.deals) imported.push('bulk/block deals: ' + A.state.imports.deals.length + ' rows');
      if (A.state.imports.chain) imported.push('option chain: ' + A.state.imports.chain.rows.length + ' strikes for ' + (A.state.imports.chain.id || 'the selected underlying') + (A.state.imports.chainMeta ? ' (' + A.state.imports.chainMeta.name + ')' : ''));
      if (A.state.holdings.length) imported.push('holdings: ' + A.state.holdings.length + ' positions');
      const userN = Object.keys(D.user).length;
      if (userN) imported.push('imported price series: ' + userN + ' symbols (' + Object.keys(D.user).slice(0, 6).join(', ') + (userN > 6 ? ', …' : '') + ')');
      view.appendChild(UI.section('dt-imp', 'Bring in your own data', impBox, U.h('h4', null, 'Currently imported'), imported.length ? UI.table([{ k: 'x', l: 'Item' }], imported.map((x) => ({ x })), { compact: true }) : U.h('p', { class: 'muted' }, 'Nothing imported yet. The app works fully with the embedded public data; imports add broker-grade data.'), U.h('p', { class: 'hint' }, 'Files are read in your browser only and stored in this browser\'s local storage; nothing is uploaded anywhere. Importing prices for an existing symbol replaces the embedded daily series for all calculations.')));

      // ---- export ----------------------------------------------------------------------------------
      const backup = () => {
        const data = { app: 'TradeDesk', version: 1, exported: new Date().toISOString(), state: A.state, userSeries: U.store.get('userSeries', {}) };
        U.download('tradedesk_backup_' + D.asof() + '.json', JSON.stringify(data), 'application/json');
      };
      const sig = A._signals && A._signals.list ? A._signals.list : null;
      view.appendChild(UI.section('dt-exp', 'Export your data',
        UI.table([{ k: 'n', l: 'What' }, { k: 'd', l: 'Contents' }, { k: 'b', l: 'Action', render: (r) => U.h('div', { class: 'row' }, r.btns()) }], [
          { n: 'Watchlist', d: A.state.watch.length + ' symbols', btns: () => [U.h('button', { class: 'btn sm', onclick: () => U.csv('watchlist.csv', [['Symbol', 'Name']].concat(A.state.watch.map((id) => [id, D.name(id)]))) }, 'CSV')] },
          { n: 'Portfolio', d: A.state.holdings.length + ' holdings with P&L', btns: () => [U.h('button', { class: 'btn sm', onclick: () => U.csv('holdings.csv', [['Symbol', 'Name', 'Quantity', 'Average price', 'Last', 'Value', 'P&L', 'P&L %']].concat(A.state.holdings.map((h) => { const q = D.quote(h.id); return [h.id, D.name(h.id), h.qty, h.avg, q ? q.c : '', q ? q.c * h.qty : '', q ? (q.c - h.avg) * h.qty : '', q ? (q.c / h.avg - 1) * 100 : '']; }))) }, 'CSV'), U.h('button', { class: 'btn sm', onclick: () => U.xlsx('portfolio.xlsx', [{ name: 'Holdings', rows: [['Symbol', 'Name', 'Quantity', 'Average price', 'Last', 'Value', 'P&L', 'P&L %']].concat(A.state.holdings.map((h) => { const q = D.quote(h.id); return [h.id, D.name(h.id), h.qty, h.avg, q ? q.c : '', q ? q.c * h.qty : '', q ? (q.c - h.avg) * h.qty : '', q ? (q.c / h.avg - 1) * 100 : '']; })) }]) }, 'Excel')] },
          { n: 'Trade journal', d: A.state.journal.length + ' trades', btns: () => [U.h('button', { class: 'btn sm', onclick: () => U.csv('trade_journal.csv', [['Symbol', 'Side', 'Date', 'Quantity', 'Entry', 'Stop', 'Target 1', 'Target 2', 'Target 3', 'Status', 'Exit', 'P&L', 'Note']].concat(A.state.journal.map((j) => [j.id, j.side, j.date, j.qty, j.entry, j.stop, j.targets && j.targets[0] ? j.targets[0].price : '', j.targets && j.targets[1] ? j.targets[1].price : '', j.targets && j.targets[2] ? j.targets[2].price : '', j.status, j.exit || '', j.pnl === undefined ? '' : j.pnl, j.note || '']))) }, 'CSV')] },
          { n: 'Alerts', d: A.state.alerts.length + ' alerts', btns: () => [U.h('button', { class: 'btn sm', onclick: () => U.csv('alerts.csv', [['Symbol', 'Condition', 'Value', 'Note', 'Created']].concat(A.state.alerts.map((a) => [a.id, a.type, a.v === undefined ? '' : a.v, a.note || '', a.at || '']))) }, 'CSV')] },
          { n: 'Saved screens', d: A.state.screens.length + ' screens', btns: () => [U.h('button', { class: 'btn sm', onclick: () => U.csv('saved_screens.csv', [['Name', 'Universe', 'Filters (JSON)']].concat(A.state.screens.map((s) => [s.name, s.f.universe, JSON.stringify(s.f)]))) }, 'CSV')] },
          { n: 'Last signal scan', d: sig ? sig.length + ' signals' : 'run a scan on the Signals page first', btns: () => [U.h('button', { class: 'btn sm', onclick: () => exportSignals(sig) }, 'CSV')] },
          { n: 'Full backup (JSON)', d: 'watchlist, portfolio, journal, alerts, screens, settings, imports and imported prices', btns: () => [U.h('button', { class: 'btn sm', onclick: backup }, 'Download')] }
        ], { compact: true }),
        U.h('p', { class: 'hint' }, 'CSV files open in Excel, Google Sheets or LibreOffice. The JSON backup can be restored on the Import tab, which makes it easy to move your data to another browser or computer.')));

      // ---- reports ---------------------------------------------------------------------------------
      const repSym = UI.attachAutocomplete(U.h('input', { value: (A.state.watch.find((id) => D.isStock(id)) || 'RELIANCE'), placeholder: 'SYMBOL or name…' }));
      const repBox = U.h('div');
      repBox.appendChild(U.h('div', { class: 'row' }, U.h('label', { class: 'muted' }, 'Symbol'), repSym, U.h('button', { class: 'btn primary', onclick: () => { const id = repSym.value.trim().toUpperCase(); if (!D.S.s[id] && !D.user[id]) { U.toast('Unknown symbol ' + id, 'red'); return; } const html = buildStockReport(id); U.download('TradeDesk_report_' + id + '_' + D.asof() + '.html', html, 'text/html;charset=utf-8'); U.toast('Research report for ' + id + ' downloaded', 'green'); } }, 'Download stock research report (HTML)'), U.h('button', { class: 'btn', onclick: () => { U.toast('Building the market report…'); setTimeout(() => { const html = buildMarketReport(); U.download('TradeDesk_market_report_' + D.asof() + '.html', html, 'text/html;charset=utf-8'); U.toast('Market report downloaded', 'green'); }, 60); } }, 'Download market report (HTML)')));
      repBox.appendChild(U.h('p', { class: 'hint' }, 'Reports are standalone web pages (one file each, no internet needed) with the price summary, indicators, structure, detected patterns, recent breakouts and retests, support and resistance, the rule-based signal with its trade plan, and key fundamentals. They open in any browser and can be printed to PDF.'));
      view.appendChild(UI.section('dt-rep', 'Downloadable reports', repBox));
      view.appendChild(U.h('div', { class: 'footer-note' }, 'TradeDesk stores your data in this browser only. Clearing site data removes it; use the JSON backup to keep a copy.'));
    }
  };

  // ---- report builders --------------------------------------------------------------------------------
  const REPORT_CSS = 'body{font-family:Georgia,"Times New Roman",serif;color:#1e293b;margin:0;background:#fff;line-height:1.5}main{max-width:880px;margin:0 auto;padding:24px 16px}h1{font-size:26px;margin:0 0 4px}h2{font-size:18px;margin:26px 0 8px;border-bottom:2px solid #0f172a;padding-bottom:4px}h3{font-size:14px;margin:14px 0 6px}.sub{color:#475569;font-size:14px}table{border-collapse:collapse;width:100%;font-size:13px;margin:6px 0}th,td{border:1px solid #cbd5e1;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f1f5f9}td.num,th.num{text-align:right}.up{color:#15803d}.down{color:#b91c1c}.muted{color:#64748b;font-size:12px}.box{border:1px solid #cbd5e1;border-radius:8px;padding:10px 14px;margin:8px 0;background:#f8fafc}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px}.k{font-size:11px;color:#64748b;text-transform:uppercase;letter-spacing:.04em}.v{font-size:18px;font-weight:700}ul{padding-left:20px;margin:6px 0}.sig{font-size:28px;font-weight:700}.foot{margin-top:28px;font-size:11px;color:#64748b;border-top:1px solid #cbd5e1;padding-top:8px}';
  const doc = (title, body) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>' + REPORT_CSS + '</style></head><body><main>' + body + '<div class="foot">' + esc('Generated by TradeDesk on ' + new Date().toLocaleString('en-IN') + '. Rule-based analysis of public end-of-day data; not investment advice. Prices as of ' + D.asof() + ' (delayed).') + '</div></main></body></html>';
  const sgnSpan = (v, txt) => '<span class="' + (v > 0 ? 'up' : v < 0 ? 'down' : '') + '">' + esc(txt) + '</span>';
  const pctTxt = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : (v > 0 ? '+' : '') + v.toFixed(d === undefined ? 2 : d) + '%');

  function buildStockReport(id) {
    const q = D.quote(id), info = D.info(id) || {}, s = D.series(id, '1D');
    if (!q || !s) throw new Error('No price data for ' + id);
    const n = s.n, c = Array.from(s.c), x = I.all(s), st = A.stockStats()[id] || {}, plan = SG.evaluate(id, '1D', undefined, { capital: A.state.settings.capital, riskPct: A.state.settings.riskPct }), f = info.f || {};
    const pats = P.scan(s), evs = P.events(s, { bars: 60 }).slice(-8).reverse(), lv = I.levels(s, 200).slice(0, 6), structure = I.structure(s, 3);
    const last = (a) => (a && a.length ? a[a.length - 1] : null), ind = plan ? plan.indicators : {};
    const fi = (v, d) => (v === null || v === undefined || !isFinite(v) ? '–' : Number(v).toFixed(d === undefined ? 2 : d));
    const kpi = (k, v, sub) => '<div><div class="k">' + esc(k) + '</div><div class="v">' + v + '</div>' + (sub ? '<div class="muted">' + esc(sub) + '</div>' : '') + '</div>';
    let h = '';
    h += '<h1>' + esc(id) + (info.n ? ' <span class="sub" style="font-size:16px;font-weight:400">' + esc(info.n) + '</span>' : '') + '</h1>';
    h += '<div class="sub">' + esc([info.i || '', info.k === 'eq' ? 'NSE' : ''].filter(Boolean).join(' · ')) + ' · prices as of ' + esc(D.asof()) + ' (end-of-day, delayed)</div>';
    h += '<div class="grid">' + kpi('Last close', esc(U.px(q.c)), sgnSpan(q.chg, (q.chg > 0 ? '+' : '') + U.px(q.chg) + ' (' + pctTxt(q.pct) + ')')) + kpi('1 week', sgnSpan(A.perf(id, 5), pctTxt(A.perf(id, 5)))) + kpi('1 month', sgnSpan(A.perf(id, 21), pctTxt(A.perf(id, 21)))) + kpi('3 months', sgnSpan(A.perf(id, 63), pctTxt(A.perf(id, 63)))) + kpi('1 year', sgnSpan(A.perf(id, 252), pctTxt(A.perf(id, 252)))) + kpi('52-week range', st.hi52 ? esc(U.px(st.lo52) + ' – ' + U.px(st.hi52)) : '–', st.hi52 && st.lo52 ? 'currently ' + ((q.c - st.lo52) / (st.hi52 - st.lo52) * 100).toFixed(0) + '% of the range' : '') + '</div>';
    h += '<h2>Technical snapshot</h2><table><tr><th>Indicator</th><th class="num">Value</th><th>Reading</th></tr>';
    const row = (a, b, cc) => '<tr><td>' + esc(a) + '</td><td class="num">' + esc(b) + '</td><td>' + cc + '</td></tr>';
    h += row('Close vs SMA 20 / 50 / 200', fi(last(x.sma20)) + ' / ' + fi(last(x.sma50)) + ' / ' + fi(last(x.sma200)), q.c > last(x.sma50) ? '<span class="up">above the 50-day</span>' : '<span class="down">below the 50-day</span>');
    h += row('EMA 21', fi(last(x.ema21)), q.c > last(x.ema21) ? 'price above' : 'price below');
    h += row('RSI (14)', fi(ind.rsi !== undefined ? ind.rsi : last(x.rsi)), (ind.rsi >= 70 ? '<span class="down">overbought</span>' : ind.rsi <= 30 ? '<span class="up">oversold</span>' : 'neutral zone'));
    h += row('MACD histogram (12, 26, 9)', fi(ind.macd), (ind.macd > 0 ? 'bullish (positive histogram)' : 'bearish (negative histogram)'));
    h += row('ADX (14) +DI / −DI', fi(ind.adx) + ' / ' + fi(ind.pdi) + ' / ' + fi(ind.mdi), (ind.adx >= 25 ? 'trending' : 'weak trend') + (ind.pdi > ind.mdi ? ', buyers in control' : ', sellers in control'));
    h += row('ATR (14)', fi(ind.atr) + ' (' + fi(ind.atr / q.c * 100) + '% of price)', 'average true range, the unit for stops and targets');
    h += row('Supertrend (10, 3)', ind.st === 1 || ind.st === -1 ? (ind.st > 0 ? 'bullish' : 'bearish') : '–', ind.st > 0 ? '<span class="up">price above the Supertrend line</span>' : '<span class="down">price below the Supertrend line</span>');
    h += row('Bollinger Band width (20, 2)', fi(ind.bbW) + '%', ind.bbW !== undefined && ind.bbW < 6 ? 'bands are narrow: a volatility expansion often follows' : 'normal width');
    h += row('Relative volume', fi(ind.rv) + '×', ind.rv >= 1.5 ? 'unusually high volume today' : ind.rv >= 1 ? 'above average volume' : 'below average volume');
    h += '</table>';
    h += '<div class="box"><b>Structure:</b> ' + esc(structure.text) + (st.above200 !== undefined ? ' · ' + (st.above200 ? 'trading above the 200-day average' : 'trading below the 200-day average') : '') + '</div>';
    h += '<h2>Chart patterns detected</h2>';
    h += pats.length ? '<table><tr><th>Pattern</th><th>Status</th><th>Direction</th><th class="num">Confidence</th><th class="num">Breakout level</th><th class="num">Invalidation</th></tr>' + pats.map((p) => '<tr><td>' + esc(p.type) + '</td><td>' + esc(p.status || 'forming') + '</td><td>' + (p.dir > 0 ? '<span class="up">bullish</span>' : p.dir < 0 ? '<span class="down">bearish</span>' : 'neutral') + '</td><td class="num">' + fi(p.confidence, 0) + '%</td><td class="num">' + (p.breakout ? U.px(p.breakout) : '–') + '</td><td class="num">' + (p.invalidation ? U.px(p.invalidation) : '–') + '</td></tr>').join('') + '</table>' : '<p>No classical pattern is active on the daily chart right now.</p>';
    h += '<p class="muted">Patterns are evaluated on closed daily bars only (no repainting). Status "breakout" means price has closed beyond the boundary; the confirmation rule (follow-through close, volume) is applied in the signal below.</p>';
    h += '<h2>Recent breakouts, retests and failures (last 60 bars)</h2>';
    h += evs.length ? '<ul>' + evs.map((e) => '<li><b>' + esc(D.barDate(s, e.i)) + ':</b> ' + esc(P.eventText(e)) + '</li>').join('') + '</ul>' : '<p>No breakout or retest events in the last 60 trading days.</p>';
    h += '<h2>Support and resistance (pivot clusters, last 200 bars)</h2>';
    h += lv.length ? '<table><tr><th class="num">Level</th><th>Type</th><th class="num">Touches</th><th>Last touch</th><th class="num">Distance from close</th></tr>' + lv.map((l) => '<tr><td class="num">' + U.px(l.price) + '</td><td>' + (l.kind === 'R' ? 'resistance' : 'support') + '</td><td class="num">' + l.touches + '</td><td>' + esc(typeof l.lastTouch === 'number' ? D.barDate(s, l.lastTouch) : '–') + '</td><td class="num">' + pctTxt((l.price / q.c - 1) * 100) + '</td></tr>').join('') + '</table>' : '<p>No reliable pivot levels yet.</p>';
    h += '<h2>Rule-based signal and trade plan</h2>';
    if (plan) {
      h += '<div class="box"><div class="sig ' + (plan.action === 'BUY' ? 'up' : plan.action === 'SELL' ? 'down' : '') + '">' + esc(plan.action) + '</div><div>' + esc(plan.confidence + '% confidence (' + plan.confLabel + ') · bias ' + plan.bias + ' · ' + plan.agree.bull + ' of ' + plan.agree.total + ' categories bullish, ' + plan.agree.bear + ' bearish') + '</div>';
      if (plan.dir !== 0) {
        h += '<table><tr><th>Entry</th><th>Stop-loss</th><th>Target 1</th><th>Target 2</th><th>Target 3</th><th class="num">Risk per share</th></tr><tr><td>' + U.px(plan.entry) + '</td><td>' + U.px(plan.stop) + '<div class="muted">' + esc(plan.stopBasis) + '</div></td>' + plan.targets.map((t) => '<td>' + U.px(t.price) + '<div class="muted">' + esc(t.rr.toFixed(1) + 'R · ' + t.note) + '</div></td>').join('') + '<td class="num">' + U.px(plan.riskPerShare) + '</td></tr></table>';
        h += '<div><b>Position size</b> (capital ' + U.inr(plan.sizing.capital) + ', risk ' + plan.sizing.riskPct + '% = ' + U.inr(plan.sizing.riskAmt) + '): ' + (plan.sizing.lots ? plan.sizing.lots + ' lot' + (plan.sizing.lots > 1 ? 's' : '') + ' (' : '') + esc(String(plan.sizing.qty)) + ' shares' + (plan.sizing.lots ? ')' : '') + ' · notional ' + U.inr(plan.sizing.notional) + '</div>';
      }
      h += '<div><b>Horizon:</b> ' + esc(plan.horizon) + ' <span class="muted">(' + esc(plan.horizonWhy) + ')</span></div></div>';
      h += '<h3>Reasons</h3><ul>' + plan.reasons.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>';
      if (plan.against && plan.against.length) h += '<h3>Against</h3><ul>' + plan.against.map((r) => '<li>' + esc(r) + '</li>').join('') + '</ul>';
    } else h += '<p>Not enough history to evaluate a signal.</p>';
    if (info.f) {
      h += '<h2>Fundamentals (latest reported)</h2><div class="grid">' + kpi('Market cap', U.inr(f.mcap), info.i || '') + kpi('P/E', fi(f.pe), 'EPS ' + fi(f.eps)) + kpi('P/B', fi(f.pb), 'book value ' + fi(f.bvps)) + kpi('ROE', fi(f.roe !== null && f.roe !== undefined ? f.roe * 100 : null, 1) + '%', 'Return on equity') + kpi('Revenue growth (YoY)', f.revG !== null && f.revG !== undefined ? pctTxt(f.revG * 100, 1) : '–') + kpi('Dividend yield', f.dy !== null && f.dy !== undefined ? fi(f.dy * 100) + '%' : '–') + '</div>';
      const A_ = f.A, latest = A_ && A_.length ? A_[A_.length - 1] : null;
      h += '<p class="muted">Net debt ' + (latest && latest.nd !== null && latest.nd !== undefined ? U.inr(latest.nd) : '–') + ' (FY ' + esc(latest ? latest.d : '') + ') · Debt/equity ' + (latest ? fi(latest.eq ? latest.debt / latest.eq : null) : '–') + ' · Industry: ' + esc(info.i || '–') + (f.rec ? ' · Analyst consensus: ' + esc(String(f.rec[1])) + ' (' + f.rec[2] + ' analysts, mean target ' + U.px(f.rec[3]) + ')' : '') + '. Source: Yahoo Finance; the annual row is the latest fiscal year in the file.</p>';
    }
    return doc('TradeDesk report ' + id, h);
  }

  function buildMarketReport() {
    const S = D.S, rows = (ids) => ids.map((id) => { const q = D.quote(id); return q ? { id, c: q.c, r1: q.pct, r21: A.perf(id, 21), r63: A.perf(id, 63), ytd: A.ytd(id) } : null; }).filter(Boolean);
    const idx = rows(['NIFTY50', 'NIFTYBANK', 'SENSEX', 'NIFTYNXT50', 'NIFTYMID50', 'NIFTY500', 'INDIAVIX']), glo = rows(['SP500', 'NASDAQ', 'DJI', 'RUSSELL2K', 'VIX', 'FTSE100', 'DAX', 'NIKKEI225', 'HANGSENG', 'SSECOMP']);
    const b = A.breadth(D.stocks()), b50 = A.breadth(A.universe('n50')), rot = A.rotation(D.stocks()).sort((x, y) => y.r21 - x.r21);
    const pol = S.policy, ust = S.ust, last = ust[ust.length - 1];
    const tbl = (rs) => '<table><tr><th>Market</th><th class="num">Last</th><th class="num">1D</th><th class="num">1M</th><th class="num">3M</th><th class="num">YTD</th></tr>' + rs.map((r) => '<tr><td>' + esc(r.id + ' · ' + D.name(r.id)) + '</td><td class="num">' + U.num(r.c, 2) + '</td><td class="num">' + sgnSpan(r.r1, pctTxt(r.r1)) + '</td><td class="num">' + sgnSpan(r.r21, pctTxt(r.r21)) + '</td><td class="num">' + sgnSpan(r.r63, pctTxt(r.r63)) + '</td><td class="num">' + sgnSpan(r.ytd, pctTxt(r.ytd)) + '</td></tr>').join('') + '</table>';
    let h = '<h1>Market report · India</h1><div class="sub">As of ' + esc(D.asof()) + ' (end-of-day, delayed) · NIFTY 50 ' + U.px(D.quote('NIFTY50').c) + ' (' + pctTxt(D.quote('NIFTY50').pct) + ') · India VIX ' + U.num(D.quote('INDIAVIX').c, 2) + '</div>';
    h += '<h2>Indian indices</h2>' + tbl(idx) + '<h2>Global indices</h2>' + tbl(glo);
    h += '<h2>Breadth</h2><div class="grid">' + ['NIFTY 50|' + b50.n, 'Universe|' + b.n].map((x) => { const [nm, cnt] = x.split('|'), bb = nm === 'NIFTY 50' ? b50 : b; return kpi(nm + ' advancers / decliners', bb.adv + ' / ' + bb.dec, (bb.adv / Math.max(1, bb.n) * 100).toFixed(0) + '% advanced') + kpi(nm + ' above 200-day average', bb.a200 + ' / ' + bb.n, (bb.a200 / Math.max(1, bb.n) * 100).toFixed(0) + '%') + kpi(nm + ' new 20-day highs / lows', bb.nh + ' / ' + bb.nl) + kpi(nm + ' RSI overbought / oversold', bb.ob + ' / ' + bb.os); }).join('') + '</div>';
    h += '<h2>Sector rotation (average stock return by NSE industry)</h2><table><tr><th>Industry</th><th class="num">Stocks</th><th class="num">Up today</th><th class="num">1D</th><th class="num">1W</th><th class="num">1M</th><th class="num">3M</th></tr>' + rot.map((r) => '<tr><td>' + esc(r.sector) + '</td><td class="num">' + r.n + '</td><td class="num">' + (r.up * 100).toFixed(0) + '%</td><td class="num">' + sgnSpan(r.r1, pctTxt(r.r1)) + '</td><td class="num">' + sgnSpan(r.r5, pctTxt(r.r5)) + '</td><td class="num">' + sgnSpan(r.r21, pctTxt(r.r21)) + '</td><td class="num">' + sgnSpan(r.r63, pctTxt(r.r63)) + '</td></tr>').join('') + '</table>';
    const sig = A._signals && A._signals.list ? A._signals.list : A.universe('n50').map((id) => SG.evaluate(id, '1D', undefined, { capital: A.state.settings.capital, riskPct: A.state.settings.riskPct })).filter(Boolean).map((p) => ({ id: p.id, action: p.action, confidence: p.confidence, price: p.price, entry: p.entry, stop: p.stop, targets: p.targets, horizon: p.horizon }));
    const buys = sig.filter((r) => r.action === 'BUY').sort((x, y) => y.confidence - x.confidence), sells = sig.filter((r) => r.action === 'SELL').sort((x, y) => y.confidence - x.confidence);
    h += '<h2>Rule-based signals · NIFTY 50</h2><p>' + buys.length + ' buy, ' + sells.length + ' sell and ' + (sig.length - buys.length - sells.length) + ' hold out of ' + sig.length + ' stocks. Signals are rule-based (trend, momentum, volatility, volume, price action and higher-timeframe agreement) and are not recommendations.</p>';
    const sigTbl = (rs) => rs.length ? '<table><tr><th>Symbol</th><th class="num">Last</th><th class="num">Entry</th><th class="num">Stop</th><th class="num">Target 1</th><th class="num">Target 2</th><th class="num">Confidence</th><th>Horizon</th></tr>' + rs.map((r) => '<tr><td>' + esc(r.id) + '</td><td class="num">' + U.px(r.price) + '</td><td class="num">' + U.px(r.entry) + '</td><td class="num">' + U.px(r.stop) + '</td><td class="num">' + (r.targets[0] ? U.px(r.targets[0].price) : '–') + '</td><td class="num">' + (r.targets[1] ? U.px(r.targets[1].price) : '–') + '</td><td class="num">' + r.confidence + '%</td><td>' + esc(r.horizon) + '</td></tr>').join('') + '</table>' : '<p>None.</p>';
    h += '<h3>Buy signals</h3>' + sigTbl(buys) + '<h3>Sell signals</h3>' + sigTbl(sells);
    h += '<h2>Rates and currencies</h2><table><tr><th>Item</th><th class="num">Value</th><th>As of</th></tr>' + [['RBI repo rate', pol.rbi.repo.toFixed(2) + '%', 'build date'], ['US Fed target range', pol.fed.lo.toFixed(2) + '–' + pol.fed.hi.toFixed(2) + '%', pol.fed.d], ['US 10-year Treasury', last[12].toFixed(2) + '%', last[0]], ['US 2-year Treasury', last[8].toFixed(2) + '%', last[0]], ['USD/INR (ECB reference)', S.ecb.rates.INR.toFixed(2), S.ecb.date]].map((r) => '<tr><td>' + esc(r[0]) + '</td><td class="num">' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>').join('') + '</table>';
    return doc('TradeDesk market report ' + D.asof(), h);
  }

})();


// ===== 90-pages-g.js =====
// TradeDesk page: Help (quick start, page guide, how signals and patterns work, costs, data limits, glossary).
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, A = TD.app, UI = TD.ui, B = TD.bt;
  const PAGES = (A.pages = A.pages || {});

  const PAGES_GUIDE = [
    ['Dashboard', 'Market pulse for the main indices, breadth, sector rotation, your watchlist, the latest signals and news with the central-bank calendar.'],
    ['Markets', 'Indian, sectoral and global indices, institutional flows (imported), commodities, currencies and the US yield curve.'],
    ['Charts', 'Candlestick charts with SMA, EMA, VWAP, RSI, MACD, ADX, ATR, Supertrend and Bollinger Bands, four timeframes, automatic support/resistance, pivots, trendlines, supply/demand zones, pattern overlays and multi-timeframe confirmation.'],
    ['Patterns', 'Scan any universe for 21 classical chart patterns, breakouts and retests, and check how each pattern behaved historically over the next 5, 10 and 20 bars.'],
    ['Screener', 'Filter the NIFTY 500 universe, F&O stocks or your watchlist by trend, technicals, fundamentals, patterns and signals; save screens to reuse them.'],
    ['Signals', 'Buy / sell / hold suggestions with entry, three targets, stop-loss, risk-reward, confidence, reasons, horizon and position size.'],
    ['Fundamentals', 'Annual and quarterly statements, margins, balance-sheet checks, valuation, a simple DCF, peers and the company profile.'],
    ['Derivatives', 'A modelled option chain with Greeks, imported-chain analytics (put-call ratio, max pain, OI buildup), a strategy builder with payoff diagrams, and futures fair-value and rollover calculators.'],
    ['Backtest', 'Test built-in or custom strategies with realistic costs, optimise parameters, run out-of-sample and walk-forward tests, and study the equity curve and the trade list.'],
    ['Portfolio', 'Holdings with P&L, allocation by stock and sector, performance against NIFTY 50, beta and correlation, position sizing and a trade journal.'],
    ['Alerts', 'Price, indicator, signal and pattern alerts, checked against the latest data every time you open the app or click "Check now".'],
    ['Research', 'Global dashboard, policy rates and the US yield curve, currencies and commodities, relative strength, a correlation matrix, flows and saved screens.'],
    ['Data & Reports', 'Snapshot facts, sources and freshness labels, imports, exports and downloadable HTML reports.']
  ];
  const PATTERN_LIST = ['Bull Flag', 'Bear Flag', 'Bull Pennant', 'Bear Pennant', 'Ascending Triangle', 'Descending Triangle', 'Symmetrical Triangle', 'Double Bottom', 'Double Top', 'Triple Bottom', 'Triple Top', 'Head and Shoulders', 'Inverse Head and Shoulders', 'Falling Wedge', 'Rising Wedge', 'Cup and Handle', 'Rounding Bottom', 'Rounding Top', 'Rectangle', 'Channel', 'Consolidation'];
  const GLOSSARY = [
    ['ATR', 'Average True Range: the average size of a bar\'s range over 14 bars. Used to size stops and to decide whether a move beyond a level is meaningful (less than 0.1 ATR is ignored).'],
    ['ADX', 'Average Directional Index (0–100). Above 25 suggests a trending market, below 20 a ranging one. +DI and −DI show which side is leading.'],
    ['Bearish / Bullish', 'Bearish = expected to fall; bullish = expected to rise.'],
    ['Beta', 'Sensitivity of a stock\'s daily returns to the index. A beta of 1.2 means the stock tends to move 1.2% for every 1% move of the index.'],
    ['Breakout / Breakdown', 'A close beyond a resistance level (breakout) or below a support level (breakdown) by more than 0.1 ATR.'],
    ['Confirmation candle', 'The candle after a breakout. The breakout counts as confirmed only if this candle also closes beyond the level.'],
    ['EMA / SMA', 'Exponential / simple moving average. The chart draws 20, 50 and 200-day SMAs and a 21-day EMA.'],
    ['F&O', 'Futures and options. F&O stocks trade in fixed lot sizes; the position sizer rounds the quantity down to a lot.'],
    ['Failed retest', 'After a breakout, price returns to the broken level but closes back inside the pattern (more than 0.25 ATR through it). The breakout is treated as failed.'],
    ['Higher high / higher low (HH-HL)', 'Successive swing points moving up: the price-action definition of an uptrend. Lower highs and lower lows (LH-LL) define a downtrend.'],
    ['Invalidation level', 'The price at which a pattern or trade idea is proved wrong. It is the first candidate for the stop-loss.'],
    ['MACD', 'Moving Average Convergence Divergence (12, 26, 9). A positive and rising histogram indicates upward momentum.'],
    ['Max pain', 'The strike at which option buyers lose the most and option writers gain the most at expiry, computed from open interest.'],
    ['OI (open interest)', 'Number of outstanding option or futures contracts. Rising OI with a rising price signals new long positions.'],
    ['PCR', 'Put-call ratio: total put open interest divided by total call open interest.'],
    ['Pivot', 'A swing high or swing low confirmed by three bars on each side.'],
    ['Relative strength (RS)', 'A stock\'s performance compared with an index over the same period.'],
    ['Relative volume', 'The latest bar\'s volume divided by the 20-bar average volume.'],
    ['Retest', 'After a breakout, price returns to the broken level. A held retest (the level acts as support after an upward breakout) confirms the move.'],
    ['R multiple', 'Profit or loss expressed as a multiple of the risk per share (entry minus stop).'],
    ['RSI', 'Relative Strength Index (14). Above 70 is considered overbought and below 30 oversold, although in strong trends it can stay extreme for long periods.'],
    ['Sharpe ratio', 'Return per unit of volatility. Above 1 is generally considered good for a daily strategy and above 2 very good.'],
    ['Supertrend', 'A trend-following line based on ATR; the app uses 10 periods and a multiplier of 3.'],
    ['Supply / demand zone', 'A price area where an impulsive move started: the last opposite candle before the move plus the base. Reactions are expected there.'],
    ['VWAP', 'Volume-weighted average price. Intraday charts use the session VWAP; daily charts use a 20-bar rolling VWAP.'],
    ['Walk-forward', 'Testing a strategy on successive windows: optimise on one segment, trade the next out-of-sample segment, roll forward and stitch the results together.']
  ];

  PAGES.help = {
    render(view) {
      view.appendChild(UI.pageHead('Help', 'How TradeDesk works, how to read its outputs and what it cannot do.', null));
      view.appendChild(UI.subnav([['hp-start', 'Quick start'], ['hp-pages', 'Page guide'], ['hp-signals', 'How signals work'], ['hp-rules', 'Pattern rules'], ['hp-costs', 'Costs & backtests'], ['hp-data', 'Data & limits'], ['hp-refresh', 'Refresh data'], ['hp-glossary', 'Glossary'], ['hp-disc', 'Disclaimer']]));

      const ol = (items) => U.h('ol', { class: 'news' }, items.map((t) => U.h('li', null, t)));
      view.appendChild(UI.section('hp-start', 'Quick start',
        ol([
          'Open the Dashboard. The cards at the top show the main indices and a few widely traded stocks as of the last trading day in the file; the date is shown in the page subtitle and on every data table.',
          'Click any symbol to open its chart. Use the timeframe buttons (15 min, 1 hour, Daily, Weekly) and the indicator toggles above the chart; support and resistance lines, trendlines, zones and detected patterns are drawn automatically and can be switched off.',
          'Open Patterns and click "Run scan" to see which of the 21 classical patterns are forming or have broken out across the selected universe. The same page shows how each pattern behaved historically after 5, 10 and 20 bars.',
          'Open Signals for buy / sell / hold suggestions. Each one lists the reasons for and against, an entry, three targets, a stop-loss, a confidence score and a position size based on the capital and risk percentage entered on the Signals page (they are remembered the next time you open the app). Open a plan to add it to your watchlist, create an alert or save it to the trade journal.',
          'Use the Screener to narrow the universe (trend, indicators, fundamentals, patterns, signals) and save the screens you like. Saved screens are listed on the Research page too.',
          'Enter your holdings on the Portfolio page (or import a CSV) to track P&L, allocation, performance against NIFTY 50, beta and correlation, and to keep a trade journal.',
          'Before trading any strategy, test it on the Backtest page with realistic costs, then check the out-of-sample and walk-forward results. A strategy that only works on the data it was optimised on is not an edge.'
        ]),
        UI.note('Everything is computed in your browser from the data embedded in this file. Nothing is sent anywhere, no account is needed and no order is ever placed.', 'green')));

      view.appendChild(UI.section('hp-pages', 'Page guide', UI.table([{ k: 'p', l: 'Page' }, { k: 'd', l: 'What it does' }], PAGES_GUIDE.map(([p, d]) => ({ p, d })), { compact: true }),
        U.h('p', { class: 'hint' }, 'Navigation: the menu bar at the top scrolls sideways on a phone. Within a page, the row of links under the title jumps to each section.')));

      view.appendChild(UI.section('hp-signals', 'How the buy / sell / hold suggestions work',
        U.h('p', null, 'A signal is never based on one indicator. Six categories are scored separately on the latest closed bar, each between −2 and +2:'),
        UI.table([{ k: 'c', l: 'Category' }, { k: 'w', l: 'What it looks at' }], [
          { c: 'Trend', w: 'Price against the 20 and 200-day averages, the slope of the 20-day average and the Supertrend direction.' },
          { c: 'Momentum', w: 'RSI (overbought counts against a buy), the MACD histogram and its slope, and ADX with the +DI / −DI relationship.' },
          { c: 'Volatility and bands', w: 'Position inside the Bollinger Bands, band squeezes, price against the 20-bar VWAP.' },
          { c: 'Volume', w: 'Relative volume on up and down bars and the five-bar direction of on-balance volume.' },
          { c: 'Price action and patterns', w: 'Higher-high / lower-low structure, confirmed patterns and their breakout status, breakouts and retests, distance to the nearest support and resistance.' },
          { c: 'Higher timeframes', w: 'Weekly trend (close against the 20-week average and its slope) and the hourly trend (close against the 21-hour EMA). Not available when the higher-timeframe data is missing, in which case it is marked N/A rather than counted.' }
        ], { compact: true }),
        U.h('p', null, 'Decision rules: a category counts as bullish with a score of +0.5 or more and bearish at −0.5 or less. The suggestion is BUY when at least three categories are bullish, at least two more than are bearish, and the net score is positive; SELL is the mirror image; otherwise HOLD. You can raise the agreement threshold (3 to 5) on the Signals page to make it stricter.'),
        U.h('p', null, 'Confidence starts at 40 and rises with the net score (up to +36), adds 10 when the higher timeframes agree, 10 when volume confirms and 8 when the active pattern is confirmed, and loses 10 when RSI is already at an extreme against the trade. It is capped between 25 and 95 and labelled High (70+), Medium (55–69) or Low.'),
        U.h('p', null, 'Trade plan: the entry is the last close, or slightly beyond a freshly broken level so that a pullback can be bought. The stop is the tightest of the pattern invalidation level, half an ATR beyond the last swing point, and 2 ATR from the entry. Targets are 1R, 2R and 3R (R = entry minus stop); when the pattern has a larger measured move, the third target uses it. The horizon is short-term by default, becomes positional when the weekly and daily trends agree, and long-term when the company is also profitable (ROE 12% or more) and not expensively valued (P/E below 60).'),
        UI.note('A signal describes the current state of public price data. It is not a forecast, and the app does not know about news, results or orders that may change the picture.', '')));

      view.appendChild(UI.section('hp-rules', 'Pattern recognition and confirmation rules',
        U.h('p', null, 'Patterns are evaluated on closed bars only, so nothing is redrawn later (no repainting). Swing points need three bars on each side before they count, which means a pattern is only recognised once its boundary is already confirmed.'),
        ol([
          'Breakout: a close beyond the pattern boundary by more than 0.1 ATR. A close inside the boundary leaves the pattern in the "forming" state.',
          'Confirmation: the candle after the breakout close must also close beyond the boundary. If it does, the breakout is confirmed; if it closes back inside the pattern by more than 0.25 ATR the breakout has failed.',
          'Volume check: when volume on the breakout bar is at least 1.2 times the 20-bar average, the confirmation note records it. Volume is an extra, not a requirement.',
          'Retest: after a breakout the next 16 bars are watched for a return to the broken level. If price touches the level and closes beyond it again, the retest has held and the level is treated as flipped (resistance becomes support, or the reverse). If price closes back through the level, the retest has failed.',
          'Neutral patterns (symmetrical triangle, rectangle, consolidation) have no direction until the breakout; directional patterns (flags, wedges, triangles with a sloped side, double and triple tops and bottoms) carry their direction from the start.',
          'Invalidation: every pattern publishes the level that cancels it. When price closes beyond that level the pattern disappears from the scan on the next run.'
        ]),
        U.h('p', null, 'Patterns recognised: ' + PATTERN_LIST.join(', ') + '.'),
        U.h('p', { class: 'hint' }, 'The pattern statistics table on the Patterns page measures, for each pattern, how often price was higher (or lower for bearish patterns) after 5, 10 and 20 bars across the universe and the chosen window. Use it to see which patterns have actually worked in this data rather than assuming that all breakouts follow through.')));

      const C = B.COSTS;
      view.appendChild(UI.section('hp-costs', 'Costs and backtest assumptions',
        U.h('p', null, 'Every backtest and pattern statistic uses the shared dated Indian charge schedule (as of ' + (B.CHARGE_RATES ? B.CHARGE_RATES.AS_OF_DATE : '2026-12-21') + '). Older dates automatically use prior statutory schedules; defaults are editable on the Backtest page:'),
        UI.table([{ k: 'c', l: 'Charge' }, { k: 'v', l: 'Current Default (from 1 Apr 2026)' }], [
          { c: 'Brokerage', v: '₹20 per executed order or 0.03% of turnover, whichever is lower (zero for delivery)' },
          { c: 'STT (NSE/BSE Securities)', v: 'Delivery 0.1% both sides · intraday 0.025% sell · futures 0.05% sell · options 0.15% sell premium & 0.15% intrinsic on exercise (Union Budget 2026; prior Oct 2024 rates applied to earlier trade dates)' },
          { c: 'CTT (MCX Non-Agri Commodities)', v: 'Futures 0.01% sell · options 0.05% sell premium (kept separate from STT)' },
          { c: 'Exchange transaction charges', v: 'NSE Eq 0.00297% · NSE Fut 0.00173% · NSE Opt 0.03503% · BSE Opt 0.0325% (0.0355% eff. 1 Jan 2027) · MCX Fut 0.0021% · MCX Opt 0.0418%' },
          { c: 'SEBI charges', v: '0.0001% (₹10 per crore) of turnover' },
          { c: 'Stamp duty (buy side only)', v: 'Delivery 0.015% · intraday 0.003% · futures 0.002% · options 0.003% (Indian Stamp Act 2019)' },
          { c: 'GST', v: '18% on brokerage, exchange charges and SEBI charges' },
          { c: 'Slippage', v: '0.05% on every fill (entries and exits)' }
        ], { compact: true }),
        U.h('p', null, 'How a backtest runs: a signal on bar i is acted on at the open of bar i+1, so no trade uses information that was not available when the bar closed. Stops and targets are checked inside each bar, with a stop filled at the stop price or the open if the bar gapped through it. Position size is the available cash divided by the entry price (or a fixed quantity if you choose one). Short trades are off unless you enable them. The equity curve is marked to market on every bar.'),
        U.h('p', null, 'Walk-forward tests split the history into folds, optimise on the first part of each fold and trade the second part out of sample, then compound the out-of-sample results into one curve. Judge a strategy by the out-of-sample result and the walk-forward efficiency (out-of-sample return divided by in-sample return), not by the best optimised parameters.')));

      view.appendChild(UI.section('hp-data', 'Data sources and limitations',
        UI.table([{ k: 't', l: 'Topic' }, { k: 'd', l: 'What you get' }], [
          { t: 'Prices', d: 'Daily, weekly, 15-minute and hourly bars for the NIFTY 500 universe, F&O stocks, Indian and global indices, currencies and commodities from Yahoo Finance. End-of-day and delayed; the last trading day in the file is shown as "as of" on every page. Intraday history covers about one month.' },
          { t: 'Fundamentals', d: 'Up to four annual and five quarterly statements per company from Yahoo Finance. Quarterly history is limited to the five most recent quarters, so year-on-year growth for the latest quarter is shown when the matching quarter exists and quarter-on-quarter otherwise (labelled).' },
          { t: 'News', d: 'Headlines and links from CNBC and The Economic Times RSS feeds, as of the build date. Clicking a headline opens the publisher\'s site.' },
          { t: 'Rates and macro', d: 'RBI and Federal Reserve policy rates and meeting dates, the US Treasury par yield curve, ECB reference rates and World Bank indicators for India, each with its source and date on the Data page.' },
          { t: 'Option chain', d: 'The built-in chain is modelled from historical volatility (Black-Scholes prices and Greeks) and labelled "modelled". Real open interest, IV and the put-call ratio need a chain CSV imported on the Data or Derivatives page.' },
          { t: 'Not available automatically', d: 'Live quotes and market depth, FII/DII flows, bulk and block deals, corporate announcements and India\'s 10-year G-sec yield are published by NSE and BSE, which block automated downloads from a browser tool. Flows and deals can be imported as CSV; the others are not included.' },
          { t: 'No broker connection', d: 'TradeDesk does not link to a broker, does not place orders and does not provide alerts by email or push notification. Alerts are checked against the latest data when the app is open.' }
        ], { compact: true }),
        UI.note('Labels used in the app: "EOD delayed" = end-of-day data from a delayed feed, not a live quote; "modelled" = computed by TradeDesk from public inputs; "imported" = a file you supplied yourself.', 'blue')));

      view.appendChild(UI.section('hp-refresh', 'Refreshing the data',
        U.h('p', null, 'The prices and news in this file are a snapshot taken on the build date shown on the Data page. To update them, run the refresh script that comes with the download on a computer with Python 3 and an internet connection:'),
        U.h('p', { class: 'note blue' }, 'python3 refresh_tradedesk.py'),
        U.h('p', null, 'The script downloads the latest prices, fundamentals and news from the same public sources, rebuilds TradeDesk.html in the same folder and prints the new as-of date. Your watchlist, portfolio, journal and alerts are stored separately in the browser and are not affected. The full instructions are in the README file.')));

      view.appendChild(UI.section('hp-glossary', 'Glossary', U.h('dl', { class: 'glossary' }, GLOSSARY.map(([t, d]) => [U.h('dt', null, t), U.h('dd', null, d)]))));

      view.appendChild(UI.section('hp-disc', 'Disclaimer',
        U.h('p', null, 'TradeDesk is an analysis and education tool. It applies published technical rules to public end-of-day data and shows the results; it does not know your financial situation and it does not recommend any particular trade. Buy, sell and hold labels are the output of those rules on the day the data was captured.'),
        U.h('p', null, 'Trading securities involves risk of loss. Pattern recognition, signals and backtests describe what has happened or what the rules say now; they do not guarantee any future result. Backtested returns are hypothetical, depend on the assumptions described above and ignore taxes. Data may be delayed, incomplete or wrong; verify prices and company information with the exchange or your broker before acting.'),
        U.h('p', null, 'Nothing in this app is investment advice. Consider consulting a qualified investment adviser before making investment decisions.')));
    }
  };
})();

// ===== 99-live-news-calendar.js =====
// Rate-limit-aware, zero-token live RSS News & Economic Calendar UI module.
(function () {
  'use strict';
  const TD = (window.TD = window.TD || {});
  const U = TD.util, D = TD.data, UI = TD.ui;

  let cachedNews = null;
  let cachedNewsAt = 0;
  let cachedCal = null;
  let cachedCalAt = 0;

  function relAgo(iso) {
    if (!iso) return '';
    const ms = Date.now() - Date.parse(iso);
    if (!isFinite(ms) || ms < 0) return 'just now';
    const sec = Math.round(ms / 1000);
    if (sec < 60) return sec + 's ago';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + 'm ago';
    const hr = Math.floor(min / 60);
    if (hr < 24) return hr + 'h ago';
    return Math.floor(hr / 24) + 'd ago';
  }

  function safeUrl(u) {
    const s = String(u || '').trim();
    return /^https?:\/\//i.test(s) ? s : '#';
  }

  function sentimentBadge(s) {
    if (s === 'bull') return U.h('span', { class: 'badge buy', title: 'Keyword-based headline sentiment heuristic', style: { fontSize: '0.62rem', padding: '1px 6px' } }, 'Bullish (keyword-based)');
    if (s === 'bear') return U.h('span', { class: 'badge sell', title: 'Keyword-based headline sentiment heuristic', style: { fontSize: '0.62rem', padding: '1px 6px' } }, 'Bearish (keyword-based)');
    return null;
  }

  function tagBadge(tag) {
    const cls = tag === 'Policy' ? 'amber' : tag === 'Commodity' ? 'forming' : tag === 'Earnings' ? 'buy' : 'neutral';
    return U.h('span', { class: 'badge ' + cls, style: { fontSize: '0.62rem', padding: '1px 6px' } }, tag || 'Market');
  }

  async function fetchNews(force) {
    if (!force && cachedNews && Date.now() - cachedNewsAt < 5 * 60_000) return cachedNews;
    try {
      const resp = await fetch('/api/news' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!resp.ok) throw new Error('news');
      const data = await resp.json();
      if (data && Array.isArray(data.items) && data.items.length > 0) {
        cachedNews = data;
        cachedNewsAt = Date.now();
        return data;
      }
    } catch (_) {}
    return cachedNews;
  }

  async function fetchCal(force) {
    if (!force && cachedCal && Date.now() - cachedCalAt < 15 * 60_000) return cachedCal;
    try {
      const resp = await fetch('/api/calendar' + (force ? '?force=1' : ''), { cache: 'no-store' });
      if (!resp.ok) throw new Error('cal');
      const data = await resp.json();
      if (data && Array.isArray(data.events) && data.events.length > 0) {
        cachedCal = data;
        cachedCalAt = Date.now();
        return data;
      }
    } catch (_) {}
    return cachedCal;
  }

  function renderFallbackNews(box, limit) {
    const items = (D.S && D.S.news ? D.S.news : []).slice(0, limit || 10);
    U.clear(box).append(
      U.h('div', { class: 'news-meta-bar' },
        U.h('span', null, 'Snapshot headlines (fetching live RSS…)'),
      ),
      U.h('ul', { class: 'news news-live-list' },
        items.map((n, idx) => U.h('li', { class: 'news-item-live', style: { animationDelay: (idx * 25) + 'ms' } },
          U.h('a', { href: safeUrl(n.u), target: '_blank', rel: 'noopener noreferrer' }, n.t),
          U.h('div', { class: 'hint' }, (n.src || '') + ' · ' + String(n.d || '').replace(':00 GMT', '').replace(' GMT', ' UTC'))
        ))
      )
    );
  }

  function renderLiveNews(box, data, limit, activeFilter, onFilter, onRefresh, refreshing) {
    const items = (data.items || []).filter((n) => activeFilter === 'ALL' || n.tag === activeFilter).slice(0, limit || 12);
    const cd = Number(data.cooldownRemainingSec || 0);
    const refreshBtn = U.h('button', {
      class: 'btn sm',
      disabled: refreshing || cd > 0,
      title: cd > 0 ? ('Cooldown active (' + cd + 's) to respect RSS rate limits') : 'Fetch latest headlines now',
      onclick: onRefresh
    }, refreshing ? 'Syncing…' : (cd > 0 ? '↻ ' + cd + 's' : '↻ Refresh'));

    const filters = ['ALL', 'Market', 'Policy', 'Earnings', 'Macro', 'Commodity'];
    const filterBar = U.h('div', { class: 'row', style: { gap: '4px', marginBottom: '6px' } },
      filters.map((f) => U.h('button', {
        class: 'btn sm' + (activeFilter === f ? ' primary' : ''),
        style: { minHeight: '24px', padding: '1px 7px', fontSize: '0.68rem' },
        onclick: () => onFilter(f)
      }, f))
    );

    U.clear(box).append(
      U.h('div', { class: 'news-meta-bar' },
        U.h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
          U.h('span', { class: 'td-pulse-dot', style: { width: '7px', height: '7px', borderRadius: '999px', background: '#10b981', display: 'inline-block' } }),
          U.h('span', null, (data.sourceLabel || 'Live RSS') + ' · sentiment: keyword-based · updated ' + relAgo(data.updatedAt) + ' · auto 15m')
        ),
        refreshBtn
      ),
      limit > 10 ? filterBar : null,
      U.h('ul', { class: 'news news-live-list' },
        items.length ? items.map((n, idx) => U.h('li', { class: 'news-item-live', style: { animationDelay: Math.min(idx * 25, 220) + 'ms' } },
          U.h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '8px' } },
            U.h('a', { href: safeUrl(n.url), target: '_blank', rel: 'noopener noreferrer', style: { fontWeight: '600', lineHeight: '1.35' } }, n.title),
            U.h('div', { style: { display: 'inline-flex', gap: '4px', flexShrink: '0', flexWrap: 'nowrap' } },
              sentimentBadge(n.sentiment),
              tagBadge(n.tag)
            )
          ),
          U.h('div', { class: 'hint', style: { marginTop: '3px' } }, n.source + ' · ' + relAgo(n.publishedAt) + (n.displayTime ? ' (' + n.displayTime + ')' : ''))
        )) : U.h('div', { class: 'empty' }, 'No headlines match "' + activeFilter + '".')
      )
    );
  }

  function renderCalendar(box, data, compact, onRefresh, refreshing) {
    const events = data.events || [];
    const upcoming = events.filter((e) => e.status === 'today' || e.status === 'upcoming');
    const past = events.filter((e) => e.status === 'past').slice(-4).reverse();
    const policyUpdates = data.policyUpdates || [];
    const cd = Number(data.cooldownRemainingSec || 0);

    const refreshBtn = U.h('button', {
      class: 'btn sm',
      disabled: refreshing || cd > 0,
      title: 'Sync official FOMC/RBI releases (5m cooldown)',
      onclick: onRefresh
    }, refreshing ? 'Syncing…' : (cd > 0 ? '↻ ' + cd + 's' : '↻ Refresh'));

    const statusBadge = (st) => st === 'today'
      ? U.h('span', { class: 'badge buy' }, 'Today')
      : st === 'upcoming'
        ? U.h('span', { class: 'badge forming' }, 'Upcoming')
        : U.h('span', { class: 'badge neutral' }, 'Past');

    const metaBar = U.h('div', { class: 'news-meta-bar' },
      U.h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
        U.h('span', { class: 'td-pulse-dot', style: { width: '7px', height: '7px', borderRadius: '999px', background: '#38bdf8', display: 'inline-block' } }),
        U.h('span', null, (data.sourceLabel || 'Official Calendar') + ' · updated ' + relAgo(data.updatedAt) + ' · auto 1h')
      ),
      refreshBtn
    );
    const staleBar = data.staleWarning
      ? U.h('div', { class: 'callout warn', style: { margin: '6px 0', fontSize: '0.78rem' } }, data.staleWarning)
      : null;

    if (compact) {
      const evLi = (e, idx) => U.h('li', { class: 'news-item-live', style: { animationDelay: (idx * 25) + 'ms' } },
        U.h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
          U.h('span', null,
            U.h('b', { class: 'val' }, e.endDate && e.endDate !== e.date ? e.date + ' → ' + e.endDate : e.date),
            ' — ', e.title
          ),
          U.h('span', { style: { display: 'inline-flex', gap: '4px', alignItems: 'center', whiteSpace: 'nowrap' } },
            U.h('span', { class: 'badge ' + (e.region === 'INDIA' ? 'amber' : 'neutral'), style: { fontSize: '0.62rem' } }, e.region),
            statusBadge(e.status)
          )
        ),
        U.h('div', { class: 'hint', style: { marginTop: '2px' } },
          e.kind + ' · ', U.h('a', { href: safeUrl(e.url), target: '_blank', rel: 'noopener noreferrer' }, e.source)
        )
      );
      U.clear(box).append(
        metaBar,
        staleBar,
        U.h('h4', { style: { margin: '4px 0' } }, 'Upcoming'),
        U.h('ul', { class: 'agenda news-live-list' }, upcoming.slice(0, 6).map(evLi)),
        policyUpdates.length ? U.h('h4', { style: { margin: '10px 0 4px' } }, 'Latest RBI / Fed releases') : null,
        policyUpdates.length ? U.h('ul', { class: 'news news-live-list' }, policyUpdates.slice(0, 3).map((p) =>
          U.h('li', { class: 'news-item-live' },
            U.h('a', { href: safeUrl(p.url), target: '_blank', rel: 'noopener noreferrer' }, p.title),
            U.h('div', { class: 'hint' }, p.source + ' · ' + relAgo(p.publishedAt))
          )
        )) : null,
        U.h('h4', { style: { margin: '10px 0 4px' } }, 'Recent'),
        U.h('ul', { class: 'agenda news-live-list' }, past.slice(0, 3).map(evLi))
      );
    } else {
      U.clear(box).append(
        metaBar,
        staleBar,
        UI.table([
          { k: 'd', l: 'Date', render: (e) => U.h('span', { class: 'val' }, e.endDate && e.endDate !== e.date ? e.date + ' → ' + e.endDate : e.date) },
          { k: 'r', l: 'Region', render: (e) => U.h('span', { class: 'badge ' + (e.region === 'INDIA' ? 'amber' : 'neutral') }, e.region) },
          { k: 'k', l: 'Type', render: (e) => e.kind },
          { k: 't', l: 'Event', render: (e) => U.h('b', null, e.title) },
          { k: 'src', l: 'Source', render: (e) => U.h('a', { href: safeUrl(e.url), target: '_blank', rel: 'noopener noreferrer' }, e.source) },
          { k: 'st', l: 'Status', render: (e) => statusBadge(e.status) }
        ], upcoming.concat(past), { compact: true }),
        policyUpdates.length ? U.h('h4', { style: { marginTop: '14px', marginBottom: '6px' } }, 'Live RBI & Federal Reserve press releases') : null,
        policyUpdates.length ? U.h('ul', { class: 'news news-live-list' }, policyUpdates.slice(0, 6).map((p) =>
          U.h('li', { class: 'news-item-live' },
            U.h('a', { href: safeUrl(p.url), target: '_blank', rel: 'noopener noreferrer', style: { fontWeight: '600' } }, p.title),
            U.h('div', { class: 'hint' }, p.source + ' · ' + relAgo(p.publishedAt) + (p.displayTime ? ' (' + p.displayTime + ')' : ''))
          )
        )) : null
      );
    }
  }

  TD.liveNewsUI = {
    mountNews(box, opts) {
      const limit = (opts && opts.limit) || 12;
      let activeFilter = 'ALL';
      let currentData = cachedNews;
      if (currentData) renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, false);
      else renderFallbackNews(box, limit);

      function setFilter(f) {
        activeFilter = f;
        if (currentData) renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, false);
      }
      async function doRefresh() {
        if (currentData) renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, true);
        const fresh = await fetchNews(true);
        if (fresh && box.isConnected) {
          currentData = fresh;
          renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, false);
        }
      }
      fetchNews(false).then((data) => {
        if (data && box.isConnected) {
          currentData = data;
          renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, false);
        }
      });
      const onExtSync = () => {
        if (!box.isConnected) { window.removeEventListener('td-news-updated', onExtSync); return; }
        fetchNews(false).then((data) => {
          if (data && box.isConnected) {
            currentData = data;
            renderLiveNews(box, currentData, limit, activeFilter, setFilter, doRefresh, false);
          }
        });
      };
      window.addEventListener('td-news-updated', onExtSync);
    },

    mountCalendar(box, opts) {
      const compact = !(opts && opts.compact === false);
      let currentData = cachedCal;
      if (currentData) renderCalendar(box, currentData, compact, doRefresh, false);
      else U.clear(box).append(U.h('div', { class: 'hint' }, 'Loading live economic & central-bank calendar…'));

      async function doRefresh() {
        if (currentData) renderCalendar(box, currentData, compact, doRefresh, true);
        const fresh = await fetchCal(true);
        if (fresh && box.isConnected) {
          currentData = fresh;
          renderCalendar(box, currentData, compact, doRefresh, false);
        }
      }
      fetchCal(false).then((data) => {
        if (data && box.isConnected) {
          currentData = data;
          renderCalendar(box, currentData, compact, doRefresh, false);
        }
      });
    }
  };
})();