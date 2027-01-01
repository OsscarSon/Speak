import promptTemplatesRaw from '../data/promptTemplates.json';
import type {
  Archetype,
  AttemptRecord,
  AudienceSlot,
  ConstraintSlot,
  GeneratedPrompt,
  LangCode,
  PromptCategory,
  SlotPromptData,
  TopicTemplate,
  WeakItem,
  WordPair,
} from '../types';

export const SLOT_PROMPT_DATA = promptTemplatesRaw as SlotPromptData;
export const BUILTIN_TOPICS: TopicTemplate[] = SLOT_PROMPT_DATA.topics;

export const ARCHETYPE_LABELS: Record<Archetype, string> = {
  choice: '立场二选一',
  explain: '降维翻译',
  story: '经历切片',
  rescue: '危机救场',
  word_pair: '双词串联',
};

const MAX_SEEN_TOPICS = 15;
const WEAK_REVIEW_PROBABILITY = 0.25;
const WEAK_REVIEW_DELAY_MS = 2 * 86_400_000;

function pickOne<T>(list: T[]): T {
  return list[Math.floor(Math.random() * list.length)];
}

function mergeFollowUps(primary: string[], generic: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of [...primary, ...generic]) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    result.push(trimmed);
  }
  return result;
}

function filterCompatibleSlots<T extends { tags: string[] }>(
  slots: T[],
  topicTags: string[],
): T[] {
  const tagSet = new Set(topicTags);
  const direct = slots.filter((s) =>
    s.tags.some((t) => t !== 'general' && tagSet.has(t)),
  );
  if (direct.length > 0) return direct;
  const general = slots.filter((s) => s.tags.includes('general'));
  return general.length > 0 ? general : slots;
}

export function getTemplateStats(): {
  topics: number;
  audiences: number;
  constraints: number;
  wordPairs: number;
} {
  return {
    topics: SLOT_PROMPT_DATA.topics.length,
    audiences: SLOT_PROMPT_DATA.audiences.length,
    constraints: SLOT_PROMPT_DATA.constraints.length,
    wordPairs: SLOT_PROMPT_DATA.wordPairs.length,
  };
}

export function pickClozeFrame(lang: LangCode, exclude?: string): string {
  const frames =
    lang === 'en' ? SLOT_PROMPT_DATA.clozeFrames.en : SLOT_PROMPT_DATA.clozeFrames.zh;
  if (frames.length <= 1) return frames[0] ?? '';
  const candidates = exclude ? frames.filter((f) => f !== exclude) : frames;
  return pickOne(candidates.length > 0 ? candidates : frames);
}

export function getPptTransitions(lang: LangCode): string[] {
  return lang === 'en'
    ? SLOT_PROMPT_DATA.pptTransitions.en
    : SLOT_PROMPT_DATA.pptTransitions.zh;
}

export function recordSeenTopic(seenTopicIds: string[], topicId: string): string[] {
  if (!topicId) return seenTopicIds;
  const filtered = seenTopicIds.filter((id) => id !== topicId);
  filtered.push(topicId);
  if (filtered.length > MAX_SEEN_TOPICS) {
    return filtered.slice(filtered.length - MAX_SEEN_TOPICS);
  }
  return filtered;
}

function buildFromWordPair(
  pairIndex: number,
  pair: WordPair,
  opts: {
    enableSlots: boolean;
    maxConstraintStage: number;
    showCloze: boolean;
    isBoss?: boolean;
    isWeakReview?: boolean;
    excludeConstraintId?: string;
    suggestedLang?: LangCode;
  },
): GeneratedPrompt {
  const topicId = `wp-${pairIndex}`;
  const baseTags = ['general', 'presentation', 'story'];
  let audience: AudienceSlot | undefined;
  let constraint: ConstraintSlot | undefined;

  if (opts.enableSlots) {
    audience = pickOne(filterCompatibleSlots(SLOT_PROMPT_DATA.audiences, baseTags));
    let eligibleConstraints = SLOT_PROMPT_DATA.constraints.filter(
      (c) => c.minStage <= opts.maxConstraintStage,
    );
    if (opts.excludeConstraintId) {
      const others = eligibleConstraints.filter((c) => c.id !== opts.excludeConstraintId);
      if (others.length > 0) eligibleConstraints = others;
    }
    if (eligibleConstraints.length > 0) {
      constraint = pickOne(filterCompatibleSlots(eligibleConstraints, baseTags));
    }
  }

  const comboKey = `${topicId}|${audience?.id ?? 'none'}|${constraint?.id ?? 'none'}`;
  return {
    comboKey,
    topicId,
    category: 'presentation',
    archetype: 'word_pair',
    titleZh: `双词串联：把「${pair.zh}」串联进一段有逻辑的发言`,
    titleEn: `Word Pair: Weave "${pair.en}" into one coherent spoken take`,
    audienceZh: audience?.zh,
    audienceEn: audience?.en,
    constraintId: constraint?.id,
    constraintZh: constraint?.zh,
    constraintEn: constraint?.en,
    forbiddenZh: constraint?.forbiddenZh,
    forbiddenEn: constraint?.forbiddenEn,
    wordPair: pair,
    clozeZh: opts.showCloze ? pickClozeFrame('zh') : undefined,
    clozeEn: opts.showCloze ? pickClozeFrame('en') : undefined,
    followUpsZh: [...SLOT_PROMPT_DATA.genericFollowUps.zh],
    followUpsEn: [...SLOT_PROMPT_DATA.genericFollowUps.en],
    isBoss: opts.isBoss,
    isWeakReview: opts.isWeakReview,
    suggestedLang: opts.suggestedLang,
  };
}

function buildFromTopic(
  topic: TopicTemplate,
  opts: {
    enableSlots: boolean;
    maxConstraintStage: number;
    showCloze: boolean;
    isBoss?: boolean;
    isWeakReview?: boolean;
    excludeConstraintId?: string;
    suggestedLang?: LangCode;
  },
): GeneratedPrompt {
  let audience: AudienceSlot | undefined;
  let constraint: ConstraintSlot | undefined;

  if (opts.enableSlots) {
    audience = pickOne(filterCompatibleSlots(SLOT_PROMPT_DATA.audiences, topic.tags));
    let eligibleConstraints = SLOT_PROMPT_DATA.constraints.filter(
      (c) => c.minStage <= opts.maxConstraintStage,
    );
    if (opts.excludeConstraintId) {
      const others = eligibleConstraints.filter((c) => c.id !== opts.excludeConstraintId);
      if (others.length > 0) eligibleConstraints = others;
    }
    if (eligibleConstraints.length > 0) {
      constraint = pickOne(filterCompatibleSlots(eligibleConstraints, topic.tags));
    }
  }

  const comboKey = `${topic.id}|${audience?.id ?? 'none'}|${constraint?.id ?? 'none'}`;
  return {
    comboKey,
    topicId: topic.id,
    category: topic.category,
    archetype: topic.archetype,
    titleZh: topic.zh,
    titleEn: topic.en,
    audienceZh: audience?.zh,
    audienceEn: audience?.en,
    constraintId: constraint?.id,
    constraintZh: constraint?.zh,
    constraintEn: constraint?.en,
    forbiddenZh: constraint?.forbiddenZh,
    forbiddenEn: constraint?.forbiddenEn,
    clozeZh: opts.showCloze ? pickClozeFrame('zh') : undefined,
    clozeEn: opts.showCloze ? pickClozeFrame('en') : undefined,
    followUpsZh: mergeFollowUps(topic.followUpsZh, SLOT_PROMPT_DATA.genericFollowUps.zh),
    followUpsEn: mergeFollowUps(topic.followUpsEn, SLOT_PROMPT_DATA.genericFollowUps.en),
    isBoss: opts.isBoss,
    isWeakReview: opts.isWeakReview,
    suggestedLang: opts.suggestedLang,
  };
}

export interface GeneratePromptOptions {
  customTopics: TopicTemplate[];
  allowedArchetypes: Archetype[];
  categoryFilter?: PromptCategory | 'all';
  enableSlots: boolean;
  maxConstraintStage: number;
  showCloze: boolean;
  seenTopicIds: string[];
  weakQueue: WeakItem[];
  excludeTopicId?: string;
  isBoss?: boolean;
  forceWeakReview?: boolean;
}

export function generatePrompt(opts: GeneratePromptOptions): {
  prompt: GeneratedPrompt;
  releasedSeenHalf?: string[];
} {
  const allTopics = [...SLOT_PROMPT_DATA.topics, ...opts.customTopics];
  const now = Date.now();

  // Layer 3: Weak-item review queue (disabled on Boss rounds)
  if (!opts.isBoss) {
    const dueItems = opts.weakQueue
      .filter((w) => w.nextDueAt <= now && w.topicId !== opts.excludeTopicId)
      .sort((a, b) => a.nextDueAt - b.nextDueAt);

    const shouldTriggerWeak =
      dueItems.length > 0 &&
      (opts.forceWeakReview || Math.random() < WEAK_REVIEW_PROBABILITY);

    if (shouldTriggerWeak) {
      const target = dueItems[0];
      const suggestedLang: LangCode = target.lastLang === 'zh' ? 'en' : 'zh';
      if (target.topicId.startsWith('wp-')) {
        const idx = Number(target.topicId.slice(3));
        const pair = SLOT_PROMPT_DATA.wordPairs[idx];
        if (pair) {
          return {
            prompt: buildFromWordPair(idx, pair, {
              enableSlots: opts.enableSlots,
              maxConstraintStage: Math.max(2, opts.maxConstraintStage),
              showCloze: opts.showCloze,
              isWeakReview: true,
              excludeConstraintId: target.lastConstraintId,
              suggestedLang,
            }),
          };
        }
      } else {
        const topic = allTopics.find((t) => t.id === target.topicId);
        if (topic) {
          return {
            prompt: buildFromTopic(topic, {
              enableSlots: opts.enableSlots,
              maxConstraintStage: Math.max(2, opts.maxConstraintStage),
              showCloze: opts.showCloze,
              isWeakReview: true,
              excludeConstraintId: target.lastConstraintId,
              suggestedLang,
            }),
          };
        }
      }
    }
  }

  // Filter candidate topics by category and archetype
  let candidateTopics = allTopics;
  if (opts.categoryFilter && opts.categoryFilter !== 'all') {
    if (opts.categoryFilter === 'custom') {
      candidateTopics = opts.customTopics;
    } else {
      candidateTopics = allTopics.filter((t) => t.category === opts.categoryFilter);
    }
  }

  const allowWordPair =
    opts.allowedArchetypes.includes('word_pair') &&
    (!opts.categoryFilter || opts.categoryFilter === 'all' || opts.categoryFilter === 'presentation');

  const topicArchetypes: Archetype[] = opts.allowedArchetypes.filter((a) => a !== 'word_pair');
  const filteredByArchetype =
    topicArchetypes.length > 0
      ? candidateTopics.filter((t) => topicArchetypes.includes(t.archetype))
      : [];

  // Weighted chance to draw word_pair when eligible
  const onlyWordPair =
    opts.allowedArchetypes.length === 1 && opts.allowedArchetypes[0] === 'word_pair';
  const pickWordPair =
    allowWordPair && (onlyWordPair || filteredByArchetype.length === 0 || Math.random() < 0.22);

  if (pickWordPair && SLOT_PROMPT_DATA.wordPairs.length > 0) {
    const seenSet = new Set(opts.seenTopicIds);
    let pairIndices = SLOT_PROMPT_DATA.wordPairs.map((_, i) => i);
    let fresh = pairIndices.filter(
      (i) => !seenSet.has(`wp-${i}`) && `wp-${i}` !== opts.excludeTopicId,
    );
    let releasedSeenHalf: string[] | undefined;
    if (fresh.length === 0) {
      releasedSeenHalf = opts.seenTopicIds.slice(Math.floor(opts.seenTopicIds.length / 2));
      const reduced = new Set(releasedSeenHalf);
      fresh = pairIndices.filter(
        (i) => !reduced.has(`wp-${i}`) && `wp-${i}` !== opts.excludeTopicId,
      );
      if (fresh.length === 0) fresh = pairIndices;
    }
    const chosenIdx = pickOne(fresh);
    return {
      prompt: buildFromWordPair(chosenIdx, SLOT_PROMPT_DATA.wordPairs[chosenIdx], {
        enableSlots: opts.enableSlots,
        maxConstraintStage: opts.maxConstraintStage,
        showCloze: opts.showCloze,
        isBoss: opts.isBoss,
      }),
      releasedSeenHalf,
    };
  }

  // Standard topic draw with deck-bag anti-repeat
  let pool =
    filteredByArchetype.length > 0
      ? filteredByArchetype
      : candidateTopics.length > 0
        ? candidateTopics
        : SLOT_PROMPT_DATA.topics;

  const seenSet = new Set(opts.seenTopicIds);
  let fresh = pool.filter((t) => !seenSet.has(t.id) && t.id !== opts.excludeTopicId);
  let releasedSeenHalf: string[] | undefined;

  if (fresh.length === 0) {
    // Release oldest half of seenTopicIds and draw again
    releasedSeenHalf = opts.seenTopicIds.slice(Math.floor(opts.seenTopicIds.length / 2));
    const reduced = new Set(releasedSeenHalf);
    fresh = pool.filter((t) => !reduced.has(t.id) && t.id !== opts.excludeTopicId);
    if (fresh.length === 0) {
      fresh = pool.filter((t) => t.id !== opts.excludeTopicId);
      if (fresh.length === 0) fresh = pool;
    }
  }

  const chosen = pickOne(fresh);
  return {
    prompt: buildFromTopic(chosen, {
      enableSlots: opts.enableSlots,
      maxConstraintStage: opts.maxConstraintStage,
      showCloze: opts.showCloze,
      isBoss: opts.isBoss,
    }),
    releasedSeenHalf,
  };
}

export function updateWeakQueueAfterSession(
  weakQueue: WeakItem[],
  params: {
    comboKey: string;
    topicId: string;
    lastConstraintId?: string;
    attempts: AttemptRecord[];
    isWeakReview?: boolean;
  },
): WeakItem[] {
  const try1 = params.attempts.find((a) => a.phase === 'try1');
  const bridgeEn = params.attempts.find((a) => a.phase === 'bridge_en');
  const try2 = params.attempts.find((a) => a.phase === 'try2');
  const core = try2 ?? bridgeEn ?? try1;
  if (!core) return weakQueue;

  const m = core.metrics;
  const resolved =
    m.longPauseCount <= 1 && m.ttftSec <= 2.5 && m.fillerPerMin <= 3.5;

  if (params.isWeakReview && resolved) {
    return weakQueue.filter((item) => item.topicId !== params.topicId);
  }

  let reason: WeakItem['reason'] | null = null;
  if (m.longPauseCount >= 2) {
    reason = 'pause';
  } else if (
    m.fillerPerMin > 4 ||
    (try1 && try2 && try2.metrics.fillerPerMin >= try1.metrics.fillerPerMin && try2.metrics.fillerPerMin > 3)
  ) {
    reason = 'filler';
  } else if (m.ttftSec > 3.0) {
    reason = 'ttft';
  }

  if (!reason) return weakQueue;

  const existing = weakQueue.find((w) => w.topicId === params.topicId);
  const updated: WeakItem = {
    comboKey: params.comboKey,
    topicId: params.topicId,
    lastLang: core.lang,
    lastConstraintId: params.lastConstraintId,
    nextDueAt: Date.now() + WEAK_REVIEW_DELAY_MS,
    reason,
    failCount: (existing?.failCount ?? 0) + 1,
  };

  return [updated, ...weakQueue.filter((w) => w.topicId !== params.topicId)];
}

export function getTopicTitleById(topicId: string, customTopics: TopicTemplate[]): string {
  if (topicId.startsWith('wp-')) {
    const idx = Number(topicId.slice(3));
    const pair = SLOT_PROMPT_DATA.wordPairs[idx];
    return pair ? `双词串联：${pair.zh}` : topicId;
  }
  const found =
    SLOT_PROMPT_DATA.topics.find((t) => t.id === topicId) ??
    customTopics.find((t) => t.id === topicId);
  return found ? found.zh : topicId;
}

/**
 * 一行一题批量速灌解析（最多 100 行，忽略空行，同时填充 zh/en 并挂载 genericFollowUps）
 */
export function parseBatchCustomTopics(
  rawText: string,
  archetype: Archetype = 'story',
): TopicTemplate[] {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 100);

  const now = Date.now();
  return lines.map((line, idx) => ({
    id: `custom-batch-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    category: 'custom',
    tags: ['general', 'custom'],
    archetype,
    zh: line,
    en: line,
    followUpsZh: [...SLOT_PROMPT_DATA.genericFollowUps.zh],
    followUpsEn: [...SLOT_PROMPT_DATA.genericFollowUps.en],
    isCustom: true,
  }));
}
