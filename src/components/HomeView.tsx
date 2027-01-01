import React, { useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ChevronRight,
  Compass,
  EyeOff,
  Languages,
  Lock,
  Play,
  Presentation,
  RotateCcw,
  Zap,
} from 'lucide-react';
import { CURRICULUM_STAGES, isBossRound } from '../data/curriculum';
import { requestMediaStream } from '../lib/audioEngine';
import { ARCHETYPE_LABELS } from '../lib/promptGenerator';
import { useDrillStore } from '../store/useDrillStore';
import type { Archetype, CurriculumStageConfig, DrillMode, LangCode, PromptCategory } from '../types';

const MODES: { key: DrillMode; label: string; sub: string; icon: React.FC<{ className?: string }> }[] = [
  { key: 'impromptu', label: '即兴快答', sub: '单语高压输出', icon: Zap },
  { key: 'bilingual_switch', label: '中切英双刷', sub: '中文→10s桥接→英文', icon: Languages },
  { key: 'ppt_roadmap', label: 'PPT 路标展示', sub: '多页上台节奏演练', icon: Presentation },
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

const DECOR_BAR_HEIGHTS = [24, 42, 68, 36, 86, 54, 96, 62, 78, 44, 60, 32, 48, 22];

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

interface StudioSwitchProps {
  checked: boolean;
  onToggle: () => void;
  label: string;
}

const StudioSwitch: React.FC<StudioSwitchProps> = ({ checked, onToggle, label }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={onToggle}
    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-200 ${
      checked
        ? 'border-accent/80 bg-accent shadow-[0_0_12px_rgba(59,130,246,0.45)]'
        : 'border-white/10 bg-[#0B0D10]'
    }`}
  >
    <span
      className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform duration-200 ${
        checked ? 'translate-x-[18px]' : 'translate-x-[2px] opacity-65'
      }`}
    />
  </button>
);

export const HomeView: React.FC = () => {
  const {
    homeTab,
    selectedMode,
    selectedLang,
    selectedCategory,
    selectedArchetype,
    settings,
    sessions,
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
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 pb-28 pt-6 sm:pt-8">
      {/* Brand Header */}
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-accent/40 bg-gradient-to-br from-accent/25 to-[#0B0D10] shadow-[0_0_24px_-6px_rgba(59,130,246,0.5)]">
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none">
              <rect x="2.5" y="9.5" width="2.4" height="5" rx="1.2" fill="#8B96A8" />
              <rect x="6.7" y="6" width="2.4" height="12" rx="1.2" fill="#3B82F6" />
              <rect x="10.9" y="3.5" width="2.4" height="17" rx="1.2" fill="#F1F5F9" />
              <rect x="15.1" y="7.5" width="2.4" height="9" rx="1.2" fill="#3B82F6" />
              <rect x="19.3" y="10" width="2.4" height="4" rx="1.2" fill="#8B96A8" />
            </svg>
          </div>
          <div>
            <h1 className="text-xl font-bold leading-none tracking-tight text-text-main">
              Speak
            </h1>
            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-text-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-good shadow-[0_0_6px_rgba(34,197,94,0.8)]" />
              <span>双语口语控制台</span>
            </div>
          </div>
        </div>

        {homeTab === 'path' && (
          <button
            type="button"
            disabled={starting}
            onClick={() => void launchWithMedia('placement')}
            className="studio-card inline-flex h-8.5 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-text-main transition hover:border-accent/50 disabled:opacity-50"
          >
            <Compass className="h-3.5 w-3.5 text-accent" />
            <span>老手跳级测试</span>
          </button>
        )}
      </header>

      {/* Recessed Segmented Switcher */}
      <div className="grid grid-cols-2 rounded-xl border border-white/[0.06] bg-[#090B0E]/90 p-1 shadow-[inset_0_2px_6px_rgba(0,0,0,0.45)]">
        <button
          type="button"
          onClick={() => setHomeTab('path')}
          className={`h-9 rounded-lg text-xs font-semibold transition-all ${
            homeTab === 'path'
              ? 'studio-btn-primary text-white'
              : 'text-text-muted hover:text-text-main'
          }`}
        >
          路径闯关
        </button>
        <button
          type="button"
          onClick={() => setHomeTab('free')}
          className={`h-9 rounded-lg text-xs font-semibold transition-all ${
            homeTab === 'free'
              ? 'studio-btn-primary text-white'
              : 'text-text-muted hover:text-text-main'
          }`}
        >
          自由练
        </button>
      </div>

      {errorMsg && (
        <div className="flex items-start gap-2 rounded-xl border border-warn-red/45 bg-warn-red/10 px-4 py-3 text-xs leading-relaxed text-warn-red backdrop-blur-sm">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: Stage 0–5 Scaffolded Path */}
      {homeTab === 'path' && (
        <div className="space-y-4">
          {/* Minimal Studio Telemetry Strip */}
          <div className="studio-card flex items-center justify-between gap-4 rounded-2xl px-4 py-3.5">
            <div className="flex items-center gap-5">
              <div>
                <div className="text-[10px] tracking-wide text-text-muted">当前解锁</div>
                <div className="tabular-nums mt-0.5 text-lg font-bold text-text-main">
                  Stage {curriculumState.unlockedStage}
                  <span className="ml-1 text-xs font-normal text-text-muted">/ 5</span>
                </div>
              </div>
              <div className="h-7 w-px bg-white/[0.07]" />
              <div>
                <div className="text-[10px] tracking-wide text-text-muted">已归档训练</div>
                <div className="tabular-nums mt-0.5 text-lg font-bold text-text-main">
                  {sessions.length}
                  <span className="ml-1 text-xs font-normal text-text-muted">轮</span>
                </div>
              </div>
            </div>

            {/* Subtle decorative acoustic wave */}
            <svg
              aria-hidden="true"
              viewBox="0 0 88 28"
              className="hidden h-7 w-22 shrink-0 sm:block"
            >
              {DECOR_BAR_HEIGHTS.map((pct, i) => {
                const h = Math.max(3, (pct / 100) * 24);
                const y = (28 - h) / 2;
                const lit = i <= curriculumState.unlockedStage * 2 + 2;
                return (
                  <rect
                    key={i}
                    x={i * 6.3}
                    y={y}
                    width="3"
                    height={h}
                    rx="1.5"
                    fill={lit ? '#3B82F6' : '#232A35'}
                    fillOpacity={lit ? 0.55 + (pct / 100) * 0.4 : 0.7}
                  />
                );
              })}
            </svg>
          </div>

          {/* Compact Lang + Camera Hardware Bar */}
          <div className="studio-card flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5">
            <div className="flex items-center gap-1.5">
              <span className="mr-1 text-[11px] text-text-muted">练习语种</span>
              {(['zh', 'en'] as LangCode[]).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setSelectedLang(code)}
                  className={`h-7 rounded-md border px-2.5 text-[11px] font-medium transition ${
                    selectedLang === code
                      ? 'border-accent/70 bg-accent/18 text-accent'
                      : 'border-white/[0.06] bg-bg-main/80 text-text-muted hover:text-text-main'
                  }`}
                >
                  {code === 'zh' ? '中文' : 'EN'}
                </button>
              ))}
              <span className="ml-1 hidden text-[10px] text-text-muted sm:inline">
                （S3 固定中→英）
              </span>
            </div>

            <div className="flex items-center gap-2 text-[11px] text-text-muted">
              <Camera className="h-3.5 w-3.5" />
              <span>摄像头</span>
              <StudioSwitch
                checked={settings.cameraEnabled}
                onToggle={() => updateSettings({ cameraEnabled: !settings.cameraEnabled })}
                label="开启摄像头小窗预览"
              />
            </div>
          </div>

          {dueWeakCount > 0 && (
            <button
              type="button"
              disabled={starting}
              onClick={() =>
                void launchWithMedia('stage', curriculumState.unlockedStage, true)
              }
              className="flex w-full items-center justify-between rounded-xl border border-warn-amber/40 bg-gradient-to-r from-warn-amber/12 to-transparent px-4 py-2.5 text-left text-xs transition hover:border-warn-amber/70 disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-2 font-medium text-warn-amber">
                <RotateCcw className="h-3.5 w-3.5" />
                <span>有 {dueWeakCount} 道到期弱项题等待回炉</span>
              </span>
              <span className="text-[11px] text-text-main">立即复习 →</span>
            </button>
          )}

          {/* Vertical Stage 0 -> Stage 5 Node Chain */}
          <div className="relative space-y-3">
            {CURRICULUM_STAGES.map((cfg, idx) => {
              const unlocked = cfg.stage <= curriculumState.unlockedStage;
              const passCount = curriculumState.stagePasses[cfg.stage] ?? 0;
              const completed =
                cfg.requiredPasses > 0 &&
                (passCount >= cfg.requiredPasses || cfg.stage < curriculumState.unlockedStage);
              const bossReady = isBossRound(cfg.stage, curriculumState);
              const badges = getScaffoldBadges(cfg, bossReady);
              const isCurrent = cfg.stage === curriculumState.unlockedStage;
              const progressPct =
                cfg.requiredPasses > 0
                  ? Math.min(100, Math.round((passCount / cfg.requiredPasses) * 100))
                  : 100;

              return (
                <div key={cfg.stage} className="relative">
                  {idx < CURRICULUM_STAGES.length - 1 && (
                    <div
                      aria-hidden="true"
                      className={`absolute left-[27px] top-full h-3 w-[2px] ${
                        cfg.stage < curriculumState.unlockedStage
                          ? 'bg-gradient-to-b from-good/70 to-accent/60'
                          : 'bg-white/[0.06]'
                      }`}
                    />
                  )}
                  <button
                    type="button"
                    disabled={!unlocked || starting}
                    onClick={() => void launchWithMedia('stage', cfg.stage)}
                    className={`group flex w-full items-start gap-3.5 rounded-2xl p-4 text-left transition-all ${
                      !unlocked
                        ? 'border border-white/[0.04] bg-[#10141A]/55 opacity-50'
                        : isCurrent
                          ? 'studio-card-active hover:brightness-105'
                          : 'studio-card hover:border-accent/45'
                    }`}
                  >
                    {/* Node Orb */}
                    <div
                      className={`tabular-nums mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full border text-xs font-bold transition ${
                        !unlocked
                          ? 'border-white/[0.06] bg-bg-main text-text-muted/80'
                          : completed
                            ? 'border-good/60 bg-good/15 text-good shadow-[0_0_16px_-4px_rgba(34,197,94,0.6)]'
                            : isCurrent
                              ? 'border-blue-300/60 bg-gradient-to-br from-accent to-blue-700 text-white shadow-[0_0_18px_-2px_rgba(59,130,246,0.7)]'
                              : 'border-white/10 bg-bg-main text-text-main'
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
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-text-main">
                            Stage {cfg.stage} · {cfg.title}
                          </span>
                          {bossReady && unlocked && (
                            <span className="rounded border border-warn-red/50 bg-warn-red/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn-red">
                              下一轮 Boss
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="tabular-nums text-[11px] font-medium text-text-muted">
                            {cfg.requiredPasses === 0
                              ? '独立实战'
                              : `${Math.min(passCount, cfg.requiredPasses)}/${cfg.requiredPasses}${
                                  cfg.stage === 2 ? ' 连续' : ''
                                }`}
                          </span>
                          {unlocked && (
                            <ChevronRight className="h-3.5 w-3.5 text-text-muted transition group-hover:translate-x-0.5 group-hover:text-accent" />
                          )}
                        </div>
                      </div>

                      <div className="text-xs text-text-muted">
                        {cfg.goal} · <span className="tabular-nums">{cfg.durationSec}s</span> / 准备{' '}
                        <span className="tabular-nums">{cfg.prepSeconds}s</span>
                      </div>

                      {/* Micro progress bar on unlocked stages */}
                      {unlocked && cfg.requiredPasses > 0 && (
                        <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                          <div
                            className={`h-full rounded-full transition-all duration-300 ${
                              completed ? 'bg-good' : 'bg-accent'
                            }`}
                            style={{ width: `${completed ? 100 : progressPct}%` }}
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap gap-1.5 pt-0.5">
                        {badges.map((tag) => (
                          <span
                            key={tag}
                            className={`rounded-md border px-1.5 py-0.5 text-[10px] ${
                              tag === '无支架盲盒'
                                ? 'border-warn-amber/40 bg-warn-amber/10 text-warn-amber'
                                : tag === 'Boss 2追问'
                                  ? 'border-warn-red/40 bg-warn-red/10 text-warn-red'
                                  : 'border-white/[0.07] bg-white/[0.03] text-text-muted'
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
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              {MODES.map((m) => {
                const Icon = m.icon;
                const active = selectedMode === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    onClick={() => setSelectedMode(m.key)}
                    className={`rounded-xl px-3.5 py-3.5 text-left transition-all ${
                      active
                        ? 'studio-card-active text-text-main'
                        : 'studio-card text-text-muted hover:border-white/15 hover:text-text-main'
                    }`}
                  >
                    <Icon
                      className={`mb-2 h-4 w-4 ${active ? 'text-accent' : 'text-text-muted'}`}
                    />
                    <div className="text-sm font-semibold">{m.label}</div>
                    <div className="mt-0.5 text-[11px] opacity-80">{m.sub}</div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Language + Duration + Prep */}
          <section className="studio-card grid grid-cols-1 gap-4 rounded-2xl p-4 sm:grid-cols-3">
            <div className="space-y-2">
              <div className="text-xs font-medium text-text-muted">语言</div>
              {selectedMode === 'bilingual_switch' ? (
                <div className="flex h-9 items-center justify-center rounded-lg border border-accent/50 bg-accent/12 text-xs font-semibold text-accent">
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
                            ? 'border-accent/80 bg-accent text-white shadow-[0_0_12px_-2px_rgba(59,130,246,0.5)]'
                            : 'border-white/[0.06] bg-bg-main text-text-muted hover:text-text-main'
                        }`}
                      >
                        {code === 'zh' ? '中文' : 'English'}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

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
                          ? 'border-accent/80 bg-accent text-white shadow-[0_0_12px_-2px_rgba(59,130,246,0.5)]'
                          : 'border-white/[0.06] bg-bg-main text-text-muted hover:text-text-main'
                      }`}
                    >
                      {sec}s
                    </button>
                  );
                })}
              </div>
            </div>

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
                          ? 'border-accent/80 bg-accent text-white shadow-[0_0_12px_-2px_rgba(59,130,246,0.5)]'
                          : 'border-white/[0.06] bg-bg-main text-text-muted hover:text-text-main'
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
                        ? 'border-accent/60 bg-accent/15 text-accent'
                        : 'border-white/[0.07] bg-bg-card/80 text-text-muted hover:text-text-main'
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
                        ? 'border-accent/60 bg-accent/15 text-accent'
                        : 'border-white/[0.07] bg-bg-card/80 text-text-muted hover:text-text-main'
                    }`}
                  >
                    {cat.label}
                    {suffix}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Quick hardware toggles */}
          <section className="studio-card divide-y divide-white/[0.06] rounded-2xl">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <span className="flex items-center gap-2.5 text-sm text-text-main">
                <EyeOff className="h-4 w-4 text-text-muted" />
                <span>渐隐提词（前 10 秒清晰，11 秒起虚化）</span>
              </span>
              <StudioSwitch
                checked={settings.blurEnabled}
                onToggle={() => updateSettings({ blurEnabled: !settings.blurEnabled })}
                label="渐隐提词"
              />
            </div>

            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <span className="flex items-center gap-2.5 text-sm text-text-main">
                <Camera className="h-4 w-4 text-text-muted" />
                <span>开启摄像头小窗预览</span>
              </span>
              <StudioSwitch
                checked={settings.cameraEnabled}
                onToggle={() => updateSettings({ cameraEnabled: !settings.cameraEnabled })}
                label="开启摄像头小窗预览"
              />
            </div>
          </section>

          {/* Primary Start Button */}
          <button
            type="button"
            disabled={starting}
            onClick={() => void launchWithMedia('free')}
            className="studio-btn-primary flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl text-base font-semibold text-white disabled:opacity-60"
          >
            <Play className="h-5 w-5 fill-current" />
            <span>{starting ? '正在请求麦克风…' : '开始自由练'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
