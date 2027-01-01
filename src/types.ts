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
  maxPauseSec?: number;        // 最长单次静音秒数
  fillerCount: number;         // V1 手动打标次数 / AI 自动统计次数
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
  phase: 'try1' | 'bridge_en' | 'qa' | 'qa1' | 'qa2' | 'try2';
  audioBlobId?: string;
  keywords: string[];
  conclusionLine?: string;
  metrics: AttemptMetrics;
  aiFeedback?: AiFeedback;
  prepSelfCheck?: PrepCheckState;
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
  stageOrigin?: 0 | 1 | 2 | 3 | 4 | 5 | 'placement';
  comboKey?: string;
  topicId?: string;
  constraintLabel?: string;
  isBoss?: boolean;
  stagePassed?: boolean;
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

export type Archetype = 'choice' | 'explain' | 'story' | 'rescue' | 'word_pair';

export interface TopicTemplate {
  id: string;
  category: PromptCategory;
  tags: string[];
  archetype: Archetype;
  zh: string;
  en: string;
  followUpsZh: string[];
  followUpsEn: string[];
  isCustom?: boolean;
}

export interface AudienceSlot {
  id: string;
  tags: string[];
  zh: string;
  en: string;
}

export interface ConstraintSlot {
  id: string;
  tags: string[];
  minStage: number;
  zh: string;
  en: string;
  forbiddenZh?: string[];
  forbiddenEn?: string[];
}

export interface WordPair {
  zh: string;
  en: string;
}

export interface SlotPromptData {
  topics: TopicTemplate[];
  audiences: AudienceSlot[];
  constraints: ConstraintSlot[];
  wordPairs: WordPair[];
  clozeFrames: { zh: string[]; en: string[] };
  genericFollowUps: { zh: string[]; en: string[] };
  pptTransitions: { zh: string[]; en: string[] };
}

export interface GeneratedPrompt {
  comboKey: string;
  topicId: string;
  category: PromptCategory;
  archetype: Archetype;
  titleZh: string;
  titleEn: string;
  audienceZh?: string;
  audienceEn?: string;
  constraintId?: string;
  constraintZh?: string;
  constraintEn?: string;
  forbiddenZh?: string[];
  forbiddenEn?: string[];
  wordPair?: WordPair;
  clozeZh?: string;
  clozeEn?: string;
  followUpsZh: string[];
  followUpsEn: string[];
  isWeakReview?: boolean;
  isBoss?: boolean;
  suggestedLang?: LangCode;
}

export interface PrepCheckState {
  point: boolean;
  reason: boolean;
  example: boolean;
  summary: boolean;
}

export interface WeakItem {
  comboKey: string;
  topicId: string;
  lastLang: LangCode;
  lastConstraintId?: string;
  nextDueAt: number;
  reason: 'pause' | 'filler' | 'ttft';
  failCount: number;
}

export interface CurriculumStageConfig {
  stage: 0 | 1 | 2 | 3 | 4 | 5;
  title: string;
  goal: string;
  durationSec: 25 | 45 | 60 | 90;
  prepSeconds: 5 | 10 | 30;
  archetypes: Archetype[];
  enableSlots: boolean;
  showCloze: boolean;
  showPrepLights: boolean;
  showSignposts: boolean;
  blurEnabled: boolean;
  hideKeywordsOnStart: boolean;
  requireRetry2: boolean;
  bilingualSwitch: boolean;
  followUpCount: 0 | 1 | 2;
  requiredPasses: number;
  bossOnFinal?: boolean;
}

export interface CurriculumState {
  unlockedStage: 0 | 1 | 2 | 3 | 4 | 5;
  stagePasses: Record<number, number>;
  stageConsecutiveFails: Record<number, number>;
  placementDone: boolean;
  seenTopicIds: string[];
  weakQueue: WeakItem[];
}
