import React from 'react';

export type DataQualityLevel = 'LIVE' | 'DELAYED' | 'EOD' | 'SAMPLE';

interface DataQualityBadgeProps {
  source: string;
  timestamp?: string | number | null;
  level: DataQualityLevel;
  className?: string;
}

export function deriveDataQualityLevel(
  feedMode: string,
  timestamp?: string | number | null,
  isMarketOpen = true
): DataQualityLevel {
  if (feedMode === 'sample') return 'SAMPLE';
  if (feedMode === 'eod') return 'EOD';
  if (timestamp == null) return 'EOD';
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return 'EOD';
  const ageMs = Date.now() - ms;
  if (isMarketOpen && ageMs <= 60_000) return 'LIVE';
  if (ageMs <= 24 * 60 * 60_000) return 'DELAYED';
  return 'EOD';
}

const STYLE_MAP: Record<DataQualityLevel, string> = {
  LIVE: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40',
  DELAYED: 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/40',
  EOD: 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/40',
  SAMPLE: 'bg-violet-500/15 text-violet-700 dark:text-violet-300 border-violet-500/40',
};

export const DataQualityBadge: React.FC<DataQualityBadgeProps> = ({
  source,
  timestamp,
  level,
  className = '',
}) => {
  const tsText = (() => {
    if (!timestamp) return '';
    const d = new Date(timestamp);
    if (!Number.isFinite(d.getTime())) return String(timestamp);
    return d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }) + ' IST';
  })();

  return (
    <span
      title={`Source: ${source}${tsText ? ` · ${tsText}` : ''}`}
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-semibold tracking-wide whitespace-nowrap ${STYLE_MAP[level]} ${className}`}
    >
      <span>{level}</span>
      <span className="opacity-75 font-normal hidden sm:inline">
        {source}
        {tsText ? ` · ${tsText}` : ''}
      </span>
    </span>
  );
};
