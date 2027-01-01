import { create } from 'zustand';
import { getStageConfig } from '../data/curriculum';
import {
  BUILTIN_TOPICS,
  SLOT_PROMPT_DATA,
  recordSeenTopic,
} from '../lib/promptGenerator';
import {
  clearAllAudioBlobs,
  deleteAudioBlobs,
  enforceAudioRetention,
} from '../lib/db';
import { computeFillerPerMin } from '../lib/audioEngine';
import { extractFillerStatsFromFeedback } from '../lib/geminiCoach';
import type {
  AiFeedback,
  AppSettings,
  Archetype,
  CurriculumState,
  DrillMode,
  DrillSession,
  LangCode,
  PromptCategory,
  TopicTemplate,
  ViewKey,
  WeakItem,
} from '../types';

const SETTINGS_KEY = 'speak_settings_v1';
const SESSIONS_KEY = 'speak_sessions_v1';
const CUSTOM_PROMPTS_KEY = 'speak_custom_prompts_v1';
const CALIBRATED_KEY = 'speak_calibrated_v1';
const CURRICULUM_KEY = 'speak_curriculum_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  prepSeconds: 10,
  defaultDurationSec: 60,
  blurEnabled: true,
  cameraEnabled: false,
  noiseFloor: 0.015,
  sensitivityMultiplier: 2.5,
  maxAudioDays: 7,
  maxAudioMB: 150,
  geminiApiKey: '',
  geminiModel: 'gemini-3.5-flash-lite',
  privacyAccepted: false,
};

export const DEFAULT_CURRICULUM_STATE: CurriculumState = {
  unlockedStage: 0,
  stagePasses: {},
  stageConsecutiveFails: {},
  placementDone: false,
  seenTopicIds: [],
  weakQueue: [],
};

export { BUILTIN_TOPICS };

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota errors silently
  }
}

function loadSettings(): AppSettings {
  const stored = safeReadJson<Partial<AppSettings>>(SETTINGS_KEY, {});
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    prepSeconds:
      stored.prepSeconds === 5 || stored.prepSeconds === 10 || stored.prepSeconds === 30
        ? stored.prepSeconds
        : DEFAULT_SETTINGS.prepSeconds,
    defaultDurationSec:
      stored.defaultDurationSec === 45 ||
      stored.defaultDurationSec === 60 ||
      stored.defaultDurationSec === 90
        ? stored.defaultDurationSec
        : DEFAULT_SETTINGS.defaultDurationSec,
    noiseFloor:
      typeof stored.noiseFloor === 'number' && Number.isFinite(stored.noiseFloor)
        ? Math.min(0.15, Math.max(0.003, stored.noiseFloor))
        : DEFAULT_SETTINGS.noiseFloor,
    sensitivityMultiplier:
      typeof stored.sensitivityMultiplier === 'number' &&
      Number.isFinite(stored.sensitivityMultiplier)
        ? Math.min(4, Math.max(1.5, stored.sensitivityMultiplier))
        : DEFAULT_SETTINGS.sensitivityMultiplier,
    maxAudioDays:
      typeof stored.maxAudioDays === 'number' && stored.maxAudioDays >= 1
        ? Math.round(stored.maxAudioDays)
        : DEFAULT_SETTINGS.maxAudioDays,
    maxAudioMB:
      typeof stored.maxAudioMB === 'number' && stored.maxAudioMB >= 1
        ? Math.round(stored.maxAudioMB)
        : DEFAULT_SETTINGS.maxAudioMB,
  };
}

function loadSessions(): DrillSession[] {
  const stored = safeReadJson<unknown>(SESSIONS_KEY, []);
  return Array.isArray(stored) ? (stored as DrillSession[]) : [];
}

const VALID_ARCHETYPES: Archetype[] = ['choice', 'explain', 'story', 'rescue', 'word_pair'];

function normalizeTopicEntry(
  raw: Record<string, unknown>,
  idx: number,
): { topic: TopicTemplate; migrated: boolean } | null {
  const isNewFormat = typeof raw.zh === 'string' && raw.zh.trim().length > 0;
  const isLegacyFormat = typeof raw.titleZh === 'string' && raw.titleZh.trim().length > 0;

  if (!isNewFormat && !isLegacyFormat) return null;

  const zh = isNewFormat ? String(raw.zh).trim() : String(raw.titleZh).trim();
  const enRaw = isNewFormat ? raw.en : raw.titleEn;
  const en = typeof enRaw === 'string' && enRaw.trim() ? enRaw.trim() : zh;

  const followUpsZhRaw = Array.isArray(raw.followUpsZh)
    ? raw.followUpsZh.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean)
    : [];
  const followUpsEnRaw = Array.isArray(raw.followUpsEn)
    ? raw.followUpsEn.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean)
    : [];

  const archetypeRaw = raw.archetype;
  const archetype: Archetype =
    typeof archetypeRaw === 'string' && VALID_ARCHETYPES.includes(archetypeRaw as Archetype)
      ? (archetypeRaw as Archetype)
      : 'story';

  const tagsRaw = Array.isArray(raw.tags)
    ? raw.tags.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    : [];
  const tags = tagsRaw.length > 0 ? Array.from(new Set(['general', 'custom', ...tagsRaw])) : ['general', 'custom'];

  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `custom-mig-${Date.now()}-${idx}`;

  const topic: TopicTemplate = {
    id,
    category: 'custom',
    tags,
    archetype,
    zh,
    en,
    followUpsZh:
      followUpsZhRaw.length > 0
        ? followUpsZhRaw
        : [...SLOT_PROMPT_DATA.genericFollowUps.zh],
    followUpsEn:
      followUpsEnRaw.length > 0
        ? followUpsEnRaw
        : [...SLOT_PROMPT_DATA.genericFollowUps.en],
    isCustom: true,
  };

  return { topic, migrated: !isNewFormat };
}

function loadCustomTopics(): { topics: TopicTemplate[]; migratedCount: number } {
  const stored = safeReadJson<unknown>(CUSTOM_PROMPTS_KEY, []);
  if (!Array.isArray(stored)) return { topics: [], migratedCount: 0 };

  const topics: TopicTemplate[] = [];
  let migratedCount = 0;
  let dirty = false;

  stored.forEach((entry, idx) => {
    if (!entry || typeof entry !== 'object') {
      dirty = true;
      return;
    }
    const normalized = normalizeTopicEntry(entry as Record<string, unknown>, idx);
    if (!normalized) {
      dirty = true;
      return;
    }
    if (normalized.migrated) {
      migratedCount += 1;
      dirty = true;
    }
    topics.push(normalized.topic);
  });

  if (dirty) {
    safeWriteJson(CUSTOM_PROMPTS_KEY, topics);
  }
  return { topics, migratedCount };
}

function loadCurriculumState(): CurriculumState {
  const stored = safeReadJson<Partial<CurriculumState>>(CURRICULUM_KEY, {});
  const stageNum =
    typeof stored.unlockedStage === 'number' &&
    stored.unlockedStage >= 0 &&
    stored.unlockedStage <= 5
      ? (Math.floor(stored.unlockedStage) as 0 | 1 | 2 | 3 | 4 | 5)
      : 0;
  return {
    unlockedStage: stageNum,
    stagePasses:
      stored.stagePasses && typeof stored.stagePasses === 'object'
        ? stored.stagePasses
        : {},
    stageConsecutiveFails:
      stored.stageConsecutiveFails && typeof stored.stageConsecutiveFails === 'object'
        ? stored.stageConsecutiveFails
        : {},
    placementDone: Boolean(stored.placementDone),
    seenTopicIds: Array.isArray(stored.seenTopicIds)
      ? stored.seenTopicIds.filter((s): s is string => typeof s === 'string').slice(-15)
      : [],
    weakQueue: Array.isArray(stored.weakQueue)
      ? (stored.weakQueue as WeakItem[]).filter(
          (w) => w && typeof w.topicId === 'string' && typeof w.nextDueAt === 'number',
        )
      : [],
  };
}

function loadCalibrated(): boolean {
  try {
    return window.localStorage.getItem(CALIBRATED_KEY) === 'true';
  } catch {
    return false;
  }
}

const initialCustom = loadCustomTopics();

export type DrillLaunchKind = 'stage' | 'free' | 'placement';

export interface DrillStoreState {
  // Navigation & Home setup
  activeView: ViewKey;
  homeTab: 'path' | 'free';
  selectedMode: DrillMode;
  selectedLang: LangCode;
  selectedCategory: PromptCategory | 'all';
  selectedArchetype: Archetype | 'all';

  // Active drill launch parameters
  activeDrillKind: DrillLaunchKind;
  activeStageNum: 0 | 1 | 2 | 3 | 4 | 5;
  forceWeakReviewNext: boolean;

  // Persisted data
  settings: AppSettings;
  sessions: DrillSession[];
  customTopics: TopicTemplate[];
  migratedLegacyPromptCount: number;
  curriculumState: CurriculumState;
  hasCalibrated: boolean;

  // Transient live media handles (never persisted)
  mediaStream: MediaStream | null;
  audioContext: AudioContext | null;
  cameraFallbackNotice: string | null;

  // Actions
  setActiveView: (view: ViewKey) => void;
  setHomeTab: (tab: 'path' | 'free') => void;
  setSelectedMode: (mode: DrillMode) => void;
  setSelectedLang: (lang: LangCode) => void;
  setSelectedCategory: (cat: PromptCategory | 'all') => void;
  setSelectedArchetype: (arch: Archetype | 'all') => void;
  configureDrillLaunch: (opts: {
    kind: DrillLaunchKind;
    stageNum?: 0 | 1 | 2 | 3 | 4 | 5;
    forceWeakReview?: boolean;
  }) => void;

  setLiveMedia: (
    stream: MediaStream,
    audioContext: AudioContext,
    cameraFallbackNotice?: string | null,
  ) => void;
  clearCameraFallbackNotice: () => void;
  releaseMedia: () => void;

  updateSettings: (patch: Partial<AppSettings>) => void;
  setCalibrated: (value: boolean) => void;

  // Curriculum actions
  markTopicSeen: (topicId: string, overrideBase?: string[]) => void;
  applyCurriculumSettlement: (opts: {
    stageOrigin?: 0 | 1 | 2 | 3 | 4 | 5 | 'placement';
    passed?: boolean;
    weakQueue: WeakItem[];
  }) => { unlockedNextStage?: 0 | 1 | 2 | 3 | 4 | 5; newPassCount?: number; consecutiveFails?: number };
  completePlacement: (unlockedStage: 0 | 1 | 2 | 3 | 4) => void;
  resetCurriculumProgress: () => void;

  // Session actions
  addSession: (session: DrillSession) => Promise<void>;
  updateAttemptFillers: (
    sessionId: string,
    attemptId: string,
    fillerTimestamps: number[],
  ) => void;
  updateAttemptAiFeedback: (
    sessionId: string,
    attemptId: string,
    aiFeedback: AiFeedback,
  ) => void;
  deleteSession: (sessionId: string) => Promise<void>;

  runAudioCleanup: () => Promise<string[]>;
  clearAllAudio: () => Promise<void>;

  // Custom TopicTemplate CRUD
  addCustomTopic: (
    topic: Pick<TopicTemplate, 'zh' | 'en' | 'archetype' | 'followUpsZh' | 'followUpsEn'>,
  ) => TopicTemplate;
  updateCustomTopic: (
    id: string,
    patch: Partial<Pick<TopicTemplate, 'zh' | 'en' | 'archetype' | 'followUpsZh' | 'followUpsEn'>>,
  ) => void;
  deleteCustomTopic: (id: string) => void;
  importCustomTopics: (items: TopicTemplate[]) => number;
  batchAddCustomTopics: (items: TopicTemplate[]) => number;
}

export const useDrillStore = create<DrillStoreState>((set, get) => ({
  activeView: 'home',
  homeTab: 'path',
  selectedMode: 'impromptu',
  selectedLang: 'zh',
  selectedCategory: 'all',
  selectedArchetype: 'all',

  activeDrillKind: 'stage',
  activeStageNum: 0,
  forceWeakReviewNext: false,

  settings: loadSettings(),
  sessions: loadSessions(),
  customTopics: initialCustom.topics,
  migratedLegacyPromptCount: initialCustom.migratedCount,
  curriculumState: loadCurriculumState(),
  hasCalibrated: loadCalibrated(),

  mediaStream: null,
  audioContext: null,
  cameraFallbackNotice: null,

  setActiveView: (view) => set({ activeView: view }),
  setHomeTab: (tab) => set({ homeTab: tab }),
  setSelectedMode: (mode) => set({ selectedMode: mode }),
  setSelectedLang: (lang) => set({ selectedLang: lang }),
  setSelectedCategory: (cat) => set({ selectedCategory: cat }),
  setSelectedArchetype: (arch) => set({ selectedArchetype: arch }),

  configureDrillLaunch: ({ kind, stageNum, forceWeakReview = false }) =>
    set((state) => ({
      activeDrillKind: kind,
      activeStageNum: stageNum ?? state.activeStageNum,
      forceWeakReviewNext: forceWeakReview,
    })),

  setLiveMedia: (stream, audioContext, cameraFallbackNotice = null) => {
    const prevStream = get().mediaStream;
    const prevCtx = get().audioContext;
    if (prevStream && prevStream !== stream) {
      prevStream.getTracks().forEach((track) => track.stop());
    }
    if (prevCtx && prevCtx !== audioContext) {
      void prevCtx.close().catch(() => {});
    }
    set({ mediaStream: stream, audioContext, cameraFallbackNotice });
  },

  clearCameraFallbackNotice: () => set({ cameraFallbackNotice: null }),

  releaseMedia: () => {
    const { mediaStream, audioContext } = get();
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
    }
    if (audioContext) {
      void audioContext.close().catch(() => {});
    }
    set({ mediaStream: null, audioContext: null, cameraFallbackNotice: null });
  },

  updateSettings: (patch) => {
    const next = { ...get().settings, ...patch };
    safeWriteJson(SETTINGS_KEY, next);
    set({ settings: next });
  },

  setCalibrated: (value) => {
    try {
      window.localStorage.setItem(CALIBRATED_KEY, value ? 'true' : 'false');
    } catch {
      // ignore
    }
    set({ hasCalibrated: value });
  },

  markTopicSeen: (topicId, overrideBase) => {
    const curr = get().curriculumState;
    const base = overrideBase ?? curr.seenTopicIds;
    const nextSeen = recordSeenTopic(base, topicId);
    const next: CurriculumState = {
      ...curr,
      seenTopicIds: nextSeen,
    };
    safeWriteJson(CURRICULUM_KEY, next);
    set({ curriculumState: next });
  },

  applyCurriculumSettlement: ({ stageOrigin, passed, weakQueue }) => {
    const curr = get().curriculumState;
    const nextPasses = { ...curr.stagePasses };
    const nextFails = { ...curr.stageConsecutiveFails };
    let unlockedStage = curr.unlockedStage;
    let unlockedNextStage: 0 | 1 | 2 | 3 | 4 | 5 | undefined;
    let newPassCount: number | undefined;
    let consecutiveFails: number | undefined;

    if (typeof stageOrigin === 'number' && stageOrigin >= 0 && stageOrigin <= 4) {
      const cfg = getStageConfig(stageOrigin);
      if (passed) {
        const updatedCount = (nextPasses[stageOrigin] ?? 0) + 1;
        nextPasses[stageOrigin] = updatedCount;
        nextFails[stageOrigin] = 0;
        newPassCount = updatedCount;
        consecutiveFails = 0;
        if (updatedCount >= cfg.requiredPasses && stageOrigin < 5) {
          const candidate = (stageOrigin + 1) as 0 | 1 | 2 | 3 | 4 | 5;
          if (candidate > unlockedStage) {
            unlockedStage = candidate;
            unlockedNextStage = candidate;
          }
        }
      } else {
        const updatedFails = (nextFails[stageOrigin] ?? 0) + 1;
        nextFails[stageOrigin] = updatedFails;
        consecutiveFails = updatedFails;
        // Stage 2 requires consecutive passes: reset streak on miss
        if (stageOrigin === 2) {
          nextPasses[2] = 0;
        }
        newPassCount = nextPasses[stageOrigin] ?? 0;
      }
    }

    const next: CurriculumState = {
      ...curr,
      unlockedStage,
      stagePasses: nextPasses,
      stageConsecutiveFails: nextFails,
      weakQueue,
    };
    safeWriteJson(CURRICULUM_KEY, next);
    set({ curriculumState: next, forceWeakReviewNext: false });

    return { unlockedNextStage, newPassCount, consecutiveFails };
  },

  completePlacement: (recommendedStage) => {
    const curr = get().curriculumState;
    const nextUnlocked = Math.max(curr.unlockedStage, recommendedStage) as 0 | 1 | 2 | 3 | 4 | 5;
    const next: CurriculumState = {
      ...curr,
      unlockedStage: nextUnlocked,
      placementDone: true,
    };
    safeWriteJson(CURRICULUM_KEY, next);
    set({ curriculumState: next });
  },

  resetCurriculumProgress: () => {
    const next: CurriculumState = {
      ...DEFAULT_CURRICULUM_STATE,
      stagePasses: {},
      stageConsecutiveFails: {},
      seenTopicIds: [],
      weakQueue: [],
    };
    safeWriteJson(CURRICULUM_KEY, next);
    set({ curriculumState: next });
  },

  addSession: async (session) => {
    const next = [session, ...get().sessions.filter((s) => s.id !== session.id)];
    safeWriteJson(SESSIONS_KEY, next);
    set({ sessions: next });
    await get().runAudioCleanup();
  },

  updateAttemptFillers: (sessionId, attemptId, fillerTimestamps) => {
    const sorted = [...fillerTimestamps].sort((a, b) => a - b);
    const next = get().sessions.map((session) => {
      if (session.id !== sessionId) return session;
      return {
        ...session,
        attempts: session.attempts.map((attempt) => {
          if (attempt.id !== attemptId) return attempt;
          const fillerCount = sorted.length;
          return {
            ...attempt,
            metrics: {
              ...attempt.metrics,
              fillerCount,
              fillerTimestamps: sorted,
              fillerPerMin: computeFillerPerMin(fillerCount, attempt.metrics.durationSec),
            },
          };
        }),
      };
    });
    safeWriteJson(SESSIONS_KEY, next);
    set({ sessions: next });
  },

  updateAttemptAiFeedback: (sessionId, attemptId, aiFeedback) => {
    const next = get().sessions.map((session) => {
      if (session.id !== sessionId) return session;
      return {
        ...session,
        attempts: session.attempts.map((attempt) => {
          if (attempt.id !== attemptId) return attempt;
          const stats = extractFillerStatsFromFeedback(
            aiFeedback,
            attempt.metrics.durationSec,
          );
          return {
            ...attempt,
            aiFeedback,
            metrics: {
              ...attempt.metrics,
              fillerCount: stats.fillerCount,
              fillerTimestamps: stats.fillerTimestamps,
              fillerPerMin: stats.fillerPerMin,
            },
          };
        }),
      };
    });
    safeWriteJson(SESSIONS_KEY, next);
    set({ sessions: next });
  },

  deleteSession: async (sessionId) => {
    const target = get().sessions.find((s) => s.id === sessionId);
    const blobIds = target
      ? target.attempts
          .map((a) => a.audioBlobId)
          .filter((id): id is string => typeof id === 'string' && id.length > 0)
      : [];

    if (blobIds.length > 0) {
      await deleteAudioBlobs(blobIds);
    }

    const next = get().sessions.filter((s) => s.id !== sessionId);
    safeWriteJson(SESSIONS_KEY, next);
    set({ sessions: next });
  },

  runAudioCleanup: async () => {
    const { settings, sessions } = get();
    const deletedIds = await enforceAudioRetention(settings.maxAudioDays, settings.maxAudioMB);
    if (deletedIds.length === 0) return [];

    const deletedSet = new Set(deletedIds);
    let mutated = false;
    const nextSessions = sessions.map((session) => {
      let sessionChanged = false;
      const nextAttempts = session.attempts.map((attempt) => {
        if (attempt.audioBlobId && deletedSet.has(attempt.audioBlobId)) {
          sessionChanged = true;
          mutated = true;
          return { ...attempt, audioBlobId: undefined };
        }
        return attempt;
      });
      return sessionChanged ? { ...session, attempts: nextAttempts } : session;
    });

    if (mutated) {
      safeWriteJson(SESSIONS_KEY, nextSessions);
      set({ sessions: nextSessions });
    }
    return deletedIds;
  },

  clearAllAudio: async () => {
    await clearAllAudioBlobs();
    const nextSessions = get().sessions.map((session) => ({
      ...session,
      attempts: session.attempts.map((attempt) => ({
        ...attempt,
        audioBlobId: undefined,
      })),
    }));
    safeWriteJson(SESSIONS_KEY, nextSessions);
    set({ sessions: nextSessions });
  },

  addCustomTopic: (topic) => {
    const zh = topic.zh.trim();
    const en = topic.en.trim() || zh;
    const followUpsZh = topic.followUpsZh.map((s) => s.trim()).filter(Boolean);
    const followUpsEn = topic.followUpsEn.map((s) => s.trim()).filter(Boolean);
    const newItem: TopicTemplate = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      category: 'custom',
      tags: ['general', 'custom'],
      archetype: topic.archetype,
      zh,
      en,
      followUpsZh:
        followUpsZh.length > 0 ? followUpsZh : [...SLOT_PROMPT_DATA.genericFollowUps.zh],
      followUpsEn:
        followUpsEn.length > 0 ? followUpsEn : [...SLOT_PROMPT_DATA.genericFollowUps.en],
      isCustom: true,
    };
    const next = [newItem, ...get().customTopics];
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customTopics: next });
    return newItem;
  },

  updateCustomTopic: (id, patch) => {
    const next = get().customTopics.map((item) => {
      if (item.id !== id) return item;
      const zh = (patch.zh ?? item.zh).trim();
      const en = (patch.en ?? item.en).trim() || zh;
      const followUpsZh = (patch.followUpsZh ?? item.followUpsZh).map((s) => s.trim()).filter(Boolean);
      const followUpsEn = (patch.followUpsEn ?? item.followUpsEn).map((s) => s.trim()).filter(Boolean);
      return {
        ...item,
        archetype: patch.archetype ?? item.archetype,
        zh,
        en,
        followUpsZh:
          followUpsZh.length > 0 ? followUpsZh : [...SLOT_PROMPT_DATA.genericFollowUps.zh],
        followUpsEn:
          followUpsEn.length > 0 ? followUpsEn : [...SLOT_PROMPT_DATA.genericFollowUps.en],
        isCustom: true,
        category: 'custom' as const,
      };
    });
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customTopics: next });
  },

  deleteCustomTopic: (id) => {
    const next = get().customTopics.filter((item) => item.id !== id);
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customTopics: next });
  },

  importCustomTopics: (items) => {
    const existingIds = new Set(get().customTopics.map((p) => p.id));
    const normalized: TopicTemplate[] = items.map((item, idx) => ({
      ...item,
      id: item.id && !existingIds.has(item.id) ? item.id : `custom-imp-${Date.now()}-${idx}`,
      category: 'custom',
      tags: item.tags.length > 0 ? Array.from(new Set(['general', 'custom', ...item.tags])) : ['general', 'custom'],
      zh: item.zh.trim(),
      en: item.en.trim() || item.zh.trim(),
      followUpsZh:
        item.followUpsZh.length > 0
          ? item.followUpsZh.map((s) => s.trim()).filter(Boolean)
          : [...SLOT_PROMPT_DATA.genericFollowUps.zh],
      followUpsEn:
        item.followUpsEn.length > 0
          ? item.followUpsEn.map((s) => s.trim()).filter(Boolean)
          : [...SLOT_PROMPT_DATA.genericFollowUps.en],
      isCustom: true,
    }));
    const next = [...normalized, ...get().customTopics];
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customTopics: next });
    return normalized.length;
  },

  batchAddCustomTopics: (items) => {
    if (items.length === 0) return 0;
    const next = [...items, ...get().customTopics];
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customTopics: next });
    return items.length;
  },
}));
