import {
  FNO_SYMBOL_MAP,
  setRuntimeHolidays,
  setRuntimeMarketRules,
  type ExchangeHoliday,
  type McxHoliday,
} from './fnoCore';

export interface MarketRuleRow {
  key: string;
  label: string;
  value: number;
  unit?: string;
  effectiveFrom: string;
  source: string;
  lastVerified: string;
  reviewTrigger?: boolean;
}

export interface MarketRulesConfig {
  schemaVersion: number;
  description?: string;
  groups: Record<string, MarketRuleRow[]>;
  exchangeHolidays: ExchangeHoliday[];
  mcxHolidays?: McxHoliday[];
  calendarEventsFile?: string;
}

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
}

export type MarketRulesLoadStatus = 'loading' | 'loaded' | 'error';

export interface MarketRulesRuntimeState {
  status: MarketRulesLoadStatus;
  loaded: boolean;
  error: string | null;
  rules: MarketRulesConfig | null;
  warnings: ConfigAuditWarning[];
}

let state: MarketRulesRuntimeState = {
  status: 'loading',
  loaded: false,
  error: null,
  rules: null,
  warnings: [],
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
    if (r.effectiveFrom <= d && (!best || r.effectiveFrom >= best.effectiveFrom)) {
      best = r;
    }
  }
  return best ? best.value : null;
}

export function clearMarketRulesFromRuntime(errorMessage: string): void {
  setRuntimeMarketRules(null);
  for (const spec of Object.values(FNO_SYMBOL_MAP)) {
    spec.lotSize = null;
  }
  if (typeof window !== 'undefined') {
    delete (window as unknown as { TD_MARKET_RULES?: MarketRulesConfig }).TD_MARKET_RULES;
  }
  state = {
    status: 'error',
    loaded: false,
    error: errorMessage,
    rules: null,
    warnings: [],
  };
  emitState();
}

export function applyMarketRulesToRuntime(
  rules: MarketRulesConfig,
  warnings: ConfigAuditWarning[] = []
): void {
  setRuntimeMarketRules(rules);
  setRuntimeHolidays({
    exchangeHolidays: rules.exchangeHolidays,
    mcxHolidays: rules.mcxHolidays,
  });

  // Sync index & MCX lot sizes / strike steps strictly from /api/config/rules
  const today = new Date().toISOString().slice(0, 10);
  for (const [id, spec] of Object.entries(FNO_SYMBOL_MAP)) {
    if (spec.marketGroup === 'INDEX') {
      const lot = lookupRuleValue(rules, 'indexLots', id, today);
      const step = lookupRuleValue(rules, 'indexStrikeSteps', id, today);
      spec.lotSize = lot && lot > 0 ? lot : null;
      if (step && step > 0) spec.strikeStep = step;
    } else {
      const lot = lookupRuleValue(rules, 'mcxContracts', `${id}.lot`, today);
      const step = lookupRuleValue(rules, 'mcxContracts', `${id}.step`, today);
      spec.lotSize = lot && lot > 0 ? lot : null;
      if (step && step > 0) spec.strikeStep = step;
    }
  }

  // Expose on window for td-core.js (slippage & charges)
  if (typeof window !== 'undefined') {
    (window as unknown as { TD_MARKET_RULES?: MarketRulesConfig }).TD_MARKET_RULES = rules;
  }

  state = {
    status: 'loaded',
    loaded: true,
    error: null,
    rules,
    warnings,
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
      applyMarketRulesToRuntime(data.rules, data.audit?.warnings || []);
      return data;
    }
    clearMarketRulesFromRuntime('Invalid response from /api/config/rules');
    return null;
  } catch (err) {
    clearMarketRulesFromRuntime(err instanceof Error ? err.message : 'Network error loading /api/config/rules');
    return null;
  }
}
