import React, { useEffect, useRef, useState } from 'react';
import { Check, Plus } from 'lucide-react';
import { getEffectPreviewGifUrl } from '../engine/gifPreviewGenerator';

interface GifEffectCardProps {
  gifKey: string;
  label: string;
  subtitle: string;
  active: boolean;
  onClick: () => void;
  paused?: boolean;
}

// Serialized idle queue so opening Style Editor NEVER freezes low-end phones with 14 simultaneous GIF encodes!
type GifTask = { key: string; cb: (url: string) => void; cancelled: boolean };
const gifQueue: GifTask[] = [];
let gifQueueRunning = false;

function scheduleNextGifTask() {
  if (gifQueueRunning) return;
  while (gifQueue.length > 0 && gifQueue[0].cancelled) {
    gifQueue.shift();
  }
  if (gifQueue.length === 0) return;

  gifQueueRunning = true;
  const run = () => {
    gifQueueRunning = false;
    while (gifQueue.length > 0 && gifQueue[0].cancelled) {
      gifQueue.shift();
    }
    const task = gifQueue.shift();
    if (task && !task.cancelled) {
      const url = getEffectPreviewGifUrl(task.key);
      if (url && !task.cancelled) {
        task.cb(url);
      }
    }
    if (gifQueue.length > 0) {
      scheduleNextGifTask();
    }
  };

  const ric =
    typeof window !== 'undefined'
      ? (window as unknown as {
          requestIdleCallback?: (fn: () => void, opts?: { timeout: number }) => number;
        }).requestIdleCallback
      : undefined;

  if (typeof ric === 'function') {
    ric(run, { timeout: 140 });
  } else {
    globalThis.setTimeout(run, 24);
  }
}

export const GifEffectCard: React.FC<GifEffectCardProps> = React.memo(({
  gifKey,
  label,
  subtitle,
  active,
  onClick,
  paused = false,
}) => {
  const [gifUrl, setGifUrl] = useState<string>('');
  const [isVisible, setIsVisible] = useState<boolean>(false);
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Only trigger GIF generation when the card scrolls into viewport
  useEffect(() => {
    const el = cardRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '120px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!isVisible || paused || prefersReducedMotion) return;
    const task: GifTask = {
      key: gifKey,
      cancelled: false,
      cb: (url) => setGifUrl(url),
    };
    gifQueue.push(task);
    scheduleNextGifTask();
    return () => {
      task.cancelled = true;
    };
  }, [gifKey, isVisible, paused, prefersReducedMotion]);

  const motionStopped = paused || prefersReducedMotion;

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`group relative flex min-h-11 flex-col overflow-hidden rounded-xl border text-left transition-all duration-150 ${
        active
          ? 'border-rose-500 bg-rose-500/10 shadow-[0_0_0_1px_rgba(244,63,142,0.35)]'
          : 'border-slate-500 bg-[#0D1017] hover:border-slate-300 hover:bg-[#131826]'
      }`}
    >
      {/* Animated GIF Preview Stage */}
      <div className="relative aspect-[16/9] w-full overflow-hidden bg-[#07080e]">
        {gifUrl && !motionStopped ? (
          <img
            src={gifUrl}
            alt={`Preview GIF ${label}`}
            width={160}
            height={90}
            decoding="async"
            loading="lazy"
            referrerPolicy="no-referrer"
            className="block h-full w-full object-cover"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#090b12] font-mono text-[10px] text-slate-400">
            {motionStopped ? 'PAUSED' : 'GIF'}
          </div>
        )}

        {/* Measured subtle contrast scrim at top corners for clean GIF / active icon */}
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between p-1.5">
          <span className="rounded bg-black/75 px-1.5 py-0.5 font-mono text-[9px] font-semibold tracking-wider text-slate-200">
            {motionStopped ? 'STATIC' : 'GIF'}
          </span>
          <span
            aria-hidden="true"
            className={`inline-flex h-5 w-5 items-center justify-center rounded-full transition-colors ${
              active
                ? 'bg-rose-500 text-white'
                : 'bg-black/70 text-slate-200 group-hover:bg-rose-500/80 group-hover:text-white'
            }`}
          >
            {active ? (
              <Check aria-hidden="true" className="h-3 w-3" />
            ) : (
              <Plus aria-hidden="true" className="h-3 w-3" />
            )}
          </span>
        </div>
      </div>

      {/* Crisp Title & Subtitle */}
      <div className="flex flex-1 flex-col justify-between p-2.5">
        <div className="flex items-center justify-between gap-1.5">
          <span
            className={`truncate text-xs font-semibold ${
              active ? 'text-white' : 'text-slate-200'
            }`}
          >
            {label}
          </span>
          {active && (
            <span className="shrink-0 font-mono text-[10px] font-semibold text-rose-400">
              ON
            </span>
          )}
        </div>
        <span className="mt-0.5 line-clamp-1 text-[11px] text-slate-400">
          {subtitle}
        </span>
      </div>
    </button>
  );
});
