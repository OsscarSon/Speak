import React, { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Loader2, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { getAudioBlob } from '../lib/db';
import { analyzeWithGeminiCoach } from '../lib/geminiCoach';
import { getTopicTitleById } from '../lib/promptGenerator';
import { useDrillStore } from '../store/useDrillStore';
import type { AiFeedback, AttemptRecord, DrillMode, DrillSession, WeakItem } from '../types';
import { DeltaCard } from './DeltaCard';
import { TimelineHeatmap } from './TimelineHeatmap';

const MODE_LABELS: Record<DrillMode, string> = {
  impromptu: '即兴快答',
  bilingual_switch: '中切英双刷',
  ppt_roadmap: 'PPT 路标展示',
};

function formatDate(ts: number): string {
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
}

function getCompareAttempts(session: DrillSession): {
  base?: AttemptRecord;
  retry?: AttemptRecord;
} {
  const try1 = session.attempts.find((a) => a.phase === 'try1');
  const bridgeEn = session.attempts.find((a) => a.phase === 'bridge_en');
  const try2 = session.attempts.find((a) => a.phase === 'try2');
  const base = session.mode === 'bilingual_switch' && bridgeEn ? bridgeEn : try1;
  return { base, retry: try2 };
}

interface MiniLineChartProps {
  title: string;
  unit: string;
  values: number[];
  strokeColor: string;
}

const MiniLineChart: React.FC<MiniLineChartProps> = ({
  title,
  unit,
  values,
  strokeColor,
}) => {
  const width = 320;
  const height = 92;
  const padX = 14;
  const padY = 14;

  const { points, maxVal, latest } = useMemo(() => {
    if (values.length === 0) return { points: [] as { x: number; y: number; v: number }[], maxVal: 0, latest: 0 };
    const safeMax = Math.max(1, ...values.map((v) => (Number.isFinite(v) ? v : 0)));
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;
    const pts = values.map((v, idx) => {
      const safeV = Number.isFinite(v) ? v : 0;
      const x =
        values.length === 1 ? width / 2 : padX + (idx / (values.length - 1)) * innerW;
      const y = height - padY - (safeV / safeMax) * innerH;
      return { x, y, v: safeV };
    });
    return { points: pts, maxVal: safeMax, latest: values[values.length - 1] };
  }, [values]);

  const pathD = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');
  const areaD =
    points.length > 1
      ? `${pathD} L ${points[points.length - 1].x.toFixed(1)} ${(height - padY).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`
      : '';
  const gradId = `chart-grad-${strokeColor.replace('#', '')}`;

  return (
    <div className="studio-card rounded-2xl p-4">
      <div className="mb-2 flex items-baseline justify-between">
        <span className="text-xs font-medium text-text-muted">{title}</span>
        <span className="tabular-nums text-sm font-semibold text-text-main">
          {values.length > 0 ? `${latest.toFixed(1)} ${unit}` : '—'}
        </span>
      </div>
      {values.length === 0 ? (
        <div className="flex h-[92px] items-center justify-center text-xs text-text-muted">
          暂无训练数据
        </div>
      ) : (
        <svg viewBox={`0 0 ${width} ${height}`} className="h-[92px] w-full overflow-visible">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.28" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
            </linearGradient>
          </defs>
          <line
            x1={padX}
            y1={padY}
            x2={width - padX}
            y2={padY}
            stroke="rgba(255,255,255,0.06)"
            strokeDasharray="3 3"
          />
          <line
            x1={padX}
            y1={(padY + height - padY) / 2}
            x2={width - padX}
            y2={(padY + height - padY) / 2}
            stroke="rgba(255,255,255,0.04)"
            strokeDasharray="3 3"
          />
          <line
            x1={padX}
            y1={height - padY}
            x2={width - padX}
            y2={height - padY}
            stroke="rgba(255,255,255,0.08)"
          />
          <text x={padX} y={padY - 4} fill="#8B96A8" fontSize="9">
            {maxVal.toFixed(1)}
          </text>
          {areaD && <path d={areaD} fill={`url(#${gradId})`} />}
          {points.length > 1 && (
            <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          )}
          {points.map((pt, idx) => (
            <circle
              key={idx}
              cx={pt.x}
              cy={pt.y}
              r={idx === points.length - 1 ? '4' : '2.8'}
              fill={strokeColor}
              stroke="#0B0D10"
              strokeWidth="1.2"
            />
          ))}
        </svg>
      )}
    </div>
  );
};

interface ExpandedSessionPanelProps {
  session: DrillSession;
}

const PHASE_LABELS: Record<AttemptRecord['phase'], string> = {
  try1: 'Try 1',
  bridge_en: 'English 首遍',
  qa: '突袭追问',
  qa1: '追问 1',
  qa2: '追问 2',
  try2: 'Try 2 重讲',
};

const WEAK_REASON_LABELS: Record<WeakItem['reason'], string> = {
  pause: '冷场停顿',
  filler: '水词偏多',
  ttft: '开题过慢',
};

const HistoryAiTable: React.FC<{ feedback: AiFeedback; fillerPerMin: number }> = ({
  feedback,
  fillerPerMin,
}) => {
  const totalFillers = feedback.fillers.reduce((sum, f) => sum + f.count, 0);
  const prepRows = [
    { key: '观点 Point', ok: feedback.prepCheck.point, note: feedback.prepCheck.pointNote },
    { key: '原因 Reason', ok: feedback.prepCheck.reason, note: feedback.prepCheck.reasonNote },
    { key: '例子 Example', ok: feedback.prepCheck.example, note: feedback.prepCheck.exampleNote },
    { key: '总结 Summary', ok: feedback.prepCheck.summary, note: feedback.prepCheck.summaryNote },
  ];

  return (
    <div className="space-y-3 rounded-xl border border-border-sub bg-bg-card p-3.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="inline-flex items-center gap-1.5 font-semibold text-text-main">
          <Sparkles className="h-3.5 w-3.5 text-accent" />
          AI 诊断总结表
        </span>
        <span className="tabular-nums text-[11px] text-warn-amber">
          水词 {totalFillers} 次 · {fillerPerMin.toFixed(1)}/分
        </span>
      </div>

      {/* 1. Fillers */}
      <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
        <div className="border-b border-border-sub px-2.5 py-1.5 text-[11px] font-medium text-text-muted">
          1. 水词 / 口头禅统计
        </div>
        {feedback.fillers.length === 0 ? (
          <div className="px-2.5 py-2 text-good">✓ 未检测到明显水词</div>
        ) : (
          <div className="divide-y divide-border-sub">
            {feedback.fillers.map((item, i) => (
              <div key={i} className="grid grid-cols-[64px_44px_1fr] items-start gap-2 px-2.5 py-1.5">
                <span className="font-medium text-warn-amber">{item.word}</span>
                <span className="tabular-nums text-text-main">{item.count} 次</span>
                <span className="text-text-muted">{item.quote || '—'}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. PREP */}
      <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
        <div className="border-b border-border-sub px-2.5 py-1.5 text-[11px] font-medium text-text-muted">
          2. PREP 结构检查
        </div>
        <div className="divide-y divide-border-sub">
          {prepRows.map((row) => (
            <div key={row.key} className="grid grid-cols-[88px_28px_1fr] items-start gap-2 px-2.5 py-1.5">
              <span className="text-text-main">{row.key}</span>
              <span className={row.ok ? 'text-good' : 'text-warn-red'}>
                {row.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
              </span>
              <span className="text-text-muted">{row.note || (row.ok ? '到位' : '需补充')}</span>
            </div>
          ))}
        </div>
      </div>

      {/* 3. Upgrades */}
      {feedback.upgrades.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
          <div className="border-b border-border-sub px-2.5 py-1.5 text-[11px] font-medium text-text-muted">
            3. 口语表达升级
          </div>
          <div className="divide-y divide-border-sub">
            {feedback.upgrades.map((u, i) => (
              <div key={i} className="space-y-1 px-2.5 py-2">
                <div className="text-text-muted line-through decoration-warn-red/60">{u.original}</div>
                <div className="font-medium text-good">→ {u.naturalRewrite}</div>
                {u.tip && <div className="text-[11px] text-text-muted">{u.tip}</div>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4. Shock follow-up */}
      {feedback.shockFollowUp && (
        <div className="rounded-lg border border-warn-amber/40 bg-warn-amber/10 px-3 py-2">
          <div className="text-[10px] font-medium text-warn-amber">4. 逻辑漏洞刁钻追问</div>
          <div className="mt-0.5 font-medium text-text-main">{feedback.shockFollowUp}</div>
        </div>
      )}
    </div>
  );
};

const ExpandedSessionPanel: React.FC<ExpandedSessionPanelProps> = ({ session }) => {
  const { settings, updateAttemptAiFeedback } = useDrillStore();
  const [selectedAttemptId, setSelectedAttemptId] = useState<string>(
    session.attempts[0]?.id ?? '',
  );
  const [blob, setBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const activeAttempt =
    session.attempts.find((a) => a.id === selectedAttemptId) ?? session.attempts[0];
  const { base, retry } = getCompareAttempts(session);
  const canRunAi = Boolean(settings.geminiApiKey.trim() && settings.privacyAccepted);

  useEffect(() => {
    setAiError(null);
    let cancelled = false;
    const blobId = activeAttempt?.audioBlobId;
    if (!blobId) {
      setBlob(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void getAudioBlob(blobId)
      .then((found) => {
        if (!cancelled) {
          setBlob(found ?? null);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setBlob(null);
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeAttempt?.audioBlobId]);

  const handleRunBackfillAi = async () => {
    if (!activeAttempt || !blob || !canRunAi) return;
    setAiLoading(true);
    setAiError(null);
    try {
      const feedback = await analyzeWithGeminiCoach({
        apiKey: settings.geminiApiKey,
        model: settings.geminiModel,
        lang: activeAttempt.lang,
        promptTitle: session.promptTitle,
        audioBlob: blob,
        durationSec: activeAttempt.metrics.durationSec,
      });
      updateAttemptAiFeedback(session.id, activeAttempt.id, feedback);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI 补跑诊断失败。');
    } finally {
      setAiLoading(false);
    }
  };

  if (!activeAttempt) return null;

  return (
    <div className="space-y-3 border-t border-border-sub bg-bg-main/40 p-3.5">
      {session.goalNote && (
        <div className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-text-main">
          <span className="text-text-muted">本轮改进目标：</span>
          {session.goalNote}
        </div>
      )}

      {base && retry && (
        <DeltaCard
          baseline={base.metrics}
          retry={retry.metrics}
          baselineLabel={PHASE_LABELS[base.phase]}
          retryLabel={PHASE_LABELS[retry.phase]}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {session.attempts.map((att) => (
            <button
              key={att.id}
              type="button"
              onClick={() => setSelectedAttemptId(att.id)}
              className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                att.id === activeAttempt.id
                  ? 'border-accent bg-accent/15 text-accent'
                  : 'border-border-sub bg-bg-card text-text-muted hover:text-text-main'
              }`}
            >
              {PHASE_LABELS[att.phase]} ({att.lang.toUpperCase()})
            </button>
          ))}
        </div>

        {!activeAttempt.aiFeedback && blob && canRunAi && (
          <button
            type="button"
            disabled={aiLoading}
            onClick={() => void handleRunBackfillAi()}
            className="inline-flex h-7 items-center gap-1 rounded-lg bg-accent px-2.5 text-[11px] font-medium text-white transition hover:brightness-110 disabled:opacity-60"
          >
            {aiLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
            <span>{aiLoading ? '诊断中…' : 'AI 补跑诊断'}</span>
          </button>
        )}
      </div>

      {aiError && <div className="text-xs text-warn-red">{aiError}</div>}

      <TimelineHeatmap
        rmsTimeline={activeAttempt.metrics.rmsTimeline}
        pauses={activeAttempt.metrics.pauses}
        durationSec={activeAttempt.metrics.durationSec}
        fillerTimestamps={activeAttempt.metrics.fillerTimestamps}
        fillerCount={activeAttempt.metrics.fillerCount}
        audioBlob={loading ? null : blob}
        missingAudioMessage={
          loading
            ? '正在读取音频…'
            : '音频已按清理策略释放，指标永久保留'
        }
        readOnly
        compact
        label={`${PHASE_LABELS[activeAttempt.phase]} · ${activeAttempt.metrics.durationSec.toFixed(1)}s`}
      />

      {activeAttempt.aiFeedback && (
        <HistoryAiTable
          feedback={activeAttempt.aiFeedback}
          fillerPerMin={activeAttempt.metrics.fillerPerMin}
        />
      )}
    </div>
  );
};

export const HistoryView: React.FC = () => {
  const { sessions, deleteSession, curriculumState, customTopics } = useDrillStore();
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [weakOpen, setWeakOpen] = useState(false);

  const recent30 = useMemo(() => sessions.slice(0, 30), [sessions]);
  const dueWeakCount = useMemo(
    () => curriculumState.weakQueue.filter((w) => w.nextDueAt <= Date.now()).length,
    [curriculumState.weakQueue],
  );

  const trendSeries = useMemo(() => {
    const chronological = [...recent30].reverse();
    const fillerDensity: number[] = [];
    const avgPauses: number[] = [];

    for (const s of chronological) {
      const scored = s.attempts.filter(
        (a) => a.phase !== 'qa' && a.phase !== 'qa1' && a.phase !== 'qa2',
      );
      const pool = scored.length > 0 ? scored : s.attempts;
      if (pool.length === 0) continue;
      const meanFiller =
        pool.reduce((sum, a) => sum + (Number.isFinite(a.metrics.fillerPerMin) ? a.metrics.fillerPerMin : 0), 0) /
        pool.length;
      const meanPause =
        pool.reduce((sum, a) => sum + (a.metrics.longPauseCount || 0), 0) / pool.length;
      fillerDensity.push(Number(meanFiller.toFixed(1)));
      avgPauses.push(Number(meanPause.toFixed(1)));
    }

    return { fillerDensity, avgPauses };
  }, [recent30]);

  const handleDelete = async (id: string, ev: React.MouseEvent) => {
    ev.stopPropagation();
    if (!window.confirm('确定删除这条训练记录及其本地音频吗？')) return;
    if (expandedId === id) setExpandedId(null);
    await deleteSession(id);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-28 pt-6">
      <header className="flex items-baseline justify-between">
        <h1 className="text-xl font-bold tracking-tight text-text-main">历史记录</h1>
        <span className="rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-0.5 text-[11px] text-text-muted">
          最近 {recent30.length} 条
        </span>
      </header>

      {/* Weak review queue strip */}
      <div className="studio-card overflow-hidden rounded-2xl">
        <button
          type="button"
          onClick={() => setWeakOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-2.5 text-xs"
        >
          <span className="inline-flex items-center gap-2 font-medium text-text-main">
            <RotateCcw className="h-3.5 w-3.5 text-warn-amber" />
            <span>弱项回炉队列</span>
            <span className="tabular-nums rounded border border-border-sub bg-bg-main px-1.5 py-0.5 text-[10px] text-text-muted">
              总计 {curriculumState.weakQueue.length} · 当前到期 {dueWeakCount}
            </span>
          </span>
          {curriculumState.weakQueue.length > 0 &&
            (weakOpen ? (
              <ChevronUp className="h-4 w-4 text-text-muted" />
            ) : (
              <ChevronDown className="h-4 w-4 text-text-muted" />
            ))}
        </button>
        {weakOpen && curriculumState.weakQueue.length > 0 && (
          <div className="divide-y divide-border-sub border-t border-border-sub bg-bg-main/50">
            {curriculumState.weakQueue.map((w) => {
              const due = w.nextDueAt <= Date.now();
              return (
                <div key={w.topicId} className="flex items-center justify-between gap-2 px-4 py-2 text-xs">
                  <div className="min-w-0 flex-1 truncate text-text-main">
                    {getTopicTitleById(w.topicId, customTopics)}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 text-[10px]">
                    <span className="rounded border border-warn-amber/40 bg-warn-amber/10 px-1.5 py-0.5 text-warn-amber">
                      {WEAK_REASON_LABELS[w.reason]}
                    </span>
                    <span className={due ? 'text-warn-red' : 'text-text-muted'}>
                      {due ? '已到期' : `${Math.ceil((w.nextDueAt - Date.now()) / 86_400_000)}天后`}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Two lightweight SVG line charts */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <MiniLineChart
          title="每分钟水词密度"
          unit="次/分"
          values={trendSeries.fillerDensity}
          strokeColor="#F59E0B"
        />
        <MiniLineChart
          title="平均冷场次数 (≥2s)"
          unit="次"
          values={trendSeries.avgPauses}
          strokeColor="#3B82F6"
        />
      </div>

      {/* Session List */}
      {recent30.length === 0 ? (
        <div className="studio-card rounded-2xl px-6 py-12 text-center text-sm text-text-muted">
          还没有训练记录，先回「开练」跑完一轮闭环。
        </div>
      ) : (
        <div className="space-y-2.5">
          {recent30.map((session) => {
            const expanded = expandedId === session.id;
            const { base, retry } = getCompareAttempts(session);
            const hasAnyAudio = session.attempts.some((a) => Boolean(a.audioBlobId));

            return (
              <div
                key={session.id}
                className={`overflow-hidden rounded-2xl transition ${
                  expanded ? 'studio-card-active' : 'studio-card hover:border-white/15'
                }`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => setExpandedId(expanded ? null : session.id)}
                  onKeyDown={(ev) => {
                    if (ev.key === 'Enter' || ev.key === ' ') {
                      ev.preventDefault();
                      setExpandedId(expanded ? null : session.id);
                    }
                  }}
                  className="flex cursor-pointer flex-col gap-2 px-4 py-3.5 transition hover:bg-bg-main/30"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-[11px] text-text-muted">
                        <span className="tabular-nums">{formatDate(session.createdAt)}</span>
                        <span className="rounded border border-border-sub bg-bg-main px-1.5 py-0.5 text-text-main">
                          {session.stageOrigin === 'placement'
                            ? '跳级测'
                            : typeof session.stageOrigin === 'number'
                              ? `Stage ${session.stageOrigin}`
                              : MODE_LABELS[session.mode]}
                        </span>
                        {session.isBoss && (
                          <span className="rounded border border-warn-red/50 bg-warn-red/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn-red">
                            Boss
                          </span>
                        )}
                        {session.constraintLabel && (
                          <span className="max-w-[180px] truncate rounded border border-accent/30 bg-accent/10 px-1.5 py-0.5 text-[10px] text-accent">
                            {session.constraintLabel}
                          </span>
                        )}
                        {!hasAnyAudio && (
                          <span className="text-text-muted/80">· 音频已释放</span>
                        )}
                      </div>
                      <div className="truncate text-sm font-medium text-text-main">
                        {session.promptTitle}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        onClick={(ev) => void handleDelete(session.id, ev)}
                        className="rounded-lg p-1.5 text-text-muted transition hover:bg-warn-red/15 hover:text-warn-red"
                        title="删除记录"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                      {expanded ? (
                        <ChevronUp className="h-4 w-4 text-text-muted" />
                      ) : (
                        <ChevronDown className="h-4 w-4 text-text-muted" />
                      )}
                    </div>
                  </div>

                  {/* Compact Try 1 -> Try 2 summary */}
                  {base && retry && (
                    <div className="tabular-nums flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-text-muted">
                      <span>
                        TTFT {base.metrics.ttftSec.toFixed(1)}→{retry.metrics.ttftSec.toFixed(1)}s
                      </span>
                      <span>
                        占比 {Math.round(base.metrics.speakingRatio * 100)}→
                        {Math.round(retry.metrics.speakingRatio * 100)}%
                      </span>
                      <span>
                        冷场 {base.metrics.longPauseCount}→{retry.metrics.longPauseCount}
                      </span>
                      <span>
                        水词 {base.metrics.fillerPerMin.toFixed(1)}→
                        {retry.metrics.fillerPerMin.toFixed(1)}/分
                      </span>
                    </div>
                  )}
                </div>

                {expanded && <ExpandedSessionPanel session={session} />}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
