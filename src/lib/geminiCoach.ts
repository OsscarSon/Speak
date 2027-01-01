import type { AiFeedback, LangCode } from '../types';

/**
 * V2 预留模块：Gemini 音频复盘教练
 *
 * V1 严格保持离线纯前端，不在任何界面中调用本模块。
 * V2 启用条件：
 * 1. 用户在 SettingsView 的 V2 预留区填写本地 geminiApiKey。
 * 2. 用户明确勾选 privacyAccepted（知晓免费层 API Key 提交的音频可能按条款被用于改进产品）。
 * 3. 调用方传入音频 Blob、语种、题目与模型名（默认 'gemini-3.5-flash-lite'），
 *    返回结构化 AiFeedback：
 *    - fillers: 水词出现次数与原句引用
 *    - prepCheck: Point / Reason / Example / Summary 完整性检查
 *    - upgrades: 更自然的表达改写与建议
 *    - shockFollowUp: 针对本次回答漏洞的新追问
 */

export const GEMINI_COACH_ENABLED = false;

export interface GeminiCoachRequest {
  apiKey: string;
  model: string;
  lang: LangCode;
  promptTitle: string;
  audioBlob: Blob;
}

export async function analyzeWithGeminiCoach(
  _request: GeminiCoachRequest,
): Promise<AiFeedback | null> {
  return null;
}
