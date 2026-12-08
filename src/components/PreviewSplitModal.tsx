import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Box,
  Check,
  ChevronLeft,
  Droplets,
  Gauge,
  Heart,
  HeartPulse,
  Image as ImageIcon,
  Layers,
  ListMusic,
  Maximize2,
  Minimize2,
  Monitor,
  Music,
  Pause,
  Play,
  RotateCcw,
  Smile,
  Sparkles,
  SquareStack,
  Video,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  AudioAnalysis,
  ConversionMode,
  DEFAULT_CUSTOM_STYLE,
  EffectSettings,
  LyricCue,
  PerformancePreset,
} from '../types/studio';
import { formatTimestamp } from '../engine/lyricToJs';
import { useDialogA11y } from '../hooks/useDialogA11y';
import { WaveformTimeline } from './WaveformTimeline';
import { StyleEditorPanel, StyleToolId } from './StyleEditorPanel';
import { CueEditorList } from './CueEditorList';

export type PreviewSheetTab = 'dock' | StyleToolId | 'cues' | 'lrc';

interface PreviewSplitModalProps {
  open: boolean;
  initialSheet: PreviewSheetTab;
  onClose: () => void;
  onOpenExport: () => void;
  canvasSlot: React.ReactNode;
  effects: EffectSettings;
  preset: PerformancePreset;
  cues: LyricCue[];
  activeCueIndex: number;
  analysis: AudioAnalysis | null;
  currentTime: number;
  duration: number;
  isPlaying: boolean;
  isMuted: boolean;
  lrcText: string;
  conversionMode: ConversionMode;
  editorFileName: string;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (timeSec: number) => void;
  onPlayFrom: (timeSec: number) => void;
  onToggleMute: () => void;
  onChangeEffects: (patch: Partial<EffectSettings>) => void;
  onChangePreset: (preset: PerformancePreset) => void;
  onResetCamera: () => void;
  onUpdateCue: (id: string, patch: Partial<LyricCue>) => void;
  onLrcChange: (text: string) => void;
  onModeChange: (mode: ConversionMode) => void;
  onFileNameChange: (name: string) => void;
}

export const PreviewSplitModal: React.FC<PreviewSplitModalProps> = ({
  open,
  initialSheet,
  onClose,
  onOpenExport,
  canvasSlot,
  effects,
  preset,
  cues,
  activeCueIndex,
  analysis,
  currentTime,
  duration,
  isPlaying,
  isMuted,
  lrcText,
  conversionMode,
  editorFileName,
  onTogglePlay,
  onRestart,
  onSeek,
  onPlayFrom,
  onToggleMute,
  onChangeEffects,
  onChangePreset,
  onResetCamera,
  onUpdateCue,
  onLrcChange,
  onModeChange,
  onFileNameChange,
}) => {
  const [activeSheet, setActiveSheet] = useState<PreviewSheetTab>(initialSheet);
  const [expandedPreview, setExpandedPreview] = useState<boolean>(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  const isNeon = effects.videoStyle === 'neon-studio';
  const is3D = effects.videoStyle === 'macro-3d';
  const isWaifu = effects.videoStyle === 'vscode-waifu';
  const isTsEmoji = effects.videoStyle === 'ts-emoji-blur';
  const isCinema3d = effects.videoStyle === 'cinema-3d-code';
  const isHibiscus = effects.videoStyle === 'hibiscus-rain';
  const isSakuraJs = effects.videoStyle === 'sakura-js';
  const showCardTool = isNeon;

  useDialogA11y(open, dialogRef, onClose);

  useEffect(() => {
    if (open) {
      setActiveSheet(initialSheet);
      setExpandedPreview(false);
    }
  }, [open, initialSheet]);

  // Prevent background page scroll while modal is open
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [open]);

  // Keep Card Akhir hidden in Style 2 3D
  useEffect(() => {
    if (!showCardTool && activeSheet === 'card') {
      setActiveSheet('background');
    }
  }, [showCardTool, activeSheet]);

  const dockItems = useMemo(() => {
    const items: { id: Exclude<PreviewSheetTab, 'dock'>; label: string; icon: React.ReactNode }[] = [
      { id: 'background', label: 'Latar', icon: <ImageIcon aria-hidden="true" className="h-4 w-4" /> },
      { id: 'sparkle-circle', label: 'Sparkle', icon: <Sparkles aria-hidden="true" className="h-4 w-4" /> },
      { id: 'inout', label: 'In / Out', icon: <ArrowLeftRight aria-hidden="true" className="h-4 w-4" /> },
      { id: 'pulse', label: 'Denyut', icon: <HeartPulse aria-hidden="true" className="h-4 w-4" /> },
      { id: 'shatter', label: 'Pecah', icon: <Zap aria-hidden="true" className="h-4 w-4" /> },
      { id: 'camera', label: 'Kamera', icon: <Video aria-hidden="true" className="h-4 w-4" /> },
      { id: 'gfx', label: 'GFX', icon: <Layers aria-hidden="true" className="h-4 w-4" /> },
    ];
    if (showCardTool) {
      items.push({ id: 'card', label: 'Card Akhir', icon: <SquareStack aria-hidden="true" className="h-4 w-4" /> });
    }
    items.push(
      { id: 'cues', label: 'Cues', icon: <ListMusic aria-hidden="true" className="h-4 w-4" /> },
      { id: 'lrc', label: 'LRC', icon: <Music aria-hidden="true" className="h-4 w-4" /> },
      { id: 'performance', label: 'Performa', icon: <Gauge aria-hidden="true" className="h-4 w-4" /> }
    );
    return items;
  }, [showCardTool]);

  if (!open) return null;

  const isStyleTool =
    activeSheet !== 'dock' && activeSheet !== 'cues' && activeSheet !== 'lrc';
  const safeDur = Math.max(0.1, duration);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="split-preview-modal-title"
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 backdrop-blur-sm lg:p-4"
    >
      {/* Split Modal Container: Fullscreen on Mobile, Large Centered Split Popup on Desktop */}
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[#08090D] text-[#F8FAFC] lg:h-[92dvh] lg:max-w-[1220px] lg:rounded-2xl lg:border lg:border-slate-500 lg:shadow-2xl"
      >
        <h2 id="split-preview-modal-title" className="sr-only">
          Mode Preview Belah
        </h2>

        {/* Top Bar: wraps cleanly on narrow mobile viewports with zero horizontal overflow */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#1A1E2B] bg-[#0B0D13] px-3 py-2 sm:px-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-11 items-center gap-1 rounded-lg border border-slate-500 px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-[#171C28] hover:text-white whitespace-nowrap shrink-0"
          >
            <ChevronLeft aria-hidden="true" className="h-4 w-4" />
            <span>Kembali</span>
          </button>

          {/* Compact Style Switcher: scrolls safely on narrow phones without clipping top bar */}
          <div
            role="group"
            aria-label="Pilih style video"
            className="order-3 flex w-full items-center gap-1 overflow-x-auto rounded-lg border border-slate-500 bg-[#07090E] p-1 sm:order-2 sm:w-auto"
          >
            <button
              type="button"
              aria-pressed={isNeon}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'neon-studio' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isNeon
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles aria-hidden="true" className="h-3 w-3" />
              Neon
            </button>
            <button
              type="button"
              aria-pressed={is3D}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'macro-3d' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                is3D
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Box aria-hidden="true" className="h-3 w-3" />
              3D IDE
            </button>
            <button
              type="button"
              aria-pressed={isWaifu}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'vscode-waifu' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isWaifu
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor aria-hidden="true" className="h-3 w-3" />
              Waifu
            </button>
            <button
              type="button"
              aria-pressed={isTsEmoji}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'ts-emoji-blur' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isTsEmoji
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Smile aria-hidden="true" className="h-3 w-3" />
              TS Emoji
            </button>
            <button
              type="button"
              aria-pressed={isCinema3d}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'cinema-3d-code' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isCinema3d
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Video aria-hidden="true" className="h-3 w-3" />
              3D Cinema
            </button>
            <button
              type="button"
              aria-pressed={isHibiscus}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'hibiscus-rain' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isHibiscus
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Droplets aria-hidden="true" className="h-3 w-3" />
              Hibiscus
            </button>
            <button
              type="button"
              aria-pressed={isSakuraJs}
              onClick={() => {
                onResetCamera();
                onChangeEffects({ videoStyle: 'sakura-js' });
              }}
              className={`inline-flex min-h-11 flex-1 items-center justify-center gap-1 rounded-md px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors sm:flex-none ${
                isSakuraJs
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Heart aria-hidden="true" className="h-3 w-3" />
              Sakura JS
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenExport}
            className="order-2 inline-flex min-h-11 items-center rounded-lg bg-white px-4 text-xs font-semibold text-[#0B0D12] transition-colors hover:bg-slate-200 whitespace-nowrap shrink-0 sm:order-3"
          >
            Simpan
          </button>
        </div>

        {/* Main Split Body: Vertical Top/Bottom Split on Mobile & Tablet, Horizontal Left/Right Split on Desktop */}
        <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-12">
          {/* PREVIEW HALF (Top on Mobile, Left on Desktop) */}
          <div
            className={`flex min-h-0 flex-col bg-[#08090D] transition-all duration-200 lg:col-span-5 lg:border-r lg:border-[#1B2030] ${
              expandedPreview
                ? 'flex-[1_1_80%]'
                : activeSheet === 'dock'
                  ? 'h-[52%] shrink-0 lg:h-full'
                  : 'h-[44%] shrink-0 lg:h-full'
            }`}
          >
            {/* 9:16 Live Preview Viewport */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3 pt-2.5 pb-1.5">
              <div
                className={`relative overflow-hidden rounded-xl border border-slate-500 bg-[#06070B] shadow-2xl ${
                  isHibiscus ? 'w-full max-w-full aspect-[16/9]' : 'h-full max-h-full aspect-[9/16]'
                }`}
              >
                {canvasSlot}
              </div>
            </div>

            {/* Playback Scrubber Bar */}
            <div className="flex shrink-0 items-center gap-2 border-t border-[#141824] bg-[#0A0C12] px-3 py-2">
              <button
                type="button"
                onClick={onTogglePlay}
                aria-label={isPlaying ? 'Pause preview' : 'Play preview'}
                title={isPlaying ? 'Pause' : 'Play'}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-rose-600 text-white transition-colors hover:bg-rose-500"
              >
                {isPlaying ? (
                  <Pause aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <Play aria-hidden="true" className="h-4 w-4 translate-x-[0.5px]" />
                )}
              </button>

              <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-200">
                {formatTimestamp(currentTime)}
                <span className="text-slate-400">/{formatTimestamp(duration)}</span>
              </span>

              <input
                type="range"
                min={0}
                max={safeDur}
                step={0.05}
                value={Math.min(currentTime, safeDur)}
                onChange={(e) => onSeek(parseFloat(e.target.value))}
                aria-label="Seek video preview"
                className="h-2 min-w-[60px] flex-1 cursor-pointer appearance-none rounded-full bg-[#242B3D] accent-white"
              />

              <button
                type="button"
                onClick={onRestart}
                aria-label="Putar dari awal 00:00"
                title="Putar dari awal (00:00)"
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-500 text-slate-200 transition-colors hover:bg-[#171C28] hover:text-white"
              >
                <RotateCcw aria-hidden="true" className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={onToggleMute}
                aria-label={isMuted ? 'Nyalakan suara' : 'Bisukan suara'}
                aria-pressed={isMuted}
                title={isMuted ? 'Nyalakan suara' : 'Bisukan suara'}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-500 text-slate-200 transition-colors hover:bg-[#171C28] hover:text-white"
              >
                {isMuted ? (
                  <VolumeX aria-hidden="true" className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 aria-hidden="true" className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setExpandedPreview((v) => !v)}
                aria-label={expandedPreview ? 'Kembali ke mode belah' : 'Perbesar preview'}
                aria-pressed={expandedPreview}
                title={expandedPreview ? 'Kembali ke mode belah' : 'Perbesar preview'}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-500 text-slate-200 transition-colors hover:bg-[#171C28] hover:text-white lg:hidden"
              >
                {expandedPreview ? (
                  <Minimize2 aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <Maximize2 aria-hidden="true" className="h-4 w-4" />
                )}
              </button>
            </div>

            {/* Desktop-only Waveform Timeline pinned below preview on left column */}
            <div className="hidden shrink-0 border-t border-[#181D2B] bg-[#0B0E15] px-4 py-3 lg:block">
              <WaveformTimeline
                analysis={analysis}
                cues={cues}
                currentTime={currentTime}
                duration={duration}
                onSeek={onSeek}
              />
            </div>
          </div>

          {/* EDITOR SHEET HALF (Bottom on Mobile, Right on Desktop) */}
          <div
            className={`flex min-h-0 flex-1 flex-col border-t border-[#1E2332] bg-[#0C0F16] lg:col-span-7 lg:border-t-0 ${
              expandedPreview ? 'hidden lg:flex' : 'flex'
            }`}
          >
            {activeSheet === 'dock' ? (
              <div className="flex min-h-0 flex-1 flex-col justify-between overflow-y-auto p-3.5 space-y-3 lg:justify-start lg:space-y-4">
                <div className="space-y-3">
                  <div className="lg:hidden">
                    <WaveformTimeline
                      analysis={analysis}
                      cues={cues}
                      currentTime={currentTime}
                      duration={duration}
                      onSeek={onSeek}
                    />
                  </div>

                  {/* Quick Motion Sync & Reset Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E2332] bg-[#11151F] px-3 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs text-slate-300">
                      <Activity aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                      Tilt &amp; Blink
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <div
                        role="group"
                        aria-label="Mode gerak Tilt & Blink"
                        className="flex items-center gap-1 rounded-lg border border-slate-500 bg-[#090B11] p-1"
                      >
                        <button
                          type="button"
                          aria-pressed={effects.motionMode === 'beat-sync'}
                          onClick={() => onChangeEffects({ motionMode: 'beat-sync' })}
                          className={`min-h-11 rounded-md px-3 py-2 text-[11px] font-medium transition-colors ${
                            effects.motionMode === 'beat-sync'
                              ? 'bg-[#252B3D] text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Beat
                        </button>
                        <button
                          type="button"
                          aria-pressed={effects.motionMode === 'lyric-sync'}
                          onClick={() => onChangeEffects({ motionMode: 'lyric-sync' })}
                          className={`min-h-11 rounded-md px-3 py-2 text-[11px] font-medium transition-colors ${
                            effects.motionMode === 'lyric-sync'
                              ? 'bg-rose-600 text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          Lyric
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeEffects({
                            customStyle: DEFAULT_CUSTOM_STYLE,
                            starfield: true,
                            wordCircles: true,
                            beatCameraKick: true,
                            beatTiltSway: true,
                            beatFlicker: true,
                            beatRgbSplit: true,
                            redSquiggles: true,
                            autocompletePopup: true,
                            terminalBar: true,
                            scanlinesVignette: true,
                            softFocusOldLines: true,
                            cameraFollow: true,
                            ambientGlow: true,
                            beatSensitivity: 1.2,
                            tiltIntensity: 1.0,
                            cameraZoom: 1.08,
                            typingSpeedFactor: 0.84,
                          })
                        }
                        title="Reset semua efek ke default"
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-slate-500 bg-[#090B11] px-3 text-[11px] text-slate-200 hover:border-slate-300 hover:text-white"
                      >
                        <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                        Reset
                      </button>
                    </div>
                  </div>
                </div>

                {/* Bottom Icon Tool Dock */}
                <div className="border-t border-[#1A1F2E] pt-2.5">
                  <p className="mb-2 px-1 text-[11px] font-medium text-slate-400">
                    Pilih Menu Edit (Preview otomatis putar dari awal)
                  </p>
                  <div className="flex items-stretch gap-1.5 overflow-x-auto pb-1 lg:grid lg:grid-cols-4 lg:gap-2.5 lg:overflow-visible">
                    {dockItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveSheet(item.id)}
                        className="flex min-h-[56px] min-w-[72px] shrink-0 flex-col items-center justify-center gap-1.5 rounded-xl border border-slate-500 bg-[#11151F] px-2.5 py-2.5 text-[11px] font-medium text-slate-200 transition-colors hover:border-rose-500 hover:bg-[#171D2B] hover:text-white lg:py-4"
                      >
                        <span className="text-rose-400">{item.icon}</span>
                        <span className="whitespace-nowrap">{item.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="flex shrink-0 items-center gap-1 border-b border-[#1A1F2E] bg-[#0A0D13] px-2 py-1.5">
                  <div className="flex flex-1 items-center gap-1 overflow-x-auto">
                    {dockItems.map((item) => {
                      const active = activeSheet === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setActiveSheet(item.id)}
                          className={`relative min-h-11 shrink-0 whitespace-nowrap rounded-lg px-3 py-2 text-xs font-medium transition-colors ${
                            active
                              ? 'text-white'
                              : 'text-slate-300 hover:text-white'
                          }`}
                        >
                          {item.label}
                          {active && (
                            <span className="absolute bottom-1 left-2.5 right-2.5 h-0.5 rounded-full bg-rose-500" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveSheet('dock')}
                    aria-label="Selesai pilih efek dan kembali ke dock"
                    title="Selesai pilih efek"
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-500 text-white transition-colors hover:bg-[#1A2030]"
                  >
                    <Check aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>

                {/* Scrollable Tool Content Body */}
                <div className="min-h-0 flex-1 overflow-y-auto p-3">
                  {isStyleTool && (
                    <StyleEditorPanel
                      effects={effects}
                      preset={preset}
                      cues={cues}
                      duration={duration}
                      onChangeEffects={onChangeEffects}
                      onChangePreset={onChangePreset}
                      onResetCamera={onResetCamera}
                      onSeek={onSeek}
                      onPlayFrom={onPlayFrom}
                      controlledTool={activeSheet as StyleToolId}
                      onSelectTool={(t) => setActiveSheet(t)}
                      hideTopDock
                      compactGrid
                    />
                  )}

                  {activeSheet === 'cues' && (
                    <CueEditorList
                      cues={cues}
                      activeCueIndex={activeCueIndex}
                      currentTime={currentTime}
                      onUpdateCue={onUpdateCue}
                      onSeekToCue={onSeek}
                    />
                  )}

                  {activeSheet === 'lrc' && (
                    <div className="space-y-3 rounded-xl border border-[#222736] bg-[#11141C] p-3.5">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <span
                            id="split-code-rhythm-label"
                            className="mb-1 block text-[11px] font-medium text-slate-300"
                          >
                            Code Style Rhythm
                          </span>
                          <div
                            role="group"
                            aria-labelledby="split-code-rhythm-label"
                            className="flex items-center gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1"
                          >
                            <button
                              type="button"
                              aria-pressed={conversionMode === 'reference'}
                              onClick={() => onModeChange('reference')}
                              className={`min-h-11 flex-1 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                                conversionMode === 'reference'
                                  ? 'bg-[#252B3D] text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              Reference Mix
                            </button>
                            <button
                              type="button"
                              aria-pressed={conversionMode === 'all-code'}
                              onClick={() => onModeChange('all-code')}
                              className={`min-h-11 flex-1 rounded-md px-2.5 py-2 text-xs font-medium transition-colors ${
                                conversionMode === 'all-code'
                                  ? 'bg-[#252B3D] text-white'
                                  : 'text-slate-300 hover:text-white'
                              }`}
                            >
                              100% JS Code
                            </button>
                          </div>
                        </div>
                        <div>
                          <label
                            htmlFor="split-editor-tab-name"
                            className="mb-1 block text-[11px] font-medium text-slate-300"
                          >
                            Editor Tab Name
                          </label>
                          <input
                            id="split-editor-tab-name"
                            type="text"
                            value={editorFileName}
                            onChange={(e) => onFileNameChange(e.target.value)}
                            className="h-11 w-full rounded-lg border border-slate-500 bg-[#0D1017] px-3 font-mono text-xs text-slate-100 focus:border-rose-500"
                          />
                        </div>
                      </div>
                      <div>
                        <label
                          htmlFor="split-lrc-textarea"
                          className="mb-1 block text-[11px] font-medium text-slate-300"
                        >
                          Timestamped LRC Lyrics
                        </label>
                        <textarea
                          id="split-lrc-textarea"
                          value={lrcText}
                          onChange={(e) => onLrcChange(e.target.value)}
                          rows={7}
                          spellCheck={false}
                          className="w-full resize-y rounded-xl border border-slate-500 bg-[#0D1017] p-3 font-mono text-xs leading-relaxed text-slate-100 focus:border-rose-500"
                        />
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
