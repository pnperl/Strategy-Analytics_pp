import { FNO_SYMBOL_MAP, setRuntimeMarketRules } from './fnoCore';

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
  exchangeHolidays: Array<{ date: string; name: string; exchange?: string }>;
  calendarEventsFile?: string;
}

export interface MarketRulesApiResponse {
  ok: boolean;
  rules: MarketRulesConfig;
  defaults: MarketRulesConfig;
  hasOverride: boolean;
  overridePath: string;
  staleness: Record<string, { badge: 'ok' | 'amber' | 'red'; reason: string | null }>;
  persistenceNotice: string;
}

let cachedRules: MarketRulesConfig | null = null;

export function getCachedMarketRules(): MarketRulesConfig | null {
  return cachedRules;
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

export function applyMarketRulesToRuntime(rules: MarketRulesConfig): void {
  cachedRules = rules;
  setRuntimeMarketRules(rules);

  // Also sync index & MCX lot sizes / strike steps into FNO_SYMBOL_MAP for current date
  const today = new Date().toISOString().slice(0, 10);
  for (const [id, spec] of Object.entries(FNO_SYMBOL_MAP)) {
    if (spec.marketGroup === 'INDEX') {
      const lot = lookupRuleValue(rules, 'indexLots', id, today);
      const step = lookupRuleValue(rules, 'indexStrikeSteps', id, today);
      if (lot && lot > 0) spec.lotSize = lot;
      if (step && step > 0) spec.strikeStep = step;
    } else {
      const lot = lookupRuleValue(rules, 'mcxContracts', `${id}.lot`, today);
      const step = lookupRuleValue(rules, 'mcxContracts', `${id}.step`, today);
      if (lot && lot > 0) spec.lotSize = lot;
      if (step && step > 0) spec.strikeStep = step;
    }
  }

  // Expose on window for td-core.js / charge-rates.js compatibility
  if (typeof window !== 'undefined') {
    (window as unknown as { TD_MARKET_RULES?: MarketRulesConfig }).TD_MARKET_RULES = rules;
  }
}

export async function fetchAndApplyMarketRules(): Promise<MarketRulesApiResponse | null> {
  try {
    const resp = await fetch('/api/config/rules', { cache: 'no-store' });
    if (!resp.ok) return null;
    const data = (await resp.json()) as MarketRulesApiResponse;
    if (data?.ok && data.rules) {
      applyMarketRulesToRuntime(data.rules);
      return data;
    }
    return null;
  } catch {
    return null;
  }
}
