import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Code2,
  Diamond,
  Eye,
  Palette,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import {
  CueDisplayStyle,
  CueKeyframe,
  KeyframeEasing,
  LyricCue,
  THEME_PALETTES,
  ThemePhaseId,
} from '../types/studio';
import { compileLyricToJs, formatTimestamp } from '../engine/lyricToJs';
import {
  createKeyframe,
  evaluateCueKeyframes,
  KEYFRAME_PRESETS,
} from '../engine/keyframeEvaluator';

interface CueEditorListProps {
  cues: LyricCue[];
  activeCueIndex: number;
  currentTime: number;
  onUpdateCue: (id: string, patch: Partial<LyricCue>) => void;
  onSeekToCue: (time: number) => void;
}

const STYLE_OPTIONS: { value: CueDisplayStyle; label: string }[] = [
  { value: 'comment', label: 'Comment' },
  { value: 'code', label: 'JS Code' },
  { value: 'card', label: 'Climax Card' },
];

const THEME_OPTIONS: ThemePhaseId[] = ['rose', 'amber', 'cyan', 'gold', 'emerald'];

const EASING_OPTIONS: { value: KeyframeEasing; label: string }[] = [
  { value: 'linear', label: 'Linear' },
  { value: 'ease-in', label: 'Ease In' },
  { value: 'ease-out', label: 'Ease Out' },
  { value: 'ease-in-out', label: 'Smooth' },
];

interface CueKeyframeEditorProps {
  cue: LyricCue;
  currentTime: number;
  onChangeKeyframes: (next: CueKeyframe[]) => void;
  onSeekToTime: (time: number) => void;
}

const CueKeyframeEditor: React.FC<CueKeyframeEditorProps> = ({
  cue,
  currentTime,
  onChangeKeyframes,
  onSeekToTime,
}) => {
  const sorted = useMemo(
    () => [...(cue.keyframes || [])].sort((a, b) => a.time - b.time),
    [cue.keyframes]
  );
  const [selectedKfId, setSelectedKfId] = useState<string | null>(
    sorted[0]?.id ?? null
  );

  const activeKf =
    sorted.find((k) => k.id === selectedKfId) || sorted[0] || null;

  const cueDur = Math.max(0.4, cue.endTime - cue.startTime);
  const playheadNorm =
    currentTime >= cue.startTime && currentTime <= cue.endTime
      ? Math.max(0, Math.min(1, (currentTime - cue.startTime) / cueDur))
      : null;

  const commitKeyframes = (nextList: CueKeyframe[], selectId?: string | null) => {
    const ordered = [...nextList].sort((a, b) => a.time - b.time);
    onChangeKeyframes(ordered);
    if (selectId !== undefined) {
      setSelectedKfId(selectId);
    }
  };

  const handleAddKeyframe = (atTime?: number) => {
    if (sorted.length === 0) {
      // Create intuitive Start (0%) + End (100%) pair right away so interpolation works immediately!
      const startKf = createKeyframe(0, {
        blurIntensity: 0.65,
        glowScale: 0.85,
        zoomScale: 0.96,
        easing: 'linear',
      });
      const endKf = createKeyframe(1, {
        blurIntensity: 0,
        glowScale: 1.55,
        zoomScale: 1.08,
        easing: 'ease-in-out',
      });
      commitKeyframes([startKf, endKf], endKf.id);
      onSeekToTime(cue.startTime + cueDur * 0.5);
      return;
    }

    const targetTime =
      atTime !== undefined
        ? Math.max(0, Math.min(1, Math.round(atTime * 100) / 100))
        : playheadNorm !== null
          ? Math.round(playheadNorm * 100) / 100
          : sorted.length === 1
            ? sorted[0].time < 0.5
              ? 1
              : 0
            : 0.5;

    const sampled = evaluateCueKeyframes(sorted, targetTime);
    const created = createKeyframe(targetTime, {
      blurIntensity: Math.round(sampled.blurIntensity * 100) / 100,
      glowScale: Math.round(sampled.glowScale * 100) / 100,
      zoomScale: Math.round(sampled.zoomScale * 100) / 100,
      rgbSplit: Math.round(sampled.rgbSplit * 100) / 100,
      textOpacity: Math.round(sampled.textOpacity * 100) / 100,
      easing: 'ease-in-out',
    });
    commitKeyframes([...sorted, created], created.id);
    onSeekToTime(cue.startTime + targetTime * cueDur);
  };

  const handleUpdateSelected = (patch: Partial<CueKeyframe>) => {
    if (!activeKf) return;
    const updated = sorted.map((k) =>
      k.id === activeKf.id ? { ...k, ...patch } : k
    );
    commitKeyframes(updated, activeKf.id);
  };

  const handleDeleteSelected = () => {
    if (!activeKf) return;
    const remaining = sorted.filter((k) => k.id !== activeKf.id);
    commitKeyframes(remaining, remaining[0]?.id ?? null);
  };

  const handleApplyPreset = (presetId: string) => {
    const def = KEYFRAME_PRESETS.find((p) => p.id === presetId);
    if (!def) return;
    const list = def.build();
    commitKeyframes(list, list[1]?.id ?? list[0]?.id ?? null);
    onSeekToTime(cue.startTime + cueDur * 0.5);
  };

  // Sample smooth SVG sparkline curves for Glow Scale (rose) & Blur Intensity (sky)
  const curvePaths = useMemo(() => {
    if (sorted.length === 0) return { glow: '', blur: '' };
    const samples = 36;
    const glowPts: string[] = [];
    const blurPts: string[] = [];
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const ev = evaluateCueKeyframes(sorted, t);
      const x = t * 100;
      const glowNorm = Math.max(0, Math.min(1, (ev.glowScale - 0.2) / 2.2));
      const yGlow = 34 - glowNorm * 28;
      const yBlur = 34 - Math.max(0, Math.min(1, ev.blurIntensity)) * 28;
      glowPts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${yGlow.toFixed(2)}`);
      blurPts.push(`${i === 0 ? 'M' : 'L'} ${x.toFixed(2)} ${yBlur.toFixed(2)}`);
    }
    return { glow: glowPts.join(' '), blur: blurPts.join(' ') };
  }, [sorted]);

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    onSeekToTime(cue.startTime + pct * cueDur);
  };

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const curNorm = playheadNorm ?? activeKf?.time ?? 0;
    const step = e.shiftKey ? 0.1 : 0.05;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeekToTime(cue.startTime + Math.max(0, curNorm - step) * cueDur);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeekToTime(cue.startTime + Math.min(1, curNorm + step) * cueDur);
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSeekToTime(cue.startTime);
    } else if (e.key === 'End') {
      e.preventDefault();
      onSeekToTime(cue.endTime);
    }
  };

  return (
    <div className="space-y-3 border-t border-[#1E2332] pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
          <span className="text-xs font-semibold text-slate-200">
            Effect Keyframes
          </span>
          <span className="font-mono text-[11px] tabular-nums text-slate-400">
            {sorted.length > 0 ? `${sorted.length} points` : 'Static'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handleAddKeyframe()}
            className="inline-flex min-h-11 items-center gap-1 rounded-md bg-rose-600 px-3 text-[11px] font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
          >
            <Plus aria-hidden="true" className="h-3.5 w-3.5" />
            {sorted.length === 0 ? 'Add Keyframes' : 'Add Keyframe'}
          </button>
          {sorted.length > 0 && (
            <button
              type="button"
              onClick={() => commitKeyframes([], null)}
              className="inline-flex min-h-11 items-center gap-1 rounded-md border border-slate-500 bg-[#121621] px-3 text-[11px] text-slate-200 transition-colors hover:border-slate-300 hover:text-white whitespace-nowrap shrink-0"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              Reset
            </button>
          )}
        </div>
      </div>

      {/* 1-Click Keyframe Curve Presets */}
      <div className="flex flex-wrap items-center gap-1.5">
        {KEYFRAME_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => handleApplyPreset(preset.id)}
            className="min-h-11 rounded-md border border-slate-500 bg-[#121621] px-3 py-2 text-[11px] font-medium text-slate-200 transition-colors hover:border-rose-500 hover:text-white whitespace-nowrap shrink-0"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {sorted.length > 0 && (
        <div className="space-y-3">
          {/* Interactive 0% -> 100% Keyframe Track with SVG Curve Preview */}
          <div className="space-y-1.5">
            <div
              onClick={handleTrackClick}
              onKeyDown={handleTrackKeyDown}
              role="slider"
              tabIndex={0}
              aria-label={`Keyframe timeline for cue ${cue.index}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((playheadNorm ?? activeKf?.time ?? 0) * 100)}
              className="relative h-12 cursor-pointer select-none overflow-hidden rounded-lg border border-slate-500 bg-[#090C12]"
            >
              {/* Subtle vertical 25% / 50% / 75% grid lines */}
              <div className="pointer-events-none absolute inset-y-0 left-1/4 w-px bg-[#181D2B]" />
              <div className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-[#1E2435]" />
              <div className="pointer-events-none absolute inset-y-0 left-3/4 w-px bg-[#181D2B]" />

              {/* Interpolated Glow (rose) & Blur (sky) curve preview */}
              <svg
                viewBox="0 0 100 40"
                preserveAspectRatio="none"
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full"
              >
                <path
                  d={curvePaths.blur}
                  fill="none"
                  stroke="#38bdf8"
                  strokeOpacity={0.75}
                  strokeWidth={1.3}
                  vectorEffect="non-scaling-stroke"
                />
                <path
                  d={curvePaths.glow}
                  fill="none"
                  stroke="#f43f8e"
                  strokeOpacity={0.9}
                  strokeWidth={1.6}
                  vectorEffect="non-scaling-stroke"
                />
              </svg>

              {/* Live playhead indicator if preview is inside this cue */}
              {playheadNorm !== null && (
                <div
                  className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/85"
                  style={{ left: `${playheadNorm * 100}%` }}
                />
              )}

              {/* Clickable Keyframe Diamond Markers (44x44px hit target) */}
              {sorted.map((kf) => {
                const isSel = activeKf?.id === kf.id;
                return (
                  <button
                    key={kf.id}
                    type="button"
                    aria-label={`Select keyframe at ${Math.round(kf.time * 100)}%`}
                    aria-pressed={isSel}
                    title={`Keyframe at ${Math.round(kf.time * 100)}%`}
                    onClick={(ev) => {
                      ev.stopPropagation();
                      setSelectedKfId(kf.id);
                      onSeekToTime(cue.startTime + kf.time * cueDur);
                    }}
                    style={{ left: `${Math.max(4, Math.min(96, kf.time * 100))}%` }}
                    className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 flex h-11 w-11 items-center justify-center rounded-full transition-transform ${
                      isSel
                        ? 'scale-110 text-rose-400'
                        : 'text-slate-300 hover:scale-105 hover:text-white'
                    }`}
                  >
                    <Diamond
                      aria-hidden="true"
                      className={`h-3.5 w-3.5 ${
                        isSel ? 'fill-rose-500 text-white' : 'fill-[#121621] text-slate-300'
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-400">
              <span>0% ({formatTimestamp(cue.startTime)})</span>
              <span className="inline-flex items-center gap-3 font-sans text-[11px]">
                <span className="inline-flex items-center gap-1 text-rose-400">
                  <span className="h-1.5 w-3 rounded-full bg-rose-500" />
                  Glow
                </span>
                <span className="inline-flex items-center gap-1 text-sky-400">
                  <span className="h-1.5 w-3 rounded-full bg-sky-400" />
                  Blur
                </span>
              </span>
              <span>100% ({formatTimestamp(cue.endTime)})</span>
            </div>
          </div>

          {/* Selected Keyframe Inspector */}
          {activeKf && (
            <div className="space-y-3 rounded-lg border border-[#1E2332] bg-[#111520] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <Diamond aria-hidden="true" className="h-3.5 w-3.5 fill-rose-500 text-rose-400" />
                  <span className="font-medium text-white">
                    Keyframe #{sorted.findIndex((k) => k.id === activeKf.id) + 1}
                  </span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {Math.round(activeKf.time * 100)}% ({formatTimestamp(cue.startTime + activeKf.time * cueDur)})
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSeekToTime(cue.startTime + activeKf.time * cueDur)
                    }
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-slate-500 bg-[#0D1017] px-3 text-[11px] text-slate-200 transition-colors hover:border-rose-500 hover:text-white whitespace-nowrap shrink-0"
                  >
                    <Eye aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={handleDeleteSelected}
                    aria-label="Delete selected keyframe"
                    title="Delete keyframe"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-md border border-slate-500 bg-[#0D1017] text-slate-300 transition-colors hover:border-rose-500 hover:text-rose-400"
                  >
                    <Trash2 aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* Time Position + Easing Row */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-pos-${cue.id}`} className="text-slate-300">
                      Position in Lyric
                    </label>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(activeKf.time * 100)}%
                    </span>
                  </div>
                  <input
                    id={`kf-pos-${cue.id}`}
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={activeKf.time}
                    onChange={(e) => {
                      const nextT = parseFloat(e.target.value);
                      handleUpdateSelected({ time: nextT });
                      onSeekToTime(cue.startTime + nextT * cueDur);
                    }}
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>

                <div>
                  <span
                    id={`kf-easing-${cue.id}`}
                    className="mb-1 block text-[11px] text-slate-300"
                  >
                    Easing Curve
                  </span>
                  <div
                    role="group"
                    aria-labelledby={`kf-easing-${cue.id}`}
                    className="flex flex-wrap items-center gap-1 rounded-md border border-slate-500 bg-[#0B0E14] p-1"
                  >
                    {EASING_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={activeKf.easing === opt.value}
                        onClick={() => handleUpdateSelected({ easing: opt.value })}
                        className={`min-h-11 flex-1 rounded px-2 py-2 text-[11px] font-medium whitespace-nowrap transition-colors ${
                          activeKf.easing === opt.value
                            ? 'bg-[#252B3D] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Effect Interpolation Parameters */}
              <div className="grid grid-cols-1 gap-3 border-t border-[#1C2130] pt-3 sm:grid-cols-2">
                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-blur-${cue.id}`} className="text-slate-300">
                      Blur Intensity
                    </label>
                    <span className="font-mono tabular-nums text-sky-400">
                      {Math.round(activeKf.blurIntensity * 100)}%
                    </span>
                  </div>
                  <input
                    id={`kf-blur-${cue.id}`}
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={activeKf.blurIntensity}
                    onChange={(e) =>
                      handleUpdateSelected({ blurIntensity: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-sky-400"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-glow-${cue.id}`} className="text-slate-300">
                      Glow Scale
                    </label>
                    <span className="font-mono tabular-nums text-rose-400">
                      {activeKf.glowScale.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    id={`kf-glow-${cue.id}`}
                    type="range"
                    min={0.2}
                    max={2.4}
                    step={0.05}
                    value={activeKf.glowScale}
                    onChange={(e) =>
                      handleUpdateSelected({ glowScale: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-zoom-${cue.id}`} className="text-slate-300">
                      Zoom Scale
                    </label>
                    <span className="font-mono tabular-nums text-slate-300">
                      {activeKf.zoomScale.toFixed(2)}×
                    </span>
                  </div>
                  <input
                    id={`kf-zoom-${cue.id}`}
                    type="range"
                    min={0.85}
                    max={1.35}
                    step={0.01}
                    value={activeKf.zoomScale}
                    onChange={(e) =>
                      handleUpdateSelected({ zoomScale: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-rgb-${cue.id}`} className="text-slate-300">
                      RGB Split
                    </label>
                    <span className="font-mono tabular-nums text-slate-300">
                      {Math.round(activeKf.rgbSplit * 100)}%
                    </span>
                  </div>
                  <input
                    id={`kf-rgb-${cue.id}`}
                    type="range"
                    min={0}
                    max={2}
                    step={0.05}
                    value={activeKf.rgbSplit}
                    onChange={(e) =>
                      handleUpdateSelected({ rgbSplit: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>

                <div className="sm:col-span-2">
                  <div className="mb-1 flex items-center justify-between text-[11px]">
                    <label htmlFor={`kf-opacity-${cue.id}`} className="text-slate-300">
                      Text Opacity
                    </label>
                    <span className="font-mono tabular-nums text-slate-300">
                      {Math.round(activeKf.textOpacity * 100)}%
                    </span>
                  </div>
                  <input
                    id={`kf-opacity-${cue.id}`}
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.02}
                    value={activeKf.textOpacity}
                    onChange={(e) =>
                      handleUpdateSelected({ textOpacity: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const CueEditorList: React.FC<CueEditorListProps> = ({
  cues,
  activeCueIndex,
  currentTime,
  onUpdateCue,
  onSeekToCue,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(cues[0]?.id ?? null);

  if (cues.length === 0) {
    return (
      <div
        lang="en"
        className="rounded-xl border border-[#222736] bg-[#11141C] p-6 text-center"
      >
        <p className="text-sm font-medium text-slate-300">No LRC cues</p>
      </div>
    );
  }

  return (
    <div
      lang="en"
      className="divide-y divide-[#1E2332] overflow-hidden rounded-xl border border-[#222736] bg-[#11141C]"
    >
      {cues.map((cue, idx) => {
        const isActive = idx === activeCueIndex;
        const isExpanded = expandedId === cue.id;
        const pal = THEME_PALETTES[cue.theme];
        const kfCount = cue.keyframes?.length || 0;

        return (
          <div
            key={cue.id}
            className={`transition-colors ${
              isActive ? 'bg-[#171B26]' : 'hover:bg-[#141822]'
            }`}
          >
            {/* Compact header row */}
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3 px-3 sm:px-4 py-3">
              <button
                type="button"
                onClick={() => onSeekToCue(cue.startTime + 0.02)}
                aria-label={`Jump preview to cue ${cue.index}`}
                title="Jump preview to this cue"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-500 bg-[#0E1118] text-slate-200 transition-colors hover:border-rose-500 hover:text-white"
              >
                <Play aria-hidden="true" className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                aria-expanded={isExpanded}
                onClick={() => setExpandedId(isExpanded ? null : cue.id)}
                className="min-h-11 min-w-0 flex-1 text-left"
              >
                <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
                  <span className="font-mono tabular-nums text-slate-300">
                    #{String(cue.index).padStart(2, '0')}
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                    <Clock aria-hidden="true" className="h-3 w-3 text-slate-400" />
                    {formatTimestamp(cue.startTime)}
                  </span>
                  <span className="inline-flex items-center gap-1" style={{ color: pal.stringColor }}>
                    <Code2 aria-hidden="true" className="h-3 w-3" />
                    {cue.displayStyle === 'comment'
                      ? 'Comment'
                      : cue.displayStyle === 'card'
                        ? 'Climax Card'
                        : 'JS Code'}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Palette aria-hidden="true" className="h-3 w-3 text-slate-400" />
                    {pal.label}
                  </span>
                  {kfCount > 0 && (
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums text-rose-400">
                      <Diamond aria-hidden="true" className="h-3 w-3 fill-rose-500/40" />
                      {kfCount} kf
                    </span>
                  )}
                </div>
                <div className="mt-1 truncate font-mono text-xs text-slate-100">
                  {cue.displayStyle === 'comment'
                    ? `// ${cue.rawText}`
                    : cue.jsCode}
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExpandedId(isExpanded ? null : cue.id)}
                aria-expanded={isExpanded}
                aria-label={isExpanded ? 'Collapse cue details' : 'Expand cue details'}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-500 text-slate-300 transition-colors hover:bg-[#1D2230] hover:text-white"
              >
                {isExpanded ? (
                  <ChevronDown aria-hidden="true" className="h-4 w-4" />
                ) : (
                  <ChevronRight aria-hidden="true" className="h-4 w-4" />
                )}
              </button>
            </div>

            {/* Expanded editor fields */}
            {isExpanded && (
              <div className="space-y-4 border-t border-[#1E2332] bg-[#0D1017] px-3 sm:px-4 py-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  {/* Style selector */}
                  <div
                    role="group"
                    aria-label={`Display style for cue ${cue.index}`}
                    className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-500 bg-[#141824] p-1"
                  >
                    {STYLE_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        aria-pressed={cue.displayStyle === opt.value}
                        onClick={() => onUpdateCue(cue.id, { displayStyle: opt.value })}
                        className={`min-h-11 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          cue.displayStyle === opt.value
                            ? 'bg-[#252B3D] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {/* Theme color selector */}
                  <div className="flex items-center gap-2">
                    <span id={`cue-phase-${cue.id}`} className="text-xs text-slate-300">
                      Phase
                    </span>
                    <div
                      role="group"
                      aria-labelledby={`cue-phase-${cue.id}`}
                      className="flex items-center gap-0.5"
                    >
                      {THEME_OPTIONS.map((th) => {
                        const tp = THEME_PALETTES[th];
                        const selected = cue.theme === th;
                        return (
                          <button
                            key={th}
                            type="button"
                            aria-label={`Set theme phase to ${tp.label}`}
                            aria-pressed={selected}
                            title={tp.label}
                            onClick={() => onUpdateCue(cue.id, { theme: th })}
                            className="flex h-11 w-11 items-center justify-center rounded-full"
                          >
                            <span
                              className={`h-6 w-6 rounded-full border transition-transform ${
                                selected
                                  ? 'scale-110 border-white ring-2 ring-white/40'
                                  : 'border-slate-400/60 opacity-80 hover:opacity-100'
                              }`}
                              style={{ backgroundColor: tp.accent }}
                            />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Per-Cue Effect Keyframe Timeline & Interpolation Controls */}
                <CueKeyframeEditor
                  cue={cue}
                  currentTime={currentTime}
                  onChangeKeyframes={(next) =>
                    onUpdateCue(cue.id, { keyframes: next })
                  }
                  onSeekToTime={onSeekToCue}
                />

                {/* Direct JS Code input */}
                <div className="border-t border-[#1E2332] pt-4">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={`cue-js-${cue.id}`}
                      className="text-xs font-medium text-slate-300"
                    >
                      JavaScript Expression
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateCue(cue.id, {
                          jsCode: compileLyricToJs(cue.rawText),
                        })
                      }
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-slate-500 px-2.5 text-xs text-slate-300 transition-colors hover:border-rose-400 hover:text-rose-300"
                    >
                      <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                      Re-generate from lyric
                    </button>
                  </div>
                  <input
                    id={`cue-js-${cue.id}`}
                    type="text"
                    value={cue.jsCode}
                    onChange={(e) => onUpdateCue(cue.id, { jsCode: e.target.value })}
                    className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-3 py-2 font-mono text-xs text-slate-100 focus:border-rose-500"
                  />
                </div>

                {/* Original Lyric text */}
                <div>
                  <label
                    htmlFor={`cue-raw-${cue.id}`}
                    className="mb-1.5 block text-xs font-medium text-slate-300"
                  >
                    Lyric Text (Comment &amp; Card Mode)
                  </label>
                  <input
                    id={`cue-raw-${cue.id}`}
                    type="text"
                    value={cue.rawText}
                    onChange={(e) => onUpdateCue(cue.id, { rawText: e.target.value })}
                    className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-3 py-2 text-xs text-slate-200 focus:border-rose-500"
                  />
                </div>

                {/* Effects metadata grid */}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label
                      htmlFor={`cue-circle-${cue.id}`}
                      className="mb-1 block text-xs text-slate-300"
                    >
                      Circled Word
                    </label>
                    <input
                      id={`cue-circle-${cue.id}`}
                      type="text"
                      value={cue.circleWord}
                      placeholder="e.g. you"
                      onChange={(e) =>
                        onUpdateCue(cue.id, { circleWord: e.target.value })
                      }
                      className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-2.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`cue-highlight-${cue.id}`}
                      className="mb-1 block text-xs text-slate-300"
                    >
                      Highlight Word
                    </label>
                    <input
                      id={`cue-highlight-${cue.id}`}
                      type="text"
                      value={cue.highlightWord}
                      placeholder="e.g. sorry"
                      onChange={(e) =>
                        onUpdateCue(cue.id, { highlightWord: e.target.value })
                      }
                      className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-2.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`cue-squiggle-${cue.id}`}
                      className="mb-1 block text-xs text-slate-300"
                    >
                      Red Squiggle Token
                    </label>
                    <input
                      id={`cue-squiggle-${cue.id}`}
                      type="text"
                      value={cue.squiggleWord}
                      placeholder='e.g. "alright"'
                      onChange={(e) =>
                        onUpdateCue(cue.id, { squiggleWord: e.target.value })
                      }
                      className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-2.5 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                    />
                  </div>
                </div>

                {/* Bottom terminal status line */}
                <div>
                  <label
                    htmlFor={`cue-terminal-${cue.id}`}
                    className="mb-1.5 block text-xs text-slate-300"
                  >
                    Bottom Terminal Bar Line
                  </label>
                  <input
                    id={`cue-terminal-${cue.id}`}
                    type="text"
                    value={cue.terminalText}
                    onChange={(e) =>
                      onUpdateCue(cue.id, { terminalText: e.target.value })
                    }
                    className="h-11 w-full rounded-lg border border-slate-500 bg-[#121621] px-3 py-2 font-mono text-xs text-slate-200 focus:border-rose-500"
                  />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
