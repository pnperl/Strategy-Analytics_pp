#!/usr/bin/env node
/**
 * Daily official exchange rules updater (used by both the in-app background sync
 * and GitHub Actions).
 *
 * Strict compliance policy:
 * - Honest identifying User-Agent only — NEVER spoofs browser headers, cookies,
 *   proxies, or headless browsers to bypass WAF/bot protection.
 * - Tries direct NSE/BSE/MCX endpoints first. If an exchange blocks automated
 *   HTTP access (401/403/429 or WAF HTML), falls back automatically to verified
 *   unauthenticated public/official feeds (NSE Archives CDN CSVs + Upstox public
 *   market holidays JSON & daily BOD instrument masters) and records the exact
 *   source URLs and attribution honestly.
 * - If all automated sources fail for an exchange, records status: 'blocked' /
 *   'failed' honestly with CSV upload fallback hints.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

export const USER_AGENT = 'TradeDesk-MarketRules-Updater/1.0 (+paper-trading-reference)';

export const OFFICIAL_SOURCES = {
  NSE: {
    exchange: 'NSE',
    url: 'https://www.nseindia.com/api/holiday-master?type=trading',
    csvFallbackHint: 'Download trading holiday/contract/corporate-action/F&O ban CSV from nseindia.com and upload in Market Rules.',
  },
  BSE: {
    exchange: 'BSE',
    url: 'https://api.bseindia.com/BseIndiaAPI/api/ListofHolidays/w',
    csvFallbackHint: 'Download official notices/holiday/contract CSV from bseindia.com and upload in Market Rules.',
  },
  MCX: {
    exchange: 'MCX',
    url: 'https://www.mcxindia.com/market-operations/trading-survelliance/trading-holidays',
    csvFallbackHint: 'Download MCX trading holidays/contracts CSV from mcxindia.com and upload in Market Rules.',
  },
};

export const PUBLIC_FALLBACK_SOURCES = {
  UPSTOX_HOLIDAYS: 'https://api.upstox.com/v2/market/holidays',
  NSE_ARCHIVES_BAN: 'https://nsearchives.nseindia.com/content/fo/fo_secban.csv',
  NSE_ARCHIVES_LOTS: 'https://nsearchives.nseindia.com/content/fo/fo_mktlots.csv',
  UPSTOX_BSE_MASTER: 'https://assets.upstox.com/market-quote/instruments/exchange/BSE.json.gz',
  UPSTOX_MCX_MASTER: 'https://assets.upstox.com/market-quote/instruments/exchange/MCX.json.gz',
};

const TRACKED_NSE_INDICES = new Set(['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'NIFTYNXT50']);
const TRACKED_BSE_INDICES = new Set(['SENSEX', 'BANKEX']);
const TRACKED_MCX_SYMBOLS = new Set([
  'CRUDEOIL',
  'CRUDEOILM',
  'NATURALGAS',
  'NATGASMINI',
  'GOLD',
  'GOLDM',
  'SILVER',
  'SILVERM',
  'COPPER',
  'ZINC',
]);

const MONTHS = {
  JAN: '01',
  FEB: '02',
  MAR: '03',
  APR: '04',
  MAY: '05',
  JUN: '06',
  JUL: '07',
  AUG: '08',
  SEP: '09',
  OCT: '10',
  NOV: '11',
  DEC: '12',
};

function getIstDateIso(nowIso) {
  const ms = nowIso ? Date.parse(nowIso) : Date.now();
  return new Date(ms + 19_800_000).toISOString().slice(0, 10);
}

function getIstHourMinute(epochMs) {
  const d = new Date(epochMs + 19_800_000);
  return { hour: d.getUTCHours(), minute: d.getUTCMinutes() };
}

function isBotBlockResponse(httpStatus, contentType, bodyText) {
  if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) return true;
  if (httpStatus >= 200 && httpStatus < 300) {
    const sample = String(bodyText || '').slice(0, 2000).toLowerCase();
    if (
      sample.includes('access denied') ||
      sample.includes('captcha') ||
      sample.includes('cloudflare') ||
      sample.includes('akamai') ||
      sample.includes('incapsula') ||
      sample.includes('just a moment...')
    ) {
      return true;
    }
    if (contentType && contentType.includes('text/html') && sample.includes('bot')) {
      return true;
    }
  }
  return false;
}

function normalizeDateCandidate(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s);
  if (dmy) {
    const mon = MONTHS[dmy[2].toUpperCase()];
    if (mon) return `${dmy[3]}-${mon}-${dmy[1].padStart(2, '0')}`;
  }
  const parsed = Date.parse(s);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function extractHolidaysFromPayload(exchange, bodyText) {
  try {
    const json = JSON.parse(bodyText);
    const out = [];
    if (exchange === 'NSE' && Array.isArray(json?.FO || json?.CM)) {
      const list = Array.isArray(json.FO) ? json.FO : json.CM;
      for (const item of list) {
        const date = normalizeDateCandidate(item?.tradingDate);
        const name = String(item?.description || '').trim();
        if (date && name) out.push({ date, name, exchange: 'NSE' });
      }
      return out;
    }
    if (exchange === 'BSE' && Array.isArray(json?.Table)) {
      for (const item of json.Table) {
        const date = normalizeDateCandidate(item?.dtDate || item?.HolidayDate);
        const name = String(item?.strHolidayName || item?.HolidayName || '').trim();
        if (date && name) out.push({ date, name, exchange: 'BSE' });
      }
      return out;
    }
  } catch {
    // Non-JSON response
  }
  return [];
}

/**
 * Parses Upstox public v2 market holidays JSON into normalized NSE/BSE & MCX holiday rows.
 * Preserves exact MCX morning/evening session status from open_exchanges timestamps.
 */
export function parseUpstoxHolidaysPayload(bodyText) {
  const exchangeHolidays = [];
  const mcxHolidays = [];
  let json;
  try {
    json = JSON.parse(bodyText);
  } catch {
    return { ok: false, exchangeHolidays, mcxHolidays };
  }
  const rows = Array.isArray(json?.data) ? json.data : null;
  if (!rows) return { ok: false, exchangeHolidays, mcxHolidays };

  for (const item of rows) {
    const date = normalizeDateCandidate(item?.date);
    const name = String(item?.description || '').trim();
    const holidayType = String(item?.holiday_type || '').toUpperCase();
    if (!date || !name || holidayType !== 'TRADING_HOLIDAY') continue;

    const closed = new Set(
      (Array.isArray(item?.closed_exchanges) ? item.closed_exchanges : []).map((x) =>
        String(x || '').toUpperCase()
      )
    );
    const openList = Array.isArray(item?.open_exchanges) ? item.open_exchanges : [];

    const nseClosed = closed.has('NSE') || closed.has('NFO');
    const bseClosed = closed.has('BSE') || closed.has('BFO');
    if (nseClosed && bseClosed) {
      exchangeHolidays.push({
        date,
        name,
        exchange: 'ALL',
        source: 'Upstox public market holidays API',
        sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
        verified: true,
      });
    } else if (nseClosed) {
      exchangeHolidays.push({
        date,
        name,
        exchange: 'NSE',
        source: 'Upstox public market holidays API',
        sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
        verified: true,
      });
    } else if (bseClosed) {
      exchangeHolidays.push({
        date,
        name,
        exchange: 'BSE',
        source: 'Upstox public market holidays API',
        sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
        verified: true,
      });
    }

    const mcxOpen = openList.find((o) => String(o?.exchange || '').toUpperCase() === 'MCX');
    if (closed.has('MCX') && !mcxOpen) {
      mcxHolidays.push({
        date,
        name,
        morningClosed: true,
        eveningClosed: true,
        source: 'Upstox public market holidays API',
        sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
        verified: true,
      });
    } else if (mcxOpen && Number.isFinite(Number(mcxOpen.start_time)) && Number.isFinite(Number(mcxOpen.end_time))) {
      const start = getIstHourMinute(Number(mcxOpen.start_time));
      const end = getIstHourMinute(Number(mcxOpen.end_time));
      const morningClosed = start.hour >= 12;
      const eveningClosed = end.hour < 18 || (end.hour === 18 && end.minute === 0);
      if (morningClosed || eveningClosed) {
        mcxHolidays.push({
          date,
          name,
          morningClosed,
          eveningClosed,
          source: 'Upstox public market holidays API',
          sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
          verified: true,
        });
      }
    }
  }

  return { ok: true, exchangeHolidays, mcxHolidays };
}

/**
 * Parses official NSE Archives daily F&O ban list CSV (fo_secban.csv).
 */
export function parseNseBanCsv(csvText) {
  const lines = String(csvText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return null;
  const headerMatch = /Trade\s+Date\s+([0-9]{1,2}-[A-Za-z]{3}-[0-9]{4})/i.exec(lines[0]);
  const date = headerMatch ? normalizeDateCandidate(headerMatch[1]) : null;
  if (!date) return null;

  const symbols = [];
  for (let i = 1; i < lines.length; i++) {
    const parts = lines[i].split(',');
    const sym = String(parts[parts.length - 1] || '')
      .trim()
      .toUpperCase();
    if (sym && /^[A-Z0-9&-]{2,24}$/.test(sym)) {
      symbols.push(sym);
    }
  }
  return {
    date,
    symbols: Array.from(new Set(symbols)),
    announcedOn: date,
    sourceUrl: PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_BAN,
    verified: true,
    unverifiedReason: null,
  };
}

/**
 * Parses official NSE Archives F&O market lot sizes CSV (fo_mktlots.csv) for tracked indices.
 */
export function parseNseMarketLotsCsv(csvText) {
  const lines = String(csvText || '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map((h) => h.trim().toUpperCase());
  const out = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(',').map((c) => c.trim());
    const sym = String(cols[1] || '').toUpperCase();
    if (!TRACKED_NSE_INDICES.has(sym)) continue;
    const months = [];
    for (let c = 2; c < Math.min(headers.length, cols.length); c++) {
      const lot = Number(cols[c]);
      if (Number.isFinite(lot) && lot > 0 && /^[A-Z]{3}-\d{2}$/.test(headers[c])) {
        months.push({ month: headers[c], lotSize: lot });
      }
    }
    if (months.length > 0) {
      out.push({ instrument: sym, months, sourceUrl: PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_LOTS });
    }
  }
  return out;
}

/**
 * Extracts active FUT contract expiries (and exact lot sizes for BSE index futures only,
 * because MCX master lot_size uses contract units that differ from TradeDesk display units).
 */
export function parseUpstoxInstrumentsJson(rows, exchange, sourceUrl) {
  if (!Array.isArray(rows)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rows) {
    if (!item || typeof item !== 'object') continue;
    if (item.instrument_type !== 'FUT') continue;
    const expiryMs = Number(item.expiry);
    if (!Number.isFinite(expiryMs) || expiryMs <= 0) continue;
    const expiryIso = new Date(expiryMs + 19_800_000).toISOString().slice(0, 10);

    if (exchange === 'BSE' && item.segment === 'BSE_FO') {
      const name = String(item.name || item.asset_symbol || '').trim().toUpperCase();
      if (!TRACKED_BSE_INDICES.has(name)) continue;
      const key = `${name}|${expiryIso}|MONTHLY`;
      if (seen.has(key)) continue;
      seen.add(key);
      const lotSize = Number(item.lot_size);
      out.push({
        instrument: name,
        exchange: 'BSE',
        expiry: expiryIso,
        contractType: 'MONTHLY',
        ...(Number.isFinite(lotSize) && lotSize > 0 ? { lotSize } : {}),
        effectiveFrom: expiryIso,
        source: 'contract_file',
        sourceUrl,
        verified: true,
        unverifiedReason: null,
      });
    } else if (exchange === 'MCX' && item.segment === 'MCX_FO') {
      const rawSym = String(item.asset_symbol || item.name || '').trim().toUpperCase();
      if (!TRACKED_MCX_SYMBOLS.has(rawSym)) continue;
      const instrument = `MCX_${rawSym}`;
      const key = `${instrument}|${expiryIso}|MONTHLY`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        instrument,
        exchange: 'MCX',
        expiry: expiryIso,
        contractType: 'MONTHLY',
        effectiveFrom: expiryIso,
        source: 'contract_file',
        sourceUrl,
        verified: true,
        unverifiedReason: null,
      });
    }
  }
  out.sort((a, b) => a.expiry.localeCompare(b.expiry) || a.instrument.localeCompare(b.instrument));
  return out;
}

async function fetchWithTimeout(url, fetchImpl, timeoutMs = 15_000, asBinary = false) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        Accept: asBinary ? 'application/gzip, application/octet-stream, */*' : 'application/json, text/csv, text/plain, */*',
      },
    });
    const contentType = resp.headers?.get?.('content-type') || '';
    if (asBinary) {
      if (!resp.ok) {
        return { ok: false, status: resp.status, contentType, buffer: null };
      }
      const ab = await resp.arrayBuffer();
      return { ok: true, status: resp.status, contentType, buffer: Buffer.from(ab) };
    }
    const bodyText = await resp.text();
    return { ok: resp.ok, status: resp.status, contentType, bodyText };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchOfficialSource(source, fetchImpl, timeoutMs = 15_000) {
  try {
    const resp = await fetchWithTimeout(source.url, fetchImpl, timeoutMs, false);
    if (isBotBlockResponse(resp.status, resp.contentType, resp.bodyText)) {
      return {
        exchange: source.exchange,
        ok: false,
        status: 'blocked',
        httpStatus: resp.status,
        url: source.url,
        message: `${source.exchange} blocked automated access (HTTP ${resp.status}). No workaround attempted — use the Market Rules CSV upload screen.`,
        csvFallbackHint: source.csvFallbackHint,
        holidays: [],
      };
    }
    if (!resp.ok) {
      return {
        exchange: source.exchange,
        ok: false,
        status: 'failed',
        httpStatus: resp.status,
        url: source.url,
        message: `${source.exchange} returned HTTP ${resp.status}.`,
        csvFallbackHint: source.csvFallbackHint,
        holidays: [],
      };
    }
    return {
      exchange: source.exchange,
      ok: true,
      status: 'ok',
      httpStatus: resp.status,
      url: source.url,
      contentType: resp.contentType,
      bodyText: resp.bodyText,
      message: `Fetched ${source.exchange} official feed (HTTP ${resp.status}).`,
      csvFallbackHint: source.csvFallbackHint,
      holidays: extractHolidaysFromPayload(source.exchange, resp.bodyText),
    };
  } catch (err) {
    return {
      exchange: source.exchange,
      ok: false,
      status: 'failed',
      httpStatus: null,
      url: source.url,
      message: `${source.exchange} fetch failed: ${err instanceof Error ? err.message : String(err)}`,
      csvFallbackHint: source.csvFallbackHint,
      holidays: [],
    };
  }
}

async function fetchUpstoxGzipMaster(url, exchange, fetchImpl, timeoutMs) {
  const resp = await fetchWithTimeout(url, fetchImpl, timeoutMs, true);
  if (!resp.ok || !resp.buffer || resp.buffer.length === 0) {
    return { ok: false, status: resp.status, contracts: [] };
  }
  const unzipped = zlib.gunzipSync(resp.buffer).toString('utf8');
  const parsed = JSON.parse(unzipped);
  return {
    ok: true,
    status: resp.status,
    contracts: parseUpstoxInstrumentsJson(parsed, exchange, url),
  };
}

/**
 * Pure sync runner so unit tests can mock fetchImpl and verify both direct 403 blocking
 * (usePublicFallbacks: false) and automated public fallback sync (default: true).
 */
export async function runDailyRulesSync({
  fetchImpl = globalThis.fetch,
  previousStatus = null,
  existingRules = { exchangeHolidays: [], mcxHolidays: [], contractCalendar: [], foBanList: [] },
  nowIso = new Date().toISOString(),
  timeoutMs = 15_000,
  usePublicFallbacks = true,
} = {}) {
  const runDateIst = getIstDateIso(nowIso);
  const directResults = await Promise.all([
    fetchOfficialSource(OFFICIAL_SOURCES.NSE, fetchImpl, timeoutMs),
    fetchOfficialSource(OFFICIAL_SOURCES.BSE, fetchImpl, timeoutMs),
    fetchOfficialSource(OFFICIAL_SOURCES.MCX, fetchImpl, timeoutMs),
  ]);

  const byExchange = Object.fromEntries(directResults.map((r) => [r.exchange, r]));
  const parsedData = {
    exchangeHolidays: [],
    mcxHolidays: [],
    foBan: null,
    lotSnapshots: [],
    contracts: [],
  };
  const diffs = [];
  const existingExHolKeys = new Set(
    (existingRules.exchangeHolidays || []).map((h) => `${h.date}|${String(h.exchange || 'ALL').toUpperCase()}`)
  );
  const existingMcxHolKeys = new Set((existingRules.mcxHolidays || []).map((h) => h.date));

  for (const res of directResults) {
    for (const h of res.holidays || []) {
      const k = `${h.date}|${h.exchange}`;
      if (!existingExHolKeys.has(k)) {
        existingExHolKeys.add(k);
        parsedData.exchangeHolidays.push({
          ...h,
          source: `${res.exchange} official holiday API`,
          sourceUrl: res.url,
          verified: true,
        });
        diffs.push({
          kind: 'holiday_added',
          exchange: h.exchange,
          oldValue: '(absent)',
          newValue: `${h.date} — ${h.name}`,
          sourceUrl: res.url,
        });
      }
    }
  }

  const anyDirectBlocked = directResults.some((r) => !r.ok);
  const sources = {};

  let upstoxHolResult = null;
  if (usePublicFallbacks && anyDirectBlocked) {
    try {
      const resp = await fetchWithTimeout(PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS, fetchImpl, timeoutMs, false);
      if (resp.ok) {
        const parsed = parseUpstoxHolidaysPayload(resp.bodyText);
        if (parsed.ok) {
          upstoxHolResult = { ok: true, httpStatus: resp.status, ...parsed };
          for (const h of parsed.exchangeHolidays) {
            const k = `${h.date}|${h.exchange}`;
            const coveredByAll = existingExHolKeys.has(`${h.date}|ALL`);
            if (!existingExHolKeys.has(k) && !coveredByAll) {
              existingExHolKeys.add(k);
              parsedData.exchangeHolidays.push(h);
              diffs.push({
                kind: 'holiday_added',
                exchange: h.exchange,
                oldValue: '(absent)',
                newValue: `${h.date} — ${h.name}`,
                sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
              });
            }
          }
          for (const mh of parsed.mcxHolidays) {
            if (!existingMcxHolKeys.has(mh.date)) {
              existingMcxHolKeys.add(mh.date);
              parsedData.mcxHolidays.push(mh);
              diffs.push({
                kind: 'mcx_holiday_added',
                exchange: 'MCX',
                oldValue: '(absent)',
                newValue: `${mh.date} — ${mh.name} (am:${mh.morningClosed ? 'closed' : 'open'}, pm:${mh.eveningClosed ? 'closed' : 'open'})`,
                sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
              });
            }
          }
        }
      }
    } catch {
      upstoxHolResult = null;
    }

    // Parallel secondary feeds per blocked exchange
    const [nseBanRes, nseLotsRes, bseMasterRes, mcxMasterRes] = await Promise.all([
      !byExchange.NSE.ok
        ? fetchWithTimeout(PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_BAN, fetchImpl, timeoutMs, false)
            .then((r) => (r.ok ? { ok: true, status: r.status, parsed: parseNseBanCsv(r.bodyText) } : { ok: false, status: r.status, parsed: null }))
            .catch(() => ({ ok: false, status: null, parsed: null }))
        : Promise.resolve(null),
      !byExchange.NSE.ok
        ? fetchWithTimeout(PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_LOTS, fetchImpl, timeoutMs, false)
            .then((r) => (r.ok ? { ok: true, status: r.status, lots: parseNseMarketLotsCsv(r.bodyText) } : { ok: false, status: r.status, lots: [] }))
            .catch(() => ({ ok: false, status: null, lots: [] }))
        : Promise.resolve(null),
      !byExchange.BSE.ok
        ? fetchUpstoxGzipMaster(PUBLIC_FALLBACK_SOURCES.UPSTOX_BSE_MASTER, 'BSE', fetchImpl, timeoutMs).catch(() => ({
            ok: false,
            status: null,
            contracts: [],
          }))
        : Promise.resolve(null),
      !byExchange.MCX.ok
        ? fetchUpstoxGzipMaster(PUBLIC_FALLBACK_SOURCES.UPSTOX_MCX_MASTER, 'MCX', fetchImpl, timeoutMs).catch(() => ({
            ok: false,
            status: null,
            contracts: [],
          }))
        : Promise.resolve(null),
    ]);

    if (nseBanRes?.ok && nseBanRes.parsed) {
      parsedData.foBan = nseBanRes.parsed;
      diffs.push({
        kind: 'fo_ban_updated',
        exchange: 'NSE',
        oldValue: '(previous day)',
        newValue: `${nseBanRes.parsed.date}: ${nseBanRes.parsed.symbols.join(', ') || 'none'}`,
        sourceUrl: PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_BAN,
      });
    }
    if (nseLotsRes?.ok && nseLotsRes.lots.length > 0) {
      parsedData.lotSnapshots = nseLotsRes.lots;
    }
    if (bseMasterRes?.ok && bseMasterRes.contracts.length > 0) {
      parsedData.contracts.push(...bseMasterRes.contracts);
    }
    if (mcxMasterRes?.ok && mcxMasterRes.contracts.length > 0) {
      parsedData.contracts.push(...mcxMasterRes.contracts);
    }

    // Build honest source reports
    for (const ex of ['NSE', 'BSE', 'MCX']) {
      const direct = byExchange[ex];
      const prev = previousStatus?.sources?.[ex];
      if (direct.ok) {
        sources[ex] = {
          exchange: ex,
          status: 'ok',
          lastUpdated: runDateIst,
          lastAttemptAt: nowIso,
          httpStatus: direct.httpStatus,
          sourceUrl: direct.url,
          message: direct.message,
          csvFallbackHint: direct.csvFallbackHint,
        };
        continue;
      }

      if (ex === 'NSE' && (upstoxHolResult?.ok || nseBanRes?.parsed || (nseLotsRes?.lots?.length ?? 0) > 0)) {
        const parts = [];
        if (upstoxHolResult?.ok) parts.push('Upstox public holidays API');
        if (nseBanRes?.parsed) parts.push(`NSE Archives F&O ban CSV (${nseBanRes.parsed.symbols.length} symbols)`);
        if ((nseLotsRes?.lots?.length ?? 0) > 0) parts.push(`NSE Archives lot-size CSV (${nseLotsRes.lots.length} indices)`);
        sources[ex] = {
          exchange: ex,
          status: 'ok',
          lastUpdated: runDateIst,
          lastAttemptAt: nowIso,
          httpStatus: nseBanRes?.status ?? upstoxHolResult?.httpStatus ?? 200,
          sourceUrl: nseBanRes?.parsed
            ? PUBLIC_FALLBACK_SOURCES.NSE_ARCHIVES_BAN
            : PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
          message: `Synced automatically via ${parts.join(' + ')}. Direct www.nseindia.com returned HTTP ${direct.httpStatus ?? 'err'}.`,
          csvFallbackHint: direct.csvFallbackHint,
        };
        continue;
      }

      if (ex === 'BSE' && (upstoxHolResult?.ok || (bseMasterRes?.contracts?.length ?? 0) > 0)) {
        const parts = [];
        if (upstoxHolResult?.ok) parts.push('Upstox public holidays API');
        if ((bseMasterRes?.contracts?.length ?? 0) > 0) {
          parts.push(`Upstox BSE contract master (${bseMasterRes.contracts.length} futures)`);
        }
        sources[ex] = {
          exchange: ex,
          status: 'ok',
          lastUpdated: runDateIst,
          lastAttemptAt: nowIso,
          httpStatus: upstoxHolResult?.httpStatus ?? bseMasterRes?.status ?? 200,
          sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
          message: `Synced automatically via ${parts.join(' + ')}. Direct api.bseindia.com returned HTTP ${direct.httpStatus ?? 'err'}.`,
          csvFallbackHint: direct.csvFallbackHint,
        };
        continue;
      }

      if (ex === 'MCX' && (upstoxHolResult?.ok || (mcxMasterRes?.contracts?.length ?? 0) > 0)) {
        const parts = [];
        if (upstoxHolResult?.ok) parts.push('Upstox public holidays API');
        if ((mcxMasterRes?.contracts?.length ?? 0) > 0) {
          parts.push(`Upstox MCX contract master (${mcxMasterRes.contracts.length} futures)`);
        }
        sources[ex] = {
          exchange: ex,
          status: 'ok',
          lastUpdated: runDateIst,
          lastAttemptAt: nowIso,
          httpStatus: upstoxHolResult?.httpStatus ?? mcxMasterRes?.status ?? 200,
          sourceUrl: PUBLIC_FALLBACK_SOURCES.UPSTOX_HOLIDAYS,
          message: `Synced automatically via ${parts.join(' + ')}. Direct www.mcxindia.com returned HTTP ${direct.httpStatus ?? 'err'}.`,
          csvFallbackHint: direct.csvFallbackHint,
        };
        continue;
      }

      sources[ex] = {
        exchange: ex,
        status: direct.status,
        lastUpdated: prev?.lastUpdated ?? null,
        lastAttemptAt: nowIso,
        httpStatus: direct.httpStatus,
        sourceUrl: direct.url,
        message: direct.message,
        csvFallbackHint: direct.csvFallbackHint,
      };
    }
  } else {
    for (const res of directResults) {
      const prev = previousStatus?.sources?.[res.exchange];
      sources[res.exchange] = {
        exchange: res.exchange,
        status: res.status,
        lastUpdated: res.ok ? runDateIst : prev?.lastUpdated ?? null,
        lastAttemptAt: nowIso,
        httpStatus: res.httpStatus,
        sourceUrl: res.url,
        message: res.message,
        csvFallbackHint: res.csvFallbackHint,
      };
    }
  }

  const allOkDates = Object.values(sources)
    .map((s) => s.lastUpdated)
    .filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  const anyBlockedOrFailed = Object.values(sources).some((s) => s.status !== 'ok');

  const nextStatus = {
    schemaVersion: 1,
    lastUpdated:
      Object.values(sources).every((s) => Boolean(s.lastUpdated)) && allOkDates.length === 3
        ? allOkDates[0]
        : previousStatus?.lastUpdated ?? null,
    lastRunAt: nowIso,
    maxTradingDays: previousStatus?.maxTradingDays ?? 2,
    sources,
    notes: anyBlockedOrFailed
      ? 'One or more sources failed or blocked automated access. No bot-evasion workaround was attempted; upload official CSV files in Market Rules only if automated sync cannot recover.'
      : 'Synced automatically via verified public market data feeds (Upstox public API & NSE Archives CDN where direct exchange pages block automated HTTP).',
  };

  const summaryLines = [
    `## Daily Market Rules Sync (${runDateIst} IST)`,
    '',
    '| Exchange | Status | HTTP | Last Updated | Source | Notes |',
    '| --- | --- | --- | --- | --- | --- |',
    ...Object.values(sources).map(
      (s) =>
        `| ${s.exchange} | \`${s.status}\` | ${s.httpStatus ?? '—'} | ${s.lastUpdated ?? 'never'} | [link](${s.sourceUrl}) | ${s.message} |`
    ),
    '',
    '### Proposed Changes (`old -> new`)',
    diffs.length === 0
      ? '_All holidays already up to date. See sync notes above for active public feed status._'
      : diffs.map((d) => `- **${d.exchange}** (${d.kind}): \`${d.oldValue}\` -> \`${d.newValue}\` ([source](${d.sourceUrl}))`).join('\n'),
    '',
    '> **Compliance note**: Honest identifying `User-Agent` only; zero bot-protection bypass.',
  ];

  return {
    nextStatus,
    diffs,
    parsedData,
    anyBlockedOrFailed,
    summaryMarkdown: summaryLines.join('\n'),
  };
}

async function main() {
  const root = process.cwd();
  const statusPath = path.resolve(root, 'config/rules-sync-status.json');
  const rulesPath = path.resolve(root, 'config/market-rules.json');
  const summaryPath = path.resolve(root, 'rules-sync-pr-summary.md');

  const previousStatus = fs.existsSync(statusPath)
    ? JSON.parse(fs.readFileSync(statusPath, 'utf8'))
    : null;
  const existingRules = fs.existsSync(rulesPath)
    ? JSON.parse(fs.readFileSync(rulesPath, 'utf8'))
    : { exchangeHolidays: [] };

  const result = await runDailyRulesSync({
    previousStatus,
    existingRules,
    nowIso: new Date().toISOString(),
    usePublicFallbacks: true,
  });

  fs.writeFileSync(statusPath, JSON.stringify(result.nextStatus, null, 2) + '\n', 'utf8');
  fs.writeFileSync(summaryPath, result.summaryMarkdown + '\n', 'utf8');
  console.log(result.summaryMarkdown);
}

const isCli =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isCli) {
  main().catch((err) => {
    console.error('[update-market-rules] Fatal error:', err);
    process.exit(1);
  });
}
