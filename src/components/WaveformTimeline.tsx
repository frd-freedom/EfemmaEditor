import React, { useEffect, useRef } from 'react';
import { Activity, Music, Zap } from 'lucide-react';
import { AudioAnalysis, LyricCue, THEME_PALETTES } from '../types/studio';
import { formatTimestamp } from '../engine/lyricToJs';

interface WaveformTimelineProps {
  analysis: AudioAnalysis | null;
  cues: LyricCue[];
  currentTime: number;
  duration: number;
  onSeek: (time: number) => void;
}

/**
 * Low-end optimized Waveform Timeline:
 * Pre-bakes the unplayed & played static waveform layers onto offscreen canvases ONLY when
 * audio/cues/width change. Playhead ticks do zero layout queries (no getBoundingClientRect)
 * and just blit 2 cached bitmaps + 1 vertical playhead line!
 */
export const WaveformTimeline: React.FC<WaveformTimelineProps> = React.memo(({
  analysis,
  cues,
  currentTime,
  duration,
  onSeek,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef(false);
  const sizeRef = useRef<{ cssW: number; cssH: number; dpr: number }>({
    cssW: 0,
    cssH: 0,
    dpr: 1,
  });
  const unplayedCacheRef = useRef<HTMLCanvasElement | null>(null);
  const playedCacheRef = useRef<HTMLCanvasElement | null>(null);

  const renderPlayhead = (tSec: number, totalSec: number) => {
    const canvas = canvasRef.current;
    const unplayed = unplayedCacheRef.current;
    const played = playedCacheRef.current;
    if (!canvas || !unplayed || !played) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const safeDur = Math.max(1, totalSec);
    const ratio = Math.max(0, Math.min(1, tSec / safeDur));
    const splitPx = Math.round(ratio * w);

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(unplayed, 0, 0);
    if (splitPx > 0) {
      ctx.drawImage(played, 0, 0, splitPx, h, 0, 0, splitPx, h);
    }

    const playW = Math.max(2, Math.round(2 * sizeRef.current.dpr));
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(Math.max(0, splitPx - Math.floor(playW * 0.5)), 0, playW, h);
  };

  // Rebuild static cached layers ONLY when audio, cues, duration, or container size changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rebuildCache = () => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const cssW = rect.width;
      const cssH = rect.height;
      const w = Math.round(cssW * dpr);
      const h = Math.round(cssH * dpr);

      sizeRef.current = { cssW, cssH, dpr };
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }

      const buildLayer = (barColor: string): HTMLCanvasElement => {
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d', { alpha: false });
        if (!octx) return off;

        octx.scale(dpr, dpr);
        octx.fillStyle = '#0D1017';
        octx.fillRect(0, 0, cssW, cssH);

        const safeDur = Math.max(1, duration);

        // Subtle cue phase regions along top 3px
        for (const cue of cues) {
          const x1 = (cue.startTime / safeDur) * cssW;
          const x2 = (Math.min(safeDur, cue.endTime) / safeDur) * cssW;
          const pal = THEME_PALETTES[cue.theme];
          octx.fillStyle = pal.accent;
          octx.globalAlpha = 0.65;
          octx.fillRect(x1, 0, Math.max(2, x2 - x1 - 1.5), 3);
        }
        octx.globalAlpha = 1;

        // Beat markers
        if (analysis && analysis.beatTimes.length > 0) {
          octx.fillStyle = 'rgba(148, 163, 184, 0.16)';
          for (const bt of analysis.beatTimes) {
            if (bt > safeDur) break;
            const bx = (bt / safeDur) * cssW;
            octx.fillRect(bx, 6, 1, cssH - 12);
          }
        }

        // Waveform bars
        const peaks = analysis?.waveformPeaks;
        const barCount = peaks ? peaks.length : 120;
        const barGap = 1.5;
        const barW = Math.max(1.5, (cssW - barCount * barGap) / barCount);
        const midY = cssH * 0.54;

        octx.fillStyle = barColor;
        for (let i = 0; i < barCount; i++) {
          const amp = peaks ? Math.max(0.08, peaks[i]) : 0.18 + 0.12 * Math.sin(i * 0.4);
          const barH = amp * (cssH * 0.66);
          const x = i * (barW + barGap);
          octx.fillRect(x, midY - barH * 0.5, barW, barH);
        }

        // Cue start tick markers
        octx.fillStyle = 'rgba(248, 250, 252, 0.45)';
        for (const cue of cues) {
          const cx = (cue.startTime / safeDur) * cssW;
          octx.fillRect(cx, 3, 1.5, 9);
        }

        return off;
      };

      unplayedCacheRef.current = buildLayer('#2C3448');
      playedCacheRef.current = buildLayer('#F43F5E');
      renderPlayhead(currentTime, duration);
    };

    rebuildCache();

    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(() => rebuildCache());
      ro.observe(canvas);
      return () => ro.disconnect();
    }
    return undefined;
  }, [analysis, cues, duration]);

  // Ultra-cheap playhead blit on currentTime ticks (zero layout thrash!)
  useEffect(() => {
    renderPlayhead(currentTime, duration);
  }, [currentTime, duration]);

  const seekFromEvent = (clientX: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    onSeek(ratio * Math.max(1, duration));
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const safeDur = Math.max(1, duration);
    const step = e.shiftKey ? 5 : 1;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      onSeek(Math.max(0, currentTime - step));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      onSeek(Math.min(safeDur, currentTime + step));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onSeek(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onSeek(safeDur);
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-xs text-slate-400">
        <span className="font-mono tabular-nums text-slate-200">
          {formatTimestamp(currentTime)}
        </span>
        <div className="flex min-w-0 items-center gap-2.5 px-2 text-slate-400">
          {analysis ? (
            <>
              <span className="inline-flex min-w-0 items-center gap-1">
                <Music aria-hidden="true" className="h-3 w-3 shrink-0 text-slate-400" />
                <span className="truncate">{analysis.fileName}</span>
              </span>
              <span className="inline-flex shrink-0 items-center gap-1 font-mono tabular-nums">
                <Activity aria-hidden="true" className="h-3 w-3 text-rose-400" />
                {analysis.bpm}
              </span>
              <span className="hidden shrink-0 items-center gap-1 font-mono tabular-nums sm:inline-flex">
                <Zap aria-hidden="true" className="h-3 w-3 text-slate-400" />
                {analysis.beatTimes.length}
              </span>
            </>
          ) : (
            <span>No audio loaded</span>
          )}
        </div>
        <span className="font-mono tabular-nums text-slate-400">
          {formatTimestamp(duration)}
        </span>
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label="Timeline seek audio"
        aria-valuemin={0}
        aria-valuemax={Math.round(Math.max(1, duration) * 100) / 100}
        aria-valuenow={Math.round(currentTime * 100) / 100}
        aria-valuetext={`${formatTimestamp(currentTime)} dari ${formatTimestamp(duration)}`}
        onKeyDown={handleKeyDown}
        className="relative h-14 w-full cursor-pointer overflow-hidden rounded-lg border border-slate-500 bg-[#0D1017] select-none touch-none"
        onPointerDown={(e) => {
          draggingRef.current = true;
          (e.currentTarget as HTMLDivElement).setPointerCapture(e.pointerId);
          seekFromEvent(e.clientX);
        }}
        onPointerMove={(e) => {
          if (draggingRef.current) {
            seekFromEvent(e.clientX);
          }
        }}
        onPointerUp={() => {
          draggingRef.current = false;
        }}
      >
        <canvas ref={canvasRef} aria-hidden="true" className="block h-full w-full" />
      </div>
    </div>
  );
});
