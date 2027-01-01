import type { AttemptMetrics, MediaErrorKind, PauseSegment } from '../types';

export interface MediaRequestResult {
  ok: true;
  stream: MediaStream;
  audioContext: AudioContext;
  cameraFallbackMessage?: string;
}

export interface MediaRequestError {
  ok: false;
  kind: MediaErrorKind;
  message: string;
}

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) {
        return mime;
      }
    } catch {
      // Ignore probe error and try next MIME type
    }
  }
  return '';
}

export function computeFillerPerMin(fillerCount: number, durationSec: number): number {
  if (!Number.isFinite(fillerCount) || !Number.isFinite(durationSec) || durationSec < 1) {
    return 0;
  }
  const value = (Math.max(0, fillerCount) / durationSec) * 60;
  return Number.isFinite(value) ? Number(value.toFixed(1)) : 0;
}

export function classifyMediaError(err: unknown): { kind: MediaErrorKind; message: string } {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return {
      kind: 'NotAllowedError',
      message: '麦克风权限被拒绝。请在浏览器地址栏或系统设置中允许此站点访问麦克风，然后重试。',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      kind: 'NotReadableError',
      message: '麦克风正被其他应用占用或硬件不可用。请关闭通话、会议软件或其它录音页面后重试。',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      kind: 'NotFoundError',
      message: '未检测到可用麦克风设备。请检查音频输入设备是否已连接。',
    };
  }
  if (name === 'SecurityError') {
    return {
      kind: 'Unsupported',
      message: '当前页面不是安全上下文（需要 HTTPS 或 localhost），浏览器禁止调用麦克风。',
    };
  }
  return {
    kind: 'Unknown',
    message: err instanceof Error && err.message ? `无法启动录音设备：${err.message}` : '无法启动录音设备，请检查权限后重试。',
  };
}

function getAudioContextConstructor(): typeof AudioContext | undefined {
  const win = window as unknown as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  return win.AudioContext || win.webkitAudioContext;
}

/**
 * 必须在用户点击事件回调中直接调用，兼容 iOS Safari 权限与 AudioContext 自动播放限制。
 */
export async function requestMediaStream(
  withVideo: boolean,
): Promise<MediaRequestResult | MediaRequestError> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.mediaDevices ||
    typeof navigator.mediaDevices.getUserMedia !== 'function'
  ) {
    return {
      ok: false,
      kind: 'Unsupported',
      message:
        '当前环境不支持 getUserMedia。手机局域网访问必须使用 HTTPS（例如 Cloudflare Tunnel / mkcert / 反向代理），普通 HTTP 局域网 IP 无法开启麦克风。',
    };
  }

  const AudioCtx = getAudioContextConstructor();
  if (!AudioCtx) {
    return {
      ok: false,
      kind: 'Unsupported',
      message: '当前浏览器不支持 Web Audio API，请更换新版 Chrome、Edge 或 Safari。',
    };
  }

  // Create and resume AudioContext synchronously within the click gesture chain
  const audioContext = new AudioCtx();
  void audioContext.resume().catch(() => {});

  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: false,
  };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: withVideo
        ? {
            facingMode: 'user',
            width: { ideal: 320 },
            height: { ideal: 240 },
          }
        : false,
    });
    if (audioContext.state === 'suspended') {
      await audioContext.resume().catch(() => {});
    }
    return { ok: true, stream, audioContext };
  } catch (err) {
    // If camera caused failure while user only wants speaking drill, retry audio-only for NotFound/Overconstrained
    const name = err instanceof Error ? err.name : '';
    if (withVideo && (name === 'NotFoundError' || name === 'OverconstrainedError')) {
      try {
        const audioOnlyStream = await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: false,
        });
        if (audioContext.state === 'suspended') {
          await audioContext.resume().catch(() => {});
        }
        return {
          ok: true,
          stream: audioOnlyStream,
          audioContext,
          cameraFallbackMessage: '未找到可用摄像头，已自动切换为纯音频模式。',
        };
      } catch (audioErr) {
        await audioContext.close().catch(() => {});
        const classified = classifyMediaError(audioErr);
        return { ok: false, ...classified };
      }
    }
    await audioContext.close().catch(() => {});
    const classified = classifyMediaError(err);
    return { ok: false, ...classified };
  }
}

function computeRms(data: Float32Array<ArrayBufferLike>): number {
  let sumSq = 0;
  for (let i = 0; i < data.length; i++) {
    const sample = data[i];
    sumSq += sample * sample;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, data.length));
  return Number.isFinite(rms) ? rms : 0;
}

/**
 * 采样 1.5s 环境底噪，使用截尾均值避免偶发杂音污染底噪。
 * 注意：不会停止传入的 MediaStream。
 */
export async function calibrateNoiseFloor(
  stream: MediaStream,
  audioContext: AudioContext,
  durationMs: number = 1500,
): Promise<number> {
  if (audioContext.state === 'suspended') {
    await audioContext.resume().catch(() => {});
  }

  const source = audioContext.createMediaStreamSource(stream);
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  const samples: number[] = [];

  await new Promise<void>((resolve) => {
    const intervalMs = 50;
    const start = performance.now();
    const timer = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buffer);
      samples.push(computeRms(buffer));
      if (performance.now() - start >= durationMs) {
        window.clearInterval(timer);
        resolve();
      }
    }, intervalMs);
  });

  source.disconnect();
  analyser.disconnect();

  if (samples.length === 0) return 0.015;

  const sorted = [...samples].sort((a, b) => a - b);
  const trimStart = Math.floor(sorted.length * 0.1);
  const trimEnd = Math.max(trimStart + 1, Math.ceil(sorted.length * 0.85));
  const slice = sorted.slice(trimStart, trimEnd);
  const mean = slice.reduce((acc, v) => acc + v, 0) / slice.length;
  const clamped = Math.min(0.15, Math.max(0.003, Number.isFinite(mean) ? mean : 0.015));
  return Number(clamped.toFixed(4));
}

export interface RecorderLiveSample {
  elapsedSec: number;
  rms: number;
  normalizedRms: number;
  isSpeech: boolean;
  continuousSilenceSec: number;
}

export interface RecorderStopResult {
  blob: Blob;
  metrics: AttemptMetrics;
  mimeType: string;
}

export interface AudioRecorderOptions {
  stream: MediaStream;
  audioContext: AudioContext;
  noiseFloor: number;
  sensitivityMultiplier: number;
  onSample?: (sample: RecorderLiveSample) => void;
  onInterrupted?: (reason: string) => void;
}

export class AudioRecorderController {
  private readonly stream: MediaStream;
  private readonly audioContext: AudioContext;
  private readonly threshold: number;
  private readonly onSample?: (sample: RecorderLiveSample) => void;
  private readonly onInterrupted?: (reason: string) => void;

  private recorder: MediaRecorder | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private sampleTimer: number | null = null;
  private chunks: Blob[] = [];
  private mimeType: string = '';

  private startTimeMs: number = 0;
  private rmsTimeline: number[] = [];
  private speechFlags: boolean[] = [];
  private firstSpeechSec: number | null = null;
  private continuousSilenceSec: number = 0;
  private lastSampleElapsedSec: number = 0;

  private audioTrack: MediaStreamTrack | null = null;
  private stopped: boolean = false;
  private interrupted: boolean = false;
  private stopPromise: Promise<RecorderStopResult> | null = null;
  private resolveStop: ((result: RecorderStopResult) => void) | null = null;

  constructor(options: AudioRecorderOptions) {
    this.stream = options.stream;
    this.audioContext = options.audioContext;
    this.threshold = Math.max(0.005, options.noiseFloor * options.sensitivityMultiplier);
    this.onSample = options.onSample;
    this.onInterrupted = options.onInterrupted;
  }

  private handleTrackEnded = (): void => {
    if (this.stopped || this.interrupted) return;
    this.interrupted = true;
    this.abort();
    this.onInterrupted?.('麦克风连接已中断（可能切到了后台或被其他应用抢占），请重新授权后继续。');
  };

  async start(): Promise<void> {
    if (this.audioContext.state === 'suspended') {
      await this.audioContext.resume().catch(() => {});
    }

    const audioTracks = this.stream.getAudioTracks();
    if (audioTracks.length === 0 || audioTracks[0].readyState === 'ended') {
      throw new Error('麦克风音轨不可用，请重新授权。');
    }

    this.audioTrack = audioTracks[0];
    this.audioTrack.addEventListener('ended', this.handleTrackEnded);

    // Record audio-only stream so camera preview never bloats blob size or fails MIME checks
    const audioOnlyStream = new MediaStream(audioTracks);
    this.mimeType = pickSupportedMimeType();

    const recorder = this.mimeType
      ? new MediaRecorder(audioOnlyStream, { mimeType: this.mimeType })
      : new MediaRecorder(audioOnlyStream);

    this.recorder = recorder;
    this.chunks = [];
    this.rmsTimeline = [];
    this.speechFlags = [];
    this.firstSpeechSec = null;
    this.continuousSilenceSec = 0;
    this.lastSampleElapsedSec = 0;
    this.startTimeMs = performance.now();

    recorder.ondataavailable = (ev: BlobEvent) => {
      if (ev.data && ev.data.size > 0) {
        this.chunks.push(ev.data);
      }
    };

    this.stopPromise = new Promise<RecorderStopResult>((resolve) => {
      this.resolveStop = resolve;
    });

    recorder.onstop = () => {
      const actualMime = this.mimeType || recorder.mimeType || 'audio/webm';
      const blob = new Blob(this.chunks, { type: actualMime });
      const durationSec = Math.max(0.1, (performance.now() - this.startTimeMs) / 1000);
      const metrics = this.buildMetrics(durationSec);
      this.cleanupGraph();
      this.resolveStop?.({ blob, metrics, mimeType: actualMime });
      this.resolveStop = null;
    };

    // Web Audio analyser for 200ms RMS timeline
    const source = this.audioContext.createMediaStreamSource(audioOnlyStream);
    const analyser = this.audioContext.createAnalyser();
    analyser.fftSize = 1024;
    analyser.smoothingTimeConstant = 0.25;
    source.connect(analyser);
    this.sourceNode = source;
    this.analyserNode = analyser;

    const buffer = new Float32Array(analyser.fftSize);
    this.sampleTimer = window.setInterval(() => {
      if (this.stopped || this.interrupted || !this.analyserNode) return;
      this.analyserNode.getFloatTimeDomainData(buffer);
      const rms = computeRms(buffer);
      const elapsedSec = Math.max(0, (performance.now() - this.startTimeMs) / 1000);
      const deltaSec = Math.max(0, elapsedSec - this.lastSampleElapsedSec);
      this.lastSampleElapsedSec = elapsedSec;

      // Normalize RMS to 0~1 using dynamic ceiling relative to threshold so bars feel responsive
      const scaleCeiling = Math.max(0.18, this.threshold * 5.5);
      const normalizedRms = Math.min(1, Math.max(0, rms / scaleCeiling));
      const isSpeech = rms >= this.threshold;

      if (isSpeech) {
        if (this.firstSpeechSec === null) {
          this.firstSpeechSec = elapsedSec;
        }
        this.continuousSilenceSec = 0;
      } else {
        this.continuousSilenceSec += deltaSec || 0.2;
      }

      this.rmsTimeline.push(Number(normalizedRms.toFixed(3)));
      this.speechFlags.push(isSpeech);

      this.onSample?.({
        elapsedSec,
        rms,
        normalizedRms,
        isSpeech,
        continuousSilenceSec: this.continuousSilenceSec,
      });
    }, 200);

    recorder.start(250);
  }

  private buildMetrics(rawDurationSec: number): AttemptMetrics {
    const durationSec = Number.isFinite(rawDurationSec) ? Math.max(0.1, Number(rawDurationSec.toFixed(1))) : 0.1;
    const totalSamples = this.speechFlags.length;
    const speechSamples = this.speechFlags.filter(Boolean).length;
    const speakingRatio =
      totalSamples > 0 ? Math.min(1, Math.max(0, Number((speechSamples / totalSamples).toFixed(3)))) : 0;

    // Detect >= 2.0s pause segments (200ms per sample) and track overall max silence
    const sampleStepSec = totalSamples > 0 ? durationSec / totalSamples : 0.2;
    const pauses: PauseSegment[] = [];
    let silenceStartIdx: number | null = null;
    let maxSilenceSec = 0;

    for (let i = 0; i <= totalSamples; i++) {
      const isSilent = i < totalSamples ? !this.speechFlags[i] : false;
      if (isSilent && silenceStartIdx === null) {
        silenceStartIdx = i;
      } else if (!isSilent && silenceStartIdx !== null) {
        const startSec = Number((silenceStartIdx * sampleStepSec).toFixed(1));
        const endSec = Number((i * sampleStepSec).toFixed(1));
        const segDur = Number((endSec - startSec).toFixed(1));
        if (Number.isFinite(segDur) && segDur > maxSilenceSec) {
          maxSilenceSec = segDur;
        }
        if (segDur >= 2.0) {
          pauses.push({ startSec, endSec, durationSec: segDur });
        }
        silenceStartIdx = null;
      }
    }

    const maxPauseFromPauses =
      pauses.length > 0 ? Math.max(...pauses.map((p) => p.durationSec)) : 0;
    const maxPauseSec = Number(
      (Number.isFinite(maxPauseFromPauses) && maxPauseFromPauses > 0
        ? maxPauseFromPauses
        : maxSilenceSec
      ).toFixed(1),
    );

    const ttftSec =
      this.firstSpeechSec !== null
        ? Number(Math.min(durationSec, Math.max(0, this.firstSpeechSec)).toFixed(1))
        : durationSec;

    return {
      durationSec,
      ttftSec: Number.isFinite(ttftSec) ? ttftSec : 0,
      speakingRatio: Number.isFinite(speakingRatio) ? speakingRatio : 0,
      longPauseCount: pauses.length,
      maxPauseSec: Number.isFinite(maxPauseSec) ? maxPauseSec : 0,
      fillerCount: 0,
      fillerTimestamps: [],
      fillerPerMin: 0,
      pauses,
      rmsTimeline: this.rmsTimeline,
    };
  }

  private cleanupGraph(): void {
    if (this.sampleTimer !== null) {
      window.clearInterval(this.sampleTimer);
      this.sampleTimer = null;
    }
    if (this.audioTrack) {
      this.audioTrack.removeEventListener('ended', this.handleTrackEnded);
      this.audioTrack = null;
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      // ignore
    }
    try {
      this.analyserNode?.disconnect();
    } catch {
      // ignore
    }
    this.sourceNode = null;
    this.analyserNode = null;
  }

  async stop(): Promise<RecorderStopResult> {
    if (this.stopped && this.stopPromise) {
      return this.stopPromise;
    }
    this.stopped = true;
    const durationSec = Math.max(0.1, (performance.now() - this.startTimeMs) / 1000);

    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
      return (
        this.stopPromise ?? {
          blob: new Blob(this.chunks, { type: this.mimeType || 'audio/webm' }),
          metrics: this.buildMetrics(durationSec),
          mimeType: this.mimeType || 'audio/webm',
        }
      );
    }

    const metrics = this.buildMetrics(durationSec);
    this.cleanupGraph();
    return {
      blob: new Blob(this.chunks, { type: this.mimeType || 'audio/webm' }),
      metrics,
      mimeType: this.mimeType || 'audio/webm',
    };
  }

  abort(): void {
    this.stopped = true;
    this.cleanupGraph();
    if (this.recorder) {
      this.recorder.ondataavailable = null;
      this.recorder.onstop = null;
      try {
        if (this.recorder.state !== 'inactive') {
          this.recorder.stop();
        }
      } catch {
        // ignore
      }
      this.recorder = null;
    }
    this.chunks = [];
    this.resolveStop = null;
    this.stopPromise = null;
  }
}
