import {
  FNO_SYMBOL_MAP,
  setRuntimeHolidays,
  setRuntimeMarketRules,
  type ExchangeHoliday,
  type McxHoliday,
} from './fnoCore';
import {
  computeRulesVersionHash,
  rulesAsOf,
  setActiveRulesStore,
  type MarketRuleRow,
  type MarketRulesStore,
  type ResolvedRulesAsOf,
  type RuleCompletenessEntry,
} from './rulesResolver';
import type {
  RulesFreshnessResult,
  RulesSyncSourceReport,
  RulesSyncStatusFile,
} from './rulesFreshness';

export {
  rulesAsOf,
  type MarketRuleRow,
  type ResolvedRulesAsOf,
  type RuleCompletenessEntry,
  type RulesFreshnessResult,
  type RulesSyncSourceReport,
  type RulesSyncStatusFile,
};

export interface EmergencyClosureOverride {
  id: string;
  date: string;
  exchange: 'NSE' | 'BSE' | 'MCX' | 'ALL';
  name: string;
  sourceUrl: string;
  reason: string;
  morningClosed?: boolean;
  eveningClosed?: boolean;
  createdAt: string;
}

export type MarketRulesConfig = MarketRulesStore;

export interface ConfigAuditWarning {
  file: 'config/market-rules.json' | 'config/calendar-events.json';
  type: 'stale_verified' | 'effective_no_newer';
  key: string;
  effectiveFrom?: string;
  lastVerified?: string;
  ageDays?: number;
  message: string;
}

export interface MarketRulesApiResponse {
  ok: boolean;
  rules: MarketRulesConfig;
  defaults: MarketRulesConfig;
  hasOverride: boolean;
  overridePath: string;
  staleness: Record<string, { badge: 'ok' | 'amber' | 'red'; reason: string | null }>;
  persistenceNotice: string;
  storage?: {
    mode: 'file' | 'database';
    isTemporary: boolean;
    description: string;
    warning: string | null;
  };
  audit?: {
    checkedAt: string;
    warningCount: number;
    warnings: ConfigAuditWarning[];
    unverifiedCalendarEvents: number;
    unverifiedHolidays: number;
  };
  syncStatus?: RulesSyncStatusFile;
  freshness?: RulesFreshnessResult;
  rulesLastUpdated?: string | null;
  emergencyOverrides?: EmergencyClosureOverride[];
}

export type MarketRulesLoadStatus = 'loading' | 'loaded' | 'error';

export interface MarketRulesRuntimeState {
  status: MarketRulesLoadStatus;
  loaded: boolean;
  error: string | null;
  rules: MarketRulesConfig | null;
  rulesVersion: string | null;
  warnings: ConfigAuditWarning[];
  syncStatus: RulesSyncStatusFile | null;
  freshness: RulesFreshnessResult | null;
  rulesLastUpdated: string | null;
}

let state: MarketRulesRuntimeState = {
  status: 'loading',
  loaded: false,
  error: null,
  rules: null,
  rulesVersion: null,
  warnings: [],
  syncStatus: null,
  freshness: null,
  rulesLastUpdated: null,
};

type Listener = (next: MarketRulesRuntimeState) => void;
const listeners = new Set<Listener>();

function emitState() {
  for (const fn of listeners) fn(state);
}

export function subscribeMarketRules(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getMarketRulesState(): MarketRulesRuntimeState {
  return state;
}

export function getCachedMarketRules(): MarketRulesConfig | null {
  return state.rules;
}

export function lookupRuleValue(
  rules: MarketRulesConfig | null,
  group: string,
  key: string,
  tradeDateIso?: string
): number | null {
  if (!rules) return null;
  const rows = rules.groups[group] || [];
  const d = (tradeDateIso || new Date().toISOString().slice(0, 10)).slice(0, 10);
  let best: MarketRuleRow | null = null;
  for (const r of rows) {
    if (r.key !== key) continue;
    if (r.effectiveTo && r.effectiveTo < d) continue;
    if (
      r.effectiveFrom <= d &&
      (!best ||
        r.effectiveFrom > best.effectiveFrom ||
        (r.effectiveFrom === best.effectiveFrom && (r.revision || 1) >= (best.revision || 1)))
    ) {
      best = r;
    }
  }
  return best && typeof best.value === 'number' ? best.value : null;
}

export function clearMarketRulesFromRuntime(errorMessage: string): void {
  setActiveRulesStore(null);
  setRuntimeMarketRules(null);
  for (const spec of Object.values(FNO_SYMBOL_MAP)) {
    spec.lotSize = null;
  }
  if (typeof window !== 'undefined') {
    delete (window as unknown as { TD_MARKET_RULES?: MarketRulesConfig; TD_RULES_AS_OF?: typeof rulesAsOf }).TD_MARKET_RULES;
    delete (window as unknown as { TD_RULES_AS_OF?: typeof rulesAsOf }).TD_RULES_AS_OF;
  }
  state = {
    status: 'error',
    loaded: false,
    error: errorMessage,
    rules: null,
    rulesVersion: null,
    warnings: [],
    syncStatus: null,
    freshness: null,
    rulesLastUpdated: null,
  };
  emitState();
}

export function applyMarketRulesToRuntime(
  rules: MarketRulesConfig,
  warnings: ConfigAuditWarning[] = [],
  syncMeta?: { syncStatus?: RulesSyncStatusFile; freshness?: RulesFreshnessResult; rulesLastUpdated?: string | null }
): void {
  const version = rules.rulesVersion || computeRulesVersionHash(rules);
  const withVersion: MarketRulesConfig = { ...rules, rulesVersion: version };
  setActiveRulesStore(withVersion);
  setRuntimeMarketRules(withVersion as Parameters<typeof setRuntimeMarketRules>[0]);
  setRuntimeHolidays({
    exchangeHolidays: withVersion.exchangeHolidays as ExchangeHoliday[],
    mcxHolidays: withVersion.mcxHolidays as McxHoliday[] | undefined,
  });

  // Sync index & MCX lot sizes / strike steps strictly via rulesAsOf
  const today = new Date().toISOString().slice(0, 10);
  for (const [id, spec] of Object.entries(FNO_SYMBOL_MAP)) {
    const resolved = rulesAsOf(today, id, { rules: withVersion });
    spec.lotSize = resolved.lotSize && resolved.lotSize > 0 ? resolved.lotSize : null;
    if (resolved.strikeStep && resolved.strikeStep > 0) spec.strikeStep = resolved.strikeStep;
  }

  // Expose on window for td-core.js (slippage, charges & single rulesAsOf resolver)
  if (typeof window !== 'undefined') {
    (window as unknown as { TD_MARKET_RULES?: MarketRulesConfig }).TD_MARKET_RULES = withVersion;
    (window as unknown as { TD_RULES_AS_OF?: typeof rulesAsOf }).TD_RULES_AS_OF = (date, inst, opts) =>
      rulesAsOf(date, inst, { ...opts, rules: withVersion });
  }

  state = {
    status: 'loaded',
    loaded: true,
    error: null,
    rules: withVersion,
    rulesVersion: version,
    warnings,
    syncStatus: syncMeta?.syncStatus ?? state.syncStatus,
    freshness: syncMeta?.freshness ?? state.freshness,
    rulesLastUpdated: syncMeta?.rulesLastUpdated ?? syncMeta?.freshness?.lastUpdated ?? state.rulesLastUpdated,
  };
  emitState();
}

export async function fetchAndApplyMarketRules(): Promise<MarketRulesApiResponse | null> {
  try {
    const resp = await fetch('/api/config/rules', { cache: 'no-store' });
    if (!resp.ok) {
      clearMarketRulesFromRuntime(`HTTP ${resp.status} loading /api/config/rules`);
      return null;
    }
    const data = (await resp.json()) as MarketRulesApiResponse;
    if (data?.ok && data.rules) {
      applyMarketRulesToRuntime(data.rules, data.audit?.warnings || [], {
        syncStatus: data.syncStatus,
        freshness: data.freshness,
        rulesLastUpdated: data.rulesLastUpdated,
      });
      return data;
    }
    clearMarketRulesFromRuntime('Invalid response from /api/config/rules');
    return null;
  } catch (err) {
    clearMarketRulesFromRuntime(err instanceof Error ? err.message : 'Network error loading /api/config/rules');
    return null;
  }
}
