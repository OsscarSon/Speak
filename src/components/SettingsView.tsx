import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  HardDrive,
  Mic,
  Pencil,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import { calibrateNoiseFloor, requestMediaStream } from '../lib/audioEngine';
import { getAudioStorageStats } from '../lib/db';
import { GEMINI_MODEL_PRESETS } from '../lib/geminiCoach';
import { BUILTIN_PROMPTS, useDrillStore } from '../store/useDrillStore';
import type { PromptItem } from '../types';

function downloadJsonFile(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function validateImportedPrompts(raw: unknown): { ok: true; items: PromptItem[] } | { ok: false; error: string } {
  if (!Array.isArray(raw)) {
    return { ok: false, error: 'JSON 根节点必须是数组 [...]' };
  }
  if (raw.length === 0) {
    return { ok: false, error: '导入数组不能为空' };
  }
  const items: PromptItem[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `第 ${i + 1} 项不是有效的 JSON 对象` };
    }
    const obj = entry as Record<string, unknown>;
    if (typeof obj.titleZh !== 'string' || !obj.titleZh.trim()) {
      return { ok: false, error: `第 ${i + 1} 项缺少非空字符串字段 titleZh` };
    }
    if (typeof obj.titleEn !== 'string' || !obj.titleEn.trim()) {
      return { ok: false, error: `第 ${i + 1} 项缺少非空字符串字段 titleEn` };
    }
    if (
      !Array.isArray(obj.followUpsZh) ||
      !obj.followUpsZh.every((s) => typeof s === 'string')
    ) {
      return { ok: false, error: `第 ${i + 1} 项 followUpsZh 必须是字符串数组` };
    }
    if (
      !Array.isArray(obj.followUpsEn) ||
      !obj.followUpsEn.every((s) => typeof s === 'string')
    ) {
      return { ok: false, error: `第 ${i + 1} 项 followUpsEn 必须是字符串数组` };
    }
    items.push({
      id: typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '',
      category: 'custom',
      titleZh: obj.titleZh.trim(),
      titleEn: obj.titleEn.trim(),
      followUpsZh: obj.followUpsZh.map((s) => s.trim()).filter(Boolean),
      followUpsEn: obj.followUpsEn.map((s) => s.trim()).filter(Boolean),
      isCustom: true,
    });
  }
  return { ok: true, items };
}

export const SettingsView: React.FC = () => {
  const {
    settings,
    sessions,
    customPrompts,
    updateSettings,
    setCalibrated,
    clearAllAudio,
    runAudioCleanup,
    addCustomPrompt,
    updateCustomPrompt,
    deleteCustomPrompt,
    importCustomPrompts,
  } = useDrillStore();

  // Audio stats
  const [storageStats, setStorageStats] = useState({ count: 0, totalMB: 0 });
  const [storageNotice, setStorageNotice] = useState<string | null>(null);

  // Mic calibration
  const [calibrating, setCalibrating] = useState(false);
  const [calibNotice, setCalibNotice] = useState<string | null>(null);

  // Prompt editor
  const [showBuiltin, setShowBuiltin] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [titleZh, setTitleZh] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [followUpsZhText, setFollowUpsZhText] = useState('');
  const [followUpsEnText, setFollowUpsEnText] = useState('');
  const [promptMsg, setPromptMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleExportMetrics = () => {
    downloadJsonFile(`speak-metrics-${new Date().toISOString().slice(0, 10)}.json`, {
      exportedAt: new Date().toISOString(),
      sessionCount: sessions.length,
      sessions,
    });
  };

  const resetPromptForm = () => {
    setEditingId(null);
    setTitleZh('');
    setTitleEn('');
    setFollowUpsZhText('');
    setFollowUpsEnText('');
  };

  const handleSavePrompt = () => {
    setPromptMsg(null);
    if (!titleZh.trim()) {
      setPromptMsg({ kind: 'err', text: '请填写中文题目（titleZh）。' });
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
      updateCustomPrompt(editingId, {
        titleZh,
        titleEn: titleEn.trim() || titleZh.trim(),
        followUpsZh,
        followUpsEn,
      });
      setPromptMsg({ kind: 'ok', text: '已更新自定义题。' });
    } else {
      addCustomPrompt({
        titleZh,
        titleEn: titleEn.trim() || titleZh.trim(),
        followUpsZh,
        followUpsEn,
      });
      setPromptMsg({ kind: 'ok', text: '已新增自定义题。' });
    }
    resetPromptForm();
  };

  const handleStartEdit = (item: PromptItem) => {
    setEditingId(item.id);
    setTitleZh(item.titleZh);
    setTitleEn(item.titleEn);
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
      const result = validateImportedPrompts(parsed);
      if (!result.ok) {
        setPromptMsg({ kind: 'err', text: `导入校验失败：${result.error}` });
        return;
      }
      const count = importCustomPrompts(result.items);
      setPromptMsg({ kind: 'ok', text: `成功导入 ${count} 道自定义题。` });
    } catch {
      setPromptMsg({ kind: 'err', text: '文件不是合法的 JSON 格式。' });
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 pb-24 pt-6">
      <header>
        <h1 className="text-xl font-bold text-text-main">题库与设置</h1>
      </header>

      {/* Mic Noise Floor Calibration */}
      <section className="space-y-4 rounded-xl border border-border-sub bg-bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-main">
            <Mic className="h-4 w-4 text-accent" />
            <span>麦克风底噪校准</span>
          </div>
          <button
            type="button"
            disabled={calibrating}
            onClick={() => void handleCalibrate()}
            className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white transition hover:brightness-110 disabled:opacity-60"
          >
            {calibrating ? '请保持安静 1.5s…' : '1.5s 采样校准'}
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 rounded-lg border border-border-sub bg-bg-main p-3 text-center">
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

        {calibNotice && (
          <div className="text-xs text-text-muted">{calibNotice}</div>
        )}
      </section>

      {/* Audio Storage Cleanup */}
      <section className="space-y-4 rounded-xl border border-border-sub bg-bg-card p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-text-main">
            <HardDrive className="h-4 w-4 text-accent" />
            <span>音频存储与清理</span>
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
        </div>

        {storageNotice && <div className="text-xs text-text-muted">{storageNotice}</div>}
      </section>

      {/* Prompt Bank Management */}
      <section className="space-y-4 rounded-xl border border-border-sub bg-bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm font-semibold text-text-main">
            题库管理（内置 {BUILTIN_PROMPTS.length} / 自定义 {customPrompts.length}）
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
              onClick={() =>
                downloadJsonFile('speak-custom-prompts.json', customPrompts)
              }
              disabled={customPrompts.length === 0}
              className="inline-flex items-center gap-1 rounded-lg border border-border-sub bg-bg-main px-2.5 py-1.5 text-xs text-text-main transition hover:border-accent disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5" />
              <span>导出自定义题</span>
            </button>
          </div>
        </div>

        {/* Add / Edit custom prompt form */}
        <div className="space-y-2.5 rounded-lg border border-border-sub bg-bg-main p-3">
          <div className="text-xs font-medium text-text-muted">
            {editingId ? '编辑自定义题' : '新增自定义题'}
          </div>
          <input
            type="text"
            placeholder="中文题目（必填）"
            value={titleZh}
            onChange={(ev) => setTitleZh(ev.target.value)}
            className="h-9 w-full rounded-lg border border-border-sub bg-bg-card px-3 text-xs text-text-main outline-none focus:border-accent"
          />
          <input
            type="text"
            placeholder="英文题目（选填，留空则同中文）"
            value={titleEn}
            onChange={(ev) => setTitleEn(ev.target.value)}
            className="h-9 w-full rounded-lg border border-border-sub bg-bg-card px-3 text-xs text-text-main outline-none focus:border-accent"
          />
          <textarea
            rows={2}
            placeholder="中文追问（每行一条，选填）"
            value={followUpsZhText}
            onChange={(ev) => setFollowUpsZhText(ev.target.value)}
            className="w-full rounded-lg border border-border-sub bg-bg-card px-3 py-2 text-xs text-text-main outline-none focus:border-accent"
          />
          <textarea
            rows={2}
            placeholder="英文追问（每行一条，选填）"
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
            <div
              className={`text-xs ${
                promptMsg.kind === 'ok' ? 'text-good' : 'text-warn-red'
              }`}
            >
              {promptMsg.text}
            </div>
          )}
        </div>

        {/* Custom prompts list */}
        {customPrompts.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-medium text-text-muted">自定义题列表</div>
            <div className="divide-y divide-border-sub rounded-lg border border-border-sub bg-bg-main">
              {customPrompts.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-2 px-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium text-text-main">{item.titleZh}</div>
                    <div className="mt-0.5 text-[11px] text-text-muted">{item.titleEn}</div>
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
                      onClick={() => deleteCustomPrompt(item.id)}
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

        {/* Builtin prompts accordion */}
        <div>
          <button
            type="button"
            onClick={() => setShowBuiltin((v) => !v)}
            className="flex w-full items-center justify-between rounded-lg border border-border-sub bg-bg-main px-3 py-2 text-xs text-text-muted transition hover:text-text-main"
          >
            <span>查看内置题库（{BUILTIN_PROMPTS.length} 题）</span>
            {showBuiltin ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showBuiltin && (
            <div className="mt-2 max-h-64 divide-y divide-border-sub overflow-y-auto rounded-lg border border-border-sub bg-bg-main">
              {BUILTIN_PROMPTS.map((item) => (
                <div key={item.id} className="px-3 py-2">
                  <div className="text-xs text-text-main">{item.titleZh}</div>
                  <div className="mt-0.5 text-[11px] text-text-muted">{item.titleEn}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* AI Coach Settings (Gemini Audio Auto Diagnosis) */}
      <section className="overflow-hidden rounded-xl border border-border-sub bg-bg-card">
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

            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-sub bg-bg-main p-3 text-xs leading-relaxed text-text-muted">
              <input
                type="checkbox"
                checked={settings.privacyAccepted}
                onChange={(ev) => updateSettings({ privacyAccepted: ev.target.checked })}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#3B82F6]"
              />
              <span>
                我已了解：开启 AI 诊断后，录音将从浏览器直传 Gemini API（请求已设置 store: false 不在服务端留存会话）；若使用免费层 API Key，按服务商条款提交的音频可能被用于改进产品。
              </span>
            </label>
          </div>
        )}
      </section>
    </div>
  );
};
