export type DrillMode = 'impromptu' | 'bilingual_switch' | 'ppt_roadmap';
export type LangCode = 'zh' | 'en';
export type PromptCategory = 'opinion' | 'oral_exam' | 'presentation' | 'tech_future' | 'custom';
export type ViewKey = 'home' | 'drill' | 'history' | 'settings';

export type DrillStage =
  | 'CALIBRATE'
  | 'PREP'
  | 'SPEAK_1'
  | 'BRIDGE'
  | 'SPEAK_EN'
  | 'SHOCK_QA'
  | 'REVIEW'
  | 'RETRY_2'
  | 'DELTA';

export interface PromptItem {
  id: string;
  category: PromptCategory;
  titleZh: string;
  titleEn: string;
  followUpsZh: string[];
  followUpsEn: string[];
  isCustom?: boolean;
}

export interface PauseSegment {
  startSec: number;
  endSec: number;
  durationSec: number; // >= 2.0 视为冷场
}

export interface AttemptMetrics {
  durationSec: number;
  ttftSec: number;             // 倒计时归零到首次有效出声的秒数
  speakingRatio: number;       // 0 ~ 1
  longPauseCount: number;      // >= 2s 停顿次数
  fillerCount: number;         // V1 手动打标次数
  fillerTimestamps: number[];  // 打标秒数位置
  fillerPerMin: number;
  pauses: PauseSegment[];
  rmsTimeline: number[];       // 每 200ms 采样一次（0~1 归一化）
}

export interface AiFeedback {
  fillers: { word: string; count: number; quote: string; timestampsSec?: number[] }[];
  prepCheck: {
    point: boolean;
    reason: boolean;
    example: boolean;
    summary: boolean;
    pointNote?: string;
    reasonNote?: string;
    exampleNote?: string;
    summaryNote?: string;
  };
  upgrades: { original: string; naturalRewrite: string; tip: string }[];
  shockFollowUp: string;
}

export interface AttemptRecord {
  id: string;
  lang: LangCode;
  phase: 'try1' | 'bridge_en' | 'qa' | 'try2';
  audioBlobId?: string;
  keywords: string[];
  conclusionLine?: string;
  metrics: AttemptMetrics;
  aiFeedback?: AiFeedback;
  createdAt: number;
}

export interface DrillSession {
  id: string;
  mode: DrillMode;
  promptId: string;
  promptTitle: string;
  goalNote: string;
  attempts: AttemptRecord[];
  createdAt: number;
}

export interface AppSettings {
  prepSeconds: 5 | 10 | 30;
  defaultDurationSec: 45 | 60 | 90;
  blurEnabled: boolean;
  cameraEnabled: boolean;
  noiseFloor: number;          // 底噪 RMS，默认 0.015，支持校准
  sensitivityMultiplier: number; // 默认 2.5，静音判定阈值 = noiseFloor * sensitivityMultiplier
  maxAudioDays: number;        // 默认 7
  maxAudioMB: number;          // 默认 150
  geminiApiKey: string;        // V2 预留
  geminiModel: string;         // 默认 'gemini-3.5-flash-lite'
  privacyAccepted: boolean;    // 默认 false
}

export interface PptSlideCard {
  id: string;
  title: string;
  durationSec: number;
  conclusion: string;
  keywords: [string, string, string];
}

export interface SignpostCategory {
  id: string;
  labelZh: string;
  labelEn: string;
  zh: string[];
  en: string[];
}

export interface SignpostData {
  categories: SignpostCategory[];
}

export type MediaErrorKind =
  | 'NotAllowedError'
  | 'NotReadableError'
  | 'NotFoundError'
  | 'Unsupported'
  | 'Unknown';
