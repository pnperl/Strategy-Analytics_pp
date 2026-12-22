import fs from 'node:fs';
import path from 'node:path';
import { loadEffectiveMarketRules } from './marketRules';

export interface ConfigAuditWarning {
  file: 'config/market-rules.json' | 'config/calendar-events.json';
  type: 'stale_verified' | 'effective_no_newer';
  key: string;
  effectiveFrom?: string;
  lastVerified?: string;
  ageDays?: number;
  message: string;
}

export interface ConfigAuditReport {
  checkedAt: string;
  todayIst: string;
  warningCount: number;
  warnings: ConfigAuditWarning[];
  unverifiedCalendarEvents: number;
  unverifiedHolidays: number;
}

const CALENDAR_PATH = path.resolve(process.cwd(), 'config/calendar-events.json');
const AUDIT_INTERVAL_MS = 5 * 60_000;
const STALE_DAYS = 90;

let latestReport: ConfigAuditReport | null = null;
let auditTimer: ReturnType<typeof setInterval> | null = null;

function todayIstIso(): string {
  return new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
}

function diffDays(todayIso: string, dateIso: string): number {
  const a = Date.parse(`${todayIso}T00:00:00Z`);
  const b = Date.parse(`${dateIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.floor((a - b) / 86_400_000);
}

export function runConfigAudit(referenceTodayIso?: string): ConfigAuditReport {
  const today = referenceTodayIso || todayIstIso();
  const warnings: ConfigAuditWarning[] = [];

  // 1. Check config/market-rules.json (merged with any saved override)
  try {
    const { rules } = loadEffectiveMarketRules();
    for (const [groupName, rows] of Object.entries(rules.groups)) {
      const latestByKey = new Map<string, string>();
      for (const r of rows) {
        const prev = latestByKey.get(r.key);
        if (!prev || r.effectiveFrom > prev) latestByKey.set(r.key, r.effectiveFrom);
      }
      for (const r of rows) {
        const ageDays = diffDays(today, r.lastVerified);
        if (ageDays > STALE_DAYS) {
          warnings.push({
            file: 'config/market-rules.json',
            type: 'stale_verified',
            key: `${groupName}.${r.key}`,
            effectiveFrom: r.effectiveFrom,
            lastVerified: r.lastVerified,
            ageDays,
            message: `${groupName}.${r.key} (eff ${r.effectiveFrom}) lastVerified ${r.lastVerified} is ${ageDays}d old (> ${STALE_DAYS}d).`,
          });
        }
        const isLatest = latestByKey.get(r.key) === r.effectiveFrom;
        if (isLatest && r.effectiveFrom <= today) {
          warnings.push({
            file: 'config/market-rules.json',
            type: 'effective_no_newer',
            key: `${groupName}.${r.key}`,
            effectiveFrom: r.effectiveFrom,
            lastVerified: r.lastVerified,
            ageDays,
            message: `${groupName}.${r.key} effectiveFrom ${r.effectiveFrom} has passed with no newer row scheduled.`,
          });
        }
      }
    }
  } catch (err) {
    warnings.push({
      file: 'config/market-rules.json',
      type: 'stale_verified',
      key: 'config_load_error',
      message: `Failed to audit market-rules.json: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  // 2. Check config/calendar-events.json
  let unverifiedCalendarEvents = 0;
  let unverifiedHolidays = 0;
  try {
    const raw = JSON.parse(fs.readFileSync(CALENDAR_PATH, 'utf8')) as {
      lastVerified?: string;
      events?: Array<{ date?: string; title?: string; source?: string; lastVerified?: string }>;
      exchangeHolidays?: Array<{ date?: string; name?: string; source?: string }>;
    };
    if (raw.lastVerified) {
      const topAge = diffDays(today, raw.lastVerified);
      if (topAge > STALE_DAYS) {
        warnings.push({
          file: 'config/calendar-events.json',
          type: 'stale_verified',
          key: 'calendar.lastVerified',
          lastVerified: raw.lastVerified,
          ageDays: topAge,
          message: `calendar-events.json lastVerified ${raw.lastVerified} is ${topAge}d old (> ${STALE_DAYS}d).`,
        });
      }
    }
    for (const ev of raw.events || []) {
      if (String(ev.source || 'unverified').toLowerCase() === 'unverified') {
        unverifiedCalendarEvents++;
      }
      if (ev.lastVerified) {
        const ageDays = diffDays(today, ev.lastVerified);
        if (ageDays > STALE_DAYS) {
          warnings.push({
            file: 'config/calendar-events.json',
            type: 'stale_verified',
            key: `event.${ev.date || 'unknown'}`,
            lastVerified: ev.lastVerified,
            ageDays,
            message: `Calendar event "${ev.title || ev.date}" lastVerified ${ev.lastVerified} is ${ageDays}d old (> ${STALE_DAYS}d).`,
          });
        }
      }
    }
    for (const h of raw.exchangeHolidays || []) {
      if (String(h.source || 'unverified').toLowerCase() === 'unverified') {
        unverifiedHolidays++;
      }
    }
  } catch (err) {
    warnings.push({
      file: 'config/calendar-events.json',
      type: 'stale_verified',
      key: 'calendar_load_error',
      message: `Failed to audit calendar-events.json: ${err instanceof Error ? err.message : String(err)}`,
    });
  }

  const report: ConfigAuditReport = {
    checkedAt: new Date().toISOString(),
    todayIst: today,
    warningCount: warnings.length,
    warnings,
    unverifiedCalendarEvents,
    unverifiedHolidays,
  };
  latestReport = report;
  return report;
}

export function getConfigAuditStatus(): ConfigAuditReport {
  return latestReport || runConfigAudit();
}

export function startConfigAuditLoop(): void {
  const report = runConfigAudit();
  if (report.warningCount > 0) {
    const staleCount = report.warnings.filter((w) => w.type === 'stale_verified').length;
    const effCount = report.warnings.filter((w) => w.type === 'effective_no_newer').length;
    console.warn(
      `[TradeDesk Config Audit] ${report.warningCount} warning(s) (${staleCount} stale >90d, ${effCount} effectiveFrom passed with no newer row; ${report.unverifiedCalendarEvents} unverified events, ${report.unverifiedHolidays} unverified holidays).`
    );
  } else {
    console.log('[TradeDesk Config Audit] All market rules and calendar dates verified within 90 days.');
  }
  if (auditTimer) return;
  auditTimer = setInterval(() => {
    const next = runConfigAudit();
    if (next.warningCount > 0) {
      const staleCount = next.warnings.filter((w) => w.type === 'stale_verified').length;
      if (staleCount > 0) {
        console.warn(`[TradeDesk Config Audit] Periodic check: ${staleCount} stale (>90d) config value(s) detected.`);
      }
    }
  }, AUDIT_INTERVAL_MS);
  auditTimer.unref();
}
