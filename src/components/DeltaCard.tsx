import React from 'react';
import { ArrowDown, ArrowUp, Minus } from 'lucide-react';
import type { AttemptMetrics } from '../types';

interface DeltaCardProps {
  baseline: AttemptMetrics;
  retry: AttemptMetrics;
  baselineLabel?: string;
  retryLabel?: string;
}

type Direction = 'good' | 'bad' | 'same';

interface MetricRow {
  label: string;
  note: string;
  baseText: string;
  retryText: string;
  deltaText: string;
  direction: Direction;
  extraWarning?: string;
}

function buildMetricRows(base: AttemptMetrics, retry: AttemptMetrics): MetricRow[] {
  const safeBaseTtft = Number.isFinite(base.ttftSec) ? base.ttftSec : 0;
  const safeRetryTtft = Number.isFinite(retry.ttftSec) ? retry.ttftSec : 0;
  const ttftDiff = Number((safeRetryTtft - safeBaseTtft).toFixed(1));
  const ttftDir: Direction = ttftDiff < 0 ? 'good' : ttftDiff > 0 ? 'bad' : 'same';

  const baseRatioPct = Math.round((Number.isFinite(base.speakingRatio) ? base.speakingRatio : 0) * 100);
  const retryRatioPct = Math.round((Number.isFinite(retry.speakingRatio) ? retry.speakingRatio : 0) * 100);
  const ratioDiff = retryRatioPct - baseRatioPct;
  const targetMin = 75;
  const targetMax = 88;
  const distToBand = (val: number) => {
    if (val < targetMin) return targetMin - val;
    if (val > targetMax) return val - targetMax;
    return 0;
  };
  const baseDist = distToBand(baseRatioPct);
  const retryDist = distToBand(retryRatioPct);
  const ratioDir: Direction =
    retryDist < baseDist ? 'good' : retryDist > baseDist ? 'bad' : 'same';
  const ratioWarning =
    retryRatioPct < 65
      ? '明显偏低（停顿较多）'
      : retryRatioPct > 93
        ? '明显偏高（语速过满，缺停顿）'
        : undefined;

  const basePause = Math.max(0, base.longPauseCount || 0);
  const retryPause = Math.max(0, retry.longPauseCount || 0);
  const pauseDiff = retryPause - basePause;
  const pauseDir: Direction = pauseDiff < 0 ? 'good' : pauseDiff > 0 ? 'bad' : 'same';

  const baseFiller = Number.isFinite(base.fillerPerMin) ? base.fillerPerMin : 0;
  const retryFiller = Number.isFinite(retry.fillerPerMin) ? retry.fillerPerMin : 0;
  const fillerDiff = Number((retryFiller - baseFiller).toFixed(1));
  const fillerDir: Direction = fillerDiff < 0 ? 'good' : fillerDiff > 0 ? 'bad' : 'same';

  return [
    {
      label: '开题反应延迟 TTFT',
      note: '越低越好',
      baseText: `${safeBaseTtft.toFixed(1)}s`,
      retryText: `${safeRetryTtft.toFixed(1)}s`,
      deltaText: ttftDiff === 0 ? '0.0s' : `${ttftDiff > 0 ? '+' : ''}${ttftDiff.toFixed(1)}s`,
      direction: ttftDir,
    },
    {
      label: '有效说话占比',
      note: '目标区间 75%–88%',
      baseText: `${baseRatioPct}%`,
      retryText: `${retryRatioPct}%`,
      deltaText: ratioDiff === 0 ? '0%' : `${ratioDiff > 0 ? '+' : ''}${ratioDiff}%`,
      direction: ratioDir,
      extraWarning: ratioWarning,
    },
    {
      label: '≥2s 冷场次数',
      note: '越低越好',
      baseText: `${basePause} 次`,
      retryText: `${retryPause} 次`,
      deltaText: pauseDiff === 0 ? '0' : `${pauseDiff > 0 ? '+' : ''}${pauseDiff}`,
      direction: pauseDir,
    },
    {
      label: '水词密度',
      note: '次 / 分钟 · 越低越好',
      baseText: `${baseFiller.toFixed(1)}`,
      retryText: `${retryFiller.toFixed(1)}`,
      deltaText: fillerDiff === 0 ? '0.0' : `${fillerDiff > 0 ? '+' : ''}${fillerDiff.toFixed(1)}`,
      direction: fillerDir,
    },
  ];
}

export const DeltaCard: React.FC<DeltaCardProps> = ({
  baseline,
  retry,
  baselineLabel = 'Try 1',
  retryLabel = 'Try 2',
}) => {
  const rows = buildMetricRows(baseline, retry);

  return (
    <div className="studio-card overflow-hidden rounded-2xl">
      <div className="grid grid-cols-[1.4fr_0.8fr_0.8fr_0.85fr] border-b border-white/[0.06] bg-white/[0.025] px-4 py-2.5 text-[11px] font-medium text-text-muted">
        <span>核心指标</span>
        <span className="text-right">{baselineLabel}</span>
        <span className="text-right text-accent">{retryLabel}</span>
        <span className="text-right">变化</span>
      </div>

      <div className="divide-y divide-white/[0.05]">
        {rows.map((row) => {
          const badgeCls =
            row.direction === 'good'
              ? 'text-good bg-good/12 border-good/30'
              : row.direction === 'bad'
                ? 'text-bad bg-bad/12 border-bad/30'
                : 'text-text-muted bg-white/[0.03] border-white/[0.08]';

          return (
            <div
              key={row.label}
              className="grid grid-cols-[1.4fr_0.8fr_0.8fr_0.85fr] items-center gap-2 px-4 py-3.5 transition hover:bg-white/[0.02]"
            >
              <div>
                <div className="text-sm font-medium text-text-main">{row.label}</div>
                <div className="mt-0.5 text-[11px] text-text-muted">
                  {row.note}
                  {row.extraWarning && (
                    <span className="ml-2 text-warn-amber">· {row.extraWarning}</span>
                  )}
                </div>
              </div>
              <div className="tabular-nums text-right text-sm text-text-muted">{row.baseText}</div>
              <div className="tabular-nums text-right text-base font-semibold text-text-main">
                {row.retryText}
              </div>
              <div className="flex justify-end">
                <span
                  className={`tabular-nums inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-xs font-medium ${badgeCls}`}
                >
                  {row.direction === 'good' && <ArrowDown className="h-3 w-3" />}
                  {row.direction === 'bad' && <ArrowUp className="h-3 w-3" />}
                  {row.direction === 'same' && <Minus className="h-3 w-3" />}
                  <span>{row.deltaText}</span>
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
