import { spawn, spawnSync } from 'child_process';
import type { ChildProcess } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { createCanvas, GlobalFonts, loadImage } from '@napi-rs/canvas';
import { setServerCanvasFactory } from '../src/engine/canvasFactory';
import { CodeLyricRenderer } from '../src/engine/canvasRenderer';
import { setServerHibiscusImage } from '../src/engine/hibiscusRainRenderer';
import {
  AudioAnalysis,
  DEFAULT_CUSTOM_STYLE,
  DEFAULT_EFFECTS,
  EffectSettings,
  FfmpegPostFxPreset,
  LyricCue,
  VideoStyleId,
} from '../src/types/studio';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const SERVER_RENDERABLE_STYLES: ReadonlySet<VideoStyleId> = new Set<VideoStyleId>([
  'hibiscus-rain',
  'sakura-js',
  'neon-studio',
  'macro-3d',
  'ts-emoji-blur',
]);

const UUID_V4_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const RENDER_TEMP_ROOT = path.resolve(os.tmpdir(), 'codelyric-ffmpeg-jobs');
const MAX_CONCURRENT_JOBS = 2;
const MAX_DURATION_SEC = 90;
const MAX_CUES = 250;
export const MAX_AUDIO_UPLOAD_BYTES = 24 * 1024 * 1024; // 24 MB
const JOB_TTL_MS = 12 * 60 * 1000; // 12 minutes
const JOB_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes max render time

export interface SerializedAudioAnalysis {
  duration: number;
  bpm: number;
  sampleRate: number;
  envelopeRate: number;
  beatEnvelope: number[];
  rmsEnvelope: number[];
  waveformPeaks?: number[];
  beatTimes: number[];
  isDemo: boolean;
  fileName: string;
}

export interface ServerRenderRequestPayload {
  cues: LyricCue[];
  analysis: SerializedAudioAnalysis | null;
  effects: EffectSettings;
  fileName: string;
  durationSec: number;
  config: {
    format: 'mp4' | 'webm';
    width: number;
    height: number;
    fps: 30 | 60;
    bitrateMbps: number;
    ffmpegPostFx?: FfmpegPostFxPreset;
  };
}

export interface ServerRenderJobStatus {
  jobId: string;
  phase: 'queued' | 'preparing' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';
  percent: number;
  currentFrame: number;
  totalFrames: number;
  renderFps: number;
  etaSec: number | null;
  message: string;
  outputFilename?: string;
  outputSizeMb?: number;
  mimeType?: string;
  error?: string;
}

interface InternalRenderJob {
  jobId: string;
  createdAt: number;
  updatedAt: number;
  workDir: string;
  audioPath: string | null;
  outputPath: string;
  mimeType: string;
  outputFilename: string;
  payload: ServerRenderRequestPayload;
  status: ServerRenderJobStatus;
  cancelled: boolean;
  started: boolean;
  ffmpegProc: ChildProcess | null;
  timeoutHandle: NodeJS.Timeout | null;
}

const jobs = new Map<string, InternalRenderJob>();
let skiaInitialized = false;
let resolvedFfmpegBin: string | null = null;
let ffmpegChecked = false;

function ensureTempRoot(): void {
  fs.mkdirSync(RENDER_TEMP_ROOT, { recursive: true, mode: 0o700 });
}

function assertConfinedPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (!resolved.startsWith(RENDER_TEMP_ROOT + path.sep)) {
    throw new Error('Blocked access outside render workspace.');
  }
  return resolved;
}

export function isValidJobId(jobId: string): boolean {
  return UUID_V4_REGEX.test(jobId);
}

export function detectFfmpegBinary(): string | null {
  if (ffmpegChecked) return resolvedFfmpegBin;
  ffmpegChecked = true;
  const candidates = ['/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg'];
  for (const bin of candidates) {
    try {
      const res = spawnSync(bin, ['-version'], {
        stdio: 'ignore',
        timeout: 3000,
        shell: false,
      });
      if (res.status === 0) {
        resolvedFfmpegBin = bin;
        return resolvedFfmpegBin;
      }
    } catch {
      // try next candidate
    }
  }
  resolvedFfmpegBin = null;
  return null;
}

export function getServerRenderCapabilities() {
  const bin = detectFfmpegBinary();
  return {
    available: Boolean(bin),
    maxWidth: 1920,
    maxHeight: 1920,
    maxDurationSec: MAX_DURATION_SEC,
    supportedStyles: Array.from(SERVER_RENDERABLE_STYLES),
    postFxPresets: ['deep-glow-cinema', 'silky-motion-blur', 'clean'] as FfmpegPostFxPreset[],
  };
}

let hibiscusServerLoaded = false;

async function initServerSkiaAndFonts(): Promise<void> {
  if (!skiaInitialized) {
    skiaInitialized = true;

    setServerCanvasFactory((w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement);

  const fontRegistrations: Array<{ file: string; family: string }> = [
    {
      file: path.join(PROJECT_ROOT, 'assets', 'fonts', 'PlusJakartaSans-ExtraBold.ttf'),
      family: 'Plus Jakarta Sans',
    },
    {
      file: path.join(PROJECT_ROOT, 'assets', 'fonts', 'JetBrainsMono-SemiBold.ttf'),
      family: 'JetBrains Mono',
    },
    {
      file: path.join(PROJECT_ROOT, 'assets', 'fonts', 'PlayfairDisplay-Italic.ttf'),
      family: 'Playfair Display',
    },
    {
      file: '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
      family: 'DejaVu Serif',
    },
    {
      file: '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
      family: 'Noto Sans',
    },
    {
      file: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
      family: 'DejaVu Sans',
    },
    {
      file: '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
      family: 'DejaVu Sans Mono',
    },
  ];

    for (const entry of fontRegistrations) {
      try {
        if (fs.existsSync(entry.file)) {
          GlobalFonts.registerFromPath(entry.file, entry.family);
        }
      } catch {
        // continue with available fallback fonts
      }
    }
  }

  if (!hibiscusServerLoaded) {
    hibiscusServerLoaded = true;
    const hibiscusPath = path.join(PROJECT_ROOT, 'public', 'assets', 'hibiscus-hd.png');
    try {
      if (fs.existsSync(hibiscusPath)) {
        const img = await loadImage(hibiscusPath);
        setServerHibiscusImage(img);
      }
    } catch {
      hibiscusServerLoaded = false;
    }
  }
}

function sanitizeFilenameBase(raw: string): string {
  const stripped = String(raw || 'codelyric')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 48);
  return stripped || 'codelyric';
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeEffects(raw: Partial<EffectSettings> | undefined): EffectSettings {
  const baseCustom = {
    ...DEFAULT_CUSTOM_STYLE,
    ...(raw?.customStyle || {}),
    // Block external URL loading inside server render for SSRF safety
    bgImageUrl: null,
    waifuCustomUrl: null,
  };

  const merged: EffectSettings = {
    ...DEFAULT_EFFECTS,
    ...(raw || {}),
    beatSensitivity: clampNum(raw?.beatSensitivity, 0.5, 2.0, DEFAULT_EFFECTS.beatSensitivity),
    tiltIntensity: clampNum(raw?.tiltIntensity, 0.0, 2.0, DEFAULT_EFFECTS.tiltIntensity),
    cameraZoom: clampNum(raw?.cameraZoom, 0.85, 1.35, DEFAULT_EFFECTS.cameraZoom),
    typingSpeedFactor: clampNum(raw?.typingSpeedFactor, 0.45, 1.0, DEFAULT_EFFECTS.typingSpeedFactor),
    customStyle: baseCustom,
  };
  return merged;
}

function hydrateAnalysis(raw: SerializedAudioAnalysis | null | undefined): AudioAnalysis | null {
  if (!raw || typeof raw !== 'object') return null;
  const maxEnvLen = 12000; // 200s @ 60Hz max
  const beatArr = Array.isArray(raw.beatEnvelope) ? raw.beatEnvelope.slice(0, maxEnvLen) : [];
  const rmsArr = Array.isArray(raw.rmsEnvelope) ? raw.rmsEnvelope.slice(0, maxEnvLen) : [];
  const peaksArr = Array.isArray(raw.waveformPeaks) ? raw.waveformPeaks.slice(0, 512) : [];
  const beatTimes = Array.isArray(raw.beatTimes)
    ? raw.beatTimes
        .slice(0, 1200)
        .filter((t): t is number => typeof t === 'number' && Number.isFinite(t))
    : [];

  return {
    duration: clampNum(raw.duration, 1, 600, 36.5),
    bpm: clampNum(raw.bpm, 40, 240, 112),
    sampleRate: clampNum(raw.sampleRate, 8000, 96000, 44100),
    envelopeRate: clampNum(raw.envelopeRate, 10, 120, 60),
    beatEnvelope: Float32Array.from(beatArr.map((n) => clampNum(n, 0, 1, 0))),
    rmsEnvelope: Float32Array.from(rmsArr.map((n) => clampNum(n, 0, 1, 0))),
    waveformPeaks: Float32Array.from(peaksArr.map((n) => clampNum(n, 0, 1, 0))),
    beatTimes,
    isDemo: Boolean(raw.isDemo),
    fileName: sanitizeFilenameBase(raw.fileName || 'audio'),
  };
}

function isValidAudioUploadBuffer(buf: Buffer): boolean {
  if (buf.byteLength < 64 || buf.byteLength > MAX_AUDIO_UPLOAD_BYTES) return false;
  // RIFF/WAVE
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return true;
  // ID3 (MP3)
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // MP3 sync frame
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  // OggS
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return true;
  // M4A/MP4 ftyp
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return true;
  return false;
}

function countActiveJobs(): number {
  let active = 0;
  for (const job of jobs.values()) {
    if (
      job.status.phase === 'queued' ||
      job.status.phase === 'preparing' ||
      job.status.phase === 'rendering' ||
      job.status.phase === 'muxing'
    ) {
      active++;
    }
  }
  return active;
}

function cleanupJobDirectory(workDir: string): void {
  try {
    const safeDir = assertConfinedPath(workDir);
    fs.rmSync(safeDir, { recursive: true, force: true });
  } catch {
    // ignore cleanup errors
  }
}

function pruneExpiredJobs(): void {
  const now = Date.now();
  for (const [id, job] of jobs.entries()) {
    const isTerminal =
      job.status.phase === 'done' ||
      job.status.phase === 'error' ||
      job.status.phase === 'cancelled';
    if (isTerminal && now - job.updatedAt > JOB_TTL_MS) {
      cleanupJobDirectory(job.workDir);
      jobs.delete(id);
    }
  }
}

setInterval(pruneExpiredJobs, 60_000).unref();

process.on('exit', () => {
  for (const job of jobs.values()) {
    try {
      job.ffmpegProc?.kill('SIGKILL');
    } catch {
      // ignore
    }
    cleanupJobDirectory(job.workDir);
  }
});

export function createServerRenderJob(rawBody: unknown): {
  jobId?: string;
  error?: string;
  httpStatus?: number;
} {
  pruneExpiredJobs();

  if (!detectFfmpegBinary()) {
    return {
      error: 'FFmpeg tidak tersedia di server saat ini.',
      httpStatus: 503,
    };
  }

  if (countActiveJobs() >= MAX_CONCURRENT_JOBS) {
    return {
      error: 'Server sedang sibuk merender 2 video sekaligus. Coba lagi sebentar ya.',
      httpStatus: 429,
    };
  }

  if (!rawBody || typeof rawBody !== 'object') {
    return { error: 'Payload render tidak valid.', httpStatus: 400 };
  }

  const body = rawBody as Partial<ServerRenderRequestPayload>;
  if (!Array.isArray(body.cues) || body.cues.length === 0 || body.cues.length > MAX_CUES) {
    return {
      error: `Jumlah baris lirik harus antara 1 hingga ${MAX_CUES}.`,
      httpStatus: 400,
    };
  }

  const effects = sanitizeEffects(body.effects);
  if (!SERVER_RENDERABLE_STYLES.has(effects.videoStyle)) {
    return {
      error: `Style "${effects.videoStyle}" memakai 3D WebGL browser. Pilih Style 1, 2, 4, 6, atau 7 untuk 100% Render Server FFmpeg.`,
      httpStatus: 400,
    };
  }

  const cfg = body.config;
  const format: 'mp4' | 'webm' = cfg?.format === 'webm' ? 'webm' : 'mp4';
  const rawW = clampNum(cfg?.width, 360, 1920, 720);
  const rawH = clampNum(cfg?.height, 360, 1920, 1280);
  // Enforce a 1080p total pixel cap (~2.07M px) while supporting both 16:9 and 9:16
  let width = Math.floor(rawW / 2) * 2;
  let height = Math.floor(rawH / 2) * 2;
  const maxPixels = 1920 * 1080;
  if (width * height > maxPixels) {
    const ratio = Math.sqrt(maxPixels / (width * height));
    width = Math.max(360, Math.floor((width * ratio) / 2) * 2);
    height = Math.max(360, Math.floor((height * ratio) / 2) * 2);
  }
  const fps: 30 | 60 = cfg?.fps === 60 ? 60 : 30;
  const bitrateMbps = clampNum(cfg?.bitrateMbps, 1.5, 18, 6.0);
  const allowedPostFx: FfmpegPostFxPreset[] = ['clean', 'deep-glow-cinema', 'silky-motion-blur'];
  const ffmpegPostFx: FfmpegPostFxPreset = allowedPostFx.includes(
    cfg?.ffmpegPostFx as FfmpegPostFxPreset
  )
    ? (cfg!.ffmpegPostFx as FfmpegPostFxPreset)
    : 'deep-glow-cinema';

  const durationSec = clampNum(body.durationSec, 1, MAX_DURATION_SEC, 20);
  const safeBase = sanitizeFilenameBase(body.fileName || 'codelyric');
  const ext = format === 'webm' ? 'webm' : 'mp4';
  const mimeType = format === 'webm' ? 'video/webm' : 'video/mp4';
  const outputFilename = `${safeBase}_${width}x${height}_${fps}fps_ffmpeg.${ext}`;

  ensureTempRoot();
  const jobId = crypto.randomUUID();
  const workDir = assertConfinedPath(path.join(RENDER_TEMP_ROOT, jobId));
  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
  const outputPath = assertConfinedPath(path.join(workDir, `output.${ext}`));

  const totalFrames = Math.max(1, Math.ceil(durationSec * fps));

  const payload: ServerRenderRequestPayload = {
    cues: body.cues.slice(0, MAX_CUES),
    analysis: body.analysis ?? null,
    effects,
    fileName: safeBase,
    durationSec,
    config: {
      format,
      width,
      height,
      fps,
      bitrateMbps,
      ffmpegPostFx,
    },
  };

  const now = Date.now();
  const job: InternalRenderJob = {
    jobId,
    createdAt: now,
    updatedAt: now,
    workDir,
    audioPath: null,
    outputPath,
    mimeType,
    outputFilename,
    payload,
    status: {
      jobId,
      phase: 'queued',
      percent: 1,
      currentFrame: 0,
      totalFrames,
      renderFps: 0,
      etaSec: null,
      message: 'Job server FFmpeg siap. Menunggu audio & start...',
    },
    cancelled: false,
    started: false,
    ffmpegProc: null,
    timeoutHandle: null,
  };

  jobs.set(jobId, job);
  return { jobId };
}

export function attachAudioToRenderJob(
  jobId: string,
  audioBuf: Buffer
): { ok: boolean; error?: string; httpStatus?: number } {
  if (!isValidJobId(jobId)) {
    return { ok: false, error: 'Invalid job ID.', httpStatus: 400 };
  }
  const job = jobs.get(jobId);
  if (!job) {
    return { ok: false, error: 'Render job tidak ditemukan.', httpStatus: 404 };
  }
  if (job.started || job.cancelled) {
    return { ok: false, error: 'Render job sudah berjalan atau dibatalkan.', httpStatus: 409 };
  }
  if (!isValidAudioUploadBuffer(audioBuf)) {
    return {
      ok: false,
      error: 'Format audio tidak valid atau melebihi batas 24 MB.',
      httpStatus: 400,
    };
  }

  const audioPath = assertConfinedPath(path.join(job.workDir, 'input_audio.wav'));
  fs.writeFileSync(audioPath, audioBuf, { mode: 0o600 });
  job.audioPath = audioPath;
  job.updatedAt = Date.now();
  return { ok: true };
}

export function getRenderJobStatus(jobId: string): ServerRenderJobStatus | null {
  if (!isValidJobId(jobId)) return null;
  const job = jobs.get(jobId);
  return job ? { ...job.status } : null;
}

export function getCompletedRenderFile(jobId: string): {
  filePath: string;
  mimeType: string;
  filename: string;
} | null {
  if (!isValidJobId(jobId)) return null;
  const job = jobs.get(jobId);
  if (!job || job.status.phase !== 'done') return null;
  const safeOutput = assertConfinedPath(job.outputPath);
  if (!fs.existsSync(safeOutput)) return null;
  return {
    filePath: safeOutput,
    mimeType: job.mimeType,
    filename: job.outputFilename,
  };
}

export function cancelRenderJob(jobId: string): boolean {
  if (!isValidJobId(jobId)) return false;
  const job = jobs.get(jobId);
  if (!job) return false;
  job.cancelled = true;
  if (job.timeoutHandle) {
    clearTimeout(job.timeoutHandle);
    job.timeoutHandle = null;
  }
  if (job.ffmpegProc && !job.ffmpegProc.killed) {
    try {
      job.ffmpegProc.stdin?.end();
      job.ffmpegProc.kill('SIGTERM');
      setTimeout(() => {
        try {
          if (job.ffmpegProc && !job.ffmpegProc.killed) {
            job.ffmpegProc.kill('SIGKILL');
          }
        } catch {
          // ignore
        }
      }, 1500).unref();
    } catch {
      // ignore
    }
  }
  job.status = {
    ...job.status,
    phase: 'cancelled',
    message: 'Render server dibatalkan.',
  };
  job.updatedAt = Date.now();
  cleanupJobDirectory(job.workDir);
  return true;
}

function buildFfmpegFilterComplex(
  postFx: FfmpegPostFxPreset,
  width: number,
  videoStyle: VideoStyleId
): string {
  const isHibiscusStyle = videoStyle === 'hibiscus-rain';
  const isLightModeStyle = videoStyle === 'sakura-js';
  // Scale Gaussian blur sigma proportionally to output width (720p base)
  const scale = width / 720;
  const sigma = Math.max(6, Math.round((isHibiscusStyle ? 13 : 11) * scale));

  if (postFx === 'silky-motion-blur') {
    if (isLightModeStyle) {
      // Crisp pastel light-mode shutter blur without blowing out snow-white editor highlights
      return `[0:v]tmix=frames=3:weights='0.7 2.6 0.7',eq=contrast=1.02:saturation=1.04,unsharp=3:3:0.30:3:3:0.0,format=yuv420p[vout]`;
    }
    // True 3-frame temporal optical shutter blur (tmix) + true planar RGB (gbrp) screen optical bloom
    if (isHibiscusStyle) {
      return [
        `[0:v]tmix=frames=3:weights='0.8 2.4 0.8',split=2[base_raw][glow_src]`,
        `[base_raw]format=gbrp[base]`,
        `[glow_src]eq=brightness=-0.16:contrast=1.52:saturation=1.08,gblur=sigma=${sigma}:steps=2,format=gbrp[bloom]`,
        `[base][bloom]blend=all_mode=screen:all_opacity=0.38,unsharp=3:3:0.24:3:3:0.0,format=yuv420p[vout]`,
      ].join(';');
    }
    return [
      `[0:v]tmix=frames=3:weights='0.85 2.3 0.85',split=2[base_raw][glow_src]`,
      `[base_raw]format=gbrp[base]`,
      `[glow_src]eq=brightness=-0.16:contrast=1.55:saturation=1.18,gblur=sigma=${sigma}:steps=2,format=gbrp[bloom]`,
      `[base][bloom]blend=all_mode=screen:all_opacity=0.34,unsharp=3:3:0.30:3:3:0.0,format=yuv420p[vout]`,
    ].join(';');
  }

  if (postFx === 'deep-glow-cinema') {
    if (isLightModeStyle) {
      // Clean editorial sharpening & gentle pastel color richness preserving pure white cards
      return `[0:v]eq=contrast=1.03:saturation=1.05,unsharp=3:3:0.32:3:3:0.0,format=yuv420p[vout]`;
    }
    if (isHibiscusStyle) {
      // True planar RGB (gbrp) screen optical bloom: pure #000000 obsidian black + luminous white & lavender halo
      return [
        `[0:v]split=2[base_raw][glow_src]`,
        `[base_raw]format=gbrp[base]`,
        `[glow_src]eq=brightness=-0.15:contrast=1.50:saturation=1.06,gblur=sigma=${sigma}:steps=2,format=gbrp[bloom]`,
        `[base][bloom]blend=all_mode=screen:all_opacity=0.38,unsharp=3:3:0.24:3:3:0.0,format=yuv420p[vout]`,
      ].join(';');
    }
    return [
      `[0:v]split=2[base_raw][glow_src]`,
      `[base_raw]format=gbrp[base]`,
      `[glow_src]eq=brightness=-0.18:contrast=1.58:saturation=1.20,gblur=sigma=${sigma}:steps=2,format=gbrp[bloom]`,
      `[base][bloom]blend=all_mode=screen:all_opacity=0.32,unsharp=3:3:0.28:3:3:0.0,format=yuv420p[vout]`,
    ].join(';');
  }

  // 'clean': razor-sharp direct pixel conversion
  return '[0:v]format=yuv420p[vout]';
}

function buildFfmpegArgs(job: InternalRenderJob): string[] {
  const { width, height, fps, format, ffmpegPostFx = 'deep-glow-cinema' } = job.payload.config;
  const filterGraph = buildFfmpegFilterComplex(ffmpegPostFx, width, job.payload.effects.videoStyle);

  const args: string[] = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    // Input 0: Raw RGBA frames piped directly from native Skia canvas
    '-f',
    'rawvideo',
    '-pixel_format',
    'rgba',
    '-video_size',
    `${width}x${height}`,
    '-framerate',
    String(fps),
    '-i',
    'pipe:0',
  ];

  // Input 1: Optional audio file (strictly confined path inside job temp directory)
  if (job.audioPath) {
    args.push('-i', assertConfinedPath(job.audioPath));
  }

  args.push('-filter_complex', filterGraph, '-map', '[vout]');

  if (job.audioPath) {
    args.push('-map', '1:a:0?');
  }

  if (format === 'webm') {
    args.push(
      '-c:v',
      'libvpx-vp9',
      '-crf',
      '26',
      '-b:v',
      '0',
      '-deadline',
      'realtime',
      '-cpu-used',
      '5',
      '-row-mt',
      '1',
      '-threads',
      '4'
    );
    if (job.audioPath) {
      args.push('-c:a', 'libopus', '-b:a', '160k', '-shortest');
    }
  } else {
    // Studio H.264 MP4 compatible with TikTok, Instagram Reels, WhatsApp, iOS & Android
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      width >= 1080 ? 'veryfast' : 'fast',
      '-crf',
      '17',
      '-profile:v',
      'high',
      '-level',
      '4.1',
      '-movflags',
      '+faststart',
      '-threads',
      '4'
    );
    if (job.audioPath) {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '44100', '-shortest');
    }
  }

  args.push(assertConfinedPath(job.outputPath));
  return args;
}

function waitForStreamDrain(
  stream: NodeJS.WritableStream,
  isAborted: () => boolean
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (isAborted()) {
      resolve();
      return;
    }
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      resolve();
    };
    const cleanup = () => {
      stream.off('drain', onDrain);
      stream.off('error', onError);
      stream.off('close', onClose);
    };
    stream.once('drain', onDrain);
    stream.once('error', onError);
    stream.once('close', onClose);
  });
}

export function startServerRenderJob(jobId: string): {
  ok: boolean;
  error?: string;
  httpStatus?: number;
} {
  if (!isValidJobId(jobId)) {
    return { ok: false, error: 'Invalid job ID.', httpStatus: 400 };
  }
  const job = jobs.get(jobId);
  if (!job) {
    return { ok: false, error: 'Render job tidak ditemukan.', httpStatus: 404 };
  }
  if (job.started) {
    return { ok: true };
  }
  if (job.cancelled) {
    return { ok: false, error: 'Render job sudah dibatalkan.', httpStatus: 409 };
  }

  job.started = true;
  void executeRenderJob(job);
  return { ok: true };
}

async function executeRenderJob(job: InternalRenderJob): Promise<void> {
  const ffmpegBin = detectFfmpegBinary();
  if (!ffmpegBin) {
    job.status = {
      ...job.status,
      phase: 'error',
      error: 'FFmpeg binary tidak ditemukan di server.',
      message: 'FFmpeg binary tidak ditemukan di server.',
    };
    job.updatedAt = Date.now();
    cleanupJobDirectory(job.workDir);
    return;
  }

  try {
    await initServerSkiaAndFonts();

    const { cues, analysis: rawAnalysis, effects, fileName, durationSec, config } = job.payload;
    const { width, height, fps, format } = config;
    const totalFrames = Math.max(1, Math.ceil(durationSec * fps));
    const dt = 1 / fps;
    const hydratedAnalysis = hydrateAnalysis(rawAnalysis);

    job.status = {
      ...job.status,
      phase: 'preparing',
      percent: 3,
      totalFrames,
      message: `Menyiapkan Skia + FFmpeg (${width}×${height} ${fps}fps)...`,
    };
    job.updatedAt = Date.now();

    const args = buildFfmpegArgs(job);
    const proc = spawn(ffmpegBin, args, {
      shell: false,
      stdio: ['pipe', 'ignore', 'pipe'],
    });
    job.ffmpegProc = proc;

    let stderrTail = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail += chunk.toString('utf8');
      if (stderrTail.length > 2000) {
        stderrTail = stderrTail.slice(-2000);
      }
    });

    const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
      (resolve, reject) => {
        proc.once('error', reject);
        proc.once('close', (code, signal) => resolve({ code, signal }));
      }
    );

    // Hard wall-clock safety timeout
    job.timeoutHandle = setTimeout(() => {
      if (!job.cancelled) {
        job.cancelled = true;
        try {
          proc.kill('SIGKILL');
        } catch {
          // ignore
        }
        job.status = {
          ...job.status,
          phase: 'error',
          error: 'Render melewati batas waktu maksimum server (5 menit).',
          message: 'Render melewati batas waktu maksimum server (5 menit).',
        };
        job.updatedAt = Date.now();
      }
    }, JOB_TIMEOUT_MS);
    job.timeoutHandle.unref();

    // Allocate single reusable Skia render surface
    const skiaCanvas = createCanvas(width, height);
    const skiaCtx = skiaCanvas.getContext('2d') as unknown as CanvasRenderingContext2D;
    const renderer = new CodeLyricRenderer(width >= 1080 ? 72 : 54);
    renderer.resetCamera();

    const startedPerf = Date.now();
    const stdin = proc.stdin;
    if (!stdin) {
      throw new Error('Gagal membuka pipe frame ke FFmpeg.');
    }

    let stdinBroken = false;
    stdin.on('error', () => {
      stdinBroken = true;
    });

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (job.cancelled || stdinBroken) break;

      const timeSec = frameIdx * dt;
      renderer.renderFrame(
        skiaCtx,
        width,
        height,
        timeSec,
        dt,
        cues,
        hydratedAnalysis,
        effects,
        fileName,
        durationSec
      );

      // Extract raw RGBA pixels directly from Skia surface (zero PNG encode overhead!)
      const rawRgba = skiaCanvas.data();
      const canContinue = stdin.write(rawRgba);
      if (!canContinue) {
        await waitForStreamDrain(stdin, () => job.cancelled || stdinBroken);
      }

      if (frameIdx % 4 === 0 || frameIdx === totalFrames - 1) {
        const elapsedSec = Math.max(0.05, (Date.now() - startedPerf) / 1000);
        const speedFps = (frameIdx + 1) / elapsedSec;
        const remainingFrames = Math.max(0, totalFrames - (frameIdx + 1));
        const etaSec = speedFps > 0.2 ? Math.ceil(remainingFrames / speedFps) : null;
        const pct = Math.min(92, Math.max(4, Math.round(((frameIdx + 1) / totalFrames) * 90) + 2));

        job.status = {
          ...job.status,
          phase: 'rendering',
          percent: pct,
          currentFrame: frameIdx + 1,
          totalFrames,
          renderFps: Number(speedFps.toFixed(1)),
          etaSec,
          message: `Server FFmpeg merender frame ${frameIdx + 1}/${totalFrames} (${speedFps.toFixed(1)} fps)`,
        };
        job.updatedAt = Date.now();
      }

      // Yield to Express event loop so status polling stays snappy
      await new Promise<void>((resolve) => setImmediate(resolve));
    }

    if (job.cancelled) {
      cleanupJobDirectory(job.workDir);
      return;
    }

    job.status = {
      ...job.status,
      phase: 'muxing',
      percent: 95,
      currentFrame: totalFrames,
      totalFrames,
      etaSec: 2,
      message: `FFmpeg finalisasi ${format.toUpperCase()} + audio mastering...`,
    };
    job.updatedAt = Date.now();

    stdin.end();
    const { code } = await exitPromise;

    if (job.timeoutHandle) {
      clearTimeout(job.timeoutHandle);
      job.timeoutHandle = null;
    }

    if (job.cancelled) {
      cleanupJobDirectory(job.workDir);
      return;
    }

    if (code !== 0) {
      const cleanErr = stderrTail.trim().split('\n').slice(-2).join(' ') || `FFmpeg exit code ${code}`;
      throw new Error(`FFmpeg gagal encode: ${cleanErr}`);
    }

    const safeOutput = assertConfinedPath(job.outputPath);
    const stat = fs.statSync(safeOutput);
    if (!stat.isFile() || stat.size < 1024) {
      throw new Error('File video hasil FFmpeg kosong atau tidak lengkap.');
    }

    // Remove temporary audio file immediately once muxed into final video
    if (job.audioPath) {
      try {
        fs.unlinkSync(assertConfinedPath(job.audioPath));
      } catch {
        // ignore
      }
      job.audioPath = null;
    }

    job.status = {
      jobId: job.jobId,
      phase: 'done',
      percent: 100,
      currentFrame: totalFrames,
      totalFrames,
      renderFps: job.status.renderFps,
      etaSec: 0,
      message: `Render server FFmpeg selesai (${format.toUpperCase()}).`,
      outputFilename: job.outputFilename,
      outputSizeMb: Number((stat.size / (1024 * 1024)).toFixed(2)),
      mimeType: job.mimeType,
    };
    job.updatedAt = Date.now();
  } catch (err) {
    if (job.timeoutHandle) {
      clearTimeout(job.timeoutHandle);
      job.timeoutHandle = null;
    }
    const message = err instanceof Error ? err.message : 'Render server FFmpeg gagal.';
    if (!job.cancelled) {
      job.status = {
        ...job.status,
        phase: 'error',
        error: message,
        message,
      };
      job.updatedAt = Date.now();
    }
    cleanupJobDirectory(job.workDir);
  } finally {
    job.ffmpegProc = null;
  }
}
