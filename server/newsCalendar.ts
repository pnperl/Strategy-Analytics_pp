// Rate-limit-friendly, zero-token live Market News & Economic Calendar service.
// Uses only hardcoded, allowlisted public RSS feeds with strict timeouts,
// in-flight request coalescing, long TTL caching, and manual refresh cooldowns.

export interface LiveNewsItem {
  id: string;
  title: string;
  url: string;
  source: string;
  publishedAt: string; // ISO string
  displayTime: string;
  tag: 'Market' | 'Policy' | 'Earnings' | 'Macro' | 'Commodity' | 'Global';
  sentiment: 'bull' | 'bear' | 'neutral';
  category: 'india' | 'global' | 'policy';
}

export interface LiveCalendarEvent {
  id: string;
  date: string; // YYYY-MM-DD
  endDate?: string;
  title: string;
  region: 'INDIA' | 'US' | 'GLOBAL';
  impact: 'HIGH' | 'MEDIUM';
  kind: 'Central Bank' | 'Macro' | 'Expiry';
  source: string;
  url: string;
  status: 'today' | 'upcoming' | 'past';
  live?: boolean;
}

export interface NewsPayload {
  ok: boolean;
  items: LiveNewsItem[];
  sourceLabel: string;
  updatedAt: string;
  nextRefreshAt: string;
  cacheAgeSec: number;
  cooldownRemainingSec: number;
  fromCache: boolean;
}

export interface CalendarPayload {
  ok: boolean;
  events: LiveCalendarEvent[];
  policyUpdates: LiveNewsItem[];
  sourceLabel: string;
  updatedAt: string;
  nextRefreshAt: string;
  cacheAgeSec: number;
  cooldownRemainingSec: number;
  fromCache: boolean;
}

// Strict SSRF-safe allowlisted RSS sources (zero API keys, zero LLM tokens)
const NEWS_FEEDS: Array<{ url: string; source: string; category: 'india' | 'global' }> = [
  {
    url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
    source: 'Economic Times',
    category: 'india',
  },
  {
    url: 'https://www.livemint.com/rss/markets',
    source: 'Mint',
    category: 'india',
  },
  {
    url: 'https://www.moneycontrol.com/rss/latestnews.xml',
    source: 'Moneycontrol',
    category: 'india',
  },
  {
    url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5ENSEI,%5EBSESN,%5EGSPC&region=IN&lang=en-IN',
    source: 'Yahoo Finance',
    category: 'global',
  },
];

const POLICY_FEEDS: Array<{ url: string; source: string }> = [
  { url: 'https://www.federalreserve.gov/feeds/press_monetary.xml', source: 'Federal Reserve' },
  { url: 'https://rbi.org.in/pressreleases_rss.xml', source: 'RBI' },
];

// Rate-limit guardrails
const NEWS_TTL_MS = 15 * 60_000; // 15 min cache
const CAL_TTL_MS = 60 * 60_000; // 60 min cache
const NEWS_MANUAL_COOLDOWN_MS = 60_000; // max 1 manual refresh / minute
const CAL_MANUAL_COOLDOWN_MS = 5 * 60_000; // max 1 manual refresh / 5 min
const FETCH_TIMEOUT_MS = 7_500;

let newsCache: { items: LiveNewsItem[]; updatedAtMs: number; sourceLabel: string } | null = null;
let newsInflight: Promise<NewsPayload> | null = null;
let lastNewsManualAt = 0;

let calCache: { events: LiveCalendarEvent[]; policyUpdates: LiveNewsItem[]; updatedAtMs: number; sourceLabel: string } | null = null;
let calInflight: Promise<CalendarPayload> | null = null;
let lastCalManualAt = 0;

function todayIstIso(): string {
  const ist = new Date(Date.now() + 19_800_000);
  return ist.toISOString().slice(0, 10);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => {
      const code = Number(n);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    })
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpsUrl(raw: string): string | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    return u.toString();
  } catch {
    return null;
  }
}

function classifyHeadline(title: string, category: 'india' | 'global' | 'policy'): {
  tag: LiveNewsItem['tag'];
  sentiment: LiveNewsItem['sentiment'];
} {
  const t = title.toLowerCase();
  let tag: LiveNewsItem['tag'] = category === 'policy' ? 'Policy' : category === 'global' ? 'Global' : 'Market';
  if (/(rbi|fed|fomc|mpc|rate cut|rate hike|inflation|cpi|repo|monetary|policy)/.test(t)) tag = 'Policy';
  else if (/(crude|gold|silver|brent|oil|copper|gas|mcx|bullion|commodity)/.test(t)) tag = 'Commodity';
  else if (/(q[1-4]|earnings|profit|revenue|results|dividend|guidance|net loss|net profit)/.test(t)) tag = 'Earnings';
  else if (/(gdp|iip|pmi|fiscal|tariff|trade deficit|rupee|usd|bond|yield|payroll|jobs)/.test(t)) tag = 'Macro';

  const bullScore = (t.match(/\b(rally|rallies|surge|surges|jump|jumps|gain|gains|soar|soars|rise|rises|record high|bullish|breakout|beat|beats|upgrade|inflows|rate cut|rebound|recovers?)\b/g) || []).length;
  const bearScore = (t.match(/\b(fall|falls|drop|drops|slump|slumps|plunge|plunges|crash|tumble|tumbles|dip|dips|slide|slides|bearish|sell-?off|loss|losses|miss|misses|downgrade|outflows|war|tension|deficit|hike)\b/g) || []).length;
  const sentiment: LiveNewsItem['sentiment'] = bullScore > bearScore ? 'bull' : bearScore > bullScore ? 'bear' : 'neutral';
  return { tag, sentiment };
}

function formatDisplayTime(iso: string): string {
  const dt = new Date(iso);
  if (!Number.isFinite(dt.getTime())) return '';
  return dt.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }) + ' IST';
}

function parseRssXml(xml: string, source: string, category: 'india' | 'global' | 'policy'): LiveNewsItem[] {
  const items: LiveNewsItem[] = [];
  const blocks = xml.match(/<(item|entry)\b[\s\S]*?<\/\1>/gi) || [];
  for (const block of blocks.slice(0, 18)) {
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch =
      block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i) ||
      block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch =
      block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) ||
      block.match(/<updated[^>]*>([\s\S]*?)<\/updated>/i) ||
      block.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);

    const title = titleMatch ? decodeXmlEntities(titleMatch[1]) : '';
    const rawUrl = linkMatch ? decodeXmlEntities(linkMatch[1]) : '';
    const url = safeHttpsUrl(rawUrl);
    if (!title || title.length < 12 || !url) continue;

    const rawDate = dateMatch ? decodeXmlEntities(dateMatch[1]) : '';
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const publishedAt = Number.isFinite(parsedMs)
      ? new Date(parsedMs).toISOString()
      : new Date().toISOString();

    const { tag, sentiment } = classifyHeadline(title, category);
    items.push({
      id: `${source}:${url}`.slice(0, 180),
      title: title.slice(0, 180),
      url,
      source,
      publishedAt,
      displayTime: formatDisplayTime(publishedAt),
      tag,
      sentiment,
      category,
    });
  }
  return items;
}

async function fetchRss(url: string, source: string, category: 'india' | 'global' | 'policy'): Promise<LiveNewsItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const resp = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TradeDesk/2.0; +https://tradedesk.local)',
        Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8',
        'Cache-Control': 'no-cache',
      },
    });
    if (!resp.ok) return [];
    const text = await resp.text();
    if (!text || text.length < 100) return [];
    return parseRssXml(text, source, category);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function dedupeAndSortNews(list: LiveNewsItem[], maxItems = 36): LiveNewsItem[] {
  const seenTitle = new Set<string>();
  const out: LiveNewsItem[] = [];
  const sorted = list.slice().sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  for (const item of sorted) {
    const key = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 48);
    if (!key || seenTitle.has(key)) continue;
    seenTitle.add(key);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

function buildVerifiedMacroCalendar(): LiveCalendarEvent[] {
  const today = todayIstIso();
  const raw: Array<Omit<LiveCalendarEvent, 'id' | 'status'>> = [
    // Verified 2026 Federal Reserve FOMC & RBI MPC dates (plus recurring monthly India/US macro & expiry events)
    { date: '2026-01-27', endDate: '2026-01-28', title: 'US FOMC Policy Meeting', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-02-04', endDate: '2026-02-06', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-03-17', endDate: '2026-03-18', title: 'US FOMC Policy Meeting (SEP)', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-04-06', endDate: '2026-04-08', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-04-28', endDate: '2026-04-29', title: 'US FOMC Policy Meeting', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-06-03', endDate: '2026-06-05', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-06-16', endDate: '2026-06-17', title: 'US FOMC Policy Meeting (SEP)', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-07-28', endDate: '2026-07-29', title: 'US FOMC Policy Meeting', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-08-05', endDate: '2026-08-07', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-09-15', endDate: '2026-09-16', title: 'US FOMC Policy Meeting (SEP)', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-10-05', endDate: '2026-10-07', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-10-27', endDate: '2026-10-28', title: 'US FOMC Policy Meeting', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2026-12-02', endDate: '2026-12-04', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2026-12-08', endDate: '2026-12-09', title: 'US FOMC Policy Meeting (SEP)', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    // Early 2027 scheduled macro/policy checkpoints
    { date: '2027-01-12', title: 'India CPI Inflation & IIP Release (est.)', region: 'INDIA', impact: 'HIGH', kind: 'Macro', source: 'MoSPI', url: 'https://www.mospi.gov.in/' },
    { date: '2027-01-13', title: 'US CPI Inflation Release (est.)', region: 'US', impact: 'HIGH', kind: 'Macro', source: 'BLS', url: 'https://www.bls.gov/cpi/' },
    { date: '2027-01-26', endDate: '2027-01-27', title: 'US FOMC Policy Meeting (Q1 2027)', region: 'US', impact: 'HIGH', kind: 'Central Bank', source: 'Federal Reserve', url: 'https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm' },
    { date: '2027-02-01', title: 'India Union Budget FY27-28 Presentation', region: 'INDIA', impact: 'HIGH', kind: 'Macro', source: 'Ministry of Finance', url: 'https://www.indiabudget.gov.in/' },
    { date: '2027-02-03', endDate: '2027-02-05', title: 'RBI Monetary Policy Committee (MPC)', region: 'INDIA', impact: 'HIGH', kind: 'Central Bank', source: 'RBI', url: 'https://rbi.org.in/' },
    { date: '2027-02-26', title: 'India Q3 FY27 GDP Release (est.)', region: 'INDIA', impact: 'HIGH', kind: 'Macro', source: 'MoSPI', url: 'https://www.mospi.gov.in/' },
  ];

  // Auto-add the next 2 NSE monthly F&O expiry dates (last Tuesday of month)
  const addLastTuesday = (year: number, monthIdx: number) => {
    const d = new Date(Date.UTC(year, monthIdx + 1, 0));
    while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1);
    const iso = d.toISOString().slice(0, 10);
    if (iso >= today) {
      raw.push({
        date: iso,
        title: 'NSE Monthly F&O Expiry (NIFTY / Stock F&O)',
        region: 'INDIA',
        impact: 'MEDIUM',
        kind: 'Expiry',
        source: 'NSE India',
        url: 'https://www.nseindia.com/',
      });
    }
  };
  const nowIst = new Date(Date.now() + 19_800_000);
  addLastTuesday(nowIst.getUTCFullYear(), nowIst.getUTCMonth());
  addLastTuesday(nowIst.getUTCFullYear(), nowIst.getUTCMonth() + 1);
  addLastTuesday(nowIst.getUTCFullYear(), nowIst.getUTCMonth() + 2);

  // Add upcoming Tuesday weekly NIFTY expiry
  const nextTue = new Date(Date.UTC(nowIst.getUTCFullYear(), nowIst.getUTCMonth(), nowIst.getUTCDate()));
  const deltaTue = (2 - nextTue.getUTCDay() + 7) % 7;
  nextTue.setUTCDate(nextTue.getUTCDate() + deltaTue);
  const nextTueIso = nextTue.toISOString().slice(0, 10);
  if (!raw.some((e) => e.date === nextTueIso && e.kind === 'Expiry')) {
    raw.push({
      date: nextTueIso,
      title: 'NIFTY Weekly Options Expiry',
      region: 'INDIA',
      impact: 'MEDIUM',
      kind: 'Expiry',
      source: 'NSE India',
      url: 'https://www.nseindia.com/',
    });
  }

  return raw
    .map((e, idx) => {
      const end = e.endDate || e.date;
      const status: LiveCalendarEvent['status'] =
        e.date <= today && end >= today ? 'today' : end < today ? 'past' : 'upcoming';
      return {
        ...e,
        id: `${e.date}_${idx}`,
        status,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function getLiveNews(force = false): Promise<NewsPayload> {
  const now = Date.now();
  const cooldownRemainingSec = lastNewsManualAt
    ? Math.max(0, Math.ceil((lastNewsManualAt + NEWS_MANUAL_COOLDOWN_MS - now) / 1000))
    : 0;

  if (newsCache && (!force || cooldownRemainingSec > 0) && now - newsCache.updatedAtMs < NEWS_TTL_MS) {
    return {
      ok: newsCache.items.length > 0,
      items: newsCache.items,
      sourceLabel: newsCache.sourceLabel,
      updatedAt: new Date(newsCache.updatedAtMs).toISOString(),
      nextRefreshAt: new Date(newsCache.updatedAtMs + NEWS_TTL_MS).toISOString(),
      cacheAgeSec: Math.round((now - newsCache.updatedAtMs) / 1000),
      cooldownRemainingSec,
      fromCache: true,
    };
  }

  if (force && cooldownRemainingSec === 0) lastNewsManualAt = now;
  if (newsInflight) return newsInflight;

  newsInflight = (async () => {
    try {
      const results = await Promise.allSettled(
        NEWS_FEEDS.map((f) => fetchRss(f.url, f.source, f.category))
      );
      const merged: LiveNewsItem[] = [];
      const activeSources = new Set<string>();
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled' && r.value.length > 0) {
          merged.push(...r.value);
          activeSources.add(NEWS_FEEDS[idx].source);
        }
      });
      const items = dedupeAndSortNews(merged, 36);
      const updatedAtMs = Date.now();
      if (items.length > 0) {
        newsCache = {
          items,
          updatedAtMs,
          sourceLabel: `Live RSS (${Array.from(activeSources).join(', ')})`,
        };
      } else if (!newsCache) {
        newsCache = { items: [], updatedAtMs, sourceLabel: 'Snapshot Fallback' };
      }
      return {
        ok: newsCache.items.length > 0,
        items: newsCache.items,
        sourceLabel: newsCache.sourceLabel,
        updatedAt: new Date(newsCache.updatedAtMs).toISOString(),
        nextRefreshAt: new Date(newsCache.updatedAtMs + NEWS_TTL_MS).toISOString(),
        cacheAgeSec: 0,
        cooldownRemainingSec: force ? Math.ceil(NEWS_MANUAL_COOLDOWN_MS / 1000) : 0,
        fromCache: false,
      };
    } finally {
      newsInflight = null;
    }
  })();

  return newsInflight;
}

export async function getLiveCalendar(force = false): Promise<CalendarPayload> {
  const now = Date.now();
  const cooldownRemainingSec = lastCalManualAt
    ? Math.max(0, Math.ceil((lastCalManualAt + CAL_MANUAL_COOLDOWN_MS - now) / 1000))
    : 0;

  if (calCache && (!force || cooldownRemainingSec > 0) && now - calCache.updatedAtMs < CAL_TTL_MS) {
    return {
      ok: true,
      events: calCache.events,
      policyUpdates: calCache.policyUpdates,
      sourceLabel: calCache.sourceLabel,
      updatedAt: new Date(calCache.updatedAtMs).toISOString(),
      nextRefreshAt: new Date(calCache.updatedAtMs + CAL_TTL_MS).toISOString(),
      cacheAgeSec: Math.round((now - calCache.updatedAtMs) / 1000),
      cooldownRemainingSec,
      fromCache: true,
    };
  }

  if (force && cooldownRemainingSec === 0) lastCalManualAt = now;
  if (calInflight) return calInflight;

  calInflight = (async () => {
    try {
      const results = await Promise.allSettled(
        POLICY_FEEDS.map((f) => fetchRss(f.url, f.source, 'policy'))
      );
      const policyRaw: LiveNewsItem[] = [];
      const activeSources: string[] = [];
      results.forEach((r, idx) => {
        if (r.status === 'fulfilled' && r.value.length > 0) {
          policyRaw.push(...r.value.slice(0, 8));
          activeSources.push(POLICY_FEEDS[idx].source);
        }
      });
      const events = buildVerifiedMacroCalendar();
      const policyUpdates = dedupeAndSortNews(policyRaw, 12);
      const updatedAtMs = Date.now();
      calCache = {
        events,
        policyUpdates,
        updatedAtMs,
        sourceLabel: activeSources.length
          ? `FOMC / RBI Calendar + Live RSS (${activeSources.join(', ')})`
          : 'FOMC / RBI / NSE Schedule',
      };
      return {
        ok: true,
        events,
        policyUpdates,
        sourceLabel: calCache.sourceLabel,
        updatedAt: new Date(updatedAtMs).toISOString(),
        nextRefreshAt: new Date(updatedAtMs + CAL_TTL_MS).toISOString(),
        cacheAgeSec: 0,
        cooldownRemainingSec: force ? Math.ceil(CAL_MANUAL_COOLDOWN_MS / 1000) : 0,
        fromCache: false,
      };
    } finally {
      calInflight = null;
    }
  })();

  return calInflight;
}

export function getNewsCalendarStatus() {
  const now = Date.now();
  return {
    newsCount: newsCache?.items.length || 0,
    lastNewsAt: newsCache ? new Date(newsCache.updatedAtMs).toISOString() : null,
    newsCacheAgeSec: newsCache ? Math.round((now - newsCache.updatedAtMs) / 1000) : null,
    newsTtlSec: Math.round(NEWS_TTL_MS / 1000),
    newsSource: newsCache?.sourceLabel || 'Pending first sync',
    eventCount: calCache?.events.length || 0,
    policyCount: calCache?.policyUpdates.length || 0,
    lastCalAt: calCache ? new Date(calCache.updatedAtMs).toISOString() : null,
    calTtlSec: Math.round(CAL_TTL_MS / 1000),
    refreshing: Boolean(newsInflight || calInflight),
  };
}

let newsPollerStarted = false;
export function startNewsCalendarPoller() {
  if (newsPollerStarted) return;
  newsPollerStarted = true;
  // Stagger initial fetch so it never competes with the 561-symbol quote warmup on boot
  setTimeout(() => {
    getLiveNews(false).catch(() => {});
    getLiveCalendar(false).catch(() => {});
  }, 4_500).unref?.();
  setInterval(() => {
    getLiveNews(false).catch(() => {});
  }, NEWS_TTL_MS).unref?.();
  setInterval(() => {
    getLiveCalendar(false).catch(() => {});
  }, CAL_TTL_MS).unref?.();
}
