import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  KeyRound,
  Loader2,
  Mic,
  Plus,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  checkStagePass,
  evaluatePlacement,
  getStageConfig,
  isBossRound,
} from '../data/curriculum';
import signpostsRaw from '../data/signposts.json';
import {
  AudioRecorderController,
  calibrateNoiseFloor,
  computeFillerPerMin,
  requestMediaStream,
} from '../lib/audioEngine';
import { saveAudioBlob } from '../lib/db';
import {
  analyzeWithGeminiCoach,
  buildCoachPrompt,
  extractFillerStatsFromFeedback,
} from '../lib/geminiCoach';
import {
  ARCHETYPE_LABELS,
  generatePrompt,
  getPptTransitions,
  pickClozeFrame,
  updateWeakQueueAfterSession,
} from '../lib/promptGenerator';
import { useDrillStore } from '../store/useDrillStore';
import type {
  AiFeedback,
  Archetype,
  AttemptMetrics,
  AttemptRecord,
  DrillSession,
  DrillStage,
  GeneratedPrompt,
  LangCode,
  PptSlideCard,
  PrepCheckState,
  SignpostData,
} from '../types';
import { DeltaCard } from './DeltaCard';
import { TimelineHeatmap } from './TimelineHeatmap';

const SIGNPOSTS = signpostsRaw as SignpostData;

const GOAL_CHIPS = [
  '开场 1 秒直接抛结论',
  '把『然后/呃』换成停 1 秒',
  '举一个具体画面例子',
];

const PREP_LIGHTS = [
  { labelZh: '观点', labelEn: 'Point', start: 0, end: 0.18 },
  { labelZh: '原因', labelEn: 'Reason', start: 0.18, end: 0.5 },
  { labelZh: '例子', labelEn: 'Example', start: 0.5, end: 0.82 },
  { labelZh: '总结', labelEn: 'Summary', start: 0.82, end: 1.01 },
];

const SPEAKING_STAGES: DrillStage[] = ['SPEAK_1', 'SPEAK_EN', 'SHOCK_QA', 'RETRY_2'];

type AttemptPhaseKey = 'try1' | 'bridge_en' | 'qa1' | 'qa2' | 'try2';

function countWordsEn(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function isWithinLimit(text: string, lang: LangCode, maxZhChars: number, maxEnWords: number): boolean {
  if (lang === 'zh') return text.length <= maxZhChars;
  return countWordsEn(text) <= maxEnWords;
}

function pickDistinctFollowUps(
  prompt: GeneratedPrompt,
  lang: LangCode,
  count: number,
): string[] {
  if (count <= 0) return [];
  const primary = lang === 'en' ? prompt.followUpsEn : prompt.followUpsZh;
  const fallback = lang === 'en' ? prompt.followUpsZh : prompt.followUpsEn;
  const merged = Array.from(new Set([...primary, ...fallback].map((s) => s.trim()).filter(Boolean)));
  const pool = [...merged];
  // Shuffle
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const picked = pool.slice(0, count);
  while (picked.length < count) {
    picked.push(
      lang === 'en'
        ? 'Close with one clear takeaway in under 12 words.'
        : '用一句 15 字以内的话收尾，只让我记住一个词。',
    );
  }
  return picked;
}

function makeDefaultSlides(defaultDurationSec: number): PptSlideCard[] {
  const perSlide = Math.max(15, Math.round(defaultDurationSec / 2));
  return [
    {
      id: `slide-${Date.now()}-1`,
      title: '背景与核心结论',
      durationSec: perSlide,
      conclusion: '',
      keywords: ['', '', ''],
    },
    {
      id: `slide-${Date.now()}-2`,
      title: '关键证据与下一步',
      durationSec: perSlide,
      conclusion: '',
      keywords: ['', '', ''],
    },
  ];
}

interface CapturedAttempt {
  record: AttemptRecord;
  blob: Blob;
  blobId: string;
}

interface AiSummaryTableProps {
  feedback: AiFeedback;
  fillerPerMin: number;
  onApplyGoal?: (goal: string) => void;
  compact?: boolean;
}

const AiSummaryTable: React.FC<AiSummaryTableProps> = ({
  feedback,
  fillerPerMin,
  onApplyGoal,
  compact = false,
}) => {
  const totalFillers = feedback.fillers.reduce((sum, item) => sum + item.count, 0);
  const prepRows = [
    { label: '观点 Point', ok: feedback.prepCheck.point, note: feedback.prepCheck.pointNote },
    { label: '原因 Reason', ok: feedback.prepCheck.reason, note: feedback.prepCheck.reasonNote },
    { label: '例子 Example', ok: feedback.prepCheck.example, note: feedback.prepCheck.exampleNote },
    { label: '总结 Summary', ok: feedback.prepCheck.summary, note: feedback.prepCheck.summaryNote },
  ];

  const suggestedGoal = (() => {
    if (!feedback.prepCheck.point) return '开场 1 秒直接抛结论';
    if (!feedback.prepCheck.example) return '举一个具体画面例子';
    if (!feedback.prepCheck.summary) return '结尾补一句核心总结';
    if (totalFillers >= 3 && feedback.fillers[0]?.word) {
      return `少说「${feedback.fillers[0].word}」改停 1 秒`.slice(0, 20);
    }
    return '';
  })();

  return (
    <div className={`space-y-3 text-xs ${compact ? '' : 'pt-1'}`}>
      <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
        <div className="flex items-center justify-between border-b border-border-sub px-3 py-2 text-[11px]">
          <span className="font-semibold text-text-main">1. 水词 / 口头禅统计</span>
          <span className="tabular-nums font-medium text-warn-amber">
            共 {totalFillers} 次 · {fillerPerMin.toFixed(1)} 次/分
          </span>
        </div>
        {feedback.fillers.length === 0 ? (
          <div className="px-3 py-2.5 text-good">✓ 未检测到明显水词 / 口头禅</div>
        ) : (
          <table className="w-full text-left">
            <thead className="border-b border-border-sub bg-bg-card/50 text-[10px] text-text-muted">
              <tr>
                <th className="w-20 px-3 py-1.5 font-medium">水词</th>
                <th className="w-16 px-2 py-1.5 font-medium">次数</th>
                <th className="px-3 py-1.5 font-medium">原话片段</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-sub">
              {feedback.fillers.map((item, idx) => (
                <tr key={`${item.word}-${idx}`}>
                  <td className="px-3 py-2 font-semibold text-warn-amber">{item.word}</td>
                  <td className="tabular-nums px-2 py-2 text-text-main">{item.count} 次</td>
                  <td className="px-3 py-2 leading-relaxed text-text-muted">
                    {item.quote || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
        <div className="border-b border-border-sub px-3 py-2 text-[11px] font-semibold text-text-main">
          2. PREP 结构检查
        </div>
        <div className="divide-y divide-border-sub">
          {prepRows.map((row) => (
            <div
              key={row.label}
              className="grid grid-cols-[96px_32px_1fr] items-start gap-2 px-3 py-2"
            >
              <span className="font-medium text-text-main">{row.label}</span>
              <span
                className={`inline-flex h-5 w-5 items-center justify-center rounded ${
                  row.ok ? 'bg-good/15 text-good' : 'bg-warn-red/15 text-warn-red'
                }`}
              >
                {row.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
              </span>
              <span className="leading-relaxed text-text-muted">
                {row.note || (row.ok ? '已到位' : '缺漏或含糊')}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-border-sub bg-bg-main">
        <div className="border-b border-border-sub px-3 py-2 text-[11px] font-semibold text-text-main">
          3. 口语表达升级（2 句）
        </div>
        {feedback.upgrades.length === 0 ? (
          <div className="px-3 py-2.5 text-text-muted">本次表达较为自然，暂无明显生硬句。</div>
        ) : (
          <div className="divide-y divide-border-sub">
            {feedback.upgrades.map((u, idx) => (
              <div key={idx} className="space-y-1 px-3 py-2.5">
                <div className="text-text-muted line-through decoration-warn-red/60">
                  {u.original}
                </div>
                <div className="font-medium text-good">→ {u.naturalRewrite}</div>
                {u.tip && <div className="text-[11px] text-text-muted">要点：{u.tip}</div>}
              </div>
            ))}
          </div>
        )}
      </div>

      {feedback.shockFollowUp && (
        <div className="rounded-lg border border-warn-amber/40 bg-warn-amber/10 px-3 py-2.5">
          <div className="text-[11px] font-semibold text-warn-amber">4. 逻辑漏洞刁钻追问</div>
          <div className="mt-1 text-sm font-medium leading-relaxed text-text-main">
            {feedback.shockFollowUp}
          </div>
        </div>
      )}

      {onApplyGoal && suggestedGoal && (
        <button
          type="button"
          onClick={() => onApplyGoal(suggestedGoal)}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-accent/40 bg-accent/10 px-3 text-[11px] font-medium text-accent transition hover:bg-accent/20"
        >
          <Sparkles className="h-3 w-3" />
          <span>一键设为本轮改进目标：「{suggestedGoal}」</span>
        </button>
      )}
    </div>
  );
};

export const DrillRoom: React.FC = () => {
  const {
    selectedMode,
    selectedLang,
    selectedCategory,
    selectedArchetype,
    activeDrillKind,
    activeStageNum,
    forceWeakReviewNext,
    settings,
    customTopics,
    curriculumState,
    hasCalibrated,
    mediaStream,
    audioContext,
    cameraFallbackNotice,
    clearCameraFallbackNotice,
    setLiveMedia,
    releaseMedia,
    updateSettings,
    setCalibrated,
    markTopicSeen,
    applyCurriculumSettlement,
    completePlacement,
    configureDrillLaunch,
    addSession,
    updateAttemptFillers,
    updateAttemptAiFeedback,
    setActiveView,
  } = useDrillStore();

  // Compute round config once per mount (or updated on "Start Another")
  const [roundNonce, setRoundNonce] = useState(0);
  const [roundStageNum, setRoundStageNum] = useState<0 | 1 | 2 | 3 | 4 | 5>(activeStageNum);
  const [roundKind, setRoundKind] = useState(activeDrillKind);
  const [isBoss, setIsBoss] = useState<boolean>(
    activeDrillKind === 'stage' && isBossRound(activeStageNum, curriculumState),
  );

  const stageCfg = useMemo(() => getStageConfig(roundStageNum), [roundStageNum]);

  const effectiveCfg = useMemo(() => {
    if (roundKind === 'placement') {
      return {
        durationSec: 60,
        prepSeconds: 10,
        enableSlots: true,
        maxConstraintStage: 4,
        showCloze: false,
        showPrepLights: true,
        showSignposts: false,
        blurEnabled: true,
        hideKeywordsOnStart: false,
        requireRetry2: false,
        bilingualSwitch: false,
        followUpCount: 1 as 0 | 1 | 2,
        archetypes: ['choice', 'explain', 'story', 'rescue', 'word_pair'] as Archetype[],
      };
    }
    if (roundKind === 'free') {
      return {
        durationSec: settings.defaultDurationSec,
        prepSeconds: settings.prepSeconds,
        enableSlots: true,
        maxConstraintStage: 4,
        showCloze: false,
        showPrepLights: true,
        showSignposts: true,
        blurEnabled: settings.blurEnabled,
        hideKeywordsOnStart: false,
        requireRetry2: false,
        bilingualSwitch: selectedMode === 'bilingual_switch',
        followUpCount: 1 as 0 | 1 | 2,
        archetypes:
          selectedArchetype === 'all'
            ? (['choice', 'explain', 'story', 'rescue', 'word_pair'] as Archetype[])
            : [selectedArchetype],
      };
    }
    return {
      durationSec: stageCfg.durationSec,
      prepSeconds: stageCfg.prepSeconds,
      enableSlots: stageCfg.enableSlots,
      maxConstraintStage: roundStageNum,
      showCloze: stageCfg.showCloze,
      showPrepLights: stageCfg.showPrepLights,
      showSignposts: stageCfg.showSignposts,
      blurEnabled: stageCfg.blurEnabled,
      hideKeywordsOnStart: stageCfg.hideKeywordsOnStart,
      requireRetry2: stageCfg.requireRetry2,
      bilingualSwitch: stageCfg.bilingualSwitch,
      followUpCount: (isBoss ? 2 : stageCfg.followUpCount) as 0 | 1 | 2,
      archetypes:
        roundStageNum === 2 && ((curriculumState.stagePasses[2] ?? 0) + 1) % 3 === 0
          ? (['explain'] as Archetype[])
          : stageCfg.archetypes,
    };
  }, [
    roundKind,
    roundStageNum,
    isBoss,
    stageCfg,
    settings.defaultDurationSec,
    settings.prepSeconds,
    settings.blurEnabled,
    selectedMode,
    selectedArchetype,
    curriculumState.stagePasses,
  ]);

  const drawNextPrompt = useCallback(
    (excludeTopicId?: string, allowWeak = true): GeneratedPrompt => {
      const res = generatePrompt({
        customTopics,
        allowedArchetypes: effectiveCfg.archetypes,
        categoryFilter: roundKind === 'free' ? selectedCategory : 'all',
        enableSlots: effectiveCfg.enableSlots,
        maxConstraintStage: effectiveCfg.maxConstraintStage,
        showCloze: effectiveCfg.showCloze,
        seenTopicIds: curriculumState.seenTopicIds,
        weakQueue: allowWeak && roundKind !== 'placement' ? curriculumState.weakQueue : [],
        excludeTopicId,
        isBoss,
        forceWeakReview: allowWeak && forceWeakReviewNext,
      });
      markTopicSeen(res.prompt.topicId, res.releasedSeenHalf);
      return res.prompt;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roundNonce, roundKind, roundStageNum, isBoss, selectedCategory, selectedArchetype],
  );

  const [prompt, setPrompt] = useState<GeneratedPrompt>(() => drawNextPrompt(undefined, true));
  const [baseLang, setBaseLang] = useState<LangCode>(() =>
    effectiveCfg.bilingualSwitch
      ? 'zh'
      : prompt.suggestedLang ?? selectedLang,
  );
  const [clozeText, setClozeText] = useState<string>(
    () => (baseLang === 'en' ? prompt.clozeEn : prompt.clozeZh) ?? '',
  );

  const isBilingual = effectiveCfg.bilingualSwitch;
  const isPpt = roundKind === 'free' && selectedMode === 'ppt_roadmap';

  const initialStage: DrillStage = hasCalibrated ? 'PREP' : 'CALIBRATE';
  const [stage, setStage] = useState<DrillStage>(initialStage);

  // Prep skeleton state
  const [conclusion, setConclusion] = useState('');
  const [keywords, setKeywords] = useState<[string, string, string]>(['', '', '']);
  const [skeletonWarn, setSkeletonWarn] = useState<string | null>(null);

  // PPT roadmap state
  const [slides, setSlides] = useState<PptSlideCard[]>(() =>
    makeDefaultSlides(effectiveCfg.durationSec),
  );
  const [pasteWarn, setPasteWarn] = useState<string | null>(null);
  const [slideIdx, setSlideIdx] = useState(0);
  const [slideRemainSec, setSlideRemainSec] = useState(30);
  const [transitionOpen, setTransitionOpen] = useState(false);

  // Bilingual bridge state
  const [enAnchors, setEnAnchors] = useState<[string, string, string]>(['', '', '']);
  const [bridgeSignpostsOpen, setBridgeSignpostsOpen] = useState(false);

  // Multi-question Shock QA state
  const [qaQueue, setQaQueue] = useState<string[]>([]);
  const [qaIndex, setQaIndex] = useState<number>(0);
  const [qaPhase, setQaPhase] = useState<'countdown' | 'recording'>('countdown');
  const [qaIceSec, setQaIceSec] = useState(3);
  const currentFollowUpText = qaQueue[qaIndex] ?? '';

  // Timers & live audio metrics
  const [remainSec, setRemainSec] = useState<number>(effectiveCfg.prepSeconds);
  const [elapsedSec, setElapsedSec] = useState<number>(0);
  const [liveRms, setLiveRms] = useState<number>(0);
  const [silenceSec, setSilenceSec] = useState<number>(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);

  // Captured attempts
  const [captured, setCaptured] = useState<Partial<Record<AttemptPhaseKey, CapturedAttempt>>>({});
  const sessionIdRef = useRef<string>(`sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
  const savedToStoreRef = useRef(false);

  // Review, PREP self-check & Retry state
  const [reviewTab, setReviewTab] = useState<AttemptPhaseKey>('try1');
  const [prepSelfCheck, setPrepSelfCheck] = useState<PrepCheckState>({
    point: false,
    reason: false,
    example: false,
    summary: false,
  });
  const [goalNote, setGoalNote] = useState('');
  const [retryLang, setRetryLang] = useState<LangCode>(isBilingual ? 'en' : baseLang);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [deltaCompareBase, setDeltaCompareBase] = useState<'bridge_en' | 'try1'>(
    isBilingual ? 'bridge_en' : 'try1',
  );

  // Settlement feedback state
  const [gateResult, setGateResult] = useState<{
    passed: boolean;
    reasons: string[];
    unlockedNextStage?: number;
    newPassCount?: number;
    consecutiveFails?: number;
  } | null>(null);
  const [placementResult, setPlacementResult] = useState<{
    unlockedStage: 0 | 1 | 2 | 3 | 4;
    reason: string;
  } | null>(null);

  // In-app Gemini AI Coach diagnosis state per phase
  const [aiLoading, setAiLoading] = useState<Partial<Record<AttemptPhaseKey, boolean>>>({});
  const [aiError, setAiError] = useState<Partial<Record<AttemptPhaseKey, string | null>>>({});
  const [inlineApiKey, setInlineApiKey] = useState(settings.geminiApiKey);
  const [inlinePrivacy, setInlinePrivacy] = useState(settings.privacyAccepted);
  const aiAutoTriggeredRef = useRef<Set<string>>(new Set());

  // Modals
  const [exitModalOpen, setExitModalOpen] = useState(false);
  const [interruptReason, setInterruptReason] = useState<string | null>(null);
  const [reauthorizing, setReauthorizing] = useState(false);

  // Refs
  const recorderRef = useRef<AudioRecorderController | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishingRef = useRef(false);
  const stageRef = useRef<DrillStage>(stage);
  stageRef.current = stage;
  const capturedRef = useRef(captured);
  capturedRef.current = captured;

  const activeSpeakLang: LangCode = useMemo(() => {
    if (stage === 'SPEAK_EN') return 'en';
    if (stage === 'RETRY_2') return retryLang;
    if (stage === 'SHOCK_QA') return isBilingual ? 'en' : baseLang;
    return isBilingual ? 'zh' : baseLang;
  }, [stage, retryLang, isBilingual, baseLang]);

  const currentTotalDurationSec = useMemo(() => {
    if (stage === 'SHOCK_QA') return 30;
    if (isPpt && (stage === 'SPEAK_1' || stage === 'RETRY_2')) {
      return Math.max(15, slides.reduce((sum, s) => sum + Math.max(5, s.durationSec), 0));
    }
    return effectiveCfg.durationSec;
  }, [stage, isPpt, slides, effectiveCfg.durationSec]);

  const hasVideoTrack = Boolean(mediaStream && mediaStream.getVideoTracks().length > 0);
  const isAiConfigured = Boolean(settings.geminiApiKey.trim() && settings.privacyAccepted);

  // Attach camera stream to PiP <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (mediaStream && hasVideoTrack) {
      el.srcObject = mediaStream;
      void el.play().catch(() => {});
    } else {
      el.srcObject = null;
    }
  }, [mediaStream, hasVideoTrack, stage]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      recorderRef.current?.abort();
      recorderRef.current = null;
      releaseMedia();
    };
  }, [releaseMedia]);

  // Guard against background interruption
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden && SPEAKING_STAGES.includes(stageRef.current) && recorderRef.current) {
        recorderRef.current.abort();
        recorderRef.current = null;
        setInterruptReason('检测到页面切入后台，本段录音已中断。请重新授权麦克风后继续本阶段。');
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  const silenceBorderClass = useMemo(() => {
    if (!SPEAKING_STAGES.includes(stage)) return 'border-border-sub';
    if (stage === 'SHOCK_QA' && qaPhase === 'countdown') return 'border-border-sub';
    if (silenceSec >= 4.0) return 'silence-red';
    if (silenceSec >= 2.5) return 'silence-amber';
    return 'border-border-sub';
  }, [stage, qaPhase, silenceSec]);

  // 1. CALIBRATE
  useEffect(() => {
    if (stage !== 'CALIBRATE') return;
    if (!mediaStream || !audioContext) {
      setInterruptReason('未检测到可用麦克风，请重新授权。');
      return;
    }
    let cancelled = false;
    void calibrateNoiseFloor(mediaStream, audioContext, 1500)
      .then((floor) => {
        if (cancelled) return;
        updateSettings({ noiseFloor: floor });
        setCalibrated(true);
        setRemainSec(effectiveCfg.prepSeconds);
        setStage('PREP');
      })
      .catch(() => {
        if (cancelled) return;
        setCalibrated(true);
        setRemainSec(effectiveCfg.prepSeconds);
        setStage('PREP');
      });
    return () => {
      cancelled = true;
    };
  }, [stage, mediaStream, audioContext, updateSettings, setCalibrated, effectiveCfg.prepSeconds]);

  // 2. PREP countdown
  useEffect(() => {
    if (stage !== 'PREP' || isPpt || interruptReason) return;
    setRemainSec(effectiveCfg.prepSeconds);
    const timer = window.setInterval(() => {
      setRemainSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setStage('SPEAK_1');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, isPpt, effectiveCfg.prepSeconds, interruptReason]);

  // 3. BRIDGE fixed 10s countdown
  useEffect(() => {
    if (stage !== 'BRIDGE' || interruptReason) return;
    setRemainSec(10);
    const timer = window.setInterval(() => {
      setRemainSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          setStage('SPEAK_EN');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [stage, interruptReason]);

  const moveToQaOrReview = useCallback(() => {
    if (effectiveCfg.followUpCount <= 0) {
      setReviewTab(isBilingual ? 'bridge_en' : 'try1');
      setStage('REVIEW');
      return;
    }
    const qaLang: LangCode = isBilingual ? 'en' : baseLang;
    const questions = pickDistinctFollowUps(prompt, qaLang, effectiveCfg.followUpCount);
    setQaQueue(questions);
    setQaIndex(0);
    setQaPhase('countdown');
    setQaIceSec(3);
    setStage('SHOCK_QA');
  }, [effectiveCfg.followUpCount, isBilingual, baseLang, prompt]);

  const finishSpeakingPhase = useCallback(
    async (
      phase: AttemptPhaseKey,
      lang: LangCode,
      nextAction: DrillStage | 'QA_OR_REVIEW' | 'NEXT_QA_OR_REVIEW',
      kws: string[],
      conc: string,
    ) => {
      if (finishingRef.current) return;
      finishingRef.current = true;
      const ctrl = recorderRef.current;
      recorderRef.current = null;
      if (!ctrl) {
        finishingRef.current = false;
        if (nextAction === 'QA_OR_REVIEW') {
          moveToQaOrReview();
        } else if (nextAction === 'NEXT_QA_OR_REVIEW') {
          setReviewTab(isBilingual ? 'bridge_en' : 'try1');
          setStage('REVIEW');
        } else {
          setStage(nextAction);
        }
        return;
      }
      try {
        const res = await ctrl.stop();
        const blobId = `audio-${sessionIdRef.current}-${phase}-${Date.now()}`;
        const record: AttemptRecord = {
          id: `att-${phase}-${Date.now()}`,
          lang,
          phase,
          audioBlobId: blobId,
          keywords: kws.map((s) => s.trim()).filter(Boolean),
          conclusionLine: conc.trim() || undefined,
          metrics: res.metrics,
          createdAt: Date.now(),
        };
        setCaptured((prev) => ({
          ...prev,
          [phase]: { record, blob: res.blob, blobId },
        }));

        if (nextAction === 'QA_OR_REVIEW') {
          moveToQaOrReview();
        } else if (nextAction === 'NEXT_QA_OR_REVIEW') {
          if (qaIndex + 1 < qaQueue.length) {
            setQaIndex(qaIndex + 1);
            setQaPhase('countdown');
            setQaIceSec(3);
          } else {
            setReviewTab(isBilingual ? 'bridge_en' : 'try1');
            setStage('REVIEW');
          }
        } else {
          setStage(nextAction);
        }
      } catch {
        setRecordingError('结束录音失败，请重试。');
      } finally {
        finishingRef.current = false;
      }
    },
    [isBilingual, moveToQaOrReview, qaIndex, qaQueue.length],
  );

  // SPEAK_1 / SPEAK_EN / RETRY_2 recorder lifecycle
  useEffect(() => {
    if (stage !== 'SPEAK_1' && stage !== 'SPEAK_EN' && stage !== 'RETRY_2') return;
    if (interruptReason) return;
    if (!mediaStream || !audioContext) {
      setInterruptReason('麦克风连接不可用，请重新授权。');
      return;
    }

    const phase: AttemptPhaseKey =
      stage === 'SPEAK_1' ? 'try1' : stage === 'SPEAK_EN' ? 'bridge_en' : 'try2';
    const nextAction: DrillStage | 'QA_OR_REVIEW' =
      stage === 'SPEAK_1'
        ? isBilingual
          ? 'BRIDGE'
          : 'QA_OR_REVIEW'
        : stage === 'SPEAK_EN'
          ? 'QA_OR_REVIEW'
          : 'DELTA';
    const lang: LangCode =
      stage === 'SPEAK_EN' ? 'en' : stage === 'RETRY_2' ? retryLang : isBilingual ? 'zh' : baseLang;

    const kwsForAttempt =
      stage === 'SPEAK_EN' || (stage === 'RETRY_2' && isBilingual && retryLang === 'en')
        ? enAnchors.some((s) => s.trim())
          ? [...enAnchors]
          : [...keywords]
        : isPpt
          ? [...(slides[0]?.keywords ?? ['', '', ''])]
          : [...keywords];
    const concForAttempt = isPpt ? slides[0]?.conclusion ?? '' : conclusion;

    const totalSec = currentTotalDurationSec;
    setElapsedSec(0);
    setRemainSec(totalSec);
    setLiveRms(0);
    setSilenceSec(0);
    setRecordingError(null);
    if (isPpt) {
      setSlideIdx(0);
      setSlideRemainSec(Math.max(5, slides[0]?.durationSec ?? 30));
    }

    let cancelled = false;
    const ctrl = new AudioRecorderController({
      stream: mediaStream,
      audioContext,
      noiseFloor: settings.noiseFloor,
      sensitivityMultiplier: settings.sensitivityMultiplier,
      onSample: (sample) => {
        if (cancelled) return;
        setElapsedSec(sample.elapsedSec);
        setLiveRms(sample.normalizedRms);
        setSilenceSec(sample.continuousSilenceSec);
      },
      onInterrupted: (reason) => {
        if (cancelled) return;
        recorderRef.current = null;
        setInterruptReason(reason);
      },
    });
    recorderRef.current = ctrl;

    void ctrl.start().catch((err: unknown) => {
      if (cancelled) return;
      recorderRef.current = null;
      setInterruptReason(
        err instanceof Error ? err.message : '无法启动录音，请重新授权麦克风。',
      );
    });

    const timer = window.setInterval(() => {
      if (cancelled) return;
      setRemainSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void finishSpeakingPhase(phase, lang, nextAction, kwsForAttempt, concForAttempt);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (recorderRef.current === ctrl) {
        ctrl.abort();
        recorderRef.current = null;
      }
    };
  }, [
    stage,
    interruptReason,
    mediaStream,
    audioContext,
    isBilingual,
    isPpt,
    retryLang,
    baseLang,
    settings.noiseFloor,
    settings.sensitivityMultiplier,
    currentTotalDurationSec,
    finishSpeakingPhase,
  ]);

  // Per-slide countdown in PPT mode
  useEffect(() => {
    if (!isPpt || (stage !== 'SPEAK_1' && stage !== 'RETRY_2') || interruptReason) return;
    const timer = window.setInterval(() => {
      setSlideRemainSec((prev) => {
        if (prev <= 1) {
          setSlideIdx((curr) => {
            if (curr < slides.length - 1) {
              const next = curr + 1;
              setSlideRemainSec(Math.max(5, slides[next]?.durationSec ?? 20));
              return next;
            }
            return curr;
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPpt, stage, slides, interruptReason]);

  // SHOCK_QA 3s ice-breaker countdown (runs each time qaIndex changes while in countdown)
  useEffect(() => {
    if (stage !== 'SHOCK_QA' || qaPhase !== 'countdown' || interruptReason) return;
    setQaIceSec(3);
    setElapsedSec(0);
    setSilenceSec(0);
    setLiveRms(0);
    const iceTimer = window.setInterval(() => {
      setQaIceSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(iceTimer);
          setQaPhase('recording');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(iceTimer);
  }, [stage, qaPhase, qaIndex, interruptReason]);

  // SHOCK_QA 30s recording
  useEffect(() => {
    if (stage !== 'SHOCK_QA' || qaPhase !== 'recording' || interruptReason) return;
    if (!mediaStream || !audioContext) {
      setInterruptReason('麦克风连接不可用，请重新授权。');
      return;
    }

    const qaLang: LangCode = isBilingual ? 'en' : baseLang;
    const qaPhaseKey: AttemptPhaseKey = qaIndex === 0 ? 'qa1' : 'qa2';
    setRemainSec(30);
    setElapsedSec(0);
    setSilenceSec(0);
    setLiveRms(0);

    let cancelled = false;
    const ctrl = new AudioRecorderController({
      stream: mediaStream,
      audioContext,
      noiseFloor: settings.noiseFloor,
      sensitivityMultiplier: settings.sensitivityMultiplier,
      onSample: (sample) => {
        if (cancelled) return;
        setElapsedSec(sample.elapsedSec);
        setLiveRms(sample.normalizedRms);
        setSilenceSec(sample.continuousSilenceSec);
      },
      onInterrupted: (reason) => {
        if (cancelled) return;
        recorderRef.current = null;
        setInterruptReason(reason);
      },
    });
    recorderRef.current = ctrl;

    void ctrl.start().catch((err: unknown) => {
      if (cancelled) return;
      recorderRef.current = null;
      setInterruptReason(
        err instanceof Error ? err.message : '无法启动突袭追问录音，请重新授权。',
      );
    });

    const timer = window.setInterval(() => {
      if (cancelled) return;
      setRemainSec((prev) => {
        if (prev <= 1) {
          window.clearInterval(timer);
          void finishSpeakingPhase(
            qaPhaseKey,
            qaLang,
            'NEXT_QA_OR_REVIEW',
            [],
            currentFollowUpText,
          );
          return 0;
        }
        return prev - 1;
      });
    }, 1000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      if (recorderRef.current === ctrl) {
        ctrl.abort();
        recorderRef.current = null;
      }
    };
  }, [
    stage,
    qaPhase,
    qaIndex,
    interruptReason,
    mediaStream,
    audioContext,
    isBilingual,
    baseLang,
    settings.noiseFloor,
    settings.sensitivityMultiplier,
    finishSpeakingPhase,
    currentFollowUpText,
  ]);

  // DELTA: persist Blobs, DrillSession, weak queue, and curriculum gate settlement once
  useEffect(() => {
    if (stage !== 'DELTA' || savedToStoreRef.current) return;
    savedToStoreRef.current = true;

    const persist = async () => {
      const order: AttemptPhaseKey[] = ['try1', 'bridge_en', 'qa1', 'qa2', 'try2'];
      const attempts: AttemptRecord[] = [];
      for (const key of order) {
        const item = captured[key];
        if (!item) continue;
        if (item.blob.size > 0) {
          await saveAudioBlob(item.blobId, item.blob, item.record.createdAt);
        }
        attempts.push({
          ...item.record,
          audioBlobId: item.blob.size > 0 ? item.blobId : undefined,
          prepSelfCheck: key === 'try1' || key === 'try2' ? prepSelfCheck : undefined,
        });
      }

      const stageOrigin =
        roundKind === 'placement'
          ? 'placement'
          : roundKind === 'stage'
            ? roundStageNum
            : undefined;

      // Placement evaluation
      if (roundKind === 'placement') {
        const mainAtt = attempts.find((a) => a.phase === 'try1') ?? attempts[0];
        const qaAtt = attempts.find((a) => a.phase === 'qa1' || a.phase === 'qa');
        if (mainAtt) {
          setPlacementResult(evaluatePlacement(mainAtt, qaAtt));
        }
      }

      // Stage pass gate evaluation (stage drills only)
      let stagePassed: boolean | undefined;
      if (roundKind === 'stage') {
        const res = checkStagePass(roundStageNum, attempts);
        stagePassed = res.passed;
        const updatedWeakQueue = updateWeakQueueAfterSession(curriculumState.weakQueue, {
          comboKey: prompt.comboKey,
          topicId: prompt.topicId,
          lastConstraintId: prompt.constraintId,
          attempts,
          isWeakReview: prompt.isWeakReview,
        });
        const settled = applyCurriculumSettlement({
          stageOrigin: roundStageNum,
          passed: res.passed,
          weakQueue: updatedWeakQueue,
        });
        setGateResult({
          passed: res.passed,
          reasons: res.reasons,
          unlockedNextStage: settled.unlockedNextStage,
          newPassCount: settled.newPassCount,
          consecutiveFails: settled.consecutiveFails,
        });
      } else if (roundKind === 'free') {
        const updatedWeakQueue = updateWeakQueueAfterSession(curriculumState.weakQueue, {
          comboKey: prompt.comboKey,
          topicId: prompt.topicId,
          lastConstraintId: prompt.constraintId,
          attempts,
          isWeakReview: prompt.isWeakReview,
        });
        applyCurriculumSettlement({
          stageOrigin: undefined,
          weakQueue: updatedWeakQueue,
        });
      }

      const constraintLabel =
        baseLang === 'en' ? prompt.constraintEn : prompt.constraintZh;

      const session: DrillSession = {
        id: sessionIdRef.current,
        mode: isBilingual ? 'bilingual_switch' : selectedMode,
        promptId: prompt.topicId,
        promptTitle:
          isPpt && slides[0]?.title.trim()
            ? `PPT: ${slides.map((s) => s.title.trim() || '未命名').join(' / ')}`
            : isBilingual || baseLang === 'zh'
              ? prompt.titleZh
              : prompt.titleEn,
        goalNote: goalNote.trim(),
        attempts,
        createdAt: Date.now(),
        stageOrigin,
        comboKey: prompt.comboKey,
        topicId: prompt.topicId,
        constraintLabel,
        isBoss: isBoss || undefined,
        stagePassed,
      };
      await addSession(session);
    };

    void persist();
  }, [
    stage,
    captured,
    prepSelfCheck,
    roundKind,
    roundStageNum,
    isBoss,
    selectedMode,
    isBilingual,
    baseLang,
    prompt,
    isPpt,
    slides,
    goalNote,
    curriculumState.weakQueue,
    applyCurriculumSettlement,
    addSession,
  ]);

  const runAiDiagnosis = useCallback(
    async (phase: AttemptPhaseKey, overrideApiKey?: string) => {
      const target = capturedRef.current[phase];
      if (!target || target.blob.size === 0) return;

      const apiKey = (overrideApiKey ?? settings.geminiApiKey).trim();
      if (!apiKey) return;

      const promptTitle =
        phase === 'qa1'
          ? qaQueue[0] || prompt.titleZh
          : phase === 'qa2'
            ? qaQueue[1] || prompt.titleZh
            : isPpt && slides[0]?.title.trim()
              ? `PPT: ${slides.map((s) => s.title.trim() || '未命名').join(' / ')}`
              : target.record.lang === 'en'
                ? prompt.titleEn
                : prompt.titleZh;

      setAiLoading((prev) => ({ ...prev, [phase]: true }));
      setAiError((prev) => ({ ...prev, [phase]: null }));

      try {
        const feedback = await analyzeWithGeminiCoach({
          apiKey,
          model: settings.geminiModel,
          lang: target.record.lang,
          promptTitle,
          audioBlob: target.blob,
          durationSec: target.record.metrics.durationSec,
        });

        setCaptured((prev) => {
          const existing = prev[phase];
          if (!existing) return prev;
          const stats = extractFillerStatsFromFeedback(
            feedback,
            existing.record.metrics.durationSec,
          );
          return {
            ...prev,
            [phase]: {
              ...existing,
              record: {
                ...existing.record,
                aiFeedback: feedback,
                metrics: {
                  ...existing.record.metrics,
                  fillerCount: stats.fillerCount,
                  fillerTimestamps: stats.fillerTimestamps,
                  fillerPerMin: stats.fillerPerMin,
                },
              },
            },
          };
        });

        if (savedToStoreRef.current) {
          updateAttemptAiFeedback(sessionIdRef.current, target.record.id, feedback);
        }
      } catch (err) {
        setAiError((prev) => ({
          ...prev,
          [phase]: err instanceof Error ? err.message : 'AI 诊断失败，请重试。',
        }));
      } finally {
        setAiLoading((prev) => ({ ...prev, [phase]: false }));
      }
    },
    [settings.geminiApiKey, settings.geminiModel, qaQueue, prompt, isPpt, slides, updateAttemptAiFeedback],
  );

  useEffect(() => {
    if (stage !== 'REVIEW' || !isAiConfigured) return;
    const activePhase: AttemptPhaseKey = captured[reviewTab]
      ? reviewTab
      : captured.try1
        ? 'try1'
        : captured.bridge_en
          ? 'bridge_en'
          : 'qa1';
    const target = captured[activePhase];
    if (!target || target.record.aiFeedback || aiLoading[activePhase]) return;
    const guardKey = `${sessionIdRef.current}-${activePhase}`;
    if (aiAutoTriggeredRef.current.has(guardKey)) return;
    aiAutoTriggeredRef.current.add(guardKey);
    void runAiDiagnosis(activePhase);
  }, [stage, reviewTab, isAiConfigured, captured, aiLoading, runAiDiagnosis]);

  useEffect(() => {
    if (stage !== 'DELTA' || !isAiConfigured) return;
    const target = captured.try2;
    if (!target || target.record.aiFeedback || aiLoading.try2) return;
    const guardKey = `${sessionIdRef.current}-try2`;
    if (aiAutoTriggeredRef.current.has(guardKey)) return;
    aiAutoTriggeredRef.current.add(guardKey);
    void runAiDiagnosis('try2');
  }, [stage, isAiConfigured, captured.try2, aiLoading.try2, runAiDiagnosis]);

  const addFillerToPhase = (phase: AttemptPhaseKey, ts: number) => {
    setCaptured((prev) => {
      const existing = prev[phase];
      if (!existing) return prev;
      const nextTimestamps = [...existing.record.metrics.fillerTimestamps, ts].sort((a, b) => a - b);
      const nextCount = nextTimestamps.length;
      const nextMetrics: AttemptMetrics = {
        ...existing.record.metrics,
        fillerTimestamps: nextTimestamps,
        fillerCount: nextCount,
        fillerPerMin: computeFillerPerMin(nextCount, existing.record.metrics.durationSec),
      };
      if (savedToStoreRef.current) {
        updateAttemptFillers(sessionIdRef.current, existing.record.id, nextTimestamps);
      }
      return {
        ...prev,
        [phase]: { ...existing, record: { ...existing.record, metrics: nextMetrics } },
      };
    });
  };

  const undoFillerInPhase = (phase: AttemptPhaseKey) => {
    setCaptured((prev) => {
      const existing = prev[phase];
      if (!existing || existing.record.metrics.fillerTimestamps.length === 0) return prev;
      const nextTimestamps = existing.record.metrics.fillerTimestamps.slice(0, -1);
      const nextCount = nextTimestamps.length;
      const nextMetrics: AttemptMetrics = {
        ...existing.record.metrics,
        fillerTimestamps: nextTimestamps,
        fillerCount: nextCount,
        fillerPerMin: computeFillerPerMin(nextCount, existing.record.metrics.durationSec),
      };
      if (savedToStoreRef.current) {
        updateAttemptFillers(sessionIdRef.current, existing.record.id, nextTimestamps);
      }
      return {
        ...prev,
        [phase]: { ...existing, record: { ...existing.record, metrics: nextMetrics } },
      };
    });
  };

  const handleReauthorize = async () => {
    setReauthorizing(true);
    try {
      const res = await requestMediaStream(settings.cameraEnabled);
      if (!res.ok) {
        setInterruptReason(res.message);
        return;
      }
      setLiveMedia(res.stream, res.audioContext, res.cameraFallbackMessage ?? null);
      setInterruptReason(null);
    } finally {
      setReauthorizing(false);
    }
  };

  const handleConfirmExit = () => {
    recorderRef.current?.abort();
    recorderRef.current = null;
    releaseMedia();
    setExitModalOpen(false);
    setActiveView('home');
  };

  const restartRound = (opts?: {
    stageNum?: 0 | 1 | 2 | 3 | 4 | 5;
    forceWeak?: boolean;
  }) => {
    recorderRef.current?.abort();
    recorderRef.current = null;
    sessionIdRef.current = `sess-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    savedToStoreRef.current = false;
    aiAutoTriggeredRef.current.clear();

    const targetStage = opts?.stageNum ?? roundStageNum;
    const nextKind = roundKind === 'placement' ? 'stage' : roundKind;
    const nextStageCfg = getStageConfig(targetStage);
    const nextBoss = nextKind === 'stage' && isBossRound(targetStage, curriculumState);

    setRoundKind(nextKind);
    setRoundStageNum(targetStage);
    setIsBoss(nextBoss);
    configureDrillLaunch({
      kind: nextKind,
      stageNum: targetStage,
      forceWeakReview: opts?.forceWeak ?? false,
    });

    const drawn = generatePrompt({
      customTopics,
      allowedArchetypes:
        nextKind === 'free'
          ? selectedArchetype === 'all'
            ? ['choice', 'explain', 'story', 'rescue', 'word_pair']
            : [selectedArchetype]
          : nextStageCfg.archetypes,
      categoryFilter: nextKind === 'free' ? selectedCategory : 'all',
      enableSlots: nextKind === 'free' ? true : nextStageCfg.enableSlots,
      maxConstraintStage: nextKind === 'free' ? 4 : targetStage,
      showCloze: nextKind === 'stage' && nextStageCfg.showCloze,
      seenTopicIds: curriculumState.seenTopicIds,
      weakQueue: curriculumState.weakQueue,
      excludeTopicId: prompt.topicId,
      isBoss: nextBoss,
      forceWeakReview: opts?.forceWeak,
    });
    markTopicSeen(drawn.prompt.topicId, drawn.releasedSeenHalf);

    const nextLang: LangCode =
      nextKind === 'stage' && nextStageCfg.bilingualSwitch
        ? 'zh'
        : drawn.prompt.suggestedLang ?? selectedLang;

    setRoundNonce((n) => n + 1);
    setPrompt(drawn.prompt);
    setBaseLang(nextLang);
    setClozeText((nextLang === 'en' ? drawn.prompt.clozeEn : drawn.prompt.clozeZh) ?? '');
    setCaptured({});
    setPrepSelfCheck({ point: false, reason: false, example: false, summary: false });
    setGateResult(null);
    setPlacementResult(null);
    setAiLoading({});
    setAiError({});
    setConclusion('');
    setKeywords(['', '', '']);
    setEnAnchors(['', '', '']);
    setGoalNote('');
    setSkeletonWarn(null);
    setPasteWarn(null);
    setQaQueue([]);
    setQaIndex(0);
    setRemainSec(nextKind === 'free' ? settings.prepSeconds : nextStageCfg.prepSeconds);
    setDeltaCompareBase(
      (nextKind === 'stage' && nextStageCfg.bilingualSwitch) ||
        (nextKind === 'free' && selectedMode === 'bilingual_switch')
        ? 'bridge_en'
        : 'try1',
    );
    setRetryLang(
      nextKind === 'stage' && nextStageCfg.bilingualSwitch ? 'en' : nextLang,
    );
    setStage('PREP');
  };

  const handleConclusionChange = (val: string) => {
    if (effectiveCfg.showCloze) {
      setConclusion(val);
      return;
    }
    const lang: LangCode = isBilingual ? 'zh' : baseLang;
    if (!isWithinLimit(val, lang, 18, 15)) {
      setSkeletonWarn('删到只剩骨架（中文最多 18 字 / 英文最多 15 词）');
      return;
    }
    setSkeletonWarn(null);
    setConclusion(val);
  };

  const handleKeywordChange = (index: 0 | 1 | 2, val: string) => {
    if (effectiveCfg.showCloze) {
      setKeywords((prev) => {
        const next: [string, string, string] = [...prev];
        next[index] = val;
        return next;
      });
      return;
    }
    const lang: LangCode = isBilingual ? 'zh' : baseLang;
    if (!isWithinLimit(val, lang, 8, 3)) {
      setSkeletonWarn('删到只剩骨架（每个关键词中文最多 8 字 / 英文最多 3 词）');
      return;
    }
    setSkeletonWarn(null);
    setKeywords((prev) => {
      const next: [string, string, string] = [...prev];
      next[index] = val;
      return next;
    });
  };

  const handleSlidePaste = (ev: React.ClipboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const text = ev.clipboardData.getData('text');
    if (text.length > 40 || countWordsEn(text) > 30) {
      ev.preventDefault();
      setPasteWarn('已拦截超长粘贴（超过 40 字 / 30 词），请精简成要点骨架。');
    } else {
      setPasteWarn(null);
    }
  };

  const handleNextSlide = () => {
    if (slideIdx < slides.length - 1) {
      const next = slideIdx + 1;
      setSlideIdx(next);
      setSlideRemainSec(Math.max(5, slides[next]?.durationSec ?? 20));
    } else {
      const phase: AttemptPhaseKey = stage === 'RETRY_2' ? 'try2' : 'try1';
      void finishSpeakingPhase(
        phase,
        stage === 'RETRY_2' ? retryLang : baseLang,
        stage === 'RETRY_2' ? 'DELTA' : 'QA_OR_REVIEW',
        [...(slides[0]?.keywords ?? ['', '', ''])],
        slides[0]?.conclusion ?? '',
      );
    }
  };

  const handleCopyPrompt = async () => {
    const att = captured[reviewTab] ?? captured.try1;
    if (!att) return;
    const title = isBilingual || baseLang === 'zh' ? prompt.titleZh : prompt.titleEn;
    const text = buildCoachPrompt(title, att.record.lang);
    try {
      await navigator.clipboard.writeText(text);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      window.prompt('复制以下诊断提示词：', text);
    }
  };

  const handleActivateInlineAi = (phase: AttemptPhaseKey) => {
    const trimmed = inlineApiKey.trim();
    if (!trimmed || !inlinePrivacy) return;
    updateSettings({ geminiApiKey: trimmed, privacyAccepted: true });
    aiAutoTriggeredRef.current.add(`${sessionIdRef.current}-${phase}`);
    void runAiDiagnosis(phase, trimmed);
  };

  const isSpeakingBody = stage === 'SPEAK_1' || stage === 'SPEAK_EN' || stage === 'RETRY_2';
  const hideCuesCompletely = effectiveCfg.hideKeywordsOnStart && isSpeakingBody;
  const shouldBlurCues =
    !hideCuesCompletely && effectiveCfg.blurEnabled && isSpeakingBody && elapsedSec >= 10;

  const progressRatio = Math.min(
    1,
    Math.max(0, elapsedSec / Math.max(1, currentTotalDurationSec)),
  );

  const currentSlide = isPpt ? slides[slideIdx] ?? slides[0] : null;
  const activeTitle =
    isPpt && currentSlide
      ? currentSlide.title || `第 ${slideIdx + 1} 页`
      : activeSpeakLang === 'en'
        ? prompt.titleEn
        : prompt.titleZh;
  const activeConclusion = isPpt && currentSlide ? currentSlide.conclusion : conclusion;
  const activeKeywords =
    stage === 'SPEAK_EN' || (stage === 'RETRY_2' && isBilingual && retryLang === 'en')
      ? enAnchors.some((k) => k.trim())
        ? enAnchors
        : keywords
      : isPpt && currentSlide
        ? currentSlide.keywords
        : keywords;

  const activeAudience = activeSpeakLang === 'en' ? prompt.audienceEn : prompt.audienceZh;
  const activeConstraint = activeSpeakLang === 'en' ? prompt.constraintEn : prompt.constraintZh;
  const activeForbidden = activeSpeakLang === 'en' ? prompt.forbiddenEn : prompt.forbiddenZh;

  const stagePassNum = curriculumState.stagePasses[roundStageNum] ?? 0;

  return (
    <div
      className={`relative flex min-h-dvh w-full flex-col border-[4px] bg-bg-main transition-colors duration-500 ${silenceBorderClass}`}
    >
      {/* Minimal Top Bar */}
      <div className="flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-2">
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-text-muted">
          {SPEAKING_STAGES.includes(stage) && !(stage === 'SHOCK_QA' && qaPhase === 'countdown') ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-warn-red/40 bg-warn-red/12 px-2 py-0.5 text-[10px] font-semibold tracking-wider text-warn-red">
              <span className="rec-dot h-1.5 w-1.5 rounded-full bg-warn-red" />
              REC
            </span>
          ) : (
            <span className="h-2 w-2 rounded-full bg-accent shadow-[0_0_8px_rgba(59,130,246,0.7)]" />
          )}
          <span>
            {roundKind === 'placement' && '跳级测试 · '}
            {roundKind === 'stage' && `Stage ${roundStageNum} · `}
            {stage === 'CALIBRATE' && '底噪校准'}
            {stage === 'PREP' && (isPpt ? 'PPT 骨架准备' : '骨架锁定')}
            {stage === 'SPEAK_1' && (isBilingual ? 'SPEAK 1 · 中文' : 'SPEAK 1')}
            {stage === 'BRIDGE' && '中 → 英 桥接'}
            {stage === 'SPEAK_EN' && 'SPEAK · ENGLISH'}
            {stage === 'SHOCK_QA' &&
              (qaQueue.length > 1 ? `突袭追问 (${qaIndex + 1}/${qaQueue.length})` : '突袭追问')}
            {stage === 'REVIEW' && '极速复盘'}
            {stage === 'RETRY_2' && `同题重讲 Try 2 (${retryLang.toUpperCase()})`}
            {stage === 'DELTA' && (roundKind === 'placement' ? '跳级评估' : '结算与归档')}
          </span>
          {isBoss && (
            <span className="rounded border border-warn-red/50 bg-warn-red/15 px-1.5 py-0.5 text-[10px] font-semibold text-warn-red">
              Boss 关
            </span>
          )}
          {prompt.isWeakReview && (
            <span className="rounded border border-warn-amber/50 bg-warn-amber/15 px-1.5 py-0.5 text-[10px] font-medium text-warn-amber">
              弱项复习
            </span>
          )}
          {cameraFallbackNotice && (
            <button
              type="button"
              onClick={clearCameraFallbackNotice}
              className="rounded border border-warn-amber/40 bg-warn-amber/10 px-2 py-0.5 text-[11px] text-warn-amber"
            >
              {cameraFallbackNotice}
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => {
            if (SPEAKING_STAGES.includes(stage)) {
              setExitModalOpen(true);
            } else {
              handleConfirmExit();
            }
          }}
          className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-sub bg-bg-card px-2.5 text-xs text-text-muted transition hover:text-text-main"
        >
          <X className="h-3.5 w-3.5" />
          <span>退出本轮</span>
        </button>
      </div>

      {/* Camera PiP */}
      {hasVideoTrack && settings.cameraEnabled && (
        <video
          ref={videoRef}
          playsInline
          muted
          autoPlay
          className="pointer-events-none fixed right-4 top-14 z-30 h-20 w-28 -scale-x-100 rounded-lg border border-border-sub bg-black object-cover shadow-lg sm:h-24 sm:w-32"
        />
      )}

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col px-4 pb-8 pt-2">
        {/* 1. CALIBRATE */}
        {stage === 'CALIBRATE' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full border border-accent/40 bg-accent/10">
              <Mic className="h-7 w-7 animate-pulse text-accent" />
            </div>
            <h2 className="text-xl font-semibold text-text-main">正在采样 1.5s 环境底噪</h2>
            <p className="text-sm text-text-muted">请先保持安静，校准后自动进入准备阶段</p>
          </div>
        )}

        {/* 2. PREP */}
        {stage === 'PREP' && !isPpt && (
          <div className="flex flex-1 flex-col justify-center gap-4">
            <div className="flex items-center justify-between">
              <div className="tabular-nums text-5xl font-bold text-accent">
                {remainSec}
                <span className="ml-1 text-xl font-medium text-text-muted">s</span>
              </div>
              {!isBoss && roundKind !== 'placement' && (
                <button
                  type="button"
                  onClick={() => {
                    const nextP = drawNextPrompt(prompt.topicId, false);
                    setPrompt(nextP);
                    setClozeText((baseLang === 'en' ? nextP.clozeEn : nextP.clozeZh) ?? '');
                    setConclusion('');
                    setKeywords(['', '', '']);
                    setSkeletonWarn(null);
                    setRemainSec(effectiveCfg.prepSeconds);
                  }}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border-sub bg-bg-card px-3 text-xs font-medium text-text-main transition hover:border-accent"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>换一题</span>
                </button>
              )}
            </div>

            {/* Stage 1 round hint */}
            {roundKind === 'stage' && roundStageNum === 1 && (
              <div className="rounded-lg border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs text-accent">
                {stagePassNum < 2
                  ? '本轮重点：观点 + 1 个具体例子'
                  : '本轮重点：补全 观点 / 原因 / 例子 / 总结 4 段'}
              </div>
            )}

            {/* Slot & Archetype Badges */}
            <div className="flex flex-wrap gap-1.5">
              <span className="rounded border border-border-sub bg-bg-card px-2 py-0.5 text-[11px] text-accent">
                {ARCHETYPE_LABELS[prompt.archetype]}
              </span>
              {prompt.audienceZh && (
                <span className="rounded border border-border-sub bg-bg-card px-2 py-0.5 text-[11px] text-text-main">
                  听众：{baseLang === 'en' ? prompt.audienceEn : prompt.audienceZh}
                </span>
              )}
              {prompt.constraintZh && (
                <span className="rounded border border-warn-amber/40 bg-warn-amber/10 px-2 py-0.5 text-[11px] text-warn-amber">
                  {baseLang === 'en' ? prompt.constraintEn : prompt.constraintZh}
                </span>
              )}
              {prompt.wordPair && (
                <span className="rounded border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] text-accent">
                  双词：{baseLang === 'en' ? prompt.wordPair.en : prompt.wordPair.zh}
                </span>
              )}
            </div>

            {/* Prompt Card */}
            <div className="rounded-xl border border-border-sub bg-bg-card p-5">
              <h2 className="text-lg font-semibold leading-snug text-text-main sm:text-xl">
                {isBilingual || baseLang === 'zh' ? prompt.titleZh : prompt.titleEn}
              </h2>
              {isBilingual && (
                <p className="mt-2 text-xs text-text-muted">{prompt.titleEn}</p>
              )}
              {((baseLang === 'en' ? prompt.forbiddenEn : prompt.forbiddenZh) ?? []).length > 0 && (
                <div className="mt-3 text-[11px] text-warn-red">
                  禁词提醒：{((baseLang === 'en' ? prompt.forbiddenEn : prompt.forbiddenZh) ?? []).join(' / ')}
                </div>
              )}
            </div>

            {/* Stage 0 Cloze Frame Card */}
            {effectiveCfg.showCloze ? (
              <div className="space-y-2.5 rounded-xl border border-accent/40 bg-bg-card p-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-accent">破冰半填空句型卡（照着念即可开声）</span>
                  <button
                    type="button"
                    onClick={() => setClozeText(pickClozeFrame(baseLang, clozeText))}
                    className="inline-flex items-center gap-1 text-[11px] text-text-muted hover:text-text-main"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>换一句</span>
                  </button>
                </div>
                <div className="rounded-lg border border-border-sub bg-bg-main px-4 py-3 text-base font-medium leading-relaxed text-text-main">
                  {clozeText || pickClozeFrame(baseLang)}
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-border-sub bg-bg-card p-4">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-muted">
                    1 句核心结论（{isBilingual || baseLang === 'zh' ? '最多 18 字' : '最多 15 词'}）
                  </label>
                  <input
                    type="text"
                    value={conclusion}
                    onChange={(ev) => handleConclusionChange(ev.target.value)}
                    placeholder={
                      isBilingual || baseLang === 'zh'
                        ? '直接写下结论骨架…'
                        : 'Write your one-line claim...'
                    }
                    className="h-11 w-full rounded-lg border border-border-sub bg-bg-main px-3.5 text-sm text-text-main outline-none focus:border-accent"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-text-muted">
                    3 个关键词（{isBilingual || baseLang === 'zh' ? '每词最多 8 字' : '每词最多 3 词'}）
                  </label>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    {([0, 1, 2] as const).map((i) => (
                      <input
                        key={i}
                        type="text"
                        value={keywords[i]}
                        onChange={(ev) => handleKeywordChange(i, ev.target.value)}
                        placeholder={`关键词 ${i + 1}`}
                        className="h-10 rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main outline-none focus:border-accent"
                      />
                    ))}
                  </div>
                </div>

                {skeletonWarn && (
                  <div className="text-xs font-medium text-warn-red">{skeletonWarn}</div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setStage('SPEAK_1')}
              className="studio-btn-primary flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold text-white"
            >
              <span>跳过倒计时，立刻开讲</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* 2B. PPT PREP */}
        {stage === 'PREP' && isPpt && (
          <div className="flex flex-1 flex-col gap-4 pb-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-text-main">
                PPT 路标卡片（{slides.length} / 5 页）
              </h2>
              <button
                type="button"
                disabled={slides.length >= 5}
                onClick={() =>
                  setSlides((prev) => [
                    ...prev,
                    {
                      id: `slide-${Date.now()}-${prev.length + 1}`,
                      title: `第 ${prev.length + 1} 页`,
                      durationSec: 25,
                      conclusion: '',
                      keywords: ['', '', ''],
                    },
                  ])
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg border border-border-sub bg-bg-card px-2.5 text-xs text-text-main transition hover:border-accent disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新增一页</span>
              </button>
            </div>

            {pasteWarn && (
              <div className="rounded-lg border border-warn-red/50 bg-warn-red/10 px-3 py-2 text-xs text-warn-red">
                {pasteWarn}
              </div>
            )}

            <div className="space-y-3">
              {slides.map((slide, idx) => (
                <div
                  key={slide.id}
                  className="space-y-2.5 rounded-xl border border-border-sub bg-bg-card p-3.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums rounded bg-bg-main px-2 py-0.5 text-xs font-medium text-accent">
                      P{idx + 1}
                    </span>
                    <input
                      type="text"
                      value={slide.title}
                      onPaste={handleSlidePaste}
                      onChange={(ev) =>
                        setSlides((prev) =>
                          prev.map((s) =>
                            s.id === slide.id ? { ...s, title: ev.target.value } : s,
                          ),
                        )
                      }
                      placeholder="页面标题"
                      className="h-9 flex-1 rounded-lg border border-border-sub bg-bg-main px-3 text-xs text-text-main outline-none focus:border-accent"
                    />
                    <input
                      type="number"
                      min={10}
                      max={180}
                      value={slide.durationSec}
                      onChange={(ev) =>
                        setSlides((prev) =>
                          prev.map((s) =>
                            s.id === slide.id
                              ? { ...s, durationSec: Math.max(10, Number(ev.target.value) || 20) }
                              : s,
                          ),
                        )
                      }
                      className="tabular-nums h-9 w-16 rounded-lg border border-border-sub bg-bg-main px-2 text-center text-xs text-text-main outline-none focus:border-accent"
                    />
                    <span className="text-[11px] text-text-muted">s</span>
                    {slides.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setSlides((prev) => prev.filter((s) => s.id !== slide.id))
                        }
                        className="rounded p-1.5 text-text-muted hover:bg-warn-red/15 hover:text-warn-red"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <input
                    type="text"
                    value={slide.conclusion}
                    onPaste={handleSlidePaste}
                    onChange={(ev) =>
                      setSlides((prev) =>
                        prev.map((s) =>
                          s.id === slide.id ? { ...s, conclusion: ev.target.value } : s,
                        ),
                      )
                    }
                    placeholder="本页 1 句核心结论"
                    className="h-9 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-xs text-text-main outline-none focus:border-accent"
                  />

                  <div className="grid grid-cols-3 gap-2">
                    {([0, 1, 2] as const).map((kIdx) => (
                      <input
                        key={kIdx}
                        type="text"
                        value={slide.keywords[kIdx]}
                        onPaste={handleSlidePaste}
                        onChange={(ev) =>
                          setSlides((prev) =>
                            prev.map((s) => {
                              if (s.id !== slide.id) return s;
                              const nextKw: [string, string, string] = [...s.keywords];
                              nextKw[kIdx] = ev.target.value;
                              return { ...s, keywords: nextKw };
                            }),
                          )
                        }
                        placeholder={`关键词 ${kIdx + 1}`}
                        className="h-8 rounded-lg border border-border-sub bg-bg-main px-2.5 text-xs text-text-main outline-none focus:border-accent"
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setStage('SPEAK_1')}
              className="mt-auto flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-accent text-sm font-semibold text-white transition hover:brightness-110"
            >
              <span>开始上台（总计 {slides.reduce((a, b) => a + b.durationSec, 0)}s）</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        )}

        {/* 3. SPEAK_1 / SPEAK_EN / RETRY_2 */}
        {isSpeakingBody && (
          <div className="flex flex-1 flex-col justify-between gap-4">
            {stage === 'RETRY_2' && goalNote.trim() && (
              <div className="rounded-xl border border-accent bg-accent/15 px-4 py-2.5 text-center text-sm font-semibold text-text-main">
                唯一改进目标：{goalNote}
              </div>
            )}

            <div className="flex flex-col items-center pt-2 text-center">
              <div className="tabular-nums text-7xl font-bold tracking-tight text-text-main drop-shadow-[0_0_28px_rgba(59,130,246,0.2)] sm:text-8xl">
                {remainSec}
                <span className="ml-1 text-2xl font-medium text-text-muted">s</span>
              </div>

              {isPpt && (
                <div className="mt-2 flex items-center gap-3 text-xs text-text-muted">
                  <span className="tabular-nums font-medium text-accent">
                    第 {slideIdx + 1} / {slides.length} 页 · 本页剩余 {slideRemainSec}s
                  </span>
                  <button
                    type="button"
                    onClick={handleNextSlide}
                    className="studio-card rounded-lg px-3 py-1 font-medium text-text-main hover:border-accent"
                  >
                    {slideIdx < slides.length - 1 ? '下一页' : '结束展示'}
                  </button>
                </div>
              )}

              {/* 20-segment Studio VU Meter */}
              <div
                aria-hidden="true"
                className="mt-5 flex w-full max-w-xs items-center gap-1 rounded-full border border-white/[0.06] bg-[#080A0E]/90 px-2.5 py-2 shadow-[inset_0_1px_6px_rgba(0,0,0,0.6)]"
              >
                {Array.from({ length: 20 }).map((_, idx) => {
                  const litCount = Math.round(liveRms * 20);
                  const isLit = idx < litCount;
                  const segColor =
                    silenceSec >= 4.0
                      ? 'bg-warn-red shadow-[0_0_6px_rgba(239,68,68,0.6)]'
                      : silenceSec >= 2.5
                        ? 'bg-warn-amber shadow-[0_0_6px_rgba(245,158,11,0.5)]'
                        : idx >= 16
                          ? 'bg-warn-red'
                          : idx >= 12
                            ? 'bg-warn-amber'
                            : 'bg-accent shadow-[0_0_6px_rgba(59,130,246,0.45)]';
                  return (
                    <span
                      key={idx}
                      className={`h-2 flex-1 rounded-[2px] transition-all duration-100 ${
                        isLit ? segColor : 'bg-white/[0.07]'
                      }`}
                    />
                  );
                })}
              </div>
            </div>

            {/* Prompt & Cues */}
            <div className="studio-card space-y-3 rounded-2xl p-5 text-center">
              <h2 className="text-lg font-semibold leading-snug text-text-main sm:text-xl">
                {activeTitle}
              </h2>

              {/* Quiet slot badges during speak */}
              {!hideCuesCompletely && (activeAudience || activeConstraint) && (
                <div className="flex flex-wrap justify-center gap-1.5 text-[11px]">
                  {activeAudience && (
                    <span className="rounded border border-border-sub bg-bg-main px-2 py-0.5 text-text-muted">
                      听众：{activeAudience}
                    </span>
                  )}
                  {activeConstraint && (
                    <span className="rounded border border-warn-amber/30 bg-warn-amber/10 px-2 py-0.5 text-warn-amber">
                      {activeConstraint}
                    </span>
                  )}
                </div>
              )}

              {activeForbidden && activeForbidden.length > 0 && (
                <div className="text-[11px] font-medium text-warn-red">
                  禁词：{activeForbidden.join(' / ')}
                </div>
              )}

              {effectiveCfg.showCloze && clozeText && !hideCuesCompletely && (
                <div className="rounded-lg border border-accent/30 bg-bg-main px-3 py-2.5 text-sm font-medium text-text-main">
                  {clozeText}
                </div>
              )}

              {!hideCuesCompletely &&
                (activeConclusion || activeKeywords.some((k) => k.trim())) && (
                  <div className={shouldBlurCues ? 'cue-blur-active' : 'cue-blur-clear'}>
                    {activeConclusion && (
                      <p className="text-base font-medium text-text-main">{activeConclusion}</p>
                    )}
                    {activeKeywords.some((k) => k.trim()) && (
                      <div className="mt-3 flex flex-wrap justify-center gap-2">
                        {activeKeywords.filter(Boolean).map((kw, i) => (
                          <span
                            key={i}
                            className="rounded-full border border-border-sub bg-bg-main px-3 py-1 text-sm text-text-muted"
                          >
                            {kw}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
            </div>

            {/* Collapsible Signposts / PPT Transitions (hidden in Stage 0 & Stage 5) */}
            {effectiveCfg.showSignposts && (
              <div className="rounded-xl border border-border-sub bg-bg-card">
                <button
                  type="button"
                  onClick={() => setTransitionOpen((v) => !v)}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-xs text-text-muted"
                >
                  <span>{isPpt ? 'PPT 转场句提示' : '路标句提示'}</span>
                  {transitionOpen ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
                {transitionOpen && (
                  <div className="flex flex-wrap gap-1.5 border-t border-border-sub p-3">
                    {(isPpt
                      ? getPptTransitions(activeSpeakLang)
                      : SIGNPOSTS.categories
                          .filter((c) => c.id === 'contrast' || c.id === 'example' || c.id === 'close')
                          .flatMap((c) => (activeSpeakLang === 'en' ? c.en.slice(0, 2) : c.zh.slice(0, 2)))
                    ).map((phrase, idx) => (
                      <span
                        key={idx}
                        className="rounded border border-border-sub bg-bg-main px-2 py-1 text-xs text-text-muted"
                      >
                        {phrase}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* PREP 4-segment glowing console pads */}
            {effectiveCfg.showPrepLights ? (
              <div className="grid grid-cols-4 gap-2 pt-2">
                {PREP_LIGHTS.map((seg) => {
                  const active = progressRatio >= seg.start && progressRatio < seg.end;
                  const passed = progressRatio >= seg.end;
                  return (
                    <div
                      key={seg.labelEn}
                      className={`relative overflow-hidden rounded-xl border px-2 py-2.5 text-center transition-all ${
                        active
                          ? 'studio-card-active text-text-main'
                          : passed
                            ? 'border-white/[0.04] bg-[#0F131A]/70 text-text-muted/55'
                            : 'border-white/[0.06] bg-[#12161E]/60 text-text-muted'
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden="true"
                          className="absolute inset-x-3 top-0 h-[2px] rounded-full bg-accent shadow-[0_0_10px_#3B82F6]"
                        />
                      )}
                      <div className="text-xs font-semibold">
                        {seg.labelZh} / {seg.labelEn}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="h-2" />
            )}

            {recordingError && (
              <div className="text-center text-xs text-warn-red">{recordingError}</div>
            )}
          </div>
        )}

        {/* 4. BRIDGE */}
        {stage === 'BRIDGE' && (
          <div className="flex flex-1 flex-col justify-center gap-5">
            <div className="text-center">
              <div className="text-xs font-medium text-text-muted">准备切入英文 · 同题再讲一遍</div>
              <div className="tabular-nums mt-1 text-6xl font-bold text-accent">{remainSec}s</div>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border-sub bg-bg-card p-4">
              <div className="space-y-2.5">
                <div className="text-xs font-medium text-text-muted">中文关键词</div>
                {([0, 1, 2] as const).map((i) => (
                  <div
                    key={i}
                    className="flex h-10 items-center rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main"
                  >
                    {keywords[i] || `关键词 ${i + 1}`}
                  </div>
                ))}
              </div>
              <div className="space-y-2.5">
                <div className="text-xs font-medium text-text-muted">英文锚点词</div>
                {([0, 1, 2] as const).map((i) => (
                  <input
                    key={i}
                    type="text"
                    value={enAnchors[i]}
                    onChange={(ev) =>
                      setEnAnchors((prev) => {
                        const next: [string, string, string] = [...prev];
                        next[i] = ev.target.value;
                        return next;
                      })
                    }
                    placeholder={`Anchor ${i + 1}`}
                    className="h-10 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main outline-none focus:border-accent"
                  />
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-border-sub bg-bg-card">
              <button
                type="button"
                onClick={() => setBridgeSignpostsOpen((v) => !v)}
                className="flex w-full items-center justify-between px-4 py-2.5 text-xs font-medium text-text-main"
              >
                <span>英文路标词快捷卡片</span>
                {bridgeSignpostsOpen ? (
                  <ChevronUp className="h-4 w-4 text-text-muted" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-text-muted" />
                )}
              </button>
              {bridgeSignpostsOpen && (
                <div className="max-h-48 space-y-2 overflow-y-auto border-t border-border-sub p-3">
                  {SIGNPOSTS.categories.map((cat) => (
                    <div key={cat.id}>
                      <div className="mb-1 text-[11px] font-medium text-accent">
                        {cat.labelZh} / {cat.labelEn}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {cat.en.slice(0, 3).map((phrase, idx) => (
                          <span
                            key={idx}
                            className="rounded border border-border-sub bg-bg-main px-2 py-1 text-[11px] text-text-muted"
                          >
                            {phrase}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5. SHOCK_QA (0/1/2 follow-ups) */}
        {stage === 'SHOCK_QA' && (
          <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-warn-amber/50 bg-warn-amber/10 px-3 py-1 text-xs font-medium text-warn-amber">
              {qaPhase === 'countdown'
                ? `${qaIceSec} 秒破冰倒计时`
                : qaQueue.length > 1
                  ? `突袭追问 ${qaIndex + 1}/${qaQueue.length} 录音中`
                  : '突袭追问录音中'}
            </div>

            <div className="tabular-nums text-7xl font-bold text-text-main">
              {qaPhase === 'countdown' ? qaIceSec : remainSec}
              <span className="ml-1 text-2xl font-medium text-text-muted">s</span>
            </div>

            <div className="w-full rounded-xl border border-border-sub bg-bg-card p-6">
              <p className="text-lg font-semibold leading-relaxed text-text-main sm:text-xl">
                {currentFollowUpText}
              </p>
            </div>

            {qaPhase === 'recording' && (
              <div
                aria-hidden="true"
                className="flex w-full max-w-xs items-center gap-1 rounded-full border border-white/[0.06] bg-[#080A0E]/90 px-2.5 py-2 shadow-[inset_0_1px_6px_rgba(0,0,0,0.6)]"
              >
                {Array.from({ length: 20 }).map((_, idx) => {
                  const litCount = Math.round(liveRms * 20);
                  const isLit = idx < litCount;
                  const segColor =
                    silenceSec >= 4.0
                      ? 'bg-warn-red'
                      : silenceSec >= 2.5
                        ? 'bg-warn-amber'
                        : idx >= 16
                          ? 'bg-warn-red'
                          : idx >= 12
                            ? 'bg-warn-amber'
                            : 'bg-accent';
                  return (
                    <span
                      key={idx}
                      className={`h-2 flex-1 rounded-[2px] transition-all duration-100 ${
                        isLit ? segColor : 'bg-white/[0.07]'
                      }`}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 6. REVIEW */}
        {stage === 'REVIEW' && (() => {
          const availableTabs: AttemptPhaseKey[] = (
            ['try1', 'bridge_en', 'qa1', 'qa2'] as AttemptPhaseKey[]
          ).filter((k) => Boolean(captured[k]));
          const currentTab: AttemptPhaseKey = captured[reviewTab]
            ? reviewTab
            : availableTabs[0] ?? 'try1';
          const item = captured[currentTab];
          const tabLabels: Record<AttemptPhaseKey, string> = {
            try1: isBilingual ? 'Try 1 (中文)' : 'Try 1',
            bridge_en: 'English',
            qa1: qaQueue.length > 1 ? '追问 1' : '突袭追问 QA',
            qa2: '追问 2',
            qa: '突袭追问 QA',
            try2: 'Try 2',
          } as Record<AttemptPhaseKey, string>;

          const phaseLoading = Boolean(aiLoading[currentTab]);
          const phaseError = aiError[currentTab];
          const reviewPromptTitle =
            currentTab === 'qa1'
              ? qaQueue[0] || prompt.titleZh
              : currentTab === 'qa2'
                ? qaQueue[1] || prompt.titleZh
                : isPpt && slides[0]?.title.trim()
                  ? `PPT: ${slides.map((s) => s.title.trim() || '未命名').join(' / ')}`
                  : isBilingual || baseLang === 'zh'
                    ? prompt.titleZh
                    : prompt.titleEn;

          return (
            <div className="flex flex-1 flex-col gap-4 pb-6">
              <div className="rounded-xl border border-border-sub bg-bg-card px-4 py-2.5 text-xs text-text-muted">
                <span className="mr-1.5 text-accent">原题：</span>
                <span className="text-text-main">{reviewPromptTitle}</span>
              </div>

              <div className="flex flex-wrap gap-2">
                {availableTabs.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setReviewTab(t)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      currentTab === t
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border-sub bg-bg-card text-text-muted hover:text-text-main'
                    }`}
                  >
                    {tabLabels[t]}
                  </button>
                ))}
              </div>

              {item && (
                <>
                  <TimelineHeatmap
                    rmsTimeline={item.record.metrics.rmsTimeline}
                    pauses={item.record.metrics.pauses}
                    durationSec={item.record.metrics.durationSec}
                    fillerTimestamps={item.record.metrics.fillerTimestamps}
                    fillerCount={item.record.metrics.fillerCount}
                    audioBlob={item.blob}
                    onAddFiller={(ts) => addFillerToPhase(currentTab, ts)}
                    onUndoFiller={() => undoFillerInPhase(currentTab)}
                    label={tabLabels[currentTab]}
                  />

                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">开题延迟 TTFT</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {item.record.metrics.ttftSec.toFixed(1)}s
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">有效说话占比</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {Math.round(item.record.metrics.speakingRatio * 100)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">≥2s 冷场次数</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {item.record.metrics.longPauseCount}
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">
                        水词密度 / 分{item.record.aiFeedback ? '（AI）' : ''}
                      </div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-warn-amber">
                        {item.record.metrics.fillerPerMin.toFixed(1)}
                      </div>
                    </div>
                  </div>

                  {/* PREP 4-item tactile self-check pads */}
                  <div className="studio-card rounded-2xl p-3.5">
                    <div className="mb-2.5 text-xs font-semibold text-text-main">
                      PREP 4 项自检{roundKind === 'stage' && roundStageNum === 1 ? '（Stage 1 至少勾 3 项）' : ''}
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {([
                        ['point', '观点 Point'],
                        ['reason', '原因 Reason'],
                        ['example', '例子 Example'],
                        ['summary', '总结 Summary'],
                      ] as const).map(([key, label]) => {
                        const checked = prepSelfCheck[key];
                        return (
                          <button
                            key={key}
                            type="button"
                            onClick={() =>
                              setPrepSelfCheck((prev) => ({ ...prev, [key]: !prev[key] }))
                            }
                            className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium transition ${
                              checked
                                ? 'border-good/55 bg-good/12 text-good shadow-[0_0_12px_-4px_rgba(34,197,94,0.45)]'
                                : 'border-white/[0.06] bg-bg-main/80 text-text-muted hover:text-text-main'
                            }`}
                          >
                            <span>{label}</span>
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                                checked ? 'border-good bg-good text-[#0B0D10]' : 'border-white/15'
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* In-app AI Coach Summary Table */}
                  <div className="studio-card space-y-3 rounded-2xl p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-accent" />
                        <span className="text-sm font-semibold text-text-main">
                          AI 口语诊断总结表
                        </span>
                        <span className="rounded border border-border-sub bg-bg-main px-1.5 py-0.5 text-[10px] text-text-muted">
                          {settings.geminiModel || 'gemini-3.5-flash-lite'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isAiConfigured && (
                          <button
                            type="button"
                            disabled={phaseLoading}
                            onClick={() => void runAiDiagnosis(currentTab)}
                            className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2.5 text-[11px] text-text-main transition hover:border-accent disabled:opacity-50"
                          >
                            <RefreshCw className={`h-3 w-3 ${phaseLoading ? 'animate-spin' : ''}`} />
                            <span>{item.record.aiFeedback ? '重新诊断' : '立即诊断'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt()}
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2 text-[11px] text-text-muted transition hover:text-text-main"
                          title="离线备用：复制 4 项诊断提示词"
                        >
                          {copiedPrompt ? (
                            <Check className="h-3 w-3 text-good" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedPrompt ? '已复制' : '复制提示词'}</span>
                        </button>
                      </div>
                    </div>

                    {!isAiConfigured ? (
                      <div className="space-y-2.5 rounded-lg border border-accent/30 bg-bg-main p-3.5">
                        <div className="flex items-center gap-1.5 text-xs font-medium text-text-main">
                          <KeyRound className="h-3.5 w-3.5 text-accent" />
                          <span>填入 Gemini API Key，直接自动统计水词并生成 4 项诊断表</span>
                        </div>
                        <input
                          type="password"
                          placeholder="粘贴 Gemini API Key（AIza...，仅存本地）"
                          value={inlineApiKey}
                          onChange={(ev) => setInlineApiKey(ev.target.value)}
                          className="h-9 w-full rounded-lg border border-border-sub bg-bg-card px-3 text-xs text-text-main outline-none focus:border-accent"
                        />
                        <button
                          type="button"
                          onClick={() => setInlinePrivacy((v) => !v)}
                          className="flex w-full items-start gap-2.5 text-left text-[11px] leading-relaxed text-text-muted"
                        >
                          <span
                            className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                              inlinePrivacy
                                ? 'border-accent bg-accent text-white'
                                : 'border-white/20 bg-bg-card'
                            }`}
                          >
                            {inlinePrivacy && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                          </span>
                          <span>
                            录音直传 Gemini API（store: false）；若使用免费层 Key，按服务商条款音频可能被用于改进产品。
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={!inlineApiKey.trim() || !inlinePrivacy}
                          onClick={() => handleActivateInlineAi(currentTab)}
                          className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-accent text-xs font-semibold text-white transition hover:brightness-110 disabled:opacity-40"
                        >
                          <Sparkles className="h-3.5 w-3.5" />
                          <span>启用并立即 AI 诊断</span>
                        </button>
                      </div>
                    ) : phaseLoading ? (
                      <div className="flex items-center justify-center gap-2.5 rounded-lg border border-border-sub bg-bg-main px-4 py-8 text-xs text-text-muted">
                        <Loader2 className="h-4 w-4 animate-spin text-accent" />
                        <span>正在听取录音并统计水词、检查 PREP 结构…</span>
                      </div>
                    ) : phaseError ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-red/50 bg-warn-red/10 px-3.5 py-3 text-xs text-warn-red">
                        <span>{phaseError}</span>
                        <button
                          type="button"
                          onClick={() => void runAiDiagnosis(currentTab)}
                          className="rounded-lg border border-warn-red/50 bg-bg-main px-2.5 py-1 text-[11px] text-text-main hover:border-warn-red"
                        >
                          重试
                        </button>
                      </div>
                    ) : item.record.aiFeedback ? (
                      <AiSummaryTable
                        feedback={item.record.aiFeedback}
                        fillerPerMin={item.record.metrics.fillerPerMin}
                        onApplyGoal={(g) => setGoalNote(g.slice(0, 20))}
                      />
                    ) : (
                      <div className="rounded-lg border border-border-sub bg-bg-main px-3 py-4 text-center text-xs text-text-muted">
                        点击右上角「立即诊断」分析本段录音
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Improvement Goal (required if requireRetry2, optional otherwise) */}
              {roundKind !== 'placement' && (
                <div className="space-y-3 rounded-xl border border-border-sub bg-bg-card p-4">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-text-main">
                      本轮唯一改进目标{effectiveCfg.requireRetry2 ? '（必选）' : '（可选）'}
                    </span>
                    <span className="tabular-nums text-xs text-text-muted">
                      {goalNote.length} / 20
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {GOAL_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setGoalNote(chip.slice(0, 20))}
                        className={`rounded-full border px-2.5 py-1 text-xs transition ${
                          goalNote === chip
                            ? 'border-accent bg-accent/15 text-accent'
                            : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                        }`}
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    maxLength={20}
                    value={goalNote}
                    onChange={(ev) => setGoalNote(ev.target.value.slice(0, 20))}
                    placeholder="自填不超过 20 字…"
                    className="h-10 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main outline-none focus:border-accent"
                  />

                  {isBilingual && (
                    <div className="flex items-center gap-2 pt-1 text-xs text-text-muted">
                      <span>Try 2 重讲语言：</span>
                      {(['en', 'zh'] as LangCode[]).map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => setRetryLang(code)}
                          className={`rounded-lg border px-2.5 py-1 text-xs font-medium ${
                            retryLang === code
                              ? 'border-accent bg-accent/15 text-accent'
                              : 'border-border-sub bg-bg-main text-text-muted'
                          }`}
                        >
                          {code === 'en' ? 'English（默认）' : '中文'}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* CTAs */}
              {effectiveCfg.requireRetry2 ? (
                <button
                  type="button"
                  disabled={!goalNote.trim()}
                  onClick={() => setStage('RETRY_2')}
                  className="studio-btn-primary flex h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white disabled:opacity-40"
                >
                  <span>同题重讲 Try 2</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <div className="flex flex-col gap-2 sm:flex-row">
                  <button
                    type="button"
                    onClick={() => setStage('DELTA')}
                    className="studio-btn-primary flex h-12 flex-1 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold text-white"
                  >
                    <span>{roundKind === 'placement' ? '查看跳级评估' : '完成本轮看结果'}</span>
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  {roundKind !== 'placement' && (
                    <button
                      type="button"
                      onClick={() => setStage('RETRY_2')}
                      className="studio-card inline-flex h-12 items-center justify-center rounded-xl px-5 text-sm font-medium text-text-main transition hover:border-accent"
                    >
                      再练一遍 (Try 2)
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* 7. DELTA / SETTLEMENT */}
        {stage === 'DELTA' && (() => {
          const baseKey: 'bridge_en' | 'try1' =
            isBilingual && captured.bridge_en && deltaCompareBase === 'bridge_en'
              ? 'bridge_en'
              : 'try1';
          const baseItem = captured[baseKey];
          const retryItem = captured.try2;

          return (
            <div className="flex flex-1 flex-col gap-4 pb-6">
              {/* Placement Test Result Card */}
              {roundKind === 'placement' && placementResult && (
                <div className="space-y-3 rounded-xl border border-accent bg-accent/10 p-5">
                  <div className="flex items-center gap-2 text-accent">
                    <Compass className="h-5 w-5" />
                    <span className="text-base font-bold">
                      推荐起始阶段：Stage {placementResult.unlockedStage} ·{' '}
                      {getStageConfig(placementResult.unlockedStage).title}
                    </span>
                  </div>
                  <p className="text-xs leading-relaxed text-text-main">
                    {placementResult.reason}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      completePlacement(placementResult.unlockedStage);
                      handleConfirmExit();
                    }}
                    className="h-11 w-full rounded-xl bg-accent text-sm font-semibold text-white transition hover:brightness-110"
                  >
                    确认并解锁 Stage {placementResult.unlockedStage}
                  </button>
                </div>
              )}

              {/* Stage Gate Settlement Banner */}
              {roundKind === 'stage' && gateResult && (
                <div
                  className={`space-y-2 rounded-xl border p-4 ${
                    gateResult.passed
                      ? 'border-good/50 bg-good/10'
                      : 'border-warn-amber/50 bg-warn-amber/10'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`text-sm font-semibold ${
                        gateResult.passed ? 'text-good' : 'text-warn-amber'
                      }`}
                    >
                      {gateResult.unlockedNextStage !== undefined
                        ? `达标 · 已解锁 Stage ${gateResult.unlockedNextStage}`
                        : gateResult.passed
                          ? stageCfg.requiredPasses > 0
                            ? `本轮达标 · 进度 ${Math.min(
                                gateResult.newPassCount ?? 0,
                                stageCfg.requiredPasses,
                              )}/${stageCfg.requiredPasses}`
                            : '本轮已完成（独立实战）'
                          : '本轮暂未达标'}
                    </span>
                    {roundStageNum === 2 && !gateResult.passed && (
                      <span className="text-[11px] text-text-muted">连续计数已归零</span>
                    )}
                  </div>
                  {!gateResult.passed && gateResult.reasons.length > 0 && (
                    <ul className="list-disc space-y-0.5 pl-4 text-xs text-text-main">
                      {gateResult.reasons.map((r, i) => (
                        <li key={i}>{r}</li>
                      ))}
                    </ul>
                  )}

                  {/* Anti-frustration fallback after 2 consecutive fails */}
                  {!gateResult.passed &&
                    (gateResult.consecutiveFails ?? 0) >= 2 &&
                    roundStageNum > 0 && (
                      <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-border-sub/50 pt-2.5">
                        <span className="text-[11px] text-text-muted">
                          连续 {gateResult.consecutiveFails} 轮卡住，可以先调整节奏：
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            restartRound({
                              stageNum: (roundStageNum - 1) as 0 | 1 | 2 | 3 | 4 | 5,
                              forceWeak: true,
                            })
                          }
                          className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-card px-2.5 text-[11px] text-text-main hover:border-accent"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>先回 Stage {roundStageNum - 1} 刷 1 道弱项复习题</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            restartRound({
                              stageNum: (roundStageNum - 1) as 0 | 1 | 2 | 3 | 4 | 5,
                            })
                          }
                          className="inline-flex h-7 items-center rounded-lg border border-border-sub bg-bg-card px-2.5 text-[11px] text-text-muted hover:text-text-main"
                        >
                          临时降一档练习
                        </button>
                      </div>
                    )}
                </div>
              )}

              {isBilingual && captured.bridge_en && captured.try1 && retryItem && (
                <div className="flex items-center gap-2 text-xs text-text-muted">
                  <span>对比基准：</span>
                  <button
                    type="button"
                    onClick={() => setDeltaCompareBase('bridge_en')}
                    className={`rounded-lg border px-2.5 py-1 ${
                      baseKey === 'bridge_en'
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border-sub bg-bg-card text-text-muted'
                    }`}
                  >
                    English 首遍
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeltaCompareBase('try1')}
                    className={`rounded-lg border px-2.5 py-1 ${
                      baseKey === 'try1'
                        ? 'border-accent bg-accent/15 text-accent'
                        : 'border-border-sub bg-bg-card text-text-muted'
                    }`}
                  >
                    Try 1 中文
                  </button>
                </div>
              )}

              {baseItem && retryItem ? (
                <DeltaCard
                  baseline={baseItem.record.metrics}
                  retry={retryItem.record.metrics}
                  baselineLabel={baseKey === 'bridge_en' ? 'English 首遍' : 'Try 1'}
                  retryLabel="Try 2"
                />
              ) : (
                baseItem && (
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">开题延迟 TTFT</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {baseItem.record.metrics.ttftSec.toFixed(1)}s
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">有效说话占比</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {Math.round(baseItem.record.metrics.speakingRatio * 100)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">最长静音</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-text-main">
                        {(baseItem.record.metrics.maxPauseSec ?? 0).toFixed(1)}s
                      </div>
                    </div>
                    <div className="rounded-xl border border-border-sub bg-bg-card p-3">
                      <div className="text-[11px] text-text-muted">水词密度 / 分</div>
                      <div className="tabular-nums mt-1 text-xl font-bold text-warn-amber">
                        {baseItem.record.metrics.fillerPerMin.toFixed(1)}
                      </div>
                    </div>
                  </div>
                )
              )}

              <div className={`grid grid-cols-1 gap-3 ${retryItem ? 'sm:grid-cols-2' : ''}`}>
                {baseItem && (
                  <TimelineHeatmap
                    rmsTimeline={baseItem.record.metrics.rmsTimeline}
                    pauses={baseItem.record.metrics.pauses}
                    durationSec={baseItem.record.metrics.durationSec}
                    fillerTimestamps={baseItem.record.metrics.fillerTimestamps}
                    fillerCount={baseItem.record.metrics.fillerCount}
                    audioBlob={baseItem.blob}
                    readOnly
                    compact
                    label={baseKey === 'bridge_en' ? 'English 首遍' : 'Try 1'}
                  />
                )}
                {retryItem && (
                  <TimelineHeatmap
                    rmsTimeline={retryItem.record.metrics.rmsTimeline}
                    pauses={retryItem.record.metrics.pauses}
                    durationSec={retryItem.record.metrics.durationSec}
                    fillerTimestamps={retryItem.record.metrics.fillerTimestamps}
                    fillerCount={retryItem.record.metrics.fillerCount}
                    audioBlob={retryItem.blob}
                    onAddFiller={(ts) => addFillerToPhase('try2', ts)}
                    onUndoFiller={() => undoFillerInPhase('try2')}
                    compact
                    label="Try 2 重讲"
                  />
                )}
              </div>

              {retryItem && isAiConfigured && (
                <div className="space-y-3 rounded-xl border border-border-sub bg-bg-card p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text-main">
                      <Sparkles className="h-4 w-4 text-accent" />
                      Try 2 AI 诊断总结表
                    </span>
                    <button
                      type="button"
                      disabled={Boolean(aiLoading.try2)}
                      onClick={() => void runAiDiagnosis('try2')}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2.5 text-[11px] text-text-main hover:border-accent disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${aiLoading.try2 ? 'animate-spin' : ''}`} />
                      <span>{retryItem.record.aiFeedback ? '重新诊断' : '立即诊断'}</span>
                    </button>
                  </div>
                  {aiLoading.try2 ? (
                    <div className="flex items-center justify-center gap-2 rounded-lg border border-border-sub bg-bg-main py-6 text-xs text-text-muted">
                      <Loader2 className="h-4 w-4 animate-spin text-accent" />
                      <span>正在分析 Try 2 并自动更新对比表水词数据…</span>
                    </div>
                  ) : aiError.try2 ? (
                    <div className="text-xs text-warn-red">{aiError.try2}</div>
                  ) : retryItem.record.aiFeedback ? (
                    <AiSummaryTable
                      feedback={retryItem.record.aiFeedback}
                      fillerPerMin={retryItem.record.metrics.fillerPerMin}
                      compact
                    />
                  ) : null}
                </div>
              )}

              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={() =>
                    restartRound({
                      stageNum:
                        gateResult?.unlockedNextStage !== undefined
                          ? (gateResult.unlockedNextStage as 0 | 1 | 2 | 3 | 4 | 5)
                          : roundStageNum,
                    })
                  }
                  className="flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-accent text-sm font-semibold text-white transition hover:brightness-110"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>
                    {gateResult?.unlockedNextStage !== undefined
                      ? `进入 Stage ${gateResult.unlockedNextStage}`
                      : '再来一题'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleConfirmExit}
                  className="flex h-12 flex-1 items-center justify-center rounded-xl border border-border-sub bg-bg-card text-sm font-medium text-text-main transition hover:border-accent"
                >
                  回首页
                </button>
              </div>
            </div>
          );
        })()}
      </main>

      {/* Exit confirmation modal */}
      {exitModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-xs space-y-4 rounded-xl border border-border-sub bg-bg-card p-5">
            <h3 className="text-base font-semibold text-text-main">确定退出本轮训练？</h3>
            <p className="text-xs leading-relaxed text-text-muted">
              当前正在高压录音中，退出后本轮未完成的录音不会归档。
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setExitModalOpen(false)}
                className="h-9 flex-1 rounded-lg border border-border-sub bg-bg-main text-xs font-medium text-text-main"
              >
                继续讲
              </button>
              <button
                type="button"
                onClick={handleConfirmExit}
                className="h-9 flex-1 rounded-lg bg-warn-red text-xs font-semibold text-white"
              >
                确定退出
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interruption modal */}
      {interruptReason && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-sm space-y-4 rounded-xl border border-warn-red/50 bg-bg-card p-5">
            <div className="flex items-center gap-2 text-warn-red">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="text-base font-semibold">麦克风已中断</h3>
            </div>
            <p className="text-xs leading-relaxed text-text-muted">{interruptReason}</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleConfirmExit}
                className="h-10 flex-1 rounded-lg border border-border-sub bg-bg-main text-xs font-medium text-text-muted"
              >
                返回首页
              </button>
              <button
                type="button"
                disabled={reauthorizing}
                onClick={() => void handleReauthorize()}
                className="h-10 flex-1 rounded-lg bg-accent text-xs font-semibold text-white disabled:opacity-60"
              >
                {reauthorizing ? '授权中…' : '重新授权并继续'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
