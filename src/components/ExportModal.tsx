import React, { useEffect, useRef, useState } from 'react';
import {
  Clock,
  Cpu,
  Download,
  Film,
  HardDrive,
  Server,
  Smartphone,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  AudioAnalysis,
  EffectSettings,
  ExportConfig,
  ExportProgress,
  FfmpegPostFxPreset,
  LyricCue,
  PERFORMANCE_PRESETS,
  PerformancePreset,
  RenderEngineMode,
} from '../types/studio';
import {
  ExportController,
  fetchServerRenderCapabilities,
  SERVER_FFMPEG_SUPPORTED_STYLES,
  startVideoExport,
  supportsWebCodecsMp4,
} from '../engine/videoExporter';
import { formatTimestamp } from '../engine/lyricToJs';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  cues: LyricCue[];
  audioBuffer: AudioBuffer | null;
  analysis: AudioAnalysis | null;
  effects: EffectSettings;
  fileName: string;
  durationSec: number;
  defaultPreset: PerformancePreset;
}

const RES_OPTIONS_VERTICAL = [
  { id: '540p', label: '540 × 960', sub: 'Cepat / Ringan', width: 540, height: 960, bitrate: 3.5 },
  { id: '720p', label: '720 × 1280', sub: 'HD Vertical', width: 720, height: 1280, bitrate: 6.0 },
  { id: '1080p', label: '1080 × 1920', sub: 'Full HD Studio', width: 1080, height: 1920, bitrate: 10.5 },
];

const RES_OPTIONS_WIDESCREEN = [
  { id: '540p', label: '960 × 540', sub: 'Cepat / Ringan', width: 960, height: 540, bitrate: 3.8 },
  { id: '720p', label: '1280 × 720', sub: 'HD 16:9 Referensi', width: 1280, height: 720, bitrate: 6.5 },
  { id: '1080p', label: '1920 × 1080', sub: 'Full HD 16:9', width: 1920, height: 1080, bitrate: 11.0 },
];

const FFMPEG_POSTFX_OPTIONS: Array<{
  id: FfmpegPostFxPreset;
  label: string;
  desc: string;
}> = [
  {
    id: 'deep-glow-cinema',
    label: 'Deep Glow Cinema',
    desc: 'Gaussian bloom asli + kontras tajam',
  },
  {
    id: 'silky-motion-blur',
    label: 'Silky Motion Blur',
    desc: 'Shutter blur temporal + bloom ekstra halus',
  },
  {
    id: 'clean',
    label: 'Clean Studio',
    desc: 'Tajam langsung & render tercepat',
  },
];

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  cues,
  audioBuffer,
  analysis,
  effects,
  fileName,
  durationSec,
  defaultPreset,
}) => {
  const presetSpec = PERFORMANCE_PRESETS[defaultPreset];
  const styleSupportsServer = SERVER_FFMPEG_SUPPORTED_STYLES.has(effects.videoStyle);

  const [serverAvailable, setServerAvailable] = useState<boolean>(true);
  const [engine, setEngine] = useState<RenderEngineMode>(
    styleSupportsServer ? 'server-ffmpeg' : 'browser-local'
  );
  const [ffmpegPostFx, setFfmpegPostFx] = useState<FfmpegPostFxPreset>('deep-glow-cinema');
  const [format, setFormat] = useState<'mp4' | 'webm'>('mp4');
  const [resId, setResId] = useState<string>(
    presetSpec.exportWidth === 540
      ? '540p'
      : presetSpec.exportWidth === 1080
        ? '1080p'
        : '720p'
  );
  const [fps, setFps] = useState<30 | 60>(presetSpec.fps);
  const [progress, setProgress] = useState<ExportProgress>({
    phase: 'idle',
    percent: 0,
    currentFrame: 0,
    totalFrames: 0,
    message: '',
  });

  const controllerRef = useRef<ExportController | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const webCodecsAvailable = supportsWebCodecsMp4();

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetchServerRenderCapabilities().then((caps) => {
      if (!active) return;
      const ok = Boolean(caps?.available);
      setServerAvailable(ok);
      if (ok && SERVER_FFMPEG_SUPPORTED_STYLES.has(effects.videoStyle)) {
        setEngine('server-ffmpeg');
      } else {
        setEngine('browser-local');
      }
    });
    return () => {
      active = false;
    };
  }, [open, effects.videoStyle]);

  useEffect(() => {
    return () => {
      controllerRef.current?.cancel();
      if (progress.outputUrl) {
        URL.revokeObjectURL(progress.outputUrl);
      }
    };
  }, []);

  const isBusy =
    progress.phase === 'preparing' ||
    progress.phase === 'rendering' ||
    progress.phase === 'muxing';

  const handleClose = () => {
    if (isBusy) {
      controllerRef.current?.cancel();
    }
    onClose();
  };

  useDialogA11y(open, dialogRef, handleClose);

  if (!open) return null;

  const isWidescreen = effects.videoStyle === 'hibiscus-rain';
  const resOptions = isWidescreen ? RES_OPTIONS_WIDESCREEN : RES_OPTIONS_VERTICAL;
  const selectedRes = resOptions.find((r) => r.id === resId) || resOptions[1];
  const canUseServer = serverAvailable && styleSupportsServer;
  const activeEngine: RenderEngineMode = canUseServer ? engine : 'browser-local';

  const handleStart = () => {
    if (progress.outputUrl) {
      URL.revokeObjectURL(progress.outputUrl);
    }

    const config: ExportConfig = {
      format,
      width: selectedRes.width,
      height: selectedRes.height,
      fps,
      bitrateMbps: selectedRes.bitrate * (fps === 60 ? 1.25 : 1),
      engine: activeEngine,
      ffmpegPostFx: activeEngine === 'server-ffmpeg' ? ffmpegPostFx : undefined,
    };

    controllerRef.current = startVideoExport(
      cues,
      audioBuffer,
      analysis,
      effects,
      fileName,
      config,
      durationSec,
      (p) => setProgress(p)
    );
  };

  const handleCancel = () => {
    controllerRef.current?.cancel();
  };

  return (
    <div
      lang="id"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-500 bg-[#11141C] p-4 sm:p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#1E2332] pb-4">
          <div className="flex items-center gap-2.5">
            <Film aria-hidden="true" className="h-4 w-4 text-rose-500" />
            <h2 id="export-modal-title" className="text-base font-semibold text-white">
              Export Video
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup dialog export"
            className="flex h-11 w-11 items-center justify-center rounded-lg border border-slate-500 text-slate-300 transition-colors hover:bg-[#1C2130] hover:text-white"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* Render Engine Selector */}
          <div>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span id="export-engine-label" className="font-medium text-slate-300">
                Engine Render
              </span>
              <span className="inline-flex items-center gap-3 font-mono tabular-nums text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Clock aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  {formatTimestamp(durationSec)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Smartphone aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  {isWidescreen ? '16:9 Widescreen' : '9:16 Vertical'}
                </span>
              </span>
            </div>
            <div
              role="group"
              aria-labelledby="export-engine-label"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            >
              <button
                type="button"
                disabled={isBusy || !canUseServer}
                aria-pressed={activeEngine === 'server-ffmpeg'}
                onClick={() => setEngine('server-ffmpeg')}
                className={`min-h-11 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                  activeEngine === 'server-ffmpeg'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : canUseServer
                      ? 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                      : 'cursor-not-allowed border-slate-700 bg-[#0B0D13] text-slate-500 opacity-65'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Server aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Server FFmpeg (Skia)
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {!styleSupportsServer
                    ? 'Khusus Style 1, 2, 4, 6, & 7 (non-WebGL)'
                    : !serverAvailable
                      ? 'Server FFmpeg tidak tersedia'
                      : 'Nol lag di HP · Bloom & H.264 studio'}
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                aria-pressed={activeEngine === 'browser-local'}
                onClick={() => setEngine('browser-local')}
                className={`min-h-11 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                  activeEngine === 'browser-local'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-semibold">
                  <Cpu aria-hidden="true" className="h-3.5 w-3.5 text-slate-300" />
                  Browser Lokal
                </div>
                <div className="mt-1 text-[11px] text-slate-400">
                  {webCodecsAvailable
                    ? 'WebCodecs di perangkat ini'
                    : 'MediaRecorder perangkat ini'}
                </div>
              </button>
            </div>
          </div>

          {/* FFmpeg Post-FX Mastering Preset (only for Server FFmpeg) */}
          {activeEngine === 'server-ffmpeg' && (
            <div>
              <span
                id="export-postfx-label"
                className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-300"
              >
                <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                Mastering Filter FFmpeg
              </span>
              <div
                role="group"
                aria-labelledby="export-postfx-label"
                className="grid grid-cols-1 gap-2 sm:grid-cols-3"
              >
                {FFMPEG_POSTFX_OPTIONS.map((fx) => (
                  <button
                    key={fx.id}
                    type="button"
                    disabled={isBusy}
                    aria-pressed={ffmpegPostFx === fx.id}
                    onClick={() => setFfmpegPostFx(fx.id)}
                    className={`min-h-11 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      ffmpegPostFx === fx.id
                        ? 'border-rose-500 bg-rose-500/10 text-white'
                        : 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                    }`}
                  >
                    <div className="text-xs font-semibold">{fx.label}</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-slate-400">
                      {fx.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Format Picker */}
          <div>
            <span id="export-format-label" className="mb-2 block text-xs font-medium text-slate-300">
              Format Video
            </span>
            <div
              role="group"
              aria-labelledby="export-format-label"
              className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
            >
              <button
                type="button"
                disabled={isBusy}
                aria-pressed={format === 'mp4'}
                onClick={() => setFormat('mp4')}
                className={`min-h-11 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                  format === 'mp4'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-semibold">MP4 (H.264 + AAC)</div>
                <div className="mt-1 inline-flex items-center gap-1 text-[11px] text-slate-400">
                  <Zap aria-hidden="true" className="h-3 w-3 text-rose-400" />
                  {activeEngine === 'server-ffmpeg'
                    ? 'x264 CRF 17 · TikTok / Reels'
                    : webCodecsAvailable
                      ? 'Frame-accurate zero lag'
                      : 'Universal TikTok / Reels'}
                </div>
              </button>

              <button
                type="button"
                disabled={isBusy}
                aria-pressed={format === 'webm'}
                onClick={() => setFormat('webm')}
                className={`min-h-11 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                  format === 'webm'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-semibold">WebM (VP9 + Opus)</div>
                <div className="mt-0.5 text-[11px] text-slate-400">
                  Ukuran file lebih ringan
                </div>
              </button>
            </div>
          </div>

          {/* Resolution */}
          <div>
            <span id="export-res-label" className="mb-2 block text-xs font-medium text-slate-300">
              Resolusi
            </span>
            <div
              role="group"
              aria-labelledby="export-res-label"
              className="grid grid-cols-1 gap-2 sm:grid-cols-3"
            >
              {resOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={resId === opt.id}
                  onClick={() => setResId(opt.id)}
                  className={`min-h-11 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    resId === opt.id
                      ? 'border-rose-500 bg-rose-500/10 text-white'
                      : 'border-slate-500 bg-[#0D1017] text-slate-300 hover:border-slate-300'
                  }`}
                >
                  <div className="font-mono text-xs font-semibold tabular-nums">
                    {opt.label}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {opt.sub}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Frame Rate */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div id="export-fps-label" className="text-xs font-medium text-slate-300">
              Frame Rate
            </div>
            <div
              role="group"
              aria-labelledby="export-fps-label"
              className="flex items-center gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1"
            >
              {([30, 60] as const).map((rate) => (
                <button
                  key={rate}
                  type="button"
                  disabled={isBusy}
                  aria-pressed={fps === rate}
                  onClick={() => setFps(rate)}
                  className={`min-h-11 rounded-md px-3.5 py-2 font-mono text-xs font-medium tabular-nums transition-colors ${
                    fps === rate
                      ? 'bg-[#252B3D] text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {rate} fps
                </button>
              ))}
            </div>
          </div>

          {/* Live Render Progress */}
          {progress.phase !== 'idle' && (
            <div className="rounded-xl border border-slate-500 bg-[#0D1017] p-4">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span
                  className={
                    progress.phase === 'error'
                      ? 'font-medium text-rose-400'
                      : progress.phase === 'done'
                        ? 'font-medium text-emerald-400'
                        : 'text-slate-200'
                  }
                >
                  {progress.message}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-slate-300">
                  {progress.percent}%
                </span>
              </div>

              <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-[#1C2130]">
                <div
                  className={`h-full transition-all duration-150 ${
                    progress.phase === 'error'
                      ? 'bg-rose-500'
                      : progress.phase === 'done'
                        ? 'bg-emerald-500'
                        : 'bg-rose-500'
                  }`}
                  style={{ width: `${progress.percent}%` }}
                />
              </div>

              {progress.phase === 'done' && progress.outputUrl && (
                <div className="mt-4 space-y-3">
                  <video
                    src={progress.outputUrl}
                    width={selectedRes.width}
                    height={selectedRes.height}
                    controls
                    playsInline
                    className={`mx-auto max-h-60 w-auto rounded-lg border border-slate-500 bg-black ${
                      isWidescreen ? 'aspect-[16/9]' : 'aspect-[9/16]'
                    }`}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="inline-flex min-w-0 items-center gap-2 font-mono text-xs text-slate-400">
                      <span className="truncate">{progress.outputFilename}</span>
                      <span className="inline-flex shrink-0 items-center gap-1 text-slate-300">
                        <HardDrive aria-hidden="true" className="h-3 w-3 text-slate-400" />
                        {progress.outputSizeMb} MB
                      </span>
                    </span>
                    <a
                      href={progress.outputUrl}
                      download={progress.outputFilename}
                      className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 whitespace-nowrap shrink-0"
                    >
                      <Download aria-hidden="true" className="h-3.5 w-3.5" />
                      Download Video
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Footer */}
          <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#1E2332] pt-4">
            {isBusy ? (
              <button
                type="button"
                onClick={handleCancel}
                className="min-h-11 rounded-lg border border-rose-500/70 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 whitespace-nowrap shrink-0"
              >
                Batalkan Render
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleClose}
                  className="min-h-11 rounded-lg border border-slate-500 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1A1F2E] whitespace-nowrap shrink-0"
                >
                  Tutup
                </button>
                <button
                  type="button"
                  onClick={handleStart}
                  className="min-h-11 rounded-lg bg-rose-600 px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  {activeEngine === 'server-ffmpeg'
                    ? progress.phase === 'done'
                      ? `Render Server Lagi (${format.toUpperCase()})`
                      : `Render Server FFmpeg (${format.toUpperCase()})`
                    : progress.phase === 'done'
                      ? `Render Lokal Lagi (${format.toUpperCase()})`
                      : `Render Lokal (${format.toUpperCase()})`}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
