import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Flag, Pause, Play, Undo2, VolumeX } from 'lucide-react';
import type { PauseSegment } from '../types';

interface TimelineHeatmapProps {
  rmsTimeline: number[];
  pauses: PauseSegment[];
  durationSec: number;
  fillerTimestamps: number[];
  fillerCount?: number;
  audioBlob?: Blob | null;
  missingAudioMessage?: string;
  readOnly?: boolean;
  onAddFiller?: (timestampSec: number) => void;
  onUndoFiller?: () => void;
  label?: string;
  compact?: boolean;
}

function formatSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.0s';
  return `${sec.toFixed(1)}s`;
}

export const TimelineHeatmap: React.FC<TimelineHeatmapProps> = ({
  rmsTimeline,
  pauses,
  durationSec,
  fillerTimestamps,
  fillerCount,
  audioBlob,
  missingAudioMessage,
  readOnly = false,
  onAddFiller,
  onUndoFiller,
  label,
  compact = false,
}) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [hoverPause, setHoverPause] = useState<PauseSegment | null>(null);

  const safeDuration = Math.max(0.1, Number.isFinite(durationSec) ? durationSec : 0.1);

  // Create and strictly revoke ObjectURL on blob change or unmount
  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    if (!audioBlob || audioBlob.size === 0) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob]);

  // Smooth playhead sync
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const tick = () => {
      const el = audioRef.current;
      if (el) {
        setCurrentTime(el.currentTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying]);

  // Spacebar quick filler tagging while playing
  useEffect(() => {
    if (readOnly || !isPlaying || !onAddFiller) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.code !== 'Space') return;
      const target = ev.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        target?.isContentEditable
      ) {
        return;
      }
      ev.preventDefault();
      const ts = Number((audioRef.current?.currentTime ?? currentTime).toFixed(1));
      onAddFiller(Math.min(safeDuration, Math.max(0, ts)));
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [readOnly, isPlaying, onAddFiller, currentTime, safeDuration]);

  const bars = useMemo(() => {
    if (rmsTimeline.length > 0) return rmsTimeline;
    return new Array<number>(Math.max(12, Math.min(60, Math.round(safeDuration * 2)))).fill(0.04);
  }, [rmsTimeline, safeDuration]);

  const handleTogglePlay = async () => {
    const el = audioRef.current;
    if (!el || !audioUrl) return;
    if (el.paused) {
      try {
        await el.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleSeekClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    const el = audioRef.current;
    const track = trackRef.current;
    if (!track || !el || !audioUrl) return;
    const rect = track.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / Math.max(1, rect.width)));
    const targetSec = ratio * safeDuration;
    el.currentTime = targetSec;
    setCurrentTime(targetSec);
    if (el.paused) {
      void el
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {});
    }
  };

  const handleManualTag = () => {
    if (readOnly || !onAddFiller) return;
    const ts = Number((audioRef.current?.currentTime ?? currentTime).toFixed(1));
    onAddFiller(Math.min(safeDuration, Math.max(0, ts)));
  };

  const playheadPct = Math.min(100, Math.max(0, (currentTime / safeDuration) * 100));

  return (
    <div className="studio-card rounded-2xl p-3.5">
      {audioUrl && (
        <audio
          ref={audioRef}
          src={audioUrl}
          preload="metadata"
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            setCurrentTime(safeDuration);
          }}
          onTimeUpdate={(ev) => setCurrentTime(ev.currentTarget.currentTime)}
        />
      )}

      {/* Header controls */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {audioUrl ? (
            <button
              type="button"
              onClick={handleTogglePlay}
              className="studio-btn-primary inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-xs font-medium text-white"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              <span>{isPlaying ? '暂停' : '回听'}</span>
            </button>
          ) : (
            <span className="inline-flex h-8 items-center gap-1.5 rounded-full border border-white/[0.08] bg-bg-main/80 px-3 text-xs text-text-muted">
              <VolumeX className="h-3.5 w-3.5" />
              <span>{missingAudioMessage || '暂无音频文件'}</span>
            </span>
          )}
          {label && <span className="text-xs font-medium text-text-main">{label}</span>}
          <span className="tabular-nums text-xs text-text-muted">
            {formatSec(currentTime)} / {formatSec(safeDuration)}
          </span>
        </div>

        {!readOnly && onAddFiller && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleManualTag}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2 text-[11px] text-text-muted transition hover:border-warn-amber/50 hover:text-warn-amber"
              title="可选：回听时手动补标水词位置"
            >
              <Flag className="h-3 w-3" />
              <span>补标 (+1)</span>
            </button>
            {onUndoFiller && fillerTimestamps.length > 0 && (
              <button
                type="button"
                onClick={onUndoFiller}
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2 text-[11px] text-text-muted transition hover:text-text-main"
                title="撤销上一个水词标记"
              >
                <Undo2 className="h-3 w-3" />
                <span>撤销</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Heatmap Track */}
      <div
        ref={trackRef}
        onClick={handleSeekClick}
        className={`relative w-full select-none overflow-hidden rounded-xl border border-white/[0.06] bg-[#080A0E] shadow-[inset_0_2px_10px_rgba(0,0,0,0.5)] ${
          compact ? 'h-16' : 'h-24'
        } ${audioUrl ? 'cursor-pointer' : 'cursor-default'}`}
      >
        {/* Subtle vertical time grid hairlines */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex justify-evenly">
          <div className="h-full w-px bg-white/[0.03]" />
          <div className="h-full w-px bg-white/[0.03]" />
          <div className="h-full w-px bg-white/[0.03]" />
        </div>

        {/* RMS bars */}
        <div className="absolute inset-0 flex items-center gap-px px-1.5">
          {bars.map((val, idx) => {
            const clamped = Math.min(1, Math.max(0.03, Number.isFinite(val) ? val : 0.03));
            const heightPct = Math.round(10 + clamped * 82);
            return (
              <div
                key={idx}
                className="flex-1 rounded-full bg-gradient-to-t from-blue-600/50 via-accent to-sky-300/90 transition-colors"
                style={{
                  height: `${heightPct}%`,
                  opacity: clamped < 0.08 ? 0.22 : 0.48 + clamped * 0.52,
                }}
              />
            );
          })}
        </div>

        {/* >= 2.0s Pause overlays */}
        {pauses.map((seg, idx) => {
          const leftPct = Math.min(100, Math.max(0, (seg.startSec / safeDuration) * 100));
          const widthPct = Math.max(1, ((seg.endSec - seg.startSec) / safeDuration) * 100);
          return (
            <div
              key={`${seg.startSec}-${idx}`}
              onMouseEnter={() => setHoverPause(seg)}
              onMouseLeave={() => setHoverPause(null)}
              title={`冷场 ${formatSec(seg.startSec)} – ${formatSec(seg.endSec)}（${formatSec(seg.durationSec)}）`}
              className="absolute inset-y-0 border-x border-warn-red/60 bg-warn-red/25 transition hover:bg-warn-red/35"
              style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
            />
          );
        })}

        {/* Manual filler markers */}
        {fillerTimestamps.map((ts, idx) => {
          const leftPct = Math.min(99.5, Math.max(0.5, (ts / safeDuration) * 100));
          return (
            <div
              key={`${ts}-${idx}`}
              className="pointer-events-none absolute inset-y-0 z-10 w-[2px] -translate-x-1/2 bg-warn-amber"
              style={{ left: `${leftPct}%` }}
            >
              <span className="absolute -top-0.5 left-1/2 h-2.5 w-2.5 -translate-x-1/2 rounded-full border border-bg-main bg-warn-amber" />
            </div>
          );
        })}

        {/* Playhead */}
        {audioUrl && (
          <div
            className="pointer-events-none absolute inset-y-0 z-20 w-[2px] bg-text-main shadow-[0_0_6px_rgba(241,245,249,0.7)]"
            style={{ left: `${playheadPct}%` }}
          />
        )}
      </div>

      {/* Legend + hover pause detail */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-text-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-xs bg-accent/70" />
            有效音量
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-xs bg-warn-red/60" />
            ≥2s 冷场 ({pauses.length})
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-warn-amber" />
            水词统计 ({fillerCount ?? fillerTimestamps.length})
          </span>
          {!readOnly && isPlaying && (
            <span className="text-text-main">按空格键 Space 可手动补标</span>
          )}
        </div>
        {hoverPause && (
          <span className="tabular-nums text-warn-red">
            冷场：{formatSec(hoverPause.startSec)} – {formatSec(hoverPause.endSec)}（{formatSec(hoverPause.durationSec)}）
          </span>
        )}
      </div>
    </div>
  );
};
