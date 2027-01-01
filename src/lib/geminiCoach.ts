import { GoogleGenAI } from '@google/genai';
import { computeFillerPerMin } from './audioEngine';
import type { AiFeedback, LangCode } from '../types';

export const GEMINI_COACH_ENABLED = true;

export const GEMINI_MODEL_PRESETS = [
  { id: 'gemini-3.5-flash-lite', label: 'gemini-3.5-flash-lite（默认快省）' },
  { id: 'gemini-helium', label: 'gemini-helium（更强推理）' },
] as const;

export interface GeminiCoachRequest {
  apiKey: string;
  model: string;
  lang: LangCode;
  promptTitle: string;
  audioBlob: Blob;
  durationSec?: number;
}

export function buildCoachPrompt(promptTitle: string, lang: LangCode): string {
  const langLabel = lang === 'en' ? '英文' : '中文';
  return [
    `请扮演一位严格、直白的口语与演讲教练。我将提供一段【${langLabel}】口语回答（可能是音频，也可能是我自己打下来的原话），原题是：「${promptTitle}」。`,
    '请只输出 4 项实用诊断，不要客套鼓励：',
    '1. 统计明显的水词/口头禅（中文如 呃/啊/就是/然后/那个/对吧；英文如 uh/um/like/actually/basically/very/good/I think），列出次数与原话片段。',
    '2. 检查 PREP 结构：观点 / 原因 / 例子 / 总结 分别是否到位（到位标✓，缺漏或含糊标✗并一句话说明）。',
    '3. 挑出 2 句最啰嗦或最中式/生硬的表达，分别改写成 1 句自然、干脆的日常口语（禁止改成书面作文长句）。',
    '4. 针对我逻辑里最薄弱的一个漏洞，丢出 1 个 25 字（英文 20 词）以内的刁钻追问。',
  ].join('\n');
}

export function normalizeAudioMimeType(rawMime: string): string {
  const base = (rawMime || '').split(';')[0].trim().toLowerCase();
  if (!base) return 'audio/webm';
  if (base === 'audio/mp4' || base === 'audio/x-m4a' || base === 'audio/aac-adts') {
    return 'audio/m4a';
  }
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'video/mp4') return 'audio/m4a';
  const supported = new Set([
    'audio/wav',
    'audio/mp3',
    'audio/aiff',
    'audio/aac',
    'audio/ogg',
    'audio/flac',
    'audio/mpeg',
    'audio/m4a',
    'audio/l16',
    'audio/opus',
    'audio/alaw',
    'audio/mulaw',
    'audio/webm',
  ]);
  return supported.has(base) ? base : 'audio/webm';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('音频编码失败'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(new Error('读取本地录音文件失败'));
    reader.readAsDataURL(blob);
  });
}

const AI_FEEDBACK_SCHEMA = {
  type: 'object',
  properties: {
    fillers: {
      type: 'array',
      description: '明显的水词/口头禅统计列表；若确实没有则返回空数组 []',
      items: {
        type: 'object',
        properties: {
          word: { type: 'string', description: '水词或口头禅本身' },
          count: { type: 'integer', description: '该水词在整段音频中实际出现的总次数' },
          quote: { type: 'string', description: '包含该水词的简短原话片段' },
          timestampsSec: {
            type: 'array',
            items: { type: 'number' },
            description: '每次出现的大致秒数位置（听不清精确时间可留空数组）',
          },
        },
        required: ['word', 'count', 'quote'],
      },
    },
    prepCheck: {
      type: 'object',
      properties: {
        point: { type: 'boolean', description: '观点是否到位' },
        pointNote: { type: 'string', description: '观点评价（一句话，直白指出问题或到位原因）' },
        reason: { type: 'boolean', description: '原因是否到位' },
        reasonNote: { type: 'string', description: '原因评价（一句话）' },
        example: { type: 'boolean', description: '例子是否到位' },
        exampleNote: { type: 'string', description: '例子评价（一句话）' },
        summary: { type: 'boolean', description: '总结是否到位' },
        summaryNote: { type: 'string', description: '总结评价（一句话）' },
      },
      required: ['point', 'pointNote', 'reason', 'reasonNote', 'example', 'exampleNote', 'summary', 'summaryNote'],
    },
    upgrades: {
      type: 'array',
      maxItems: 2,
      description: '挑出 2 句最啰嗦或最中式/生硬的表达并改写成自然干脆的日常口语',
      items: {
        type: 'object',
        properties: {
          original: { type: 'string', description: '原话片段' },
          naturalRewrite: { type: 'string', description: '1 句自然干脆的日常口语改写' },
          tip: { type: 'string', description: '一句话说明改了什么' },
        },
        required: ['original', 'naturalRewrite', 'tip'],
      },
    },
    shockFollowUp: {
      type: 'string',
      description: '针对逻辑最薄弱漏洞的 1 个刁钻追问（中文 ≤25 字 / 英文 ≤20 词）',
    },
  },
  required: ['fillers', 'prepCheck', 'upgrades', 'shockFollowUp'],
};

function sanitizeFeedback(raw: unknown): AiFeedback {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const fillersRaw = Array.isArray(obj.fillers) ? obj.fillers : [];
  const fillers = fillersRaw
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const f = item as Record<string, unknown>;
      const word = typeof f.word === 'string' ? f.word.trim() : '';
      const count =
        typeof f.count === 'number' && Number.isFinite(f.count)
          ? Math.max(0, Math.round(f.count))
          : 0;
      if (!word || count <= 0) return null;
      const quote = typeof f.quote === 'string' ? f.quote.trim() : '';
      const timestampsSec = Array.isArray(f.timestampsSec)
        ? f.timestampsSec
            .filter((n): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0)
            .map((n) => Number(n.toFixed(1)))
        : undefined;
      return { word, count, quote, timestampsSec };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const p =
    obj.prepCheck && typeof obj.prepCheck === 'object'
      ? (obj.prepCheck as Record<string, unknown>)
      : {};
  const prepCheck: AiFeedback['prepCheck'] = {
    point: Boolean(p.point),
    reason: Boolean(p.reason),
    example: Boolean(p.example),
    summary: Boolean(p.summary),
    pointNote: typeof p.pointNote === 'string' ? p.pointNote.trim() : undefined,
    reasonNote: typeof p.reasonNote === 'string' ? p.reasonNote.trim() : undefined,
    exampleNote: typeof p.exampleNote === 'string' ? p.exampleNote.trim() : undefined,
    summaryNote: typeof p.summaryNote === 'string' ? p.summaryNote.trim() : undefined,
  };

  const upgradesRaw = Array.isArray(obj.upgrades) ? obj.upgrades : [];
  const upgrades = upgradesRaw
    .slice(0, 2)
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const u = item as Record<string, unknown>;
      const original = typeof u.original === 'string' ? u.original.trim() : '';
      const naturalRewrite = typeof u.naturalRewrite === 'string' ? u.naturalRewrite.trim() : '';
      const tip = typeof u.tip === 'string' ? u.tip.trim() : '';
      if (!original && !naturalRewrite) return null;
      return { original, naturalRewrite, tip };
    })
    .filter((v): v is NonNullable<typeof v> => v !== null);

  const shockFollowUp = typeof obj.shockFollowUp === 'string' ? obj.shockFollowUp.trim() : '';

  return { fillers, prepCheck, upgrades, shockFollowUp };
}

function classifyGeminiError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  if (
    lower.includes('401') ||
    lower.includes('403') ||
    lower.includes('api key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission')
  ) {
    return 'Gemini API Key 无效或无权限（401/403），请检查 Key 是否正确。';
  }
  if (
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('resource_exhausted')
  ) {
    return 'Gemini API 配额或频率已超限（429），请稍后再试或切换更轻量模型。';
  }
  if (lower.includes('404') || lower.includes('not found') || lower.includes('model')) {
    return '指定的模型不存在或当前 Key 不支持该模型（404），建议改用 gemini-3.5-flash-lite 或 gemini-helium。';
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('abort')) {
    return '网络连接 Gemini API 失败，请检查网络或代理设置后重试。';
  }
  return msg ? `AI 诊断失败：${msg}` : 'AI 诊断失败，请稍后重试。';
}

export function extractFillerStatsFromFeedback(
  feedback: AiFeedback,
  durationSec: number,
): { fillerCount: number; fillerTimestamps: number[]; fillerPerMin: number } {
  const fillerCount = feedback.fillers.reduce((sum, item) => sum + Math.max(0, item.count || 0), 0);
  const safeDuration = Math.max(0.1, Number.isFinite(durationSec) ? durationSec : 0.1);
  const timestamps: number[] = [];
  for (const item of feedback.fillers) {
    if (!Array.isArray(item.timestampsSec)) continue;
    for (const ts of item.timestampsSec) {
      if (Number.isFinite(ts) && ts >= 0 && ts <= safeDuration) {
        timestamps.push(Number(ts.toFixed(1)));
      }
    }
  }
  timestamps.sort((a, b) => a - b);
  return {
    fillerCount,
    fillerTimestamps: timestamps,
    fillerPerMin: computeFillerPerMin(fillerCount, safeDuration),
  };
}

export async function analyzeWithGeminiCoach(
  request: GeminiCoachRequest,
): Promise<AiFeedback> {
  const apiKey = request.apiKey.trim();
  if (!apiKey) {
    throw new Error('请先填写 Gemini API Key。');
  }
  if (!request.audioBlob || request.audioBlob.size === 0) {
    throw new Error('当前音频为空，无法进行 AI 诊断。');
  }

  const model = request.model.trim() || 'gemini-3.5-flash-lite';
  const mimeType = normalizeAudioMimeType(request.audioBlob.type);
  const base64Audio = await blobToBase64(request.audioBlob);

  const durationHint =
    typeof request.durationSec === 'number' && Number.isFinite(request.durationSec)
      ? `\n\n（附加信息：本段录音时长约 ${request.durationSec.toFixed(1)} 秒。请务必认真逐句听取音频，统计真实出现的水词/口头禅次数及大致秒数 timestampsSec；只返回严格符合 JSON Schema 的 JSON，不要客套或 Markdown 代码块。）`
      : '\n\n（请务必认真逐句听取音频，统计真实出现的水词/口头禅次数及大致秒数 timestampsSec；只返回严格符合 JSON Schema 的 JSON，不要客套或 Markdown 代码块。）';

  const promptText = `${buildCoachPrompt(request.promptTitle, request.lang)}${durationHint}`;

  try {
    const ai = new GoogleGenAI({ apiKey });
    const interaction = await ai.interactions.create({
      model,
      input: [
        { type: 'text', text: promptText },
        {
          type: 'audio',
          data: base64Audio,
          mime_type: mimeType,
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AI_FEEDBACK_SCHEMA,
      },
      store: false,
    });

    const text = (interaction.output_text || '').trim();
    if (!text) {
      throw new Error('模型未返回有效诊断内容，请重试。');
    }

    const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleaned) as unknown;
    return sanitizeFeedback(parsed);
  } catch (err) {
    throw new Error(classifyGeminiError(err));
  }
}
