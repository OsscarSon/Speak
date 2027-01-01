import { create } from 'zustand';
import promptsData from '../data/prompts.json';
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
  DrillMode,
  DrillSession,
  LangCode,
  PromptCategory,
  PromptItem,
  ViewKey,
} from '../types';

const SETTINGS_KEY = 'speak_settings_v1';
const SESSIONS_KEY = 'speak_sessions_v1';
const CUSTOM_PROMPTS_KEY = 'speak_custom_prompts_v1';
const CALIBRATED_KEY = 'speak_calibrated_v1';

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

export const BUILTIN_PROMPTS: PromptItem[] = promptsData as PromptItem[];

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

function loadCustomPrompts(): PromptItem[] {
  const stored = safeReadJson<unknown>(CUSTOM_PROMPTS_KEY, []);
  if (!Array.isArray(stored)) return [];
  return (stored as PromptItem[]).map((item) => ({
    ...item,
    isCustom: true,
    category: 'custom',
  }));
}

function loadCalibrated(): boolean {
  try {
    return window.localStorage.getItem(CALIBRATED_KEY) === 'true';
  } catch {
    return false;
  }
}

export interface DrillStoreState {
  // Navigation & Home setup
  activeView: ViewKey;
  selectedMode: DrillMode;
  selectedLang: LangCode;
  selectedCategory: PromptCategory | 'all';

  // Persisted data
  settings: AppSettings;
  sessions: DrillSession[];
  customPrompts: PromptItem[];
  hasCalibrated: boolean;

  // Transient live media handles (never persisted)
  mediaStream: MediaStream | null;
  audioContext: AudioContext | null;
  cameraFallbackNotice: string | null;

  // Actions
  setActiveView: (view: ViewKey) => void;
  setSelectedMode: (mode: DrillMode) => void;
  setSelectedLang: (lang: LangCode) => void;
  setSelectedCategory: (cat: PromptCategory | 'all') => void;

  setLiveMedia: (
    stream: MediaStream,
    audioContext: AudioContext,
    cameraFallbackNotice?: string | null,
  ) => void;
  clearCameraFallbackNotice: () => void;
  releaseMedia: () => void;

  updateSettings: (patch: Partial<AppSettings>) => void;
  setCalibrated: (value: boolean) => void;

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

  addCustomPrompt: (prompt: Omit<PromptItem, 'id' | 'isCustom' | 'category'>) => PromptItem;
  updateCustomPrompt: (
    id: string,
    patch: Partial<Pick<PromptItem, 'titleZh' | 'titleEn' | 'followUpsZh' | 'followUpsEn'>>,
  ) => void;
  deleteCustomPrompt: (id: string) => void;
  importCustomPrompts: (items: PromptItem[]) => number;
}

export const useDrillStore = create<DrillStoreState>((set, get) => ({
  activeView: 'home',
  selectedMode: 'impromptu',
  selectedLang: 'zh',
  selectedCategory: 'all',

  settings: loadSettings(),
  sessions: loadSessions(),
  customPrompts: loadCustomPrompts(),
  hasCalibrated: loadCalibrated(),

  mediaStream: null,
  audioContext: null,
  cameraFallbackNotice: null,

  setActiveView: (view) => set({ activeView: view }),

  setSelectedMode: (mode) => set({ selectedMode: mode }),

  setSelectedLang: (lang) => set({ selectedLang: lang }),

  setSelectedCategory: (cat) => set({ selectedCategory: cat }),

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

  addCustomPrompt: (prompt) => {
    const newItem: PromptItem = {
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      category: 'custom',
      titleZh: prompt.titleZh.trim(),
      titleEn: prompt.titleEn.trim() || prompt.titleZh.trim(),
      followUpsZh: prompt.followUpsZh.map((s) => s.trim()).filter(Boolean),
      followUpsEn: prompt.followUpsEn.map((s) => s.trim()).filter(Boolean),
      isCustom: true,
    };
    const next = [newItem, ...get().customPrompts];
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customPrompts: next });
    return newItem;
  },

  updateCustomPrompt: (id, patch) => {
    const next = get().customPrompts.map((item) => {
      if (item.id !== id) return item;
      return {
        ...item,
        ...patch,
        titleZh: (patch.titleZh ?? item.titleZh).trim(),
        titleEn: (patch.titleEn ?? item.titleEn).trim(),
        followUpsZh: (patch.followUpsZh ?? item.followUpsZh).map((s) => s.trim()).filter(Boolean),
        followUpsEn: (patch.followUpsEn ?? item.followUpsEn).map((s) => s.trim()).filter(Boolean),
        isCustom: true,
        category: 'custom' as const,
      };
    });
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customPrompts: next });
  },

  deleteCustomPrompt: (id) => {
    const next = get().customPrompts.filter((item) => item.id !== id);
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customPrompts: next });
  },

  importCustomPrompts: (items) => {
    const normalized: PromptItem[] = items.map((item, idx) => ({
      id:
        item.id && !get().customPrompts.some((p) => p.id === item.id)
          ? item.id
          : `custom-imp-${Date.now()}-${idx}`,
      category: 'custom',
      titleZh: item.titleZh.trim(),
      titleEn: item.titleEn.trim(),
      followUpsZh: item.followUpsZh.map((s) => s.trim()).filter(Boolean),
      followUpsEn: item.followUpsEn.map((s) => s.trim()).filter(Boolean),
      isCustom: true,
    }));
    const next = [...normalized, ...get().customPrompts];
    safeWriteJson(CUSTOM_PROMPTS_KEY, next);
    set({ customPrompts: next });
    return normalized.length;
  },
}));
