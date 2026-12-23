import React, { useEffect, useState } from 'react';
import { Download, RefreshCw, Send, Sparkles } from 'lucide-react';
import {
  type DirectionScoreResult,
  type GuardrailEvaluation,
  type MultiTfSrReport,
  type OptionChainSnapshot,
  FNO_SYMBOLS,
  QUOTE_MAX_AGE_MS,
  formatOptPx,
  getMarketSession,
  isQuoteFresh,
  selectActiveExpiry,
} from '../../lib/fnoCore';
import type { PaperOrderDraft } from '../../context/PaperContext';
import { exportCsv, exportJson, exportTextReport } from '../../lib/exportUtils';
import { authFetch } from '../../lib/authClient';

interface AiTelemetry {
  configured: boolean;
  activeModel: string;
  cacheHits: number;
  dedupeHits: number;
  fastPathSkips: number;
  models: Array<{
    model: string;
    rpm: number;
    cooldownSec: number;
    calls: number;
    errors: number;
    lastError: string | null;
  }>;
}

interface TradePlan {
  action: 'BUY_CE' | 'BUY_PE' | 'WAIT';
  direction: 'BULL' | 'BEAR' | 'NEUTRAL';
  confidence: number;
  suggestedStrike: string;
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  riskReward: number;
  rationale: string[];
  riskWarnings: string[];
  modelUsed: string;
  estimateLabel?: string;
  cached?: boolean;
  fastPath?: boolean;
}

interface MarketScanRes {
  summary: string;
  topPicks: Array<{
    symbol: string;
    action: 'BUY_CE' | 'BUY_PE' | 'WAIT';
    confidence: number;
    strike: string;
    reason: string;
  }>;
  fastPathSkipped: number;
  modelUsed: string;
  cached: boolean;
}

interface AiAdvisorPanelProps {
  chain: OptionChainSnapshot;
  direction: DirectionScoreResult;
  srReport: MultiTfSrReport;
  guardrail: GuardrailEvaluation;
  liveSpotPrices: Record<string, { ltp: number; pct: number; prev: number; t?: number }>;
  autoRollLowDte: boolean;
  slPct: number;
  targetPct: number;
  onSendToPaper: (draft: PaperOrderDraft) => void;
}

export const AiAdvisorPanel: React.FC<AiAdvisorPanelProps> = ({
  chain,
  direction,
  srReport,
  guardrail,
  liveSpotPrices,
  autoRollLowDte,
  slPct,
  targetPct,
  onSendToPaper,
}) => {
  const [telemetry, setTelemetry] = useState<AiTelemetry | null>(null);
  const [plan, setPlan] = useState<TradePlan | null>(null);
  const [scan, setScan] = useState<MarketScanRes | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [loadingScan, setLoadingScan] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTelemetry = async () => {
    try {
      const resp = await authFetch('/api/ai/telemetry');
      if (resp.ok) setTelemetry(await resp.json());
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    fetchTelemetry();
  }, []);

  const session = getMarketSession(chain.spec.marketGroup);
  const isSynthetic = Boolean(chain.synthetic);
  const isStale = session.isOpen && !isQuoteFresh(chain.updatedAt, QUOTE_MAX_AGE_MS);
  const aiBlockedReason = isSynthetic
    ? 'AI Advisor is disabled on SAMPLE/synthetic data.'
    : isStale
    ? 'AI Advisor is disabled: live quote is older than 60s during market hours.'
    : chain.spot <= 0
    ? 'No live spot quote available.'
    : null;

  const handleSinglePlan = async (forceBypassFastPath = false) => {
    if (aiBlockedReason) {
      setError(aiBlockedReason);
      return;
    }
    setLoadingPlan(true);
    setError(null);
    try {
      const resp = await authFetch('/api/ai/trade-plan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: chain.symbol,
          spot: chain.spot,
          dayChgPct: chain.dayChgPct,
          pcr: chain.pcr,
          maxPain: chain.maxPainStrike,
          expiry: chain.expiry.shortLabel,
          dte: chain.expiry.dte,
          bias: direction.bias,
          score: direction.score,
          confidence: direction.confidence,
          rsi14: direction.rsi14,
          ema9: direction.ema9,
          ema21: direction.ema21,
          oiFlow: direction.oiFlowLabel,
          nearestS1: srReport.nearestSupport?.level ?? null,
          nearestR1: srReport.nearestResistance?.level ?? null,
          suggestedContract: guardrail.suggestedLeg?.contractSymbol ?? null,
          suggestedLtp: guardrail.suggestedLeg?.ltp ?? null,
          suggestedDelta: guardrail.suggestedLeg?.delta ?? null,
          slPct: guardrail.effectiveSlPct || slPct,
          targetPct: guardrail.effectiveTargetPct || targetPct,
          fastPathReason: !forceBypassFastPath && guardrail.skipAiCall ? guardrail.guardrailNote : null,
          synthetic: isSynthetic,
          quoteTs: chain.updatedAt,
        }),
      });
      const data = await resp.json();
      if (data.telemetry) setTelemetry(data.telemetry);
      if (!resp.ok || !data.ok) throw new Error(data.error || 'AI trade plan failed');
      setPlan(data.plan);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach AI advisor.');
    } finally {
      setLoadingPlan(false);
    }
  };

  const handleMarketScan = async () => {
    if (isSynthetic) {
      setError('AI Market Scan is disabled on SAMPLE/synthetic data.');
      return;
    }
    setLoadingScan(true);
    setError(null);
    try {
      const items = FNO_SYMBOLS.slice(0, 10)
        .map((spec) => {
          const q = liveSpotPrices[spec.id];
          if (!q || !Number.isFinite(q.ltp) || q.ltp <= 0) return null;
          const sess = getMarketSession(spec.marketGroup);
          if (sess.isOpen && !isQuoteFresh(q.t, QUOTE_MAX_AGE_MS)) return null;
          const exp = selectActiveExpiry(spec, null, autoRollLowDte);
          const bias = q.pct > 0.35 ? 'BULL' : q.pct < -0.35 ? 'BEAR' : 'NEUTRAL';
          const blockedReason = !sess.isOpen
            ? sess.label
            : bias === 'NEUTRAL'
            ? 'Sideways / flat move'
            : null;
          return {
            symbol: spec.id,
            spot: q.ltp,
            dayChgPct: q.pct || 0,
            pcr: spec.id === chain.symbol ? chain.pcr : 0,
            bias,
            score: bias === 'BULL' ? 2 : bias === 'BEAR' ? -2 : 0,
            confidence: 0,
            dte: exp.dte,
            oiFlow: spec.id === chain.symbol ? direction.oiFlowLabel : 'Spot Only',
            contract: null,
            ltp: null,
            blockedReason,
            synthetic: false,
            quoteTs: q.t ?? null,
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (!items.length) {
        throw new Error('No fresh live quotes (<=60s in market hours) available for AI market scan.');
      }

      const resp = await authFetch('/api/ai/market-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items, synthetic: false }),
      });
      const data = await resp.json();
      if (data.telemetry) setTelemetry(data.telemetry);
      if (!resp.ok || !data.ok) throw new Error(data.error || 'AI market scan failed');
      setScan(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to run AI scan.');
    } finally {
      setLoadingScan(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-50 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-amber-500" />
            AI Trade Advisor &amp; Market Scan
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Zero-token deterministic fast-path skips LLM calls when guardrails block entry. Auto-failover between fast lite &amp; backup models.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            disabled={loadingPlan || Boolean(aiBlockedReason)}
            title={aiBlockedReason || undefined}
            onClick={() => handleSinglePlan(false)}
            className="h-8 px-3 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {loadingPlan ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            Analyze {chain.symbol}
          </button>
          <button
            type="button"
            disabled={loadingPlan || Boolean(aiBlockedReason)}
            onClick={() => handleSinglePlan(true)}
            title={aiBlockedReason || 'Bypass local fast-path and request full AI review'}
            className="h-8 px-2.5 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer disabled:opacity-50"
          >
            Force AI Review
          </button>
          <button
            type="button"
            disabled={loadingScan || isSynthetic}
            title={isSynthetic ? 'Disabled on synthetic data' : undefined}
            onClick={handleMarketScan}
            className="h-8 px-3 rounded-md border border-slate-300 dark:border-[#23314c] bg-white dark:bg-[#131c2e] hover:bg-slate-50 dark:hover:bg-[#1b2740] text-xs font-semibold text-slate-800 dark:text-slate-100 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            {loadingScan ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : null}
            Scan 10 F&amp;O/MCX Symbols
          </button>
        </div>
      </div>

      {aiBlockedReason && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
          {aiBlockedReason}
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Single-Trade Plan Card */}
      {plan && (
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold">
              <span
                className={
                  plan.action === 'BUY_CE'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : plan.action === 'BUY_PE'
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-amber-600 dark:text-amber-400'
                }
              >
                {plan.action} · {plan.direction}
              </span>
              <span className="font-mono-num text-xs font-normal text-slate-500">
                Confidence {plan.confidence}% · Model: {plan.modelUsed}
                {plan.cached ? ' (cached WAIT)' : ''}
              </span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const md = [
                    `# ${chain.symbol} Trade Plan (${plan.action} · ${plan.direction})`,
                    `- Confidence: ${plan.confidence}%`,
                    `- Strike: ${plan.suggestedStrike}`,
                    `- Entry: ₹${formatOptPx(plan.entryPrice)}`,
                    `- Stop-Loss: ${plan.stopLoss > 0 ? `₹${formatOptPx(plan.stopLoss)}` : '–'}`,
                    `- Target: ${plan.targetPrice > 0 ? `₹${formatOptPx(plan.targetPrice)}` : '–'}`,
                    `- R:R: ${plan.riskReward > 0 ? `${plan.riskReward} : 1` : '–'}`,
                    `- Model: ${plan.modelUsed}`,
                    '',
                    '## Rationale',
                    ...plan.rationale.map((r) => `- ${r}`),
                    '',
                    '## Risk Warnings',
                    ...plan.riskWarnings.map((w) => `- ${w}`),
                  ].join('\n');
                  exportTextReport(`${chain.symbol}_trade_plan.md`, md);
                }}
                className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" /> MD
              </button>
              <button
                type="button"
                onClick={() =>
                  exportCsv(`${chain.symbol}_trade_plan.csv`, [
                    ['Symbol', 'Expiry', 'Spot', 'Action', 'Direction', 'Confidence', 'Strike', 'Entry', 'StopLoss', 'Target', 'RiskReward', 'Model', 'Rationale', 'RiskWarnings'],
                    [
                      chain.symbol, chain.expiry.dateIso, chain.spot, plan.action, plan.direction,
                      plan.confidence, plan.suggestedStrike, plan.entryPrice, plan.stopLoss,
                      plan.targetPrice, plan.riskReward, plan.modelUsed,
                      plan.rationale.join(' | '), plan.riskWarnings.join(' | '),
                    ],
                  ])
                }
                className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" /> CSV
              </button>
              <button
                type="button"
                onClick={() => exportJson(`${chain.symbol}_trade_plan.json`, { symbol: chain.symbol, expiry: chain.expiry.dateIso, spot: chain.spot, plan })}
                className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 cursor-pointer"
              >
                JSON
              </button>
            {plan.action !== 'WAIT' && guardrail.suggestedLeg && !aiBlockedReason && chain.spec.lotSize !== null && chain.spec.lotSize > 0 && (
              <button
                type="button"
                onClick={() => {
                  const leg = guardrail.suggestedLeg!;
                  const lot = chain.spec.lotSize!;
                  onSendToPaper({
                    symbol: chain.symbol,
                    contractSymbol: leg.contractSymbol,
                    side: 'BUY',
                    qty: lot,
                    lots: 1,
                    lotSize: lot,
                    isOption: true,
                    optionType: leg.type,
                    strike: leg.strike,
                    expiryIso: chain.expiry.dateIso,
                    dte: chain.expiry.dte,
                    price: plan.entryPrice || leg.ltp,
                    sl: plan.stopLoss || Number((leg.ltp * (1 - slPct / 100)).toFixed(2)),
                    target: plan.targetPrice || Number((leg.ltp * (1 + targetPct / 100)).toFixed(2)),
                    segment: chain.spec.segment,
                    note: `AI Advisor (${plan.modelUsed})`,
                  });
                }}
                className="h-7 px-3 rounded-md bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Send className="w-3 h-3" /> Send to Paper Trader
              </button>
            )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs font-mono-num">
            <div className="rounded border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-[10px] font-sans text-slate-500">Strike</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5 truncate">{plan.suggestedStrike}</div>
            </div>
            <div className="rounded border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-[10px] font-sans text-slate-500">Entry (locked LTP)</div>
              <div className="font-semibold mt-0.5">₹{formatOptPx(plan.entryPrice)}</div>
            </div>
            <div className="rounded border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-[10px] font-sans text-slate-500">Stop-Loss ({plan.estimateLabel || 'model estimate'})</div>
              <div className="font-semibold text-rose-600 dark:text-rose-400 mt-0.5">{plan.stopLoss > 0 ? `₹${formatOptPx(plan.stopLoss)}` : '–'}</div>
            </div>
            <div className="rounded border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-[10px] font-sans text-slate-500">Target ({plan.estimateLabel || 'model estimate'})</div>
              <div className="font-semibold text-emerald-600 dark:text-emerald-400 mt-0.5">{plan.targetPrice > 0 ? `₹${formatOptPx(plan.targetPrice)}` : '–'}</div>
            </div>
            <div className="rounded border border-slate-200 dark:border-[#23314c] p-2">
              <div className="text-[10px] font-sans text-slate-500">R:R ({plan.estimateLabel || 'model estimate'})</div>
              <div className="font-semibold text-amber-600 dark:text-amber-400 mt-0.5">{plan.riskReward > 0 ? `${plan.riskReward} : 1` : '–'}</div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div>
              <div className="font-semibold text-slate-700 dark:text-slate-200 mb-1">Rationale</div>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                {plan.rationale.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
            <div>
              <div className="font-semibold text-rose-600 dark:text-rose-400 mb-1">Risk Warnings</div>
              <ul className="list-disc pl-4 space-y-1 text-slate-600 dark:text-slate-300">
                {plan.riskWarnings.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </div>
          </div>
        </div>
      )}

      {/* Multi-Symbol Market Scan Result */}
      {scan && (
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-white dark:bg-[#0f1623] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-900 dark:text-slate-100">Market Scan Summary</span>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono-num text-[11px] text-slate-500">
                Fast-path skipped {scan.fastPathSkipped} · Model: {scan.modelUsed}
              </span>
              <button
                type="button"
                onClick={() =>
                  exportCsv(`ai_market_scan_${new Date().toISOString().slice(0, 10)}.csv`, [
                    ['Symbol', 'Action', 'Confidence', 'Strike', 'Reason'],
                    ...scan.topPicks.map((p) => [p.symbol, p.action, p.confidence, p.strike, p.reason]),
                  ])
                }
                className="h-7 px-2 rounded-md border border-slate-300 dark:border-[#23314c] bg-slate-100 dark:bg-[#19253b] text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" /> CSV
              </button>
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300">{scan.summary}</p>
          <div className="overflow-x-auto border border-slate-200 dark:border-[#23314c] rounded-lg">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100 dark:bg-[#19253b] text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-[#23314c]">
                  <th className="px-3 py-1.5 text-left">Symbol</th>
                  <th className="px-3 py-1.5 text-left">Action</th>
                  <th className="px-3 py-1.5 text-right">Conf</th>
                  <th className="px-3 py-1.5 text-left">Strike</th>
                  <th className="px-3 py-1.5 text-left">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-[#1c2840]">
                {scan.topPicks.map((p, i) => (
                  <tr key={i}>
                    <td className="px-3 py-1.5 font-mono-num font-bold">{p.symbol}</td>
                    <td className={`px-3 py-1.5 font-mono-num font-semibold ${p.action === 'BUY_CE' ? 'text-emerald-600 dark:text-emerald-400' : p.action === 'BUY_PE' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500'}`}>
                      {p.action}
                    </td>
                    <td className="px-3 py-1.5 text-right font-mono-num">{p.confidence}%</td>
                    <td className="px-3 py-1.5 font-mono-num">{p.strike}</td>
                    <td className="px-3 py-1.5 text-slate-600 dark:text-slate-300">{p.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AI Reliability Telemetry Strip */}
      {telemetry && (
        <div className="border border-slate-200 dark:border-[#23314c] rounded-lg bg-slate-50 dark:bg-[#0f1623] p-3 flex flex-wrap items-center justify-between gap-3 text-[11px] font-mono-num text-slate-600 dark:text-slate-300">
          <div className="flex flex-wrap items-center gap-3">
            <span>Active model: <strong className="text-slate-900 dark:text-slate-100">{telemetry.activeModel}</strong></span>
            <span>Fast-path saved: <strong className="text-emerald-600 dark:text-emerald-400">{telemetry.fastPathSkips}</strong></span>
            <span>WAIT cache hits: <strong>{telemetry.cacheHits}</strong></span>
            <span>Dedupe hits: <strong>{telemetry.dedupeHits}</strong></span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {telemetry.models.map((m) => (
              <span key={m.model} className="text-slate-500">
                {m.model}: {m.rpm} RPM / {m.calls} calls{m.cooldownSec > 0 ? ` (cooldown ${m.cooldownSec}s)` : ''}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
