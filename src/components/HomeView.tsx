import React, { useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  Compass,
  EyeOff,
  Lock,
  Mic,
  Play,
  RotateCcw,
} from 'lucide-react';
import { CURRICULUM_STAGES, isBossRound } from '../data/curriculum';
import { requestMediaStream } from '../lib/audioEngine';
import { ARCHETYPE_LABELS } from '../lib/promptGenerator';
import { useDrillStore } from '../store/useDrillStore';
import type { Archetype, CurriculumStageConfig, DrillMode, LangCode, PromptCategory } from '../types';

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

const ARCHETYPE_FILTERS: { key: Archetype | 'all'; label: string }[] = [
  { key: 'all', label: '随机混合' },
  { key: 'choice', label: ARCHETYPE_LABELS.choice },
  { key: 'explain', label: ARCHETYPE_LABELS.explain },
  { key: 'story', label: ARCHETYPE_LABELS.story },
  { key: 'rescue', label: ARCHETYPE_LABELS.rescue },
  { key: 'word_pair', label: ARCHETYPE_LABELS.word_pair },
];

const DURATIONS: (45 | 60 | 90)[] = [45, 60, 90];
const PREP_OPTIONS: (5 | 10 | 30)[] = [5, 10, 30];

function getScaffoldBadges(cfg: CurriculumStageConfig, bossReady: boolean): string[] {
  const tags: string[] = [];
  if (cfg.showCloze) tags.push('填空卡');
  if (cfg.showPrepLights) tags.push('PREP灯');
  if (cfg.showSignposts) tags.push('路标');
  if (cfg.blurEnabled) tags.push('渐隐');
  if (cfg.bilingualSwitch) tags.push('双刷');
  if (cfg.requireRetry2) tags.push('必重讲');
  if (cfg.followUpCount > 0) tags.push(bossReady ? 'Boss 2追问' : `${cfg.followUpCount}追问`);
  if (cfg.hideKeywordsOnStart) tags.push('无支架盲盒');
  return tags;
}

export const HomeView: React.FC = () => {
  const {
    homeTab,
    selectedMode,
    selectedLang,
    selectedCategory,
    selectedArchetype,
    settings,
    customTopics,
    curriculumState,
    setHomeTab,
    setSelectedMode,
    setSelectedLang,
    setSelectedCategory,
    setSelectedArchetype,
    configureDrillLaunch,
    updateSettings,
    setLiveMedia,
    setActiveView,
  } = useDrillStore();

  const [starting, setStarting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const dueWeakCount = curriculumState.weakQueue.filter(
    (w) => w.nextDueAt <= Date.now(),
  ).length;

  const launchWithMedia = async (
    kind: 'stage' | 'free' | 'placement',
    stageNum?: 0 | 1 | 2 | 3 | 4 | 5,
    forceWeakReview?: boolean,
  ) => {
    setErrorMsg(null);
    if (kind === 'free' && selectedCategory === 'custom' && customTopics.length === 0) {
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
      configureDrillLaunch({ kind, stageNum, forceWeakReview });
      setLiveMedia(result.stream, result.audioContext, result.cameraFallbackMessage ?? null);
      setActiveView('drill');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-24 pt-6 sm:pt-8">
      {/* Header */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5">
          <h1 className="text-2xl font-bold tracking-tight text-text-main">Speak</h1>
          <span className="inline-flex items-center gap-1 rounded-full border border-border-sub bg-bg-card px-2 py-0.5 text-[10px] text-text-muted">
            <Mic className="h-2.5 w-2.5 text-accent" />
            离线本地控制台
          </span>
        </div>

        {homeTab === 'path' && (
          <button
            type="button"
            disabled={starting}
            onClick={() => void launchWithMedia('placement')}
            className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-sub bg-bg-card px-2.5 text-xs font-medium text-text-main transition hover:border-accent disabled:opacity-50"
          >
            <Compass className="h-3.5 w-3.5 text-accent" />
            <span>老手跳级测试</span>
          </button>
        )}
      </header>

      {/* Top Switcher: Path / Free */}
      <div className="grid grid-cols-2 rounded-xl border border-border-sub bg-bg-card p-1">
        <button
          type="button"
          onClick={() => setHomeTab('path')}
          className={`h-9 rounded-lg text-xs font-semibold transition ${
            homeTab === 'path'
              ? 'bg-accent text-white'
              : 'text-text-muted hover:text-text-main'
          }`}
        >
          路径闯关
        </button>
        <button
          type="button"
          onClick={() => setHomeTab('free')}
          className={`h-9 rounded-lg text-xs font-semibold transition ${
            homeTab === 'free'
              ? 'bg-accent text-white'
              : 'text-text-muted hover:text-text-main'
          }`}
        >
          自由练
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-warn-red/50 bg-warn-red/10 px-4 py-3 text-xs leading-relaxed text-warn-red">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: Stage 0–5 Scaffolded Path */}
      {homeTab === 'path' && (
        <div className="space-y-4">
          {/* Compact Lang + Camera controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-sub bg-bg-card px-3.5 py-2.5">
            <div className="flex items-center gap-1.5">
              <span className="mr-1 text-[11px] text-text-muted">练习语种</span>
              {(['zh', 'en'] as LangCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setSelectedLang(code)}
                  className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition ${
                    selectedLang === code
                      ? 'border-accent bg-accent/15 text-accent'
                      : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                  }`}
                >
                  {code === 'zh' ? '中文' : 'EN'}
                </button>
              ))}
              <span className="ml-1 text-[10px] text-text-muted">（S3 固定中→英）</span>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-text-muted">
              <Camera className="h-3.5 w-3.5" />
              <span>摄像头</span>
              <input
                type="checkbox"
                checked={settings.cameraEnabled}
                onChange={(ev) => updateSettings({ cameraEnabled: ev.target.checked })}
                className="h-3.5 w-3.5 accent-[#3B82F6]"
              />
            </label>
          </div>

          {dueWeakCount > 0 && (
            <button
              type="button"
              disabled={starting}
              onClick={() =>
                void launchWithMedia('stage', curriculumState.unlockedStage, true)
              }
              className="flex w-full items-center justify-between rounded-xl border border-warn-amber/40 bg-warn-amber/10 px-4 py-2.5 text-left text-xs transition hover:bg-warn-amber/15 disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-2 font-medium text-warn-amber">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>有 {dueWeakCount} 道到期弱项题等待回炉</span>
              </span>
              <span className="text-[11px] text-text-main">立即复习 →</span>
            </button>
          )}

          {/* Vertical Stage 0 -> Stage 5 Node Chain */}
          <div className="relative space-y-2.5">
            {CURRICULUM_STAGES.map((cfg, idx) => {
              const unlocked = cfg.stage <= curriculumState.unlockedStage;
              const passCount = curriculumState.stagePasses[cfg.stage] ?? 0;
              const completed =
                cfg.requiredPasses > 0 &&
                (passCount >= cfg.requiredPasses || cfg.stage < curriculumState.unlockedStage);
              const bossReady = isBossRound(cfg.stage, curriculumState);
              const badges = getScaffoldBadges(cfg, bossReady);
              const isCurrent = cfg.stage === curriculumState.unlockedStage;

              return (
                <div key={cfg.stage} className="relative">
                  {idx < CURRICULUM_STAGES.length - 1 && (
                    <div
                      className={`absolute left-[23px] top-full h-2.5 w-[2px] ${
                        cfg.stage < curriculumState.unlockedStage
                          ? 'bg-accent/60'
                          : 'bg-border-sub'
                      }`}
                    />
                  )}
                  <button
                    type="button"
                    disabled={!unlocked || starting}
                    onClick={() => void launchWithMedia('stage', cfg.stage)}
                    className={`flex w-full items-start gap-3.5 rounded-xl border p-4 text-left transition ${
                      !unlocked
                        ? 'border-border-sub bg-bg-card/40 opacity-50'
                        : isCurrent
                          ? 'border-accent bg-bg-card shadow-md shadow-accent/10 hover:brightness-105'
                          : 'border-border-sub bg-bg-card hover:border-accent/60'
                    }`}
                  >
                    {/* Node index badge */}
                    <div
                      className={`tabular-nums flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${
                        !unlocked
                          ? 'border-border-sub bg-bg-main text-text-muted'
                          : completed
                            ? 'border-good/60 bg-good/15 text-good'
                            : isCurrent
                              ? 'border-accent bg-accent text-white'
                              : 'border-border-sub bg-bg-main text-text-main'
                      }`}
                    >
                      {!unlocked ? (
                        <Lock className="h-3.5 w-3.5" />
                      ) : completed ? (
                        <Check className="h-4 w-4" />
                      ) : (
                        cfg.stage
                      )}
                    </div>

                    {/* Stage details */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-text-main">
                            Stage {cfg.stage} · {cfg.title}
                          </span>
                          {bossReady && unlocked && (
                            <span className="rounded border border-warn-red/50 bg-warn-red/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn-red">
                              下一轮 Boss
                            </span>
                          )}
                        </div>
                        <span className="tabular-nums text-[11px] font-medium text-text-muted">
                          {cfg.requiredPasses === 0
                            ? '独立实战'
                            : `${Math.min(passCount, cfg.requiredPasses)}/${cfg.requiredPasses}${
                                cfg.stage === 2 ? ' 连续' : ''
                              }`}
                        </span>
                      </div>

                      <div className="text-xs text-text-muted">
                        {cfg.goal} · {cfg.durationSec}s / 准备 {cfg.prepSeconds}s
                      </div>

                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {badges.map((tag) => (
                          <span
                            key={tag}
                            className={`rounded border px-1.5 py-0.5 text-[10px] ${
                              tag === '无支架盲盒'
                                ? 'border-warn-amber/40 bg-warn-amber/10 text-warn-amber'
                                : tag === 'Boss 2追问'
                                  ? 'border-warn-red/40 bg-warn-red/10 text-warn-red'
                                  : 'border-border-sub bg-bg-main text-text-muted'
                            }`}
                          >
                            {tag}
                          </span>
                        ))}
                      </div>
                    </div>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 2: Free Practice */}
      {homeTab === 'free' && (
        <div className="flex flex-col gap-5">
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

          {/* Archetype Filter */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-text-muted">题型筛选</div>
            <div className="flex flex-wrap gap-2">
              {ARCHETYPE_FILTERS.map((arch) => {
                const active = selectedArchetype === arch.key;
                return (
                  <button
                    key={arch.key}
                    type="button"
                    onClick={() => setSelectedArchetype(arch.key)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                      active
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border-sub bg-bg-card text-text-muted hover:text-text-main'
                    }`}
                  >
                    {arch.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Category Filter */}
          <section className="space-y-2">
            <div className="text-xs font-medium text-text-muted">题库分类</div>
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map((cat) => {
                const active = selectedCategory === cat.key;
                const suffix = cat.key === 'custom' ? ` (${customTopics.length})` : '';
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

          {/* Primary Start Button */}
          <button
            type="button"
            disabled={starting}
            onClick={() => void launchWithMedia('free')}
            className="flex h-14 w-full items-center justify-center gap-2.5 rounded-xl bg-accent text-base font-semibold text-white shadow-lg shadow-accent/20 transition hover:brightness-110 active:scale-[0.99] disabled:opacity-60"
          >
            <Play className="h-5 w-5 fill-current" />
            <span>{starting ? '正在请求麦克风…' : '开始自由练'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
