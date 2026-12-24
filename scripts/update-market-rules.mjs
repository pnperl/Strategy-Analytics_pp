#!/usr/bin/env node
/**
 * Daily official exchange rules updater (run via GitHub Actions).
 *
 * Strict compliance policy:
 * - Uses standard HTTP fetch against official NSE, BSE, and MCX public endpoints only.
 * - NEVER bypasses bot protection (no spoofed browser headers, cookies, proxies, or headless browsers).
 * - If an exchange blocks automated access (HTTP 401/403/429 or WAF challenge HTML),
 *   records status: 'blocked' honestly in config/rules-sync-status.json with CSV fallback instructions.
 * - Never pushes directly to main or auto-merges; writes a PR summary showing old -> new with links.
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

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

function getIstDateIso(nowIso) {
  const ms = nowIso ? Date.parse(nowIso) : Date.now();
  return new Date(ms + 19_800_000).toISOString().slice(0, 10);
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

async function fetchOfficialSource(source, fetchImpl, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetchImpl(source.url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        // Honest identifying header only — never spoof browser user-agents or cookies.
        'User-Agent': 'TradeDesk-MarketRules-Updater/1.0 (+paper-trading-reference)',
        Accept: 'application/json, text/plain, */*',
      },
    });
    const contentType = resp.headers?.get?.('content-type') || '';
    const bodyText = await resp.text();

    if (isBotBlockResponse(resp.status, contentType, bodyText)) {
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
      contentType,
      bodyText,
      message: `Fetched ${source.exchange} official feed (HTTP ${resp.status}).`,
      csvFallbackHint: source.csvFallbackHint,
      holidays: extractHolidaysFromPayload(source.exchange, bodyText),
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
  } finally {
    clearTimeout(timer);
  }
}

function normalizeDateCandidate(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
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
    // Non-JSON response (e.g. HTML); handled safely as zero structured holiday rows
  }
  return [];
}

/**
 * Pure sync runner so unit tests can mock fetchImpl and verify 403 blocking and failed updates offline.
 */
export async function runDailyRulesSync({
  fetchImpl = globalThis.fetch,
  previousStatus = null,
  existingRules = { exchangeHolidays: [] },
  nowIso = new Date().toISOString(),
  timeoutMs = 15_000,
} = {}) {
  const runDateIst = getIstDateIso(nowIso);
  const results = await Promise.all([
    fetchOfficialSource(OFFICIAL_SOURCES.NSE, fetchImpl, timeoutMs),
    fetchOfficialSource(OFFICIAL_SOURCES.BSE, fetchImpl, timeoutMs),
    fetchOfficialSource(OFFICIAL_SOURCES.MCX, fetchImpl, timeoutMs),
  ]);

  const sources = {};
  const diffs = [];
  const existingKeys = new Set(
    (existingRules.exchangeHolidays || []).map((h) => `${h.date}|${String(h.exchange || 'ALL').toUpperCase()}`)
  );

  for (const res of results) {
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

    for (const h of res.holidays || []) {
      const k = `${h.date}|${h.exchange}`;
      if (!existingKeys.has(k)) {
        existingKeys.add(k);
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
      ? 'One or more official sources failed or blocked automated access. No bot-evasion workaround was attempted; upload official CSV files in Market Rules.'
      : 'All official exchange sources responded successfully. Review diff below before merging PR.',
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
      ? '_No new holiday/contract diffs parsed automatically. If any source is `blocked` or `failed`, upload official exchange CSVs in the Market Rules screen._'
      : diffs.map((d) => `- **${d.exchange}** (${d.kind}): \`${d.oldValue}\` -> \`${d.newValue}\` ([source](${d.sourceUrl}))`).join('\n'),
    '',
    '> **Safety note**: Live rules are never changed until you review and merge this PR.',
  ];

  return {
    nextStatus,
    diffs,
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
