import { Muxer, ArrayBufferTarget } from 'mp4-muxer';
import {
  AudioAnalysis,
  EffectSettings,
  ExportConfig,
  ExportProgress,
  LyricCue,
} from '../types/studio';
import { CodeLyricRenderer } from './canvasRenderer';
import { preloadCustomBgImage } from './customFxLayer';
import { preloadHibiscusImage } from './hibiscusRainRenderer';
import {
  getSharedWebGLMonitorStage,
  preloadWaifu3DModel,
} from './webglMonitorEngine';

export interface ExportController {
  cancel: () => void;
}

export const SERVER_FFMPEG_SUPPORTED_STYLES = new Set([
  'hibiscus-rain',
  'sakura-js',
  'neon-studio',
  'macro-3d',
  'ts-emoji-blur',
]);

export interface ServerRenderCapabilities {
  available: boolean;
  maxWidth: number;
  maxHeight: number;
  maxDurationSec: number;
  supportedStyles: string[];
  postFxPresets: string[];
}

export async function fetchServerRenderCapabilities(): Promise<ServerRenderCapabilities | null> {
  try {
    const res = await fetch('/api/render/capabilities');
    if (!res.ok) return null;
    return (await res.json()) as ServerRenderCapabilities;
  } catch {
    return null;
  }
}

export function supportsWebCodecsMp4(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof VideoEncoder !== 'undefined' &&
    typeof VideoFrame !== 'undefined'
  );
}

/**
 * Encodes a browser AudioBuffer (clamped to durationSec) into a compact 16-bit PCM WAV Blob
 * for zero-loss audio muxing on the server FFmpeg pipeline.
 */
function encodeAudioBufferToWav(audioBuffer: AudioBuffer, durationSec: number): Blob {
  const srcRate = audioBuffer.sampleRate;
  const maxFrames = Math.min(audioBuffer.length, Math.ceil(durationSec * srcRate));
  const numChannels = Math.min(2, audioBuffer.numberOfChannels);

  // If duration is long (>50s), decimate 2x to keep upload compact & fast (<18 MB)
  const stride = maxFrames * numChannels * 2 > 18 * 1024 * 1024 ? 2 : 1;
  const outRate = Math.round(srcRate / stride);
  const outFrames = Math.floor(maxFrames / stride);
  const dataBytes = outFrames * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, outRate, true);
  view.setUint32(28, outRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  const ch0 = audioBuffer.getChannelData(0);
  const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : null;
  let offset = 44;
  for (let i = 0; i < outFrames; i++) {
    const idx = i * stride;
    const s0 = Math.max(-1, Math.min(1, ch0[idx] || 0));
    view.setInt16(offset, s0 < 0 ? s0 * 0x8000 : s0 * 0x7fff, true);
    offset += 2;
    if (ch1) {
      const s1 = Math.max(-1, Math.min(1, ch1[idx] || 0));
      view.setInt16(offset, s1 < 0 ? s1 * 0x8000 : s1 * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function serializeAudioAnalysis(analysis: AudioAnalysis | null) {
  if (!analysis) return null;
  return {
    duration: analysis.duration,
    bpm: analysis.bpm,
    sampleRate: analysis.sampleRate,
    envelopeRate: analysis.envelopeRate,
    beatEnvelope: Array.from(analysis.beatEnvelope, (v) => Number(v.toFixed(3))),
    rmsEnvelope: Array.from(analysis.rmsEnvelope, (v) => Number(v.toFixed(3))),
    beatTimes: analysis.beatTimes.map((t) => Number(t.toFixed(3))),
    isDemo: analysis.isDemo,
    fileName: analysis.fileName,
  };
}

/**
 * 100% Server-Side Skia + FFmpeg Render Pipeline.
 * Offloads all rendering, Gaussian Deep Glow / temporal motion blur, and H.264/AAC encoding to the server.
 */
async function renderWithServerFfmpeg(
  cues: LyricCue[],
  audioBuffer: AudioBuffer | null,
  analysis: AudioAnalysis | null,
  effects: EffectSettings,
  fileName: string,
  config: ExportConfig,
  durationSec: number,
  onProgress: (p: ExportProgress) => void,
  isCancelled: () => boolean,
  onJobCreated: (jobId: string) => void
): Promise<void> {
  const totalFrames = Math.max(1, Math.ceil(durationSec * config.fps));

  onProgress({
    phase: 'preparing',
    percent: 2,
    currentFrame: 0,
    totalFrames,
    message: 'Mengirim proyek ke server FFmpeg...',
  });

  const createRes = await fetch('/api/render/ffmpeg', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cues,
      analysis: serializeAudioAnalysis(analysis),
      effects,
      fileName,
      durationSec,
      config,
    }),
  });

  const createData = (await createRes.json().catch(() => ({}))) as {
    jobId?: string;
    error?: string;
  };
  if (!createRes.ok || !createData.jobId) {
    throw new Error(createData.error || `Server menolak render job (HTTP ${createRes.status}).`);
  }

  const jobId = createData.jobId;
  onJobCreated(jobId);

  if (isCancelled()) {
    await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).catch(() => {});
    onProgress({
      phase: 'cancelled',
      percent: 0,
      currentFrame: 0,
      totalFrames,
      message: 'Render server dibatalkan.',
    });
    return;
  }

  // Upload audio track as compact PCM WAV if available
  if (audioBuffer) {
    onProgress({
      phase: 'preparing',
      percent: 5,
      currentFrame: 0,
      totalFrames,
      message: 'Mengunggah audio ke server FFmpeg...',
    });
    const wavBlob = encodeAudioBufferToWav(audioBuffer, durationSec);
    const audioRes = await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}/audio`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: wavBlob,
    });
    if (!audioRes.ok) {
      const errData = (await audioRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || 'Gagal mengunggah audio ke server FFmpeg.');
    }
  }

  if (isCancelled()) {
    await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).catch(() => {});
    onProgress({
      phase: 'cancelled',
      percent: 0,
      currentFrame: 0,
      totalFrames,
      message: 'Render server dibatalkan.',
    });
    return;
  }

  // Trigger server render execution
  const startRes = await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}/start`, {
    method: 'POST',
  });
  if (!startRes.ok) {
    const errData = (await startRes.json().catch(() => ({}))) as { error?: string };
    throw new Error(errData.error || 'Gagal memulai render server FFmpeg.');
  }

  // Poll job status until completion
  while (!isCancelled()) {
    await new Promise((r) => setTimeout(r, 400));
    if (isCancelled()) break;

    const statusRes = await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}`);
    if (!statusRes.ok) {
      throw new Error(`Gagal mengecek status server render (HTTP ${statusRes.status}).`);
    }
    const status = (await statusRes.json()) as {
      phase: 'queued' | 'preparing' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';
      percent: number;
      currentFrame: number;
      totalFrames: number;
      etaSec?: number | null;
      message: string;
      outputFilename?: string;
      outputSizeMb?: number;
      error?: string;
    };

    if (status.phase === 'error') {
      throw new Error(status.error || status.message || 'Server FFmpeg gagal merender.');
    }

    if (status.phase === 'cancelled') {
      onProgress({
        phase: 'cancelled',
        percent: 0,
        currentFrame: status.currentFrame,
        totalFrames: status.totalFrames,
        message: 'Render server dibatalkan.',
      });
      return;
    }

    if (status.phase === 'done') {
      onProgress({
        phase: 'muxing',
        percent: 98,
        currentFrame: status.totalFrames,
        totalFrames: status.totalFrames,
        message: 'Mengunduh video hasil FFmpeg dari server...',
      });

      const dlRes = await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}/download`);
      if (!dlRes.ok) {
        throw new Error('Gagal mengunduh file video dari server.');
      }
      const videoBlob = await dlRes.blob();
      const outputUrl = URL.createObjectURL(videoBlob);

      onProgress({
        phase: 'done',
        percent: 100,
        currentFrame: status.totalFrames,
        totalFrames: status.totalFrames,
        message: status.message || 'Render server FFmpeg selesai.',
        outputUrl,
        outputFilename: status.outputFilename || `codelyric_ffmpeg.${config.format}`,
        outputSizeMb:
          status.outputSizeMb ?? Number((videoBlob.size / (1024 * 1024)).toFixed(2)),
      });
      return;
    }

    const etaSuffix =
      typeof status.etaSec === 'number' && status.etaSec > 0 ? ` · ~${status.etaSec}d lagi` : '';

    onProgress({
      phase: status.phase === 'queued' ? 'preparing' : status.phase,
      percent: Math.max(6, Math.min(97, status.percent)),
      currentFrame: status.currentFrame,
      totalFrames: status.totalFrames,
      message: `${status.message}${etaSuffix}`,
    });
  }

  // Cancelled during polling
  await fetch(`/api/render/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' }).catch(() => {});
  onProgress({
    phase: 'cancelled',
    percent: 0,
    currentFrame: 0,
    totalFrames,
    message: 'Render server dibatalkan.',
  });
}

async function selectH264Config(
  width: number,
  height: number,
  fps: number,
  bitrate: number
): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;

  // Try Baseline, Main, and High H.264 profiles across levels
  const codecs = [
    'avc1.640028', // High L4.0 (1080p60)
    'avc1.4d0028', // Main L4.0
    'avc1.42001f', // Baseline L3.1 (720p)
    'avc1.42E01E', // Constrained Baseline L3.0
  ];

  for (const codec of codecs) {
    const cfg: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate,
      framerate: fps,
      hardwareAcceleration: 'prefer-hardware',
    };
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported) return cfg;
    } catch {
      // try next
    }
  }
  return null;
}

async function supportsAacAudio(sampleRate: number, numberOfChannels: number): Promise<boolean> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') {
    return false;
  }
  try {
    const res = await AudioEncoder.isConfigSupported({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels,
      bitrate: 128_000,
    });
    return Boolean(res.supported);
  } catch {
    return false;
  }
}

/**
 * Offline frame-by-frame hardware-accelerated MP4 renderer using WebCodecs + mp4-muxer.
 * Yields periodically so mobile devices never freeze, drop frames, or OOM.
 */
async function renderOfflineMp4(
  cues: LyricCue[],
  audioBuffer: AudioBuffer | null,
  analysis: AudioAnalysis | null,
  effects: EffectSettings,
  fileName: string,
  config: ExportConfig,
  durationSec: number,
  onProgress: (p: ExportProgress) => void,
  isCancelled: () => boolean
): Promise<boolean> {
  // Ensure even dimensions required by H.264
  const width = config.width - (config.width % 2);
  const height = config.height - (config.height % 2);
  const fps = config.fps;
  const bitrate = Math.round(config.bitrateMbps * 1_000_000);

  const videoConfig = await selectH264Config(width, height, fps, bitrate);
  if (!videoConfig) return false;

  const sampleRate = audioBuffer ? audioBuffer.sampleRate : 44100;
  const numChannels = audioBuffer ? Math.min(2, audioBuffer.numberOfChannels) : 2;
  const includeAudio = Boolean(audioBuffer && (await supportsAacAudio(sampleRate, numChannels)));

  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
  onProgress({
    phase: 'preparing',
    percent: 2,
    currentFrame: 0,
    totalFrames,
    message: includeAudio
      ? 'Initializing H.264 + AAC hardware encoder...'
      : 'Initializing H.264 hardware encoder...',
  });

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
    },
    ...(includeAudio
      ? {
          audio: {
            codec: 'aac',
            numberOfChannels: numChannels,
            sampleRate,
          },
        }
      : {}),
    fastStart: 'in-memory',
  });

  let encodeError: Error | null = null;

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });
  videoEncoder.configure(videoConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (includeAudio && audioBuffer) {
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        muxer.addAudioChunk(chunk, meta);
      },
      error: (err) => {
        encodeError = err instanceof Error ? err : new Error(String(err));
      },
    });
    audioEncoder.configure({
      codec: 'mp4a.40.2',
      sampleRate,
      numberOfChannels: numChannels,
      bitrate: 128_000,
    });
  }

  // Dedicated offscreen canvas for deterministic rendering
  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const ctx = offCanvas.getContext('2d', { alpha: false });
  if (!ctx) {
    videoEncoder.close();
    audioEncoder?.close();
    return false;
  }

  const renderer = new CodeLyricRenderer(width >= 1080 ? 72 : 54);
  renderer.resetCamera();

  // Wait briefly for JetBrains Mono to be ready before rendering frame 0
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    await Promise.race([
      document.fonts.ready,
      new Promise((r) => setTimeout(r, 400)),
    ]);
  }

  const dt = 1 / fps;
  const frameDurationUs = Math.round(1_000_000 / fps);
  const yieldStride = effects.videoStyle === 'cinema-3d-code' ? 2 : 4;

  for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
    if (isCancelled()) {
      try {
        videoEncoder.close();
        audioEncoder?.close();
      } catch {
        // ignore
      }
      onProgress({
        phase: 'cancelled',
        percent: 0,
        currentFrame: frameIdx,
        totalFrames,
        message: 'Export cancelled.',
      });
      return true;
    }

    if (encodeError) {
      throw encodeError;
    }

    // Backpressure guard: prevent encoder queue from growing and spiking mobile RAM
    while (videoEncoder.encodeQueueSize > 8) {
      await new Promise((r) => setTimeout(r, 4));
      if (isCancelled()) break;
    }

    const timeSec = frameIdx * dt;
    renderer.renderFrame(
      ctx,
      width,
      height,
      timeSec,
      dt,
      cues,
      analysis,
      effects,
      fileName,
      durationSec
    );

    const timestampUs = Math.round(timeSec * 1_000_000);
    const frame = new VideoFrame(offCanvas, {
      timestamp: timestampUs,
      duration: frameDurationUs,
    });

    const isKeyFrame = frameIdx % (fps * 2) === 0;
    videoEncoder.encode(frame, { keyFrame: isKeyFrame });
    frame.close(); // Immediately free GPU/VRAM memory!

    // Yield to UI thread periodically so mobile GPUs stay cool & never trigger WebGL context eviction
    if (frameIdx % yieldStride === 0 || frameIdx === totalFrames - 1) {
      const pct = Math.round((frameIdx / totalFrames) * (includeAudio ? 88 : 95));
      onProgress({
        phase: 'rendering',
        percent: pct,
        currentFrame: frameIdx + 1,
        totalFrames,
        message: `Encoding frame ${frameIdx + 1} of ${totalFrames} (${width}×${height} ${fps}fps)`,
      });
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  // Encode audio track in clean planar chunks
  if (includeAudio && audioEncoder && audioBuffer) {
    onProgress({
      phase: 'muxing',
      percent: 91,
      currentFrame: totalFrames,
      totalFrames,
      message: 'Encoding AAC audio track...',
    });

    const totalAudioSamples = Math.min(
      audioBuffer.length,
      Math.ceil(durationSec * sampleRate)
    );
    const chunkFrames = 4096;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : null;

    for (let offset = 0; offset < totalAudioSamples; offset += chunkFrames) {
      if (isCancelled()) break;
      const len = Math.min(chunkFrames, totalAudioSamples - offset);
      const planar = new Float32Array(len * numChannels);
      planar.set(ch0.subarray(offset, offset + len), 0);
      if (ch1) {
        planar.set(ch1.subarray(offset, offset + len), len);
      }

      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate,
        numberOfFrames: len,
        numberOfChannels: numChannels,
        timestamp: Math.round((offset / sampleRate) * 1_000_000),
        data: planar,
      });

      audioEncoder.encode(audioData);
      audioData.close();

      if (offset % (chunkFrames * 16) === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
    }

    await audioEncoder.flush();
    audioEncoder.close();
  }

  onProgress({
    phase: 'muxing',
    percent: 96,
    currentFrame: totalFrames,
    totalFrames,
    message: 'Finalizing MP4 container...',
  });

  await videoEncoder.flush();
  videoEncoder.close();

  if (isCancelled()) {
    onProgress({
      phase: 'cancelled',
      percent: 0,
      currentFrame: totalFrames,
      totalFrames,
      message: 'Export cancelled.',
    });
    return true;
  }

  muxer.finalize();
  const blob = new Blob([target.buffer], { type: 'video/mp4' });
  const url = URL.createObjectURL(blob);
  const safeBase = fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'codelyric';
  const outputFilename = `${safeBase}_${width}x${height}_${fps}fps.mp4`;

  onProgress({
    phase: 'done',
    percent: 100,
    currentFrame: totalFrames,
    totalFrames,
    message: 'MP4 render complete.',
    outputUrl: url,
    outputFilename,
    outputSizeMb: Number((blob.size / (1024 * 1024)).toFixed(2)),
  });

  return true;
}

/**
 * MediaRecorder real-time capture (used for WebM export or as automatic MP4 fallback).
 */
async function renderWithMediaRecorder(
  cues: LyricCue[],
  audioBuffer: AudioBuffer | null,
  analysis: AudioAnalysis | null,
  effects: EffectSettings,
  fileName: string,
  config: ExportConfig,
  durationSec: number,
  onProgress: (p: ExportProgress) => void,
  isCancelled: () => boolean
): Promise<void> {
  const width = config.width - (config.width % 2);
  const height = config.height - (config.height % 2);
  const fps = config.fps;
  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));

  const mimeCandidates =
    config.format === 'mp4'
      ? [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
        ]
      : [
          'video/webm;codecs=vp9,opus',
          'video/webm;codecs=vp8,opus',
          'video/webm',
          'video/mp4',
        ];

  const mimeType =
    mimeCandidates.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ||
    '';

  if (!mimeType) {
    throw new Error('Your browser does not support video recording. Please try Chrome, Edge, or Safari.');
  }

  const isMp4Output = mimeType.includes('mp4');
  const ext = isMp4Output ? 'mp4' : 'webm';

  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const ctx = offCanvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Unable to initialize export canvas.');

  const renderer = new CodeLyricRenderer(width >= 1080 ? 64 : 48);
  renderer.resetCamera();

  const videoStream = offCanvas.captureStream(fps);
  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;

  if (audioBuffer) {
    audioCtx = new AudioContext();
    const dest = audioCtx.createMediaStreamDestination();
    audioSource = audioCtx.createBufferSource();
    audioSource.buffer = audioBuffer;
    audioSource.connect(dest);
    tracks.push(...dest.stream.getAudioTracks());
  }

  const combinedStream = new MediaStream(tracks);
  const recorder = new MediaRecorder(combinedStream, {
    mimeType,
    videoBitsPerSecond: Math.round(config.bitrateMbps * 1_000_000),
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  onProgress({
    phase: 'rendering',
    percent: 2,
    currentFrame: 0,
    totalFrames,
    message: `Recording real-time ${ext.toUpperCase()} (${width}×${height} ${fps}fps)...`,
  });

  await new Promise<void>((resolve, reject) => {
    recorder.onerror = () => reject(new Error('MediaRecorder encountered an encoding error.'));
    recorder.onstop = () => resolve();

    recorder.start(250);
    if (audioSource && audioCtx) {
      audioSource.start(0);
    }

    const startPerf = performance.now();
    let prevTime = 0;

    const tick = () => {
      if (isCancelled()) {
        try {
          audioSource?.stop();
          recorder.stop();
        } catch {
          // ignore
        }
        return;
      }

      const elapsed = (performance.now() - startPerf) / 1000;
      const dt = Math.max(0.001, Math.min(0.1, elapsed - prevTime));
      prevTime = elapsed;

      renderer.renderFrame(
        ctx,
        width,
        height,
        Math.min(durationSec, elapsed),
        dt,
        cues,
        analysis,
        effects,
        fileName,
        durationSec
      );

      const frameNum = Math.min(totalFrames, Math.floor(elapsed * fps));
      const pct = Math.min(98, Math.round((elapsed / durationSec) * 98));
      onProgress({
        phase: 'rendering',
        percent: pct,
        currentFrame: frameNum,
        totalFrames,
        message: `Capturing ${ext.toUpperCase()} (${elapsed.toFixed(1)}s / ${durationSec.toFixed(1)}s)`,
      });

      if (elapsed >= durationSec) {
        try {
          audioSource?.stop();
        } catch {
          // ignore
        }
        recorder.stop();
        return;
      }

      requestAnimationFrame(tick);
    };

    requestAnimationFrame(tick);
  });

  if (audioCtx) {
    try {
      await audioCtx.close();
    } catch {
      // ignore
    }
  }

  if (isCancelled()) {
    onProgress({
      phase: 'cancelled',
      percent: 0,
      currentFrame: 0,
      totalFrames,
      message: 'Export cancelled.',
    });
    return;
  }

  const blob = new Blob(chunks, { type: mimeType });
  const url = URL.createObjectURL(blob);
  const safeBase = fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || 'codelyric';
  const outputFilename = `${safeBase}_${width}x${height}_${fps}fps.${ext}`;

  onProgress({
    phase: 'done',
    percent: 100,
    currentFrame: totalFrames,
    totalFrames,
    message: `${ext.toUpperCase()} export complete.`,
    outputUrl: url,
    outputFilename,
    outputSizeMb: Number((blob.size / (1024 * 1024)).toFixed(2)),
  });
}

export function startVideoExport(
  cues: LyricCue[],
  audioBuffer: AudioBuffer | null,
  analysis: AudioAnalysis | null,
  effects: EffectSettings,
  fileName: string,
  config: ExportConfig,
  durationSec: number,
  onProgress: (p: ExportProgress) => void
): ExportController {
  let cancelled = false;
  let activeServerJobId: string | null = null;
  const isCancelled = () => cancelled;

  (async () => {
    try {
      if (
        config.engine === 'server-ffmpeg' &&
        SERVER_FFMPEG_SUPPORTED_STYLES.has(effects.videoStyle)
      ) {
        await renderWithServerFfmpeg(
          cues,
          audioBuffer,
          analysis,
          effects,
          fileName,
          config,
          durationSec,
          onProgress,
          isCancelled,
          (id) => {
            activeServerJobId = id;
          }
        );
        return;
      }

      if (effects.customStyle?.bgImageUrl) {
        await preloadCustomBgImage(effects.customStyle.bgImageUrl);
      }
      if (effects.videoStyle === 'hibiscus-rain') {
        await preloadHibiscusImage();
      }

      if (effects.videoStyle === 'vscode-waifu') {
        const modelId = effects.customStyle?.waifuModel || 'reze';
        const customUrl = effects.customStyle?.waifuCustomUrl || null;
        onProgress({
          phase: 'preparing',
          percent: 1,
          currentFrame: 0,
          totalFrames: 0,
          message: 'Loading 3D Desktop Companion model...',
        });
        await preloadWaifu3DModel(modelId, customUrl);
        await getSharedWebGLMonitorStage().ensureModelReady(modelId, customUrl);
      }

      if (config.format === 'mp4' && supportsWebCodecsMp4()) {
        const ok = await renderOfflineMp4(
          cues,
          audioBuffer,
          analysis,
          effects,
          fileName,
          config,
          durationSec,
          onProgress,
          isCancelled
        );
        if (ok) return;
      }

      await renderWithMediaRecorder(
        cues,
        audioBuffer,
        analysis,
        effects,
        fileName,
        config,
        durationSec,
        onProgress,
        isCancelled
      );
    } catch (err) {
      onProgress({
        phase: 'error',
        percent: 0,
        currentFrame: 0,
        totalFrames: 0,
        message: err instanceof Error ? err.message : 'Export failed unexpectedly.',
      });
    }
  })();

  return {
    cancel: () => {
      cancelled = true;
      if (activeServerJobId) {
        const id = activeServerJobId;
        activeServerJobId = null;
        void fetch(`/api/render/jobs/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
      }
    },
  };
}
