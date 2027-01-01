import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  HardDrive,
  Mic,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { calibrateNoiseFloor, requestMediaStream } from '../lib/audioEngine';
import { getAudioStorageStats } from '../lib/db';
import { GEMINI_MODEL_PRESETS } from '../lib/geminiCoach';
import {
  ARCHETYPE_LABELS,
  BUILTIN_TOPICS,
  getTemplateStats,
  parseBatchCustomTopics,
} from '../lib/promptGenerator';
import { useDrillStore } from '../store/useDrillStore';
import type { Archetype, TopicTemplate } from '../types';

const VALID_ARCHETYPES: Archetype[] = ['choice', 'explain', 'story', 'rescue', 'word_pair'];

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/**
 * 兼容新 TopicTemplate 结构与旧版 PromptItem（titleZh/titleEn）导入校验
 */
function validateImportedTopics(
  raw: unknown,
): { ok: true; items: TopicTemplate[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'JSON 根节点必须是数组 [...]' };
  }
  if (raw.length === 0) {
    return { ok: false, error: '导入数组不能为空' };
  }
  const items: TopicTemplate[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `第 ${i + 1} 项不是有效的 JSON 对象` };
    }
    const obj = entry as Record<string, unknown>;
    const zhVal = typeof obj.zh === 'string' ? obj.zh.trim() : typeof obj.titleZh === 'string' ? obj.titleZh.trim() : '';
    const enVal = typeof obj.en === 'string' ? obj.en.trim() : typeof obj.titleEn === 'string' ? obj.titleEn.trim() : zhVal;

    if (!zhVal) {
      return { ok: false, error: `第 ${i + 1} 项缺少非空字段 zh（或旧版 titleZh）` };
    }
    const followUpsZh = Array.isArray(obj.followUpsZh)
      ? obj.followUpsZh.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean)
      : [];
    const followUpsEn = Array.isArray(obj.followUpsEn)
      ? obj.followUpsEn.filter((s): s is string => typeof s === 'string').map((s) => s.trim()).filter(Boolean)
      : [];
    const archetype: Archetype =
      typeof obj.archetype === 'string' && VALID_ARCHETYPES.includes(obj.archetype as Archetype)
        ? (obj.archetype as Archetype)
        : 'story';
    const tags = Array.isArray(obj.tags)
      ? obj.tags.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : ['general', 'custom'];

    items.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '',
      category: 'custom',
      tags,
      archetype,
      zh: zhVal,
      en: enVal,
      followUpsZh,
      followUpsEn,
      isCustom: true,
    });
  }
  return { ok: true, items };
}

export const SettingsView: React.FC = () => {
  const {
    settings,
    sessions,
    customTopics,
    migratedLegacyPromptCount,
    curriculumState,
    updateSettings,
    setCalibrated,
    clearAllAudio,
    runAudioCleanup,
    resetCurriculumProgress,
    addCustomTopic,
    updateCustomTopic,
    deleteCustomTopic,
    importCustomTopics,
    batchAddCustomTopics,
  } = useDrillStore();

  const templateStats = getTemplateStats();

  // Audio stats
  const [storageStats, setStorageStats] = useState({ count: 0, totalMB: 0 });
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  // Mic calibration
  const [calibrating, setCalibrating] = useState(false);
  const [calibNotice, setCalibNotice] = useState<string | null>(null);

  // TopicTemplate editor
  const [showBuiltin, setShowBuiltin] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [zh, setZh] = useState('');
  const [en, setEn] = useState('');
  const [archetype, setArchetype] = useState<Archetype>('story');
  const [followUpsZhText, setFollowUpsZhText] = useState('');
  const [followUpsEnText, setFollowUpsEnText] = useState('');
  const [promptMsg, setPromptMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Batch 1-line-per-topic import
  const [batchText, setBatchText] = useState('');
  const [batchArchetype, setBatchArchetype] = useState<Archetype>('story');
  const [batchMsg, setBatchMsg] = useState<string | null>(null);

  // AI Coach settings (expanded by default)
  const [aiOpen, setAiOpen] = useState(true);

  const refreshStats = async () => {
    const stats = await getAudioStorageStats();
    setStorageStats({ count: stats.count, totalMB: stats.totalMB });
  };

  useEffect(() => {
    void refreshStats();
  }, []);

  const threshold = settings.noiseFloor * settings.sensitivityMultiplier;

  const handleCalibrate = async () => {
    setCalibNotice(null);
    setCalibrating(true);
    let streamToClose: MediaStream | null = null;
    let ctxToClose: AudioContext | null = null;
    try {
      const res = await requestMediaStream(false);
      if (!res.ok) {
        setCalibNotice(res.message);
        return;
      }
      streamToClose = res.stream;
      ctxToClose = res.audioContext;
      const floor = await calibrateNoiseFloor(res.stream, res.audioContext, 1500);
      updateSettings({ noiseFloor: floor });
      setCalibrated(true);
      setCalibNotice(`校准完成：底噪 RMS = ${floor.toFixed(4)}`);
    } catch {
      setCalibNotice('底噪采样失败，请重试。');
    } finally {
      streamToClose?.getTracks().forEach((t) => t.stop());
      if (ctxToClose) void ctxToClose.close().catch(() => {});
      setCalibrating(false);
    }
  };

  const handleClearAudio = async () => {
    if (!window.confirm('清空全部本地录音文件？训练指标与历史记录会永久保留。')) return;
    await clearAllAudio();
    await refreshStats();
    setStorageNotice('已清空全部音频，指标已保留。');
  };

  const handleRunCleanup = async () => {
    const deleted = await runAudioCleanup();
    await refreshStats();
    setStorageNotice(
      deleted.length > 0
        ? `已按策略清理 ${deleted.length} 条过期/超额音频。`
        : '当前音频未超出保留策略。',
    );
  };

  const handleResetCurriculum = () => {
    if (!window.confirm('确定重置 Stage 0–5 闯关进度与弱项回炉队列吗？')) return;
    if (!window.confirm('再次确认：只会重置闯关进度，不会删除任何历史记录或本地音频。')) return;
    resetCurriculumProgress();
    setStorageNotice('已重置闯关进度（历史记录与音频完整保留）。');
  };

  const handleExportMetrics = () => {
    downloadJsonFile(`speak-metrics-${new Date().toISOString().slice(0, 10)}.json`, {
      exportedAt: new Date().toISOString(),
      sessionCount: sessions.length,
      sessions,
    });
  };

  const resetPromptForm = () => {
    setEditingId(null);
    setZh('');
    setEn('');
    setArchetype('story');
    setFollowUpsZhText('');
    setFollowUpsEnText('');
  };

  const handleSavePrompt = () => {
    setPromptMsg(null);
    if (!zh.trim()) {
      setPromptMsg({ kind: 'err', text: '请填写中文题目（zh）。' });
      return;
    }
    const followUpsZh = followUpsZhText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    const followUpsEn = followUpsEnText
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);

    if (editingId) {
      updateCustomTopic(editingId, {
        zh,
        en: en.trim() || zh.trim(),
        archetype,
        followUpsZh,
        followUpsEn,
      });
      setPromptMsg({ kind: 'ok', text: '已更新自定义题。' });
    } else {
      addCustomTopic({
        zh,
        en: en.trim() || zh.trim(),
        archetype,
        followUpsZh,
        followUpsEn,
      });
      setPromptMsg({ kind: 'ok', text: '已新增自定义题（未填追问将自动挂载通用追问）。' });
    }
    resetPromptForm();
  };

  const handleStartEdit = (item: TopicTemplate) => {
    setEditingId(item.id);
    setZh(item.zh);
    setEn(item.en);
    setArchetype(item.archetype);
    setFollowUpsZhText(item.followUpsZh.join('\n'));
    setFollowUpsEnText(item.followUpsEn.join('\n'));
    setPromptMsg(null);
  };

  const handleImportFile = async (ev: React.ChangeEvent<HTMLInputElement>) => {
    setPromptMsg(null);
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const result = validateImportedTopics(parsed);
      if (!result.ok) {
        setPromptMsg({ kind: 'err', text: `导入校验失败：${result.error}` });
        return;
      }
      const count = importCustomTopics(result.items);
      setPromptMsg({ kind: 'ok', text: `成功导入 ${count} 道自定义题（兼容旧版格式）。` });
    } catch {
      setPromptMsg({ kind: 'err', text: '文件不是合法的 JSON 格式。' });
    }
  };

  const handleBatchImport = () => {
    setBatchMsg(null);
    const parsed = parseBatchCustomTopics(batchText, batchArchetype);
    if (parsed.length === 0) {
      setBatchMsg('请先粘贴至少一行有效题目。');
      return;
    }
    const added = batchAddCustomTopics(parsed);
    setBatchText('');
    setBatchMsg(`已速灌新增 ${added} 道自定义题（已自动挂载通用追问）。`);
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-28 pt-6">
      <header>
        <h1 className="text-xl font-bold tracking-tight text-text-main">题库与设置</h1>
      </header>

      {/* Mic Noise Floor Calibration */}
      <section className="studio-card space-y-4 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-main">
            <Mic className="h-4 w-4 text-accent" />
            <span>麦克风底噪校准</span>
          </div>
          <button
            type="button"
            disabled={calibrating}
            onClick={() => void handleCalibrate()}
            className="studio-btn-primary rounded-lg px-3 py-1.5 text-xs font-medium text-white disabled:opacity-60"
          >
            {calibrating ? '请保持安静 1.5s…' : '1.5s 采样校准'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-xl border border-white/[0.05] bg-[#090B0F]/80 p-3 text-center">
          <div>
            <div className="text-[11px] text-text-muted">底噪 RMS</div>
            <div className="tabular-nums mt-0.5 text-sm font-semibold text-text-main">
              {settings.noiseFloor.toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-text-muted">灵敏度倍率</div>
            <div className="tabular-nums mt-0.5 text-sm font-semibold text-text-main">
              {settings.sensitivityMultiplier.toFixed(1)}×
            </div>
          </div>
          <div>
            <div className="text-[11px] text-text-muted">静音阈值</div>
            <div className="tabular-nums mt-0.5 text-sm font-semibold text-accent">
              {threshold.toFixed(4)}
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-text-muted">
            <span>灵敏度倍率（越高越严格，越容易判为静音）</span>
            <span className="tabular-nums text-text-main">
              {settings.sensitivityMultiplier.toFixed(1)}
            </span>
          </div>
          <input
            type="range"
            min={1.5}
            max={4.0}
            step={0.1}
            value={settings.sensitivityMultiplier}
            onChange={(ev) =>
              updateSettings({ sensitivityMultiplier: Number(ev.target.value) })
            }
            className="w-full accent-[#3B82F6]"
          />
          <div className="flex justify-between text-[10px] text-text-muted">
            <span>1.5（宽松）</span>
            <span>2.5（默认）</span>
            <span>4.0（严格）</span>
          </div>
        </div>

        {calibNotice && <div className="text-xs text-text-muted">{calibNotice}</div>}
      </section>

      {/* Audio Storage Cleanup & Progress Reset */}
      <section className="studio-card space-y-4 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-main">
            <HardDrive className="h-4 w-4 text-accent" />
            <span>音频存储与闯关进度</span>
          </div>
          <span className="tabular-nums text-xs text-text-muted">
            {storageStats.totalMB.toFixed(2)} MB · {storageStats.count} 段
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-xs text-text-muted">
            <span>保留天数</span>
            <input
              type="number"
              min={1}
              max={365}
              value={settings.maxAudioDays}
              onChange={(ev) =>
                updateSettings({ maxAudioDays: Math.max(1, Number(ev.target.value) || 7) })
              }
              className="tabular-nums h-9 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main outline-none focus:border-accent"
            />
          </label>
          <label className="space-y-1 text-xs text-text-muted">
            <span>容量上限（MB）</span>
            <input
              type="number"
              min={10}
              max={2000}
              value={settings.maxAudioMB}
              onChange={(ev) =>
                updateSettings({ maxAudioMB: Math.max(10, Number(ev.target.value) || 150) })
              }
              className="tabular-nums h-9 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-sm text-text-main outline-none focus:border-accent"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleRunCleanup()}
            className="rounded-lg border border-border-sub bg-bg-main px-3 py-1.5 text-xs text-text-main transition hover:border-accent"
          >
            立即按策略清理
          </button>
          <button
            type="button"
            onClick={() => void handleClearAudio()}
            className="rounded-lg border border-warn-red/40 bg-warn-red/10 px-3 py-1.5 text-xs text-warn-red transition hover:bg-warn-red/20"
          >
            一键清空全部音频（保留指标）
          </button>
          <button
            type="button"
            onClick={handleExportMetrics}
            className="inline-flex items-center gap-1.5 rounded-lg border border-border-sub bg-bg-main px-3 py-1.5 text-xs text-text-main transition hover:border-accent"
          >
            <Download className="h-3.5 w-3.5" />
            <span>导出全部指标 JSON</span>
          </button>
          <button
            type="button"
            onClick={handleResetCurriculum}
            className="inline-flex items-center gap-1.5 rounded-lg border border-warn-amber/40 bg-warn-amber/10 px-3 py-1.5 text-xs text-warn-amber transition hover:bg-warn-amber/20"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>重置闯关进度（当前 Stage {curriculumState.unlockedStage}）</span>
          </button>
        </div>

        {storageNotice && <div className="text-xs text-text-muted">{storageNotice}</div>}
      </section>

      {/* Template Pool Stats & Custom Prompt Management */}
      <section className="studio-card space-y-4 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-text-main">
            动态题库池（自定义 {customTopics.length}）
          </div>
          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(ev) => void handleImportFile(ev)}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2.5 py-1.5 text-xs text-text-main transition hover:border-accent"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>导入 JSON</span>
            </button>
            <button
              type="button"
              onClick={() => downloadJsonFile('speak-custom-topics.json', customTopics)}
              disabled={customTopics.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2.5 py-1.5 text-xs text-text-main transition hover:border-accent disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出自定义题</span>
            </button>
          </div>
        </div>

        {/* Builtin template stats */}
        <div className="grid grid-cols-4 gap-2 rounded-lg border border-border-sub bg-bg-main p-2.5 text-center">
          <div>
            <div className="text-[10px] text-text-muted">话题</div>
            <div className="tabular-nums text-sm font-semibold text-text-main">
              {templateStats.topics}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-muted">听众</div>
            <div className="tabular-nums text-sm font-semibold text-text-main">
              {templateStats.audiences}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-muted">硬约束</div>
            <div className="tabular-nums text-sm font-semibold text-text-main">
              {templateStats.constraints}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-text-muted">双词</div>
            <div className="tabular-nums text-sm font-semibold text-text-main">
              {templateStats.wordPairs}
            </div>
          </div>
        </div>

        {migratedLegacyPromptCount > 0 && (
          <div className="rounded-lg border border-accent/30 bg-accent/10 px-3 py-2 text-xs text-accent">
            已自动迁移 {migratedLegacyPromptCount} 道旧版自定义题为 TopicTemplate 结构。
          </div>
        )}

        {/* Batch 1-line-per-topic quick import */}
        <div className="space-y-2.5 rounded-lg border border-border-sub bg-bg-main p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-text-main">
              现实素材一行一题速灌（最多 100 行）
            </span>
            <select
              value={batchArchetype}
              onChange={(ev) => setBatchArchetype(ev.target.value as Archetype)}
              className="h-7 rounded border border-border-sub bg-bg-card px-2 text-[11px] text-text-main outline-none focus:border-accent"
            >
              {VALID_ARCHETYPES.filter((a) => a !== 'word_pair').map((a) => (
                <option key={a} value={a}>
                  默认题型：{ARCHETYPE_LABELS[a]}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={4}
            value={batchText}
            onChange={(ev) => setBatchText(ev.target.value)}
            placeholder={'粘贴考题 / PPT 标题 / 答辩要点，一行一题：\n例如：解释我们模型在低光照下的误差来源\n例如：为什么不直接用现成开源方案？'}
            className="w-full rounded-lg border border-border-sub bg-bg-card px-3 py-2 text-xs leading-relaxed text-text-main outline-none focus:border-accent"
          />
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={handleBatchImport}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>一键解析导入</span>
            </button>
            {batchMsg && <span className="text-xs text-good">{batchMsg}</span>}
          </div>
        </div>

        {/* Add / Edit custom TopicTemplate form */}
        <div className="space-y-2.5 rounded-lg border border-border-sub bg-bg-main p-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-text-muted">
              {editingId ? '编辑自定义题' : '单条新增自定义题'}
            </span>
            <select
              value={archetype}
              onChange={(ev) => setArchetype(ev.target.value as Archetype)}
              className="h-7 rounded border border-border-sub bg-bg-card px-2 text-[11px] text-text-main outline-none focus:border-accent"
            >
              {VALID_ARCHETYPES.filter((a) => a !== 'word_pair').map((a) => (
                <option key={a} value={a}>
                  {ARCHETYPE_LABELS[a]}
                </option>
              ))}
            </select>
          </div>
          <input
            type="text"
            placeholder="中文题目（必填）"
            value={zh}
            onChange={(ev) => setZh(ev.target.value)}
            className="h-9 w-full rounded-lg border border-border-sub bg-bg-card px-3 text-xs text-text-main outline-none focus:border-accent"
          />
          <input
            type="text"
            placeholder="英文题目（选填，留空则同中文）"
            value={en}
            onChange={(ev) => setEn(ev.target.value)}
            className="h-9 w-full rounded-lg border border-border-sub bg-bg-card px-3 text-xs text-text-main outline-none focus:border-accent"
          />
          <textarea
            rows={2}
            placeholder="中文追问（每行一条，选填，留空自动挂通用追问）"
            value={followUpsZhText}
            onChange={(ev) => setFollowUpsZhText(ev.target.value)}
            className="w-full rounded-lg border border-border-sub bg-bg-card px-3 py-2 text-xs text-text-main outline-none focus:border-accent"
          />
          <textarea
            rows={2}
            placeholder="英文追问（每行一条，选填，留空自动挂通用追问）"
            value={followUpsEnText}
            onChange={(ev) => setFollowUpsEnText(ev.target.value)}
            className="w-full rounded-lg border border-border-sub bg-bg-card px-3 py-2 text-xs text-text-main outline-none focus:border-accent"
          />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleSavePrompt}
              className="inline-flex items-center gap-1 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{editingId ? '保存修改' : '添加题目'}</span>
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetPromptForm}
                className="rounded-lg border border-border-sub px-3 py-1.5 text-xs text-text-muted hover:text-text-main"
              >
                取消编辑
              </button>
            )}
          </div>
          {promptMsg && (
            <div className={`text-xs ${promptMsg.kind === 'ok' ? 'text-good' : 'text-warn-red'}`}>
              {promptMsg.text}
            </div>
          )}
        </div>

        {/* Custom topics list */}
        {customTopics.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-text-muted">自定义题列表</div>
            <div className="max-h-72 divide-y divide-border-sub overflow-y-auto rounded-lg border border-border-sub bg-bg-main">
              {customTopics.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded border border-border-sub bg-bg-card px-1 py-0.5 text-[9px] text-text-muted">
                        {ARCHETYPE_LABELS[item.archetype]}
                      </span>
                      <span className="truncate text-xs font-medium text-text-main">{item.zh}</span>
                    </div>
                    {item.en !== item.zh && (
                      <div className="mt-0.5 text-[11px] text-text-muted">{item.en}</div>
                    )}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <button
                      type="button"
                      onClick={() => handleStartEdit(item)}
                      className="rounded p-1 text-text-muted hover:bg-bg-card hover:text-text-main"
                      title="编辑"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteCustomTopic(item.id)}
                      className="rounded p-1 text-text-muted hover:bg-warn-red/15 hover:text-warn-red"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Builtin topics accordion */}
        <div>
          <button
            type="button"
            onClick={() => setShowBuiltin((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-border-sub bg-bg-main px-3 py-2 text-xs text-text-muted transition hover:text-text-main"
          >
            <span>查看内置话题模板（{BUILTIN_TOPICS.length} 题）</span>
            {showBuiltin ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showBuiltin && (
            <div className="mt-2 max-h-64 divide-y divide-border-sub overflow-y-auto rounded-lg border border-border-sub bg-bg-main">
              {BUILTIN_TOPICS.map((item) => (
                <div key={item.id} className="px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    <span className="rounded border border-border-sub bg-bg-card px-1 py-0.5 text-[9px] text-accent">
                      {ARCHETYPE_LABELS[item.archetype]}
                    </span>
                    <span className="text-xs text-text-main">{item.zh}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-text-muted">{item.en}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* AI Coach Settings (Gemini Audio Auto Diagnosis) */}
      <section className="studio-card overflow-hidden rounded-2xl">
        <button
          type="button"
          onClick={() => setAiOpen((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-3.5 text-left"
        >
          <div>
            <div className="text-sm font-semibold text-text-main">
              AI 口语教练（Gemini 音频自动诊断）
            </div>
            <div className="text-[11px] text-text-muted">
              复盘页自动听音统计水词、检查 PREP 结构并直接展示 4 项诊断总结表
            </div>
          </div>
          {aiOpen ? (
            <ChevronUp className="h-4 w-4 text-text-muted" />
          ) : (
            <ChevronDown className="h-4 w-4 text-text-muted" />
          )}
        </button>

        {aiOpen && (
          <div className="space-y-3 border-t border-border-sub p-4">
            <label className="block space-y-1 text-xs text-text-muted">
              <span>Gemini API Key（仅存本地 localStorage，直连 Google API）</span>
              <input
                type="password"
                placeholder="AIza..."
                value={settings.geminiApiKey}
                onChange={(ev) => updateSettings({ geminiApiKey: ev.target.value })}
                className="h-9 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-xs text-text-main outline-none focus:border-accent"
              />
            </label>

            <div className="space-y-1.5 text-xs text-text-muted">
              <span>模型 ID</span>
              <div className="flex flex-wrap gap-1.5">
                {GEMINI_MODEL_PRESETS.map((preset) => {
                  const active = settings.geminiModel === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => updateSettings({ geminiModel: preset.id })}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] transition ${
                        active
                          ? 'border-accent bg-accent/15 text-accent'
                          : 'border-border-sub bg-bg-main text-text-muted hover:text-text-main'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                value={settings.geminiModel}
                onChange={(ev) => updateSettings({ geminiModel: ev.target.value })}
                className="h-9 w-full rounded-lg border border-border-sub bg-bg-main px-3 text-xs text-text-main outline-none focus:border-accent"
              />
            </div>

            <div className="flex items-start justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#090B0F]/80 p-3 text-xs leading-relaxed text-text-muted">
              <span>
                我已了解：开启 AI 诊断后，录音将从浏览器直传 Gemini API（请求已设置 store: false 不在服务端留存会话）；若使用免费层 API Key，按服务商条款提交的音频可能被用于改进产品。
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={settings.privacyAccepted}
                aria-label="同意隐私说明"
                onClick={() => updateSettings({ privacyAccepted: !settings.privacyAccepted })}
                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-200 ${
                  settings.privacyAccepted
                    ? 'border-accent/80 bg-accent shadow-[0_0_12px_rgba(59,130,246,0.45)]'
                    : 'border-white/10 bg-[#0B0D10]'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow transition-transform duration-200 ${
                    settings.privacyAccepted ? 'translate-x-[18px]' : 'translate-x-[2px] opacity-65'
                  }`}
                />
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
