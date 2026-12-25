import { aggregateDailyEodRows } from './goldenGooseEngine';
import type {
  HfIndependenceGroup,
  HfSourceId,
  PriceDiffSample,
  SourceComparisonResult,
  SourceLoadSummary,
  VaultOptionBar,
  VaultVerificationReport,
  VerificationOverallStatus,
} from './goldenGooseTypes';

export interface HfSourceMetadata {
  id: HfSourceId;
  shortName: string;
  label: string;
  repoId: string;
  repoUrl: string;
  license: string;
  granularity: string;
  coverageNote: string;
  symbols: Array<'NIFTY' | 'BANKNIFTY' | 'SENSEX'>;
  hasOi: boolean;
  roleLabel: string;
  caveat: string;
  independenceGroup: HfIndependenceGroup;
  isCommunityThirdParty: true;
  updatedHint: string;
}

export const HF_OPTIONS_SOURCES: readonly HfSourceMetadata[] = [
  {
    id: 'pavan2pk_daily',
    shortName: 'Pavan2pk Daily EOD',
    label: 'Pavan2pk/nse-options-intraday (Daily Bhavcopy)',
    repoId: 'Pavan2pk/nse-options-intraday',
    repoUrl: 'https://huggingface.co/datasets/Pavan2pk/nse-options-intraday',
    license: 'other (community)',
    granularity: '1d EOD',
    coverageNote: 'NIFTY 2001–2026 (~76 MB) · BANKNIFTY 2005–2026 (~45 MB)',
    symbols: ['NIFTY', 'BANKNIFTY'],
    hasOi: true,
    roleLabel: 'Primary EOD Source',
    caveat: 'Community-compiled NSE bhavcopy archive (not an official NSE feed). Note: its 1-min upstox_intraday/ files are 500 MB–1.2 GB and are skipped in-browser.',
    independenceGroup: 'nse_bhavcopy_mirror',
    isCommunityThirdParty: true,
    updatedHint: '2026-10',
  },
  {
    id: 'rissin_daily',
    shortName: 'rissin Mirror EOD',
    label: 'rissin/nse-options-intraday (Mirror Copy)',
    repoId: 'rissin/nse-options-intraday',
    repoUrl: 'https://huggingface.co/datasets/rissin/nse-options-intraday',
    license: 'other (community)',
    granularity: '1d EOD',
    coverageNote: 'NIFTY 2001–2026 · BANKNIFTY 2005–2026 (identical layout)',
    symbols: ['NIFTY', 'BANKNIFTY'],
    hasOi: true,
    roleLabel: 'Mirror Integrity Check',
    caveat: 'Identical mirror of Pavan2pk (same row count & file size). Checks file integrity/tampering only — NOT an independent price verification.',
    independenceGroup: 'nse_bhavcopy_mirror',
    isCommunityThirdParty: true,
    updatedHint: '2026-09',
  },
  {
    id: 'trademarkk_1m',
    shortName: 'thetrademarkk 1m→EOD',
    label: 'thetrademarkk/india-index-options-1m (Independent)',
    repoId: 'thetrademarkk/india-index-options-1m',
    repoUrl: 'https://huggingface.co/datasets/thetrademarkk/india-index-options-1m',
    license: 'cc-by-nc-4.0 (non-commercial)',
    granularity: '1m → 1d EOD close',
    coverageNote: 'NIFTY, BANKNIFTY & SENSEX per-expiry files (~0.06–5 MB each)',
    symbols: ['NIFTY', 'BANKNIFTY', 'SENSEX'],
    hasOi: true,
    roleLabel: 'Independent Cross-Check',
    caveat: 'Genuinely independent from NSE bhavcopy; aggregated from 1-min bars to last-bar close (may differ slightly from NSE settlement close). Non-commercial license.',
    independenceGroup: 'independent_trademarkk',
    isCommunityThirdParty: true,
    updatedHint: '2026-07',
  },
  {
    id: 'optiondatashop_1m',
    shortName: 'Optiondatashop 1m→EOD',
    label: 'Optiondatashop/nifty-options-1min-historical-data (Independent)',
    repoId: 'Optiondatashop/nifty-options-1min-historical-data',
    repoUrl: 'https://huggingface.co/datasets/Optiondatashop/nifty-options-1min-historical-data',
    license: 'community sample',
    granularity: '1m → 1d EOD close',
    coverageNote: 'NIFTY recent sample (~Sep 2026, 20 expiry files, ~1 MB each)',
    symbols: ['NIFTY'],
    hasOi: true,
    roleLabel: 'Independent Spot Check',
    caveat: 'Independent recent NIFTY-only 1-min sample (Sep 2026). Limited date range; useful for spot-checking recent contracts.',
    independenceGroup: 'independent_optiondatashop',
    isCommunityThirdParty: true,
    updatedHint: '2026-12',
  },
] as const;

export const HF_SOURCE_MAP: Record<HfSourceId, HfSourceMetadata> = HF_OPTIONS_SOURCES.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<HfSourceId, HfSourceMetadata>
);

export function getHfSourceYearBounds(symbol: string): { minYear: number; maxYear: number } {
  const sym = symbol.toUpperCase();
  if (sym === 'BANKNIFTY') return { minYear: 2005, maxYear: 2026 };
  return { minYear: 2001, maxYear: 2026 };
}

export function normalizeIndexSymbol(rawSymbol: string): 'NIFTY' | 'BANKNIFTY' | 'SENSEX' {
  const upper = String(rawSymbol || '').toUpperCase();
  if (upper.includes('BANK')) return 'BANKNIFTY';
  if (upper.includes('BSESN') || upper.includes('SENSEX')) return 'SENSEX';
  return 'NIFTY';
}

export function buildHfResolveUrl(repoId: string, filePath: string): string {
  const cleanPath = filePath.replace(/^\/+/, '');
  return `https://huggingface.co/datasets/${repoId}/resolve/main/${cleanPath}`;
}

export async function parseParquetArrayBuffer(buffer: ArrayBuffer): Promise<Record<string, unknown>[]> {
  const [{ parquetReadObjects }, { compressors }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
  ]);
  const rows = await parquetReadObjects({
    file: buffer,
    compressors,
  });
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}

const MAX_HF_FILE_BYTES = 80 * 1024 * 1024; // Safety guard against accidentally pulling 1GB+ intraday files

async function fetchParquetRows(
  url: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ rows: Record<string, unknown>[]; bytes: number }> {
  const resp = await fetchImpl(url, { redirect: 'follow' });
  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status} fetching ${url.split('/').slice(-2).join('/')}`);
  }
  const contentLen = Number(resp.headers.get('content-length') || 0);
  if (Number.isFinite(contentLen) && contentLen > MAX_HF_FILE_BYTES) {
    throw new Error(
      `Remote file is ${(contentLen / (1024 * 1024)).toFixed(1)} MB, above the 80 MB safe browser fetch limit.`
    );
  }
  const buffer = await resp.arrayBuffer();
  if (buffer.byteLength > MAX_HF_FILE_BYTES) {
    throw new Error(
      `Downloaded file is ${(buffer.byteLength / (1024 * 1024)).toFixed(1)} MB, above the 80 MB safe browser fetch limit.`
    );
  }
  const rows = await parseParquetArrayBuffer(buffer);
  return { rows, bytes: buffer.byteLength };
}

export async function fetchDailyBhavcopyYear(
  repoId: 'Pavan2pk/nse-options-intraday' | 'rissin/nse-options-intraday',
  symbol: 'NIFTY' | 'BANKNIFTY',
  year: number,
  fetchImpl: typeof fetch = fetch
): Promise<{ bars: VaultOptionBar[]; rawRows: number; filePath: string; dateRange: [string, string] | null }> {
  const filePath = `historical_daily/${symbol}/${symbol}_${year}.parquet`;
  const url = buildHfResolveUrl(repoId, filePath);
  const { rows } = await fetchParquetRows(url, fetchImpl);
  const agg = aggregateDailyEodRows(rows, symbol);
  return { bars: agg.bars, rawRows: rows.length, filePath, dateRange: agg.dateRange };
}

export async function listTrademarkkExpiries(
  symbol: 'NIFTY' | 'BANKNIFTY' | 'SENSEX',
  fetchImpl: typeof fetch = fetch
): Promise<string[]> {
  const url = `https://huggingface.co/api/datasets/thetrademarkk/india-index-options-1m/tree/main/options/${symbol}`;
  const resp = await fetchImpl(url);
  if (!resp.ok) {
    throw new Error(`Could not list thetrademarkk expiries for ${symbol} (HTTP ${resp.status}).`);
  }
  const entries = (await resp.json()) as Array<{ path?: string; type?: string }>;
  const expiries: string[] = [];
  for (const e of entries) {
    const match = String(e.path || '').match(/(\d{4}-\d{2}-\d{2})\.parquet$/i);
    if (match) expiries.push(match[1]);
  }
  return expiries.sort().reverse(); // newest first
}

export async function fetchTrademarkkExpiryDaily(
  symbol: 'NIFTY' | 'BANKNIFTY' | 'SENSEX',
  expiry: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ bars: VaultOptionBar[]; rawRows: number; filePath: string; dateRange: [string, string] | null }> {
  const filePath = `options/${symbol}/${expiry}.parquet`;
  const url = buildHfResolveUrl('thetrademarkk/india-index-options-1m', filePath);
  const { rows } = await fetchParquetRows(url, fetchImpl);
  const agg = aggregateDailyEodRows(rows, symbol);
  return { bars: agg.bars, rawRows: rows.length, filePath, dateRange: agg.dateRange };
}

export async function listOptionDataShopFiles(fetchImpl: typeof fetch = fetch): Promise<string[]> {
  const url = 'https://huggingface.co/api/datasets/Optiondatashop/nifty-options-1min-historical-data/tree/main/parquet';
  const resp = await fetchImpl(url);
  if (!resp.ok) {
    throw new Error(`Could not list Optiondatashop files (HTTP ${resp.status}).`);
  }
  const entries = (await resp.json()) as Array<{ path?: string }>;
  return entries
    .map((e) => String(e.path || ''))
    .filter((p) => p.toLowerCase().endsWith('.parquet'))
    .sort()
    .reverse();
}

export async function fetchOptionDataShopDaily(
  filePath: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ bars: VaultOptionBar[]; rawRows: number; filePath: string; dateRange: [string, string] | null }> {
  const url = buildHfResolveUrl('Optiondatashop/nifty-options-1min-historical-data', filePath);
  const { rows } = await fetchParquetRows(url, fetchImpl);
  const agg = aggregateDailyEodRows(rows, 'NIFTY');
  return { bars: agg.bars, rawRows: rows.length, filePath, dateRange: agg.dateRange };
}

// ============================================================ Multi-Source Verification

function contractKey(b: VaultOptionBar): string {
  return `${b.date}|${b.symbol}|${b.expiry}|${b.strike}|${b.optionType}`;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface VerificationSourceInput {
  id: HfSourceId;
  bars: VaultOptionBar[];
  summary: SourceLoadSummary;
}

export interface VerifyOptions {
  absToleranceRs?: number;
  pctTolerancePct?: number;
  minOverlapForVerdict?: number;
}

/**
 * Simultaneously cross-verifies a primary option source against one or more secondary sources.
 * Explicitly separates mirror-integrity checks (e.g. Pavan2pk vs rissin) from genuinely
 * independent cross-source checks (e.g. Pavan2pk vs thetrademarkk or Optiondatashop).
 */
export function verifyOptionSources(
  primary: VerificationSourceInput,
  secondaries: VerificationSourceInput[],
  options: VerifyOptions = {}
): VaultVerificationReport {
  const absTol = options.absToleranceRs ?? 2.0;
  const pctTol = options.pctTolerancePct ?? 2.0;
  const minOverlap = options.minOverlapForVerdict ?? 10;
  const primaryMeta = HF_SOURCE_MAP[primary.id];

  const primaryIndex = new Map<string, VaultOptionBar>();
  for (const b of primary.bars) {
    primaryIndex.set(contractKey(b), b);
  }

  const comparisons: SourceComparisonResult[] = [];
  let hasIndependentVerified = false;
  let hasMirrorExact = false;
  let hasDivergence = false;

  for (const sec of secondaries) {
    if (!sec.summary.ok || sec.bars.length === 0) continue;
    const secMeta = HF_SOURCE_MAP[sec.id];
    const independence: 'mirror' | 'independent' =
      secMeta.independenceGroup === primaryMeta.independenceGroup ? 'mirror' : 'independent';

    let overlapCount = 0;
    let withinToleranceCount = 0;
    let exactMatchCount = 0;
    const absDiffs: number[] = [];
    const pctDiffs: number[] = [];
    const diffs: PriceDiffSample[] = [];
    let maxAbsDiff = 0;

    for (const sb of sec.bars) {
      const pb = primaryIndex.get(contractKey(sb));
      if (!pb) continue;
      overlapCount += 1;
      const absDiff = Math.abs(pb.close - sb.close);
      const denom = Math.max(pb.close, sb.close, 0.05);
      const pctDiff = (absDiff / denom) * 100;
      absDiffs.push(absDiff);
      pctDiffs.push(pctDiff);
      if (absDiff > maxAbsDiff) maxAbsDiff = absDiff;
      if (absDiff < 0.01) exactMatchCount += 1;
      if (absDiff <= absTol || pctDiff <= pctTol) {
        withinToleranceCount += 1;
      }
      if (absDiff >= 0.01) {
        diffs.push({
          date: pb.date,
          symbol: pb.symbol,
          expiry: pb.expiry,
          strike: pb.strike,
          optionType: pb.optionType,
          primaryClose: pb.close,
          secondaryClose: sb.close,
          absDiff: Number(absDiff.toFixed(2)),
          pctDiff: Number(pctDiff.toFixed(2)),
        });
      }
    }

    diffs.sort((a, b) => b.absDiff - a.absDiff);
    const matchPct = overlapCount > 0 ? Number(((withinToleranceCount / overlapCount) * 100).toFixed(1)) : 0;
    const exactMatchPct = overlapCount > 0 ? Number(((exactMatchCount / overlapCount) * 100).toFixed(1)) : 0;
    const medAbs = median(absDiffs);
    const medPct = median(pctDiffs);

    let status: SourceComparisonResult['status'];
    let note: string;

    if (overlapCount < minOverlap) {
      status = 'insufficient_overlap';
      note =
        overlapCount === 0
          ? `No overlapping contracts found between ${primaryMeta.shortName} and ${secMeta.shortName} for the selected dates/expiries.`
          : `Only ${overlapCount} overlapping contract(s) found (need ≥${minOverlap} for a reliable verdict).`;
    } else if (independence === 'mirror') {
      if (exactMatchPct >= 99.9) {
        status = 'mirror_exact';
        hasMirrorExact = true;
        note = `Mirror integrity verified (${exactMatchPct}% exact match across ${overlapCount.toLocaleString('en-IN')} contracts). Same upstream NSE bhavcopy dataset — NOT an independent price check.`;
      } else {
        status = 'mirror_mismatch';
        hasDivergence = true;
        note = `Mirror copy differs from primary (${exactMatchPct}% exact match; max diff ₹${maxAbsDiff.toFixed(2)}). Inspect rows before trusting.`;
      }
    } else if (matchPct >= 90) {
      status = 'verified_independent';
      hasIndependentVerified = true;
      note = `Independently corroborated: ${matchPct}% within ±₹${absTol.toFixed(0)} or ±${pctTol}% across ${overlapCount.toLocaleString('en-IN')} overlapping contracts (median diff ₹${(medAbs ?? 0).toFixed(2)} / ${(medPct ?? 0).toFixed(2)}%).`;
    } else {
      status = 'divergence_detected';
      hasDivergence = true;
      note = `Price divergence detected: only ${matchPct}% within ±₹${absTol.toFixed(0)} or ±${pctTol}% (median diff ₹${(medAbs ?? 0).toFixed(2)} / ${(medPct ?? 0).toFixed(2)}%, max ₹${maxAbsDiff.toFixed(2)}).`;
    }

    comparisons.push({
      secondaryId: sec.id,
      secondaryLabel: secMeta.shortName,
      secondaryRepo: secMeta.repoId,
      independence,
      secondaryBars: sec.bars.length,
      overlapCount,
      withinToleranceCount,
      matchPct,
      exactMatchPct,
      medianAbsDiff: medAbs !== null ? Number(medAbs.toFixed(2)) : null,
      medianPctDiff: medPct !== null ? Number(medPct.toFixed(2)) : null,
      maxAbsDiff: overlapCount > 0 ? Number(maxAbsDiff.toFixed(2)) : null,
      status,
      note,
      sampleDiffs: diffs.slice(0, 5),
    });
  }

  let overallStatus: VerificationOverallStatus;
  let summaryNote: string;

  if (comparisons.length === 0) {
    overallStatus = 'single_source';
    summaryNote = `Loaded single source (${primaryMeta.shortName}). Select at least one additional source to cross-verify authenticity.`;
  } else if (hasDivergence) {
    overallStatus = 'divergence_detected';
    summaryNote =
      'One or more cross-source comparisons showed meaningful price differences (often intraday last-bar vs official settlement close, or stale data). Review the diff table below.';
  } else if (hasIndependentVerified) {
    overallStatus = 'verified_independent';
    summaryNote = `Primary dataset (${primaryMeta.shortName}) is corroborated by an independent community source on overlapping contracts.`;
  } else if (hasMirrorExact) {
    overallStatus = 'mirror_match_only';
    summaryNote =
      'Only mirror integrity matched (Pavan2pk ↔ rissin are copies of the same upstream NSE bhavcopy). Enable an independent source (thetrademarkk or Optiondatashop) for authentic price cross-checking.';
  } else {
    overallStatus = 'insufficient_overlap';
    summaryNote =
      'Additional sources loaded, but there were too few overlapping (date, expiry, strike, type) contracts for a reliable cross-check.';
  }

  return {
    checkedAt: new Date().toISOString(),
    primaryId: primary.id,
    primaryLabel: primaryMeta.shortName,
    primaryBars: primary.bars.length,
    absToleranceRs: absTol,
    pctTolerancePct: pctTol,
    overallStatus,
    summaryNote,
    sources: [primary.summary, ...secondaries.map((s) => s.summary)],
    comparisons,
  };
}

export interface LoadAndVerifyRequest {
  symbol: 'NIFTY' | 'BANKNIFTY' | 'SENSEX';
  selectedSources: HfSourceId[];
  startYear: number;
  endYear: number;
  /** Optional explicit expiry for thetrademarkk (e.g. '2026-08-04'); if omitted, auto-picks up to 2 recent matching expiries */
  trademarkkExpiry?: string | null;
  /** Optional max number of recent Optiondatashop files to fetch (default 2) */
  optionDataShopMaxFiles?: number;
  fetchImpl?: typeof fetch;
  onProgress?: (msg: string) => void;
}

export interface LoadAndVerifyOutput {
  bars: VaultOptionBar[];
  primarySourceId: HfSourceId;
  primarySourceLabel: string;
  dateRange: [string, string] | null;
  report: VaultVerificationReport;
}

function computeDateRange(bars: VaultOptionBar[]): [string, string] | null {
  let min = '';
  let max = '';
  for (const b of bars) {
    if (!min || b.date < min) min = b.date;
    if (!max || b.date > max) max = b.date;
  }
  return min && max ? [min, max] : null;
}

function pickMatchingExpiries(expiries: string[], startYear: number, endYear: number, maxCount = 3): string[] {
  const inRange = expiries.filter((e) => {
    const yr = Number(e.slice(0, 4));
    return yr >= startYear && yr <= endYear;
  });
  const pool = inRange.length > 0 ? inRange : expiries;
  return pool.slice(0, maxCount);
}

/**
 * Fetches all selected public Hugging Face option datasets concurrently (Promise.allSettled),
 * normalizes 1-min feeds to daily EOD close bars, and runs simultaneous multi-source verification.
 */
export async function loadAndVerifyHfSources(req: LoadAndVerifyRequest): Promise<LoadAndVerifyOutput> {
  const fetchImpl = req.fetchImpl ?? fetch;
  const { symbol, startYear, endYear } = req;
  const requested = Array.from(new Set(req.selectedSources)).filter((id) =>
    HF_SOURCE_MAP[id]?.symbols.includes(symbol)
  );
  if (requested.length === 0) {
    throw new Error(`No selected Hugging Face source supports ${symbol}.`);
  }

  const years: number[] = [];
  const bounds = getHfSourceYearBounds(symbol);
  const clampedStart = Math.max(bounds.minYear, Math.min(startYear, endYear));
  const clampedEnd = Math.min(bounds.maxYear, Math.max(startYear, endYear));
  for (let y = clampedStart; y <= clampedEnd; y++) years.push(y);

  req.onProgress?.(`Fetching ${requested.length} Hugging Face source(s) simultaneously for ${symbol}…`);

  const tasks = requested.map(async (id): Promise<VerificationSourceInput> => {
    const meta = HF_SOURCE_MAP[id];
    const t0 = Date.now();
    try {
      if (id === 'pavan2pk_daily' || id === 'rissin_daily') {
        if (symbol === 'SENSEX') {
          throw new Error(`${meta.shortName} only has daily EOD files for NIFTY and BANKNIFTY.`);
        }
        const repoId = meta.repoId as 'Pavan2pk/nse-options-intraday' | 'rissin/nse-options-intraday';
        const results = await Promise.allSettled(
          years.map((y) => fetchDailyBhavcopyYear(repoId, symbol, y, fetchImpl))
        );
        const bars: VaultOptionBar[] = [];
        const filesLoaded: string[] = [];
        let rawRows = 0;
        const errors: string[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled') {
            for (const b of r.value.bars) bars.push(b);
            rawRows += r.value.rawRows;
            filesLoaded.push(r.value.filePath);
          } else {
            errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
          }
        }
        if (bars.length === 0) {
          throw new Error(errors[0] || `No daily rows returned for ${symbol} (${clampedStart}–${clampedEnd}).`);
        }
        return {
          id,
          bars,
          summary: {
            id,
            label: meta.shortName,
            repoId: meta.repoId,
            license: meta.license,
            granularity: meta.granularity,
            independenceGroup: meta.independenceGroup,
            ok: true,
            filesLoaded,
            rawRows,
            dailyBars: bars.length,
            dateRange: computeDateRange(bars),
            hasOi: bars.some((b) => (b.oi ?? 0) > 0),
            elapsedMs: Date.now() - t0,
            error: errors.length ? `${errors.length} year(s) skipped: ${errors[0]}` : undefined,
          },
        };
      }

      if (id === 'trademarkk_1m') {
        let targetExpiries: string[];
        if (req.trademarkkExpiry) {
          targetExpiries = [req.trademarkkExpiry];
        } else {
          const allExpiries = await listTrademarkkExpiries(symbol, fetchImpl);
          targetExpiries = pickMatchingExpiries(allExpiries, clampedStart, clampedEnd, symbol === 'SENSEX' ? 4 : 3);
        }
        if (targetExpiries.length === 0) {
          throw new Error(`No expiry Parquet files found in thetrademarkk for ${symbol}.`);
        }
        const results = await Promise.allSettled(
          targetExpiries.map((exp) => fetchTrademarkkExpiryDaily(symbol, exp, fetchImpl))
        );
        const bars: VaultOptionBar[] = [];
        const filesLoaded: string[] = [];
        let rawRows = 0;
        const errors: string[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled') {
            for (const b of r.value.bars) bars.push(b);
            rawRows += r.value.rawRows;
            filesLoaded.push(r.value.filePath);
          } else {
            errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
          }
        }
        if (bars.length === 0) {
          throw new Error(errors[0] || `No rows returned from thetrademarkk for ${symbol}.`);
        }
        return {
          id,
          bars,
          summary: {
            id,
            label: meta.shortName,
            repoId: meta.repoId,
            license: meta.license,
            granularity: meta.granularity,
            independenceGroup: meta.independenceGroup,
            ok: true,
            filesLoaded,
            rawRows,
            dailyBars: bars.length,
            dateRange: computeDateRange(bars),
            hasOi: bars.some((b) => (b.oi ?? 0) > 0),
            elapsedMs: Date.now() - t0,
            error: errors.length ? `${errors.length} expiry file(s) skipped.` : undefined,
          },
        };
      }

      // optiondatashop_1m (NIFTY only)
      const allFiles = await listOptionDataShopFiles(fetchImpl);
      const maxFiles = Math.max(1, Math.min(req.optionDataShopMaxFiles ?? 2, 5));
      const targetFiles = allFiles.slice(0, maxFiles);
      if (targetFiles.length === 0) {
        throw new Error('No Parquet files listed in Optiondatashop repository.');
      }
      const results = await Promise.allSettled(
        targetFiles.map((f) => fetchOptionDataShopDaily(f, fetchImpl))
      );
      const bars: VaultOptionBar[] = [];
      const filesLoaded: string[] = [];
      let rawRows = 0;
      const errors: string[] = [];
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const b of r.value.bars) bars.push(b);
          rawRows += r.value.rawRows;
          filesLoaded.push(r.value.filePath);
        } else {
          errors.push(r.reason instanceof Error ? r.reason.message : String(r.reason));
        }
      }
      if (bars.length === 0) {
        throw new Error(errors[0] || 'No rows returned from Optiondatashop.');
      }
      return {
        id,
        bars,
        summary: {
          id,
          label: meta.shortName,
          repoId: meta.repoId,
          license: meta.license,
          granularity: meta.granularity,
          independenceGroup: meta.independenceGroup,
          ok: true,
          filesLoaded,
          rawRows,
          dailyBars: bars.length,
          dateRange: computeDateRange(bars),
          hasOi: bars.some((b) => (b.oi ?? 0) > 0),
          elapsedMs: Date.now() - t0,
          error: errors.length ? `${errors.length} file(s) skipped.` : undefined,
        },
      };
    } catch (err) {
      return {
        id,
        bars: [],
        summary: {
          id,
          label: meta.shortName,
          repoId: meta.repoId,
          license: meta.license,
          granularity: meta.granularity,
          independenceGroup: meta.independenceGroup,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          filesLoaded: [],
          rawRows: 0,
          dailyBars: 0,
          dateRange: null,
          hasOi: false,
          elapsedMs: Date.now() - t0,
        },
      };
    }
  });

  const settled = await Promise.all(tasks);
  const succeeded = settled.filter((s) => s.summary.ok && s.bars.length > 0);
  if (succeeded.length === 0) {
    const firstErr = settled.map((s) => `${s.summary.label}: ${s.summary.error || 'no rows'}`).join(' | ');
    throw new Error(`All selected Hugging Face sources failed. ${firstErr}`);
  }

  // Prefer pavan2pk_daily -> rissin_daily -> trademarkk_1m -> optiondatashop_1m as primary
  const priorityOrder: HfSourceId[] = ['pavan2pk_daily', 'rissin_daily', 'trademarkk_1m', 'optiondatashop_1m'];
  succeeded.sort((a, b) => priorityOrder.indexOf(a.id) - priorityOrder.indexOf(b.id));
  const primary = succeeded[0];
  const secondaries = settled.filter((s) => s.id !== primary.id);

  const report = verifyOptionSources(primary, secondaries);
  const primaryMeta = HF_SOURCE_MAP[primary.id];

  return {
    bars: primary.bars,
    primarySourceId: primary.id,
    primarySourceLabel: `${primaryMeta.label} [Community/Third-Party]`,
    dateRange: primary.summary.dateRange,
    report,
  };
}
