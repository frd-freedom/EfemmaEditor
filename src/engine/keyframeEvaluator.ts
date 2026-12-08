import { CueKeyframe, KeyframeEasing } from '../types/studio';

export interface EvaluatedCueEffects {
  hasKeyframes: boolean;
  blurIntensity: number; // 0..1
  glowScale: number; // 0.2..2.4
  zoomScale: number; // 0.85..1.35
  rgbSplit: number; // 0..2.0
  textOpacity: number; // 0.2..1.0
}

export const NEUTRAL_CUE_EFFECTS: EvaluatedCueEffects = {
  hasKeyframes: false,
  blurIntensity: 0,
  glowScale: 1,
  zoomScale: 1,
  rgbSplit: 0,
  textOpacity: 1,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function applyKeyframeEasing(t: number, easing: KeyframeEasing): number {
  const p = clamp(t, 0, 1);
  switch (easing) {
    case 'ease-in':
      return p * p * p;
    case 'ease-out':
      return 1 - Math.pow(1 - p, 3);
    case 'ease-in-out':
      return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    case 'linear':
    default:
      return p;
  }
}

export function evaluateCueKeyframes(
  keyframes: CueKeyframe[] | undefined,
  progress: number
): EvaluatedCueEffects {
  if (!keyframes || keyframes.length === 0) {
    return NEUTRAL_CUE_EFFECTS;
  }

  const sorted =
    keyframes.length === 1
      ? keyframes
      : [...keyframes].sort((a, b) => a.time - b.time);

  const p = clamp(progress, 0, 1);

  if (sorted.length === 1 || p <= sorted[0].time) {
    const k = sorted[0];
    return {
      hasKeyframes: true,
      blurIntensity: clamp(k.blurIntensity, 0, 1),
      glowScale: clamp(k.glowScale, 0.2, 2.4),
      zoomScale: clamp(k.zoomScale, 0.85, 1.35),
      rgbSplit: clamp(k.rgbSplit, 0, 2),
      textOpacity: clamp(k.textOpacity, 0.2, 1),
    };
  }

  const last = sorted[sorted.length - 1];
  if (p >= last.time) {
    return {
      hasKeyframes: true,
      blurIntensity: clamp(last.blurIntensity, 0, 1),
      glowScale: clamp(last.glowScale, 0.2, 2.4),
      zoomScale: clamp(last.zoomScale, 0.85, 1.35),
      rgbSplit: clamp(last.rgbSplit, 0, 2),
      textOpacity: clamp(last.textOpacity, 0.2, 1),
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (p >= a.time && p <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const rawT = (p - a.time) / span;
      const easedT = applyKeyframeEasing(rawT, b.easing || 'ease-in-out');
      return {
        hasKeyframes: true,
        blurIntensity: clamp(lerp(a.blurIntensity, b.blurIntensity, easedT), 0, 1),
        glowScale: clamp(lerp(a.glowScale, b.glowScale, easedT), 0.2, 2.4),
        zoomScale: clamp(lerp(a.zoomScale, b.zoomScale, easedT), 0.85, 1.35),
        rgbSplit: clamp(lerp(a.rgbSplit, b.rgbSplit, easedT), 0, 2),
        textOpacity: clamp(lerp(a.textOpacity, b.textOpacity, easedT), 0.2, 1),
      };
    }
  }

  return NEUTRAL_CUE_EFFECTS;
}

let kfCounter = 1;
export function createKeyframe(
  time: number,
  overrides: Partial<Omit<CueKeyframe, 'id' | 'time'>> = {}
): CueKeyframe {
  const id = `kf-${Date.now().toString(36)}-${kfCounter++}`;
  return {
    id,
    time: clamp(Math.round(time * 100) / 100, 0, 1),
    blurIntensity: overrides.blurIntensity ?? 0,
    glowScale: overrides.glowScale ?? 1,
    zoomScale: overrides.zoomScale ?? 1,
    rgbSplit: overrides.rgbSplit ?? 0,
    textOpacity: overrides.textOpacity ?? 1,
    easing: overrides.easing ?? 'ease-in-out',
  };
}

export interface KeyframePresetDef {
  id: string;
  label: string;
  build: () => CueKeyframe[];
}

export const KEYFRAME_PRESETS: KeyframePresetDef[] = [
  {
    id: 'focus-in',
    label: 'Focus In',
    build: () => [
      createKeyframe(0, { blurIntensity: 0.85, glowScale: 0.75, zoomScale: 0.94, textOpacity: 0.65, easing: 'linear' }),
      createKeyframe(0.45, { blurIntensity: 0, glowScale: 1.3, zoomScale: 1.04, textOpacity: 1, easing: 'ease-out' }),
      createKeyframe(1, { blurIntensity: 0, glowScale: 1.0, zoomScale: 1.0, textOpacity: 1, easing: 'ease-in-out' }),
    ],
  },
  {
    id: 'glow-swell',
    label: 'Glow Swell',
    build: () => [
      createKeyframe(0, { blurIntensity: 0, glowScale: 0.65, zoomScale: 0.97, easing: 'linear' }),
      createKeyframe(0.55, { blurIntensity: 0.12, glowScale: 1.95, zoomScale: 1.09, easing: 'ease-in-out' }),
      createKeyframe(1, { blurIntensity: 0, glowScale: 0.9, zoomScale: 1.0, easing: 'ease-out' }),
    ],
  },
  {
    id: 'zoom-rgb',
    label: 'Zoom Climax',
    build: () => [
      createKeyframe(0, { blurIntensity: 0.15, glowScale: 0.9, zoomScale: 0.92, rgbSplit: 0, easing: 'linear' }),
      createKeyframe(0.6, { blurIntensity: 0, glowScale: 1.65, zoomScale: 1.18, rgbSplit: 1.15, easing: 'ease-out' }),
      createKeyframe(1, { blurIntensity: 0.3, glowScale: 1.1, zoomScale: 1.05, rgbSplit: 0.2, easing: 'ease-in-out' }),
    ],
  },
  {
    id: 'dream-fade',
    label: 'Dream Fade',
    build: () => [
      createKeyframe(0, { blurIntensity: 0, glowScale: 1.05, zoomScale: 1.0, textOpacity: 1, easing: 'linear' }),
      createKeyframe(0.65, { blurIntensity: 0.18, glowScale: 1.45, zoomScale: 1.04, textOpacity: 0.95, easing: 'ease-in-out' }),
      createKeyframe(1, { blurIntensity: 0.85, glowScale: 1.7, zoomScale: 1.1, textOpacity: 0.4, easing: 'ease-in' }),
    ],
  },
];
