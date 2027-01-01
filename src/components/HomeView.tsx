import React, { useState } from 'react';
import { AlertCircle, Camera, EyeOff, Mic, Play } from 'lucide-react';
import { requestMediaStream } from '../lib/audioEngine';
import { useDrillStore } from '../store/useDrillStore';
import type { DrillMode, LangCode, PromptCategory } from '../types';

const MODES: { key: DrillMode; label: string; sub: string }[] = [
  { key: 'impromptu', label: '即兴快答', sub: '单语高压输出' },
  { key: 'bilingual_switch', label: '中切英双刷', sub: '中文→10s桥接→英文' },
  { key: 'ppt_roadmap', label: 'PPT 路标展示', sub: '多页上台节奏演练' },
];

const CATEGORIES: { key: PromptCategory | 'all'; label: string }[] = [
  { key: 'all', label: '全部' },
  { key: 'opinion', label: '日常观点' },
  { key: 'oral_exam', label: '口试与面试' },
  { key: 'presentation', label: '课堂与项目展示' },
  { key: 'tech_future', label: '科技与未来' },
  { key: 'custom', label: '自定义题' },
];

const DURATIONS: (45 | 60 | 90)[] = [45, 60, 90];
const PREP_OPTIONS: (5 | 10 | 30)[] = [5, 10, 30];

export const HomeView: React.FC = () => {
  const {
    selectedMode,
    selectedLang,
    selectedCategory,
    settings,
    customPrompts,
    setSelectedMode,
    setSelectedLang,
    setSelectedCategory,
    updateSettings,
    setLiveMedia,
    setActiveView,
  } = useDrillStore();

  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleStart = async () => {
    setErrorMsg(null);
    if (selectedCategory === 'custom' && customPrompts.length === 0) {
      setErrorMsg('当前自定义题库为空，请先在「题库与设置」添加题目或切换分类。');
      return;
    }

    setStarting(true);
    try {
      // Must call getUserMedia directly inside click callback for iOS Safari
      const result = await requestMediaStream(settings.cameraEnabled);
      if (!result.ok) {
        setErrorMsg(result.message);
        return;
      }
      setLiveMedia(result.stream, result.audioContext, result.cameraFallbackMessage ?? null);
      setActiveView('drill');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-24 pt-6 sm:pt-8">
      {/* Header */}
      <header className="flex items-baseline justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-text-main">Speak</h1>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-border-sub bg-bg-card px-2.5 py-1 text-[11px] text-text-muted">
          <Mic className="h-3 w-3 text-accent" />
          离线本地控制台
        </span>
      </header>

      {/* Mode 3-choice */}
      <section className="space-y-2">
        <div className="text-xs font-medium text-text-muted">训练模式</div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {MODES.map((m) => {
            const active = selectedMode === m.key;
            return (
              <button
                key={m.key}
                type="button"
                onClick={() => setSelectedMode(m.key)}
                className={`rounded-xl border px-3.5 py-3 text-left transition ${
                  active
                    ? 'border-accent bg-accent/12 text-text-main'
                    : 'border-border-sub bg-bg-card text-text-muted hover:border-border-sub/80 hover:text-text-main'
                }`}
              >
                <div className="text-sm font-semibold">{m.label}</div>
                <div className="mt-0.5 text-[11px] opacity-80">{m.sub}</div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Language + Duration + Prep */}
      <section className="grid grid-cols-1 gap-4 rounded-xl border border-border-sub bg-bg-card p-4 sm:grid-cols-3">
        {/* Language */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-text-muted">语言</div>
          {selectedMode === 'bilingual_switch' ? (
            <div className="flex h-9 items-center justify-center rounded-lg border border-accent/50 bg-accent/10 text-xs font-semibold text-accent">
              中 → 英（锁定）
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-1.5">
              {(['zh', 'en'] as LangCode[]).map((code) => {
                const active = selectedLang === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setSelectedLang(code)}
                    className={`h-9 rounded-lg border text-xs font-medium transition ${
                      active
                        ? 'border-accent bg-accent text-white'
                        : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                    }`}
                  >
                    {code === 'zh' ? '中文' : 'English'}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Duration */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-text-muted">单轮时长</div>
          <div className="grid grid-cols-3 gap-1.5">
            {DURATIONS.map((sec) => {
              const active = settings.defaultDurationSec === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => updateSettings({ defaultDurationSec: sec })}
                  className={`tabular-nums h-9 rounded-lg border text-xs font-medium transition ${
                    active
                      ? 'border-accent bg-accent text-white'
                      : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                  }`}
                >
                  {sec}s
                </button>
              );
            })}
          </div>
        </div>

        {/* Prep seconds */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-text-muted">准备倒计时</div>
          <div className="grid grid-cols-3 gap-1.5">
            {PREP_OPTIONS.map((sec) => {
              const active = settings.prepSeconds === sec;
              return (
                <button
                  key={sec}
                  type="button"
                  onClick={() => updateSettings({ prepSeconds: sec })}
                  className={`tabular-nums h-9 rounded-lg border text-xs font-medium transition ${
                    active
                      ? 'border-accent bg-accent text-white'
                      : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                  }`}
                >
                  {sec}s
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* Category Filter */}
      <section className="space-y-2">
        <div className="text-xs font-medium text-text-muted">题库分类</div>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((cat) => {
            const active = selectedCategory === cat.key;
            const suffix = cat.key === 'custom' ? ` (${customPrompts.length})` : '';
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setSelectedCategory(cat.key)}
                className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'border-accent bg-accent/15 text-accent'
                    : 'border-border-sub bg-bg-card text-text-muted hover:text-text-main'
                }`}
              >
                {cat.label}
                {suffix}
              </button>
            );
          })}
        </div>
      </section>

      {/* Quick toggles */}
      <section className="divide-y divide-border-sub rounded-xl border border-border-sub bg-bg-card">
        <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5">
          <span className="flex items-center gap-2.5 text-sm text-text-main">
            <EyeOff className="h-4 w-4 text-text-muted" />
            <span>渐隐提词（前 10 秒清晰，11 秒起虚化）</span>
          </span>
          <input
            type="checkbox"
            checked={settings.blurEnabled}
            onChange={(ev) => updateSettings({ blurEnabled: ev.target.checked })}
            className="h-4 w-4 accent-[#3B82F6]"
          />
        </label>

        <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3.5">
          <span className="flex items-center gap-2.5 text-sm text-text-main">
            <Camera className="h-4 w-4 text-text-muted" />
            <span>开启摄像头小窗预览</span>
          </span>
          <input
            type="checkbox"
            checked={settings.cameraEnabled}
            onChange={(ev) => updateSettings({ cameraEnabled: ev.target.checked })}
            className="h-4 w-4 accent-[#3B82F6]"
          />
        </label>
      </section>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-warn-red/50 bg-warn-red/10 px-4 py-3 text-xs leading-relaxed text-warn-red">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Primary Start Button */}
      <button
        type="button"
        disabled={starting}
        onClick={handleStart}
        className="flex h-14 w-full items-center justify-center gap-2.5 rounded-xl bg-accent text-base font-semibold text-white shadow-lg shadow-accent/20 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
      >
        <Play className="h-5 w-5 fill-current" />
        <span>{starting ? '正在请求麦克风…' : '开始训练'}</span>
      </button>
    </div>
  );
};
