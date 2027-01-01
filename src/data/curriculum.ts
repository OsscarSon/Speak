import type {
  AttemptMetrics,
  AttemptRecord,
  CurriculumStageConfig,
  CurriculumState,
} from '../types';

/**
 * 可调通关门禁与跳级阈值常量（按个人水平直接修改此处数值即可）
 */
export const STAGE_GATE_THRESHOLDS = {
  stage0: {
    maxTtftSec: 2.0,
    maxPauseSec: 3.0,
    requiredPasses: 3,
  },
  stage1: {
    minSpeakingRatio: 0.7,
    maxLongPauseCount: 2,
    minPrepCheckCount: 3,
    requiredPasses: 3,
  },
  stage2: {
    maxFillerPerMin: 3.0,
    maxLongPauseCount: 1,
    requiredPasses: 2, // 连续 2 轮达标，未过则连续计数归零
  },
  stage3: {
    maxTtftSec: 2.5,
    maxLongPauseCount: 2,
    minSpeakingRatio: 0.72,
    requiredPasses: 3,
  },
  stage4: {
    maxQaTtftSec: 3.0,
    maxPauseSec: 3.0,
    requiredPasses: 3, // 第 3 轮触发 Boss 关（2 道追问）
  },
  placement: {
    stage4: { maxQaTtftSec: 2.5, maxPauseSec: 3.0, minSpeakingRatio: 0.75, maxFillerPerMin: 3.0 },
    stage3: { minSpeakingRatio: 0.72, maxLongPauseCount: 2 },
    stage2: { minSpeakingRatio: 0.7, maxLongPauseCount: 2 },
    stage1: { maxTtftSec: 2.0, maxPauseSec: 3.0 },
  },
} as const;

export const CURRICULUM_STAGES: CurriculumStageConfig[] = [
  {
    stage: 0,
    title: '破冰开声期',
    goal: '治前三秒空白',
    durationSec: 25,
    prepSeconds: 5,
    archetypes: ['choice'],
    enableSlots: false,
    showCloze: true,
    showPrepLights: false,
    showSignposts: false,
    blurEnabled: false,
    hideKeywordsOnStart: false,
    requireRetry2: false,
    bilingualSwitch: false,
    followUpCount: 0,
    requiredPasses: STAGE_GATE_THRESHOLDS.stage0.requiredPasses,
  },
  {
    stage: 1,
    title: '骨架稳态期',
    goal: '治讲着跑题',
    durationSec: 45,
    prepSeconds: 10,
    archetypes: ['choice', 'story'],
    enableSlots: false,
    showCloze: false,
    showPrepLights: true,
    showSignposts: true,
    blurEnabled: false,
    hideKeywordsOnStart: false,
    requireRetry2: false,
    bilingualSwitch: false,
    followUpCount: 0,
    requiredPasses: STAGE_GATE_THRESHOLDS.stage1.requiredPasses,
  },
  {
    stage: 2,
    title: '节奏与去水词期',
    goal: '治水词啰嗦',
    durationSec: 60,
    prepSeconds: 10,
    archetypes: ['choice', 'explain', 'story'],
    enableSlots: true,
    showCloze: false,
    showPrepLights: true,
    showSignposts: true,
    blurEnabled: false,
    hideKeywordsOnStart: false,
    requireRetry2: true,
    bilingualSwitch: false,
    followUpCount: 0,
    requiredPasses: STAGE_GATE_THRESHOLDS.stage2.requiredPasses,
  },
  {
    stage: 3,
    title: '中切英脱译期',
    goal: '治中切英卡死',
    durationSec: 45,
    prepSeconds: 10,
    archetypes: ['choice', 'explain', 'story'],
    enableSlots: true,
    showCloze: false,
    showPrepLights: true,
    showSignposts: true,
    blurEnabled: true,
    hideKeywordsOnStart: false,
    requireRetry2: true,
    bilingualSwitch: true,
    followUpCount: 0,
    requiredPasses: STAGE_GATE_THRESHOLDS.stage3.requiredPasses,
  },
  {
    stage: 4,
    title: '高压应变期',
    goal: '治被打断死机',
    durationSec: 60,
    prepSeconds: 5,
    archetypes: ['choice', 'explain', 'story', 'rescue', 'word_pair'],
    enableSlots: true,
    showCloze: false,
    showPrepLights: true,
    showSignposts: true,
    blurEnabled: true,
    hideKeywordsOnStart: false,
    requireRetry2: true,
    bilingualSwitch: false,
    followUpCount: 1,
    requiredPasses: STAGE_GATE_THRESHOLDS.stage4.requiredPasses,
    bossOnFinal: true,
  },
  {
    stage: 5,
    title: '盲盒独立实战期',
    goal: '脱离 App 拐杖',
    durationSec: 90,
    prepSeconds: 5,
    archetypes: ['choice', 'explain', 'story', 'rescue', 'word_pair'],
    enableSlots: true,
    showCloze: false,
    showPrepLights: false,
    showSignposts: false,
    blurEnabled: false,
    hideKeywordsOnStart: true,
    requireRetry2: true,
    bilingualSwitch: false,
    followUpCount: 1,
    requiredPasses: 0,
  },
];

export function getStageConfig(stage: 0 | 1 | 2 | 3 | 4 | 5): CurriculumStageConfig {
  return CURRICULUM_STAGES[stage] ?? CURRICULUM_STAGES[0];
}

export function isBossRound(stage: number, state: CurriculumState): boolean {
  return stage === 4 && (state.stagePasses[4] ?? 0) === 2;
}

export function getEffectiveMaxPauseSec(metrics: AttemptMetrics): number {
  if (typeof metrics.maxPauseSec === 'number' && Number.isFinite(metrics.maxPauseSec)) {
    return metrics.maxPauseSec;
  }
  if (metrics.pauses && metrics.pauses.length > 0) {
    return Math.max(...metrics.pauses.map((p) => (Number.isFinite(p.durationSec) ? p.durationSec : 0)));
  }
  return 0;
}

export interface StagePassResult {
  passed: boolean;
  reasons: string[];
}

function countPrepChecks(attempt?: AttemptRecord): number {
  const c = attempt?.prepSelfCheck;
  if (!c) return 0;
  return [c.point, c.reason, c.example, c.summary].filter(Boolean).length;
}

export function checkStagePass(
  stage: 0 | 1 | 2 | 3 | 4 | 5,
  attempts: AttemptRecord[],
): StagePassResult {
  const reasons: string[] = [];
  const try1 = attempts.find((a) => a.phase === 'try1');
  const bridgeEn = attempts.find((a) => a.phase === 'bridge_en');
  const try2 = attempts.find((a) => a.phase === 'try2');
  const qaAttempts = attempts.filter(
    (a) => a.phase === 'qa' || a.phase === 'qa1' || a.phase === 'qa2',
  );

  if (stage === 0) {
    const t = STAGE_GATE_THRESHOLDS.stage0;
    const target = try2 ?? try1;
    if (!target) return { passed: false, reasons: ['缺少录音数据'] };
    const maxPause = getEffectiveMaxPauseSec(target.metrics);
    if (target.metrics.ttftSec > t.maxTtftSec) {
      reasons.push(`开题延迟 ${target.metrics.ttftSec.toFixed(1)}s > ${t.maxTtftSec.toFixed(1)}s`);
    }
    if (maxPause >= t.maxPauseSec) {
      reasons.push(`最长静音 ${maxPause.toFixed(1)}s ≥ ${t.maxPauseSec.toFixed(1)}s`);
    }
    return { passed: reasons.length === 0, reasons };
  }

  if (stage === 1) {
    const t = STAGE_GATE_THRESHOLDS.stage1;
    const target = try2 ?? try1;
    if (!target) return { passed: false, reasons: ['缺少录音数据'] };
    const ratio = target.metrics.speakingRatio;
    const prepCount = Math.max(countPrepChecks(try1), countPrepChecks(try2));
    if (ratio < t.minSpeakingRatio) {
      reasons.push(`有效说话占比 ${Math.round(ratio * 100)}% < ${Math.round(t.minSpeakingRatio * 100)}%`);
    }
    if (target.metrics.longPauseCount > t.maxLongPauseCount) {
      reasons.push(`≥2s 冷场 ${target.metrics.longPauseCount} 次 > ${t.maxLongPauseCount} 次`);
    }
    if (prepCount < t.minPrepCheckCount) {
      reasons.push(`PREP 自检仅勾 ${prepCount} 项 < ${t.minPrepCheckCount} 项`);
    }
    return { passed: reasons.length === 0, reasons };
  }

  if (stage === 2) {
    const t = STAGE_GATE_THRESHOLDS.stage2;
    if (!try1 || !try2) {
      return { passed: false, reasons: ['Stage 2 需完成 Try 1 与 Try 2 重讲对比'] };
    }
    const fillerOk =
      try2.metrics.fillerPerMin < try1.metrics.fillerPerMin ||
      try2.metrics.fillerPerMin <= t.maxFillerPerMin;
    if (!fillerOk) {
      reasons.push(
        `Try 2 水词 ${try2.metrics.fillerPerMin.toFixed(1)}/分 未低于 Try 1 (${try1.metrics.fillerPerMin.toFixed(1)}/分) 且高于 ${t.maxFillerPerMin.toFixed(1)}/分`,
      );
    }
    if (try2.metrics.longPauseCount > t.maxLongPauseCount) {
      reasons.push(`Try 2 冷场 ${try2.metrics.longPauseCount} 次 > ${t.maxLongPauseCount} 次`);
    }
    return { passed: reasons.length === 0, reasons };
  }

  if (stage === 3) {
    const t = STAGE_GATE_THRESHOLDS.stage3;
    const enAttempt =
      try2?.lang === 'en' ? try2 : bridgeEn ?? (try1?.lang === 'en' ? try1 : try2 ?? try1);
    if (!enAttempt) return { passed: false, reasons: ['缺少英文尝试录音'] };
    if (enAttempt.metrics.ttftSec > t.maxTtftSec) {
      reasons.push(`英文开题延迟 ${enAttempt.metrics.ttftSec.toFixed(1)}s > ${t.maxTtftSec.toFixed(1)}s`);
    }
    if (enAttempt.metrics.longPauseCount > t.maxLongPauseCount) {
      reasons.push(`英文冷场 ${enAttempt.metrics.longPauseCount} 次 > ${t.maxLongPauseCount} 次`);
    }
    if (enAttempt.metrics.speakingRatio < t.minSpeakingRatio) {
      reasons.push(
        `英文说话占比 ${Math.round(enAttempt.metrics.speakingRatio * 100)}% < ${Math.round(t.minSpeakingRatio * 100)}%`,
      );
    }
    return { passed: reasons.length === 0, reasons };
  }

  if (stage === 4) {
    const t = STAGE_GATE_THRESHOLDS.stage4;
    if (qaAttempts.length === 0) {
      reasons.push('缺少突袭追问录音');
    } else {
      qaAttempts.forEach((qa, idx) => {
        if (qa.metrics.ttftSec > t.maxQaTtftSec) {
          reasons.push(
            `追问 ${idx + 1} 开题延迟 ${qa.metrics.ttftSec.toFixed(1)}s > ${t.maxQaTtftSec.toFixed(1)}s`,
          );
        }
      });
    }
    for (const att of attempts) {
      const maxPause = getEffectiveMaxPauseSec(att.metrics);
      if (maxPause >= t.maxPauseSec) {
        const phaseName =
          att.phase === 'try1'
            ? 'Try 1'
            : att.phase === 'try2'
              ? 'Try 2'
              : att.phase === 'bridge_en'
                ? 'English'
                : '追问';
        reasons.push(`${phaseName} 最长静音 ${maxPause.toFixed(1)}s ≥ ${t.maxPauseSec.toFixed(1)}s`);
      }
    }
    return { passed: reasons.length === 0, reasons };
  }

  // Stage 5: long-term mastery mode (always passes)
  return { passed: true, reasons: [] };
}

export function evaluatePlacement(
  mainAttempt: AttemptRecord,
  qaAttempt?: AttemptRecord,
): { unlockedStage: 0 | 1 | 2 | 3 | 4; reason: string } {
  const t = STAGE_GATE_THRESHOLDS.placement;
  const m = mainAttempt.metrics;
  const maxPause = Math.max(
    getEffectiveMaxPauseSec(m),
    qaAttempt ? getEffectiveMaxPauseSec(qaAttempt.metrics) : 0,
  );
  const qaTtft = qaAttempt?.metrics.ttftSec ?? 99;

  if (
    qaAttempt &&
    qaTtft <= t.stage4.maxQaTtftSec &&
    maxPause < t.stage4.maxPauseSec &&
    m.speakingRatio >= t.stage4.minSpeakingRatio &&
    m.fillerPerMin <= t.stage4.maxFillerPerMin
  ) {
    return {
      unlockedStage: 4,
      reason: `追问反应 ${qaTtft.toFixed(1)}s、说话占比 ${Math.round(m.speakingRatio * 100)}%、水词 ${m.fillerPerMin.toFixed(1)}/分，直通高压应变期`,
    };
  }
  if (m.speakingRatio >= t.stage3.minSpeakingRatio && m.longPauseCount <= t.stage3.maxLongPauseCount) {
    return {
      unlockedStage: 3,
      reason: `说话占比 ${Math.round(m.speakingRatio * 100)}%、冷场 ${m.longPauseCount} 次，建议从「中切英脱译期」开练`,
    };
  }
  if (m.speakingRatio >= t.stage2.minSpeakingRatio && m.longPauseCount <= t.stage2.maxLongPauseCount) {
    return {
      unlockedStage: 2,
      reason: `骨架已较稳（占比 ${Math.round(m.speakingRatio * 100)}%），建议进入「节奏与去水词期」打磨`,
    };
  }
  if (m.ttftSec <= t.stage1.maxTtftSec && getEffectiveMaxPauseSec(m) < t.stage1.maxPauseSec) {
    return {
      unlockedStage: 1,
      reason: `开题速度达标（${m.ttftSec.toFixed(1)}s），建议进入「骨架稳态期」练 PREP 结构`,
    };
  }
  return {
    unlockedStage: 0,
    reason: `开题 ${m.ttftSec.toFixed(1)}s / 最长静音 ${getEffectiveMaxPauseSec(m).toFixed(1)}s，建议从「破冰开声期」稳步破冰`,
  };
}
