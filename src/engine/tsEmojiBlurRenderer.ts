import {
  AudioAnalysis,
  DEFAULT_CUSTOM_STYLE,
  EffectSettings,
  LyricCue,
  THEME_PALETTES,
} from '../types/studio';
import { sampleBeatEnergy } from './audioAnalyzer';
import {
  computeInOutTransform,
  computePulseDynamics,
  computeVideoTransitionCameraMod,
  drawBackgroundGfx,
  drawBackgroundParticles,
  drawCustomBackground,
  drawCustomWordHighlight,
  drawForegroundGfx,
  drawTextShatterEffect,
  drawTextSparkles,
  drawVideoIntroOutroOverlay,
  findShatterWordRanges,
  findTargetWordRanges,
} from './customFxLayer';
import { evaluateCueKeyframes } from './keyframeEvaluator';
import {
  analyzeLyricForTsEmoji,
  fileNameToTsInfo,
  LyricEmojiMeta,
} from './lyricEmojiEngine';
import { projectMonitorPovCanvas } from './vscodeWaifuRenderer';
import { canCreateCanvasSurface, createCanvasSurface } from './canvasFactory';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;
const CODE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const EMOJI_FONT =
  '"Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';

const CODE_SIZE = 33;
const LINE_HEIGHT = 86;
const GUTTER_X = 64;
const CODE_START_X = 114;
const ACTIVE_SCREEN_Y = 716; // Golden vertical sweet spot matching reference video (~56% height)

interface SnowDustParticle {
  x: number;
  y: number;
  rx: number;
  ry: number;
  vx: number;
  vy: number;
  rot: number;
  alpha: number;
  phase: number;
}

interface TextSpan {
  text: string;
  color: string;
  bold?: boolean;
  glowColor?: string;
  isHighlightBox?: boolean;
  boxBg?: string;
  boxBorder?: string;
  underlineGlow?: string;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}

function easeOutBack(t: number): number {
  const x = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function sampleBeatRhythm(
  analysis: AudioAnalysis | null,
  timeSec: number
): { parity: number; impulse: number; beatFloat: number } {
  const bpm = analysis?.bpm || 112;
  const beatDur = 60 / bpm;

  if (analysis && analysis.beatTimes.length >= 2) {
    const times = analysis.beatTimes;
    let lo = 0;
    let hi = times.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] <= timeSec) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (idx >= 0) {
      const elapsed = timeSec - times[idx];
      const nextDur =
        idx + 1 < times.length
          ? Math.max(0.22, Math.min(1.2, times[idx + 1] - times[idx]))
          : beatDur;
      return {
        parity: idx % 2 === 0 ? 1 : -1,
        impulse: Math.exp(-elapsed * 10.0),
        beatFloat: idx + clamp(elapsed / nextDur, 0, 1),
      };
    }
  }

  const beatFloat = Math.max(0, timeSec) / beatDur;
  const idx = Math.floor(beatFloat);
  const elapsed = (beatFloat - idx) * beatDur;
  return {
    parity: idx % 2 === 0 ? 1 : -1,
    impulse: Math.exp(-elapsed * 10.0),
    beatFloat,
  };
}

/**
 * Computes the song-synced typing state for a single lyric cue:
 * - Stage 1 (0..prefixDur): Snappy code verb prefix burst (`go("` / `return "`)
 * - Stage 2 (prefixDur..lyricEndDur): Natural syllable-weighted typing locked 1:1 to song cue speed
 * - Stage 3 (lyricEndDur..end): Snappy closing `");` + inline emoji spring-pop & floating burst!
 */
function computeSongSyncedTyping(
  cue: LyricCue,
  meta: LyricEmojiMeta,
  timeSec: number,
  typingSpeedFactor: number
): {
  fullText: string;
  prefixLen: number;
  bodyLen: number;
  visibleChars: number;
  bodyProgress: number;
  isTypingDone: boolean;
  emojiElapsed: number;
  cueProgress: number;
} {
  const prefix = meta.isReturnLine ? 'return "' : `${meta.tsVerb}("`;
  const body = cue.rawText.trim();
  const suffix = meta.isReturnLine ? '";' : '");';
  const fullText = `${prefix}${body}${suffix}`;

  const dur = Math.max(0.45, cue.endTime - cue.startTime);
  const elapsed = Math.max(0, timeSec - cue.startTime);
  const cueProgress = clamp(elapsed / dur, 0, 1);

  // Prefix snaps in immediately (~35-45ms) so the very first sung word stays 1:1 locked with vocal onset
  const prefixDur = Math.min(0.045, dur * 0.025);
  // Vocal body completes around ~89-93% of cue duration (scaled by user typingSpeedFactor)
  const effectiveFactor = clamp(typingSpeedFactor * 1.07, 0.56, 0.94);
  const lyricEndDur = Math.max(prefixDur + 0.18, dur * effectiveFactor);
  const suffixDur = Math.min(0.11, Math.max(0.05, (dur - lyricEndDur) * 0.45));

  let visibleChars = 0;
  let bodyProgress = 0;

  if (elapsed < prefixDur) {
    const p = clamp(elapsed / Math.max(0.01, prefixDur), 0, 1);
    visibleChars = Math.floor(p * prefix.length);
    bodyProgress = 0;
  } else if (elapsed < lyricEndDur) {
    // Organic character pacing: spaces glide slightly faster, letters follow vocal cadence
    const rawP = clamp((elapsed - prefixDur) / Math.max(0.05, lyricEndDur - prefixDur), 0, 1);
    bodyProgress = rawP;

    let totalWeight = 0;
    const weights: number[] = new Array(body.length);
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      const w = ch === ' ' ? 0.45 : /[,.!?;:'’\-]/.test(ch) ? 0.55 : 1.0;
      weights[i] = w;
      totalWeight += w;
    }

    const targetWeight = rawP * totalWeight;
    let acc = 0;
    let typedBody = 0;
    for (let i = 0; i < body.length; i++) {
      acc += weights[i];
      if (acc <= targetWeight + 0.35) {
        typedBody = i + 1;
      } else {
        break;
      }
    }
    visibleChars = prefix.length + typedBody;
  } else {
    bodyProgress = 1;
    const suffixP = clamp((elapsed - lyricEndDur) / Math.max(0.01, suffixDur), 0, 1);
    const typedSuffix = Math.min(suffix.length, Math.ceil(suffixP * suffix.length));
    visibleChars = prefix.length + body.length + typedSuffix;
  }

  // Trigger inline emoji pop right as the final lyric word finishes (even slightly before `;`)
  const emojiStartSec = lyricEndDur - Math.min(0.08, dur * 0.03);
  const emojiElapsed = elapsed - emojiStartSec;
  const isTypingDone = visibleChars >= fullText.length;

  return {
    fullText,
    prefixLen: prefix.length,
    bodyLen: body.length,
    visibleChars: clamp(visibleChars, 0, fullText.length),
    bodyProgress,
    isTypingDone,
    emojiElapsed,
    cueProgress,
  };
}

/**
 * Builds syntax-highlighted spans for a poetic TypeScript lyric line:
 * e.g. `palace("on the walls of Versailles");`
 */
function buildTsLineSpans(rawText: string, meta: LyricEmojiMeta): TextSpan[] {
  const spans: TextSpan[] = [];
  const body = rawText.trim();

  if (meta.isReturnLine) {
    spans.push({
      text: 'return',
      color: '#c084fc',
      bold: true,
      glowColor: 'rgba(192, 132, 252, 0.42)',
    });
    spans.push({ text: ' "', color: '#94a3b8' });
  } else {
    spans.push({
      text: meta.tsVerb,
      color: meta.accentHex,
      bold: true,
      glowColor: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.50)`,
    });
    spans.push({ text: '("', color: '#8f96a8' });
  }

  // Split lyric body around highlightPhrase
  const phrase = meta.highlightPhrase.trim();
  if (phrase) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(${escaped})`, 'i');
    const parts = body.split(re);
    let highlightedOnce = false;
    for (const part of parts) {
      if (!part) continue;
      if (!highlightedOnce && part.toLowerCase() === phrase.toLowerCase()) {
        highlightedOnce = true;
        if (meta.highlightStyle === 'box') {
          spans.push({
            text: part,
            color: meta.highlightHex,
            bold: true,
            glowColor: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.48)`,
            isHighlightBox: true,
            boxBg: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.22)`,
            boxBorder: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.45)`,
          });
        } else {
          spans.push({
            text: part,
            color: meta.highlightHex,
            bold: true,
            glowColor: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.55)`,
            underlineGlow: `rgba(${meta.accentRgb[0]}, ${meta.accentRgb[1]}, ${meta.accentRgb[2]}, 0.50)`,
          });
        }
      } else {
        spans.push({
          text: part,
          color: '#ede9ec',
          bold: true,
        });
      }
    }
  } else {
    spans.push({
      text: body,
      color: '#ede9ec',
      bold: true,
    });
  }

  spans.push({
    text: meta.isReturnLine ? '";' : '");',
    color: '#8f96a8',
  });

  return spans;
}

function sliceSpans(spans: TextSpan[], maxChars: number): TextSpan[] {
  const out: TextSpan[] = [];
  let rem = maxChars;
  for (const s of spans) {
    if (rem <= 0) break;
    if (s.text.length <= rem) {
      out.push(s);
      rem -= s.text.length;
    } else {
      out.push({ ...s, text: s.text.slice(0, rem) });
      rem = 0;
    }
  }
  return out;
}

/**
 * Timed cinematic blur wave matching the reference video's blur choreography:
 * - Intro (0..18%): light crisp shallow DOF on upper lines
 * - Mid hook (~32%..46%, like 0:10-0:14): strong upper blur & header soft-focus swell
 * - Bridge (~48%..64%): medium dreamy DOF
 * - Climax & Outro (~66%..100%, like 0:22-0:32): deep velvet bokeh blur on ALL upper lines + header!
 * - Plus brief rack-focus lens settle (~0.24s) right when switching cues.
 */
function computeTimedBlurProfile(
  timeSec: number,
  totalDurationSec: number,
  activeCue: LyricCue | null,
  activeIdx: number,
  totalCues: number,
  smoothBeat: number
): {
  upperBlurStrength: number; // 0.25 .. 1.0
  headerBlurStrength: number; // 0.0 .. 1.0
  activeRackBlur: number; // 0.0 .. 0.32 subtle rack-focus settle on cue start
  cinematicZoomBoost: number; // 0.0 .. 0.08
} {
  const songP = clamp(timeSec / Math.max(8, totalDurationSec), 0, 1);
  const cueFrac = totalCues > 1 ? activeIdx / (totalCues - 1) : songP;
  const p = songP * 0.65 + cueFrac * 0.35;

  // Bell-shaped emotional hook blur wave around ~33%..47% (e.g. 0:11 - 0:14)
  const hookWave = Math.exp(-Math.pow((p - 0.39) / 0.095, 2));
  // Rising deep climax blur from ~64% through 100% (e.g. 0:22 - 0:32)
  const climaxWave = smoothstep((p - 0.60) / 0.22);
  // Subtle baseline progressive depth as lines accumulate
  const stackDepth = clamp(activeIdx * 0.09, 0, 0.38);

  const upperBlurStrength = clamp(
    0.26 + stackDepth * 0.55 + hookWave * 0.42 + climaxWave * 0.52 + smoothBeat * 0.06,
    0.22,
    1.0
  );

  const headerBlurStrength = clamp(
    hookWave * 0.72 + climaxWave * 0.96,
    0,
    1.0
  );

  // Brief rack-focus breath right at the beginning of a cue (especially during hook/climax)
  let activeRackBlur = 0;
  if (activeCue && activeIdx > 0) {
    const sinceCue = Math.max(0, timeSec - activeCue.startTime);
    if (sinceCue < 0.26) {
      const k = 1 - sinceCue / 0.26;
      const peakWeight = 0.5 + 0.5 * Math.max(hookWave, climaxWave);
      activeRackBlur = k * k * 0.24 * peakWeight;
    }
  }

  const cinematicZoomBoost = hookWave * 0.04 + climaxWave * 0.075;

  return {
    upperBlurStrength,
    headerBlurStrength,
    activeRackBlur,
    cinematicZoomBoost,
  };
}

export class TsEmojiBlurRenderer {
  private snowParticles: SnowDustParticle[] = [];

  // Reusable GPU-safe offscreen optical blur buffers (zero ctx.filter!)
  private layerCanvas: HTMLCanvasElement | null = null;
  private layerCtx: CanvasRenderingContext2D | null = null;
  private blurMidCanvas: HTMLCanvasElement | null = null;
  private blurMidCtx: CanvasRenderingContext2D | null = null;
  private blurDeepCanvas: HTMLCanvasElement | null = null;
  private blurDeepCtx: CanvasRenderingContext2D | null = null;
  private povCanvas: HTMLCanvasElement | null = null;
  private povCtx: CanvasRenderingContext2D | null = null;
  private renderingPovPass = false;

  // Persistent spring-damped camera state
  private camX = CODE_START_X + 160;
  private camY = 0;
  private camZoom = 1.0;
  private camTilt = -0.052; // Iconic ~ -3.0 deg tilted floating macOS TS window
  private smoothBeat = 0;
  private smoothAccentR = 244;
  private smoothAccentG = 63;
  private smoothAccentB = 142;
  private initialized = false;

  constructor() {
    this.initSnowDust(82);
  }

  public resetCamera() {
    this.initialized = false;
    this.smoothBeat = 0;
    this.camTilt = -0.052;
  }

  private initSnowDust(count: number) {
    this.snowParticles = [];
    let seed = 88421;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < count; i++) {
      const big = rand() > 0.72;
      this.snowParticles.push({
        x: rand() * VIRTUAL_W,
        y: rand() * VIRTUAL_H,
        rx: big ? 2.4 + rand() * 3.0 : 1.0 + rand() * 1.7,
        ry: big ? 1.2 + rand() * 1.7 : 0.7 + rand() * 1.1,
        vx: -10 - rand() * 24,
        vy: 32 + rand() * 78,
        rot: -0.65 + rand() * 1.3,
        alpha: big ? 0.45 + rand() * 0.42 : 0.22 + rand() * 0.45,
        phase: rand() * Math.PI * 2,
      });
    }
  }

  private ensureBlurBuffers(): boolean {
    if (
      this.layerCanvas &&
      this.layerCtx &&
      this.blurMidCanvas &&
      this.blurMidCtx &&
      this.blurDeepCanvas &&
      this.blurDeepCtx
    ) {
      return true;
    }
    if (!canCreateCanvasSurface()) return false;

    const mk = (w: number, h: number) => {
      const c = createCanvasSurface(w, h);
      return { c, g: (c?.getContext('2d') as CanvasRenderingContext2D | null) ?? null };
    };

    const full = mk(VIRTUAL_W, VIRTUAL_H);
    const mid = mk(Math.round(VIRTUAL_W / 3.2), Math.round(VIRTUAL_H / 3.2)); // ~225x400 silky medium blur
    const deep = mk(Math.round(VIRTUAL_W / 6.0), Math.round(VIRTUAL_H / 6.0)); // ~120x213 deep creamy DSLR bokeh

    if (!full.c || !full.g || !mid.c || !mid.g || !deep.c || !deep.g) return false;
    this.layerCanvas = full.c;
    this.layerCtx = full.g;
    this.blurMidCanvas = mid.c;
    this.blurMidCtx = mid.g;
    this.blurDeepCanvas = deep.c;
    this.blurDeepCtx = deep.g;
    return true;
  }

  private ensurePovBuffer(): boolean {
    if (this.povCanvas && this.povCtx) return true;
    const c = createCanvasSurface(VIRTUAL_W, VIRTUAL_H);
    if (!c) return false;
    const g = c.getContext('2d') as CanvasRenderingContext2D | null;
    if (!g) return false;
    this.povCanvas = c;
    this.povCtx = g;
    return true;
  }

  /**
   * Draws `this.layerCanvas` onto `targetCtx` with silky hardware-accelerated optical blur
   * (2-tier downscale/upscale pyramid — zero ctx.filter overhead or iOS bugs!).
   */
  private compositeBlurredLayer(
    targetCtx: CanvasRenderingContext2D,
    blurAmount: number, // 0..1
    opacity = 1.0
  ) {
    if (
      !this.layerCanvas ||
      !this.blurMidCanvas ||
      !this.blurMidCtx ||
      !this.blurDeepCanvas ||
      !this.blurDeepCtx
    ) {
      return;
    }

    const b = clamp(blurAmount, 0, 1);
    targetCtx.save();
    targetCtx.imageSmoothingEnabled = true;
    targetCtx.imageSmoothingQuality = 'high';

    if (b <= 0.04) {
      targetCtx.globalAlpha = opacity;
      targetCtx.drawImage(this.layerCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);
      targetCtx.restore();
      return;
    }

    // Step 1: Downscale full -> mid
    const mw = this.blurMidCanvas.width;
    const mh = this.blurMidCanvas.height;
    this.blurMidCtx.clearRect(0, 0, mw, mh);
    this.blurMidCtx.imageSmoothingEnabled = true;
    this.blurMidCtx.imageSmoothingQuality = 'high';
    this.blurMidCtx.drawImage(this.layerCanvas, 0, 0, mw, mh);

    if (b <= 0.45) {
      const mix = clamp((b - 0.04) / 0.41, 0, 1);
      // Blend crisp + soft medium bokeh
      if (mix < 0.85) {
        targetCtx.globalAlpha = opacity * (1 - mix * 0.72);
        targetCtx.drawImage(this.layerCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);
      }
      targetCtx.globalAlpha = opacity * clamp(mix * 0.92, 0, 1);
      targetCtx.drawImage(this.blurMidCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);
      targetCtx.restore();
      return;
    }

    // Step 2: Downscale mid -> deep for creamy DSLR bokeh
    const dw = this.blurDeepCanvas.width;
    const dh = this.blurDeepCanvas.height;
    this.blurDeepCtx.clearRect(0, 0, dw, dh);
    this.blurDeepCtx.imageSmoothingEnabled = true;
    this.blurDeepCtx.imageSmoothingQuality = 'high';
    this.blurDeepCtx.drawImage(this.blurMidCanvas, 0, 0, dw, dh);

    const deepMix = clamp((b - 0.45) / 0.55, 0, 1);
    targetCtx.globalAlpha = opacity * (1 - deepMix * 0.65);
    targetCtx.drawImage(this.blurMidCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);

    // Subtle 2-offset bloom composite on deep bokeh for extra creamy Gaussian falloff
    targetCtx.globalAlpha = opacity * (0.52 + deepMix * 0.44);
    targetCtx.drawImage(this.blurDeepCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);
    targetCtx.globalAlpha = opacity * deepMix * 0.28;
    targetCtx.drawImage(this.blurDeepCanvas, -3, -2, VIRTUAL_W + 6, VIRTUAL_H + 4);

    targetCtx.restore();
  }

  public renderFrame(
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    timeSec: number,
    dt: number,
    cues: LyricCue[],
    analysis: AudioAnalysis | null,
    effects: EffectSettings,
    fileName: string,
    totalDurationSec?: number
  ) {
    const resolvedDuration =
      totalDurationSec ??
      Math.max(
        analysis?.duration ?? 0,
        cues.length > 0 ? cues[cues.length - 1].endTime : 36.5
      );

    // Optional standalone "Sudut Monitor" POV camera wrap if toggled by user
    if (
      effects.customStyle?.cameraMonitorAngle &&
      !this.renderingPovPass &&
      this.ensurePovBuffer()
    ) {
      this.renderingPovPass = true;
      try {
        this.renderFrame(
          this.povCtx!,
          VIRTUAL_W,
          VIRTUAL_H,
          timeSec,
          dt,
          cues,
          analysis,
          effects,
          fileName,
          resolvedDuration
        );
      } finally {
        this.renderingPovPass = false;
      }

      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      projectMonitorPovCanvas(
        ctx,
        this.povCanvas!,
        outW,
        outH,
        timeSec,
        this.smoothBeat,
        {
          intensity: 0.96,
          zoomMult: 1.0,
          showGlassSheen: true,
          showBottomBezelShadow: true,
        }
      );
      ctx.restore();
      return;
    }

    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // 1. Determine active cue & pre-compute semantic emoji metadata
    let activeIdx = -1;
    for (let i = 0; i < cues.length; i++) {
      if (timeSec >= cues[i].startTime) {
        activeIdx = i;
      } else {
        break;
      }
    }
    if (activeIdx === -1 && cues.length > 0) {
      activeIdx = 0;
    }

    const activeCue = activeIdx >= 0 ? cues[activeIdx] : null;
    const activeMeta: LyricEmojiMeta = activeCue
      ? analyzeLyricForTsEmoji(activeCue.rawText, activeIdx, cues.length)
      : analyzeLyricForTsEmoji("let's go out", 0, 1);

    const palette = THEME_PALETTES[activeCue?.theme || 'rose'];
    const tsInfo = fileNameToTsInfo(fileName);

    // 2. Beat energy & smooth mood interpolation
    const { beat, rms } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const rhythm = sampleBeatRhythm(analysis, timeSec);
    const snap = !this.initialized || Math.abs(dt) > 0.25 || dt < 0;
    const safeDt = Math.max(0.001, Math.min(0.1, dt));

    const combinedBeat = clamp(
      beat * 0.72 + rhythm.impulse * 0.42 * effects.beatSensitivity,
      0,
      1
    );
    const smoothRate = snap ? 1 : 1 - Math.exp(-safeDt * 14);
    this.smoothBeat = lerp(this.smoothBeat, combinedBeat, smoothRate);

    const colorRate = snap ? 1 : 1 - Math.exp(-safeDt * 6.5);
    this.smoothAccentR = lerp(this.smoothAccentR, activeMeta.accentRgb[0], colorRate);
    this.smoothAccentG = lerp(this.smoothAccentG, activeMeta.accentRgb[1], colorRate);
    this.smoothAccentB = lerp(this.smoothAccentB, activeMeta.accentRgb[2], colorRate);

    // Per-cue keyframes & pulse dynamics
    const activeDur = activeCue ? Math.max(0.45, activeCue.endTime - activeCue.startTime) : 4;
    const activeElapsed = activeCue ? Math.max(0, timeSec - activeCue.startTime) : 0;
    const activeProgress = clamp(activeElapsed / activeDur, 0, 1);
    const kf = evaluateCueKeyframes(activeCue?.keyframes, activeProgress);

    const pulse = computePulseDynamics(
      effects.beatCameraKick ? cs.pulseEffect : 'none',
      cs.pulseStrength * 0.55,
      this.smoothBeat,
      rhythm.impulse,
      rhythm.beatFloat
    );

    // 3. Timed Blur Profile (progressive upper blur + hook/climax heavy blur waves!)
    const blurProfile = computeTimedBlurProfile(
      timeSec,
      resolvedDuration,
      activeCue,
      activeIdx,
      cues.length,
      this.smoothBeat
    );

    // 4. Song-Synced Typing State & Smooth Horizontal Camera Tracking
    const activeTyping = activeCue
      ? computeSongSyncedTyping(activeCue, activeMeta, timeSec, effects.typingSpeedFactor)
      : null;

    ctx.font = `600 ${CODE_SIZE}px ${CODE_FONT}`;
    let cursorWorldX = CODE_START_X + 120;
    if (activeTyping) {
      const typedStr = activeTyping.fullText.slice(0, activeTyping.visibleChars);
      const measuredW = ctx.measureText(typedStr).width;
      // Add emoji width once emojis pop in so the camera frames the emojis comfortably too!
      const emojiExtraW =
        activeTyping.emojiElapsed >= 0
          ? activeMeta.inlineEmojis.length * 38 + 26
          : activeTyping.bodyProgress > 0.25
            ? 34
            : 0;
      cursorWorldX = CODE_START_X + measuredW + emojiExtraW;
    }

    // Horizontal pan: start showing line number `02` + verb, then smoothly track right as lyric grows!
    const targetCamX = effects.cameraFollow
      ? Math.max(VIRTUAL_W * 0.44, cursorWorldX - 115)
      : VIRTUAL_W * 0.5 + 80;
    const targetCamY = activeIdx >= 0 ? activeIdx * LINE_HEIGHT : 0;
    const baseZoom = clamp(effects.cameraZoom * 0.96, 0.85, 1.25);
    const targetZoom = baseZoom + blurProfile.cinematicZoomBoost;

    // Gentle iconic tilted floating editor angle (~ -3.1 deg) with subtle dreamy breath
    const tiltAmt = effects.beatTiltSway ? effects.tiltIntensity : 0.45;
    const swayWave = Math.sin(timeSec * 0.95) * 0.011 * tiltAmt;
    const lyricMicroAngle =
      effects.motionMode === 'lyric-sync'
        ? (activeIdx % 2 === 0 ? -0.006 : 0.008) * tiltAmt
        : rhythm.parity * rhythm.impulse * 0.008 * tiltAmt;
    const targetTilt = -0.052 + swayWave + lyricMicroAngle;

    const camRateX = snap ? 1 : 1 - Math.exp(-safeDt * 6.8);
    const camRateY = snap ? 1 : 1 - Math.exp(-safeDt * 7.6);
    const tiltRate = snap ? 1 : 1 - Math.exp(-safeDt * 6.0);
    this.camX = lerp(this.camX, targetCamX, camRateX);
    this.camY = lerp(this.camY, targetCamY, camRateY);
    this.camZoom = lerp(this.camZoom, targetZoom, camRateY);
    this.camTilt = lerp(this.camTilt, targetTilt, tiltRate);
    this.initialized = true;

    const inOut = computeInOutTransform(
      cs.inOutEffect,
      activeElapsed,
      activeDur,
      activeIdx + 1 < cues.length
    );
    const videoTransMod = computeVideoTransitionCameraMod(timeSec, resolvedDuration, cs);
    const driftX = cs.cameraDrift ? Math.sin(timeSec * 1.1) * 14 : 0;
    const driftY = cs.cameraDrift ? Math.cos(timeSec * 0.85) * 10 : 0;
    const finalZoom =
      (this.camZoom + pulse.zoomKick * 0.65) * videoTransMod.zoomMult * kf.zoomScale;

    // 5. Deep Obsidian Velvet Background (respects user custom bg presets if changed from default obsidian)
    if (cs.bgPreset !== 'obsidian' && cs.bgPreset !== 'pure-black') {
      drawCustomBackground(
        ctx,
        VIRTUAL_W,
        VIRTUAL_H,
        timeSec,
        this.smoothBeat,
        palette,
        cs,
        '#040307'
      );
    } else {
      ctx.fillStyle = '#040307';
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // 6. Cinematic Mood-Reactive Radial Wine/Rose/Amber Glow behind the floating TS Window
    if (effects.ambientGlow) {
      const ar = Math.round(this.smoothAccentR);
      const ag = Math.round(this.smoothAccentG);
      const ab = Math.round(this.smoothAccentB);
      const glowMult = clamp(kf.glowScale, 0.4, 1.8);
      const beatGlow = 0.22 + this.smoothBeat * 0.14 + rms * 0.08;

      // Primary center-upper editor ambient bloom (warm velvet aura like frames 0:05, 0:13, 0:24)
      const rad1 = ctx.createRadialGradient(
        VIRTUAL_W * 0.48,
        VIRTUAL_H * 0.47,
        24,
        VIRTUAL_W * 0.48,
        VIRTUAL_H * 0.47,
        VIRTUAL_W * 0.78
      );
      rad1.addColorStop(
        0,
        `rgba(${ar}, ${ag}, ${ab}, ${clamp(beatGlow * 0.92 * glowMult, 0.06, 0.36).toFixed(3)})`
      );
      rad1.addColorStop(
        0.48,
        `rgba(${Math.round(ar * 0.55)}, ${Math.round(ag * 0.4)}, ${Math.round(ab * 0.55)}, ${clamp(beatGlow * 0.42 * glowMult, 0.03, 0.18).toFixed(3)})`
      );
      rad1.addColorStop(1, 'rgba(4, 3, 7, 0)');
      ctx.fillStyle = rad1;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

      // Subtle warm glow concentrated directly behind the active typing line
      const rad2 = ctx.createRadialGradient(
        VIRTUAL_W * 0.52,
        ACTIVE_SCREEN_Y,
        10,
        VIRTUAL_W * 0.52,
        ACTIVE_SCREEN_Y,
        VIRTUAL_W * 0.62
      );
      rad2.addColorStop(
        0,
        `rgba(${ar}, ${ag}, ${ab}, ${clamp(0.16 * glowMult + this.smoothBeat * 0.08, 0.04, 0.28).toFixed(3)})`
      );
      rad2.addColorStop(1, 'rgba(4, 3, 7, 0)');
      ctx.fillStyle = rad2;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // Optional user stackable background GFX layers
    drawBackgroundGfx(ctx, VIRTUAL_W, VIRTUAL_H, timeSec, this.smoothBeat, palette, cs, false);

    // Helper to apply the shared tilted floating window transform
    const applyEditorTransform = (target: CanvasRenderingContext2D) => {
      target.translate(
        VIRTUAL_W * 0.5 + pulse.shakeX * 0.5 + driftX + videoTransMod.shakeX,
        ACTIVE_SCREEN_Y + pulse.bounceY * 0.45 + driftY
      );
      target.rotate(this.camTilt);
      target.scale(finalZoom, finalZoom);
    };

    // 7. Floating Tilted Editor Window Backplate (subtle dark glass card behind code)
    ctx.save();
    applyEditorTransform(ctx);
    const winX = -VIRTUAL_W * 0.52;
    const winY = -510;
    const winW = VIRTUAL_W * 1.04;
    const winH = 740;
    const winGrad = ctx.createLinearGradient(0, winY, 0, winY + winH);
    winGrad.addColorStop(0, 'rgba(14, 13, 21, 0.88)');
    winGrad.addColorStop(0.55, 'rgba(10, 9, 16, 0.72)');
    winGrad.addColorStop(1, 'rgba(6, 5, 11, 0.0)');
    roundRectPath(ctx, winX, winY, winW, winH, 16);
    ctx.fillStyle = winGrad;
    ctx.fill();
    ctx.restore();

    const useOpticalBlur = effects.softFocusOldLines && this.ensureBlurBuffers();

    // 8. UPPER BLURRED LAYER — Previous lines (dist >= 2 -> deep blur, dist === 1 -> mid blur) + macOS TS Header
    // Rendered into offscreen optical blur pyramid so upper lyrics have genuine creamy Gaussian DOF!
    const drawPreviousWindow = (
      target: CanvasRenderingContext2D,
      minDist: number,
      maxDist: number,
      includeFuncHeader: boolean,
      includeMacHeader: boolean
    ) => {
      target.save();
      applyEditorTransform(target);

      // Clip to window region so scrolling lines fade naturally below the macOS header
      target.save();
      roundRectPath(target, -VIRTUAL_W * 0.52, -395, VIRTUAL_W * 1.04, 620, 8);
      target.clip();

      // Function wrapper line (`function dropDead() {`) above cue 0
      if (includeFuncHeader) {
        const funcWorldY = -LINE_HEIGHT;
        const funcRelY = funcWorldY - this.camY;
        if (funcRelY > -420 && funcRelY < 160) {
          const funcAlpha = clamp(0.74 - activeIdx * 0.11, 0.14, 0.74);
          this.drawFunctionDeclaration(
            target,
            CODE_START_X - this.camX,
            funcRelY,
            tsInfo.funcName,
            funcAlpha
          );
        }
      }

      // Completed previous lines above activeIdx
      const startDraw = Math.max(0, activeIdx - 6);
      for (let i = startDraw; i < activeIdx && i < cues.length; i++) {
        const dist = activeIdx - i;
        if (dist < minDist || dist > maxDist) continue;

        const cue = cues[i];
        const meta = analyzeLyricForTsEmoji(cue.rawText, i, cues.length);
        const relY = i * LINE_HEIGHT - this.camY;
        if (relY < -400 || relY > 200) continue;

        // Progressive vertical fade as older lines scroll upward
        const distFade = clamp(
          0.74 - (dist - 1) * 0.18 - blurProfile.upperBlurStrength * 0.12,
          0.16,
          0.76
        );
        // Vertical feather near the top breadcrumb bar
        const topFeather = clamp((relY + 370) / 110, 0, 1);

        this.drawTsLyricLine(
          target,
          cue,
          meta,
          -this.camX,
          relY,
          meta.isReturnLine
            ? `return "${cue.rawText.trim()}";`.length
            : `${meta.tsVerb}("${cue.rawText.trim()}");`.length,
          false,
          1.0,
          1.2, // completed emoji visible
          distFade * topFeather,
          timeSec,
          this.smoothBeat,
          effects,
          null,
          0
        );
      }

      target.restore();

      // Top macOS Window Header (traffic lights + TS tab + breadcrumb)
      if (includeMacHeader && cs.gfxEditorTab) {
        this.drawMacTsHeader(
          target,
          tsInfo.folderName,
          tsInfo.tsFileName,
          tsInfo.funcName,
          activeMeta,
          1.0 - blurProfile.headerBlurStrength * 0.18
        );
      }

      target.restore();
    };

    if (useOpticalBlur && this.layerCtx) {
      // Pass A: Deep-blurred older lines (dist >= 2) + `function ...() {` when scrolled up
      const funcIsDeep = activeIdx >= 2 || blurProfile.upperBlurStrength > 0.62;
      this.layerCtx.clearRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      drawPreviousWindow(this.layerCtx, 2, 10, funcIsDeep, false);
      const deepBlurLevel = clamp(0.56 + blurProfile.upperBlurStrength * 0.44, 0.5, 1.0);
      this.compositeBlurredLayer(ctx, deepBlurLevel, 0.94);

      // Pass B: Medium-blurred immediately previous line (dist === 1) + `function ...() {` when near top
      this.layerCtx.clearRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      drawPreviousWindow(this.layerCtx, 1, 1, !funcIsDeep, false);
      const midBlurLevel = clamp(0.24 + blurProfile.upperBlurStrength * 0.58, 0.22, 0.88);
      this.compositeBlurredLayer(ctx, midBlurLevel, 0.98);

      // Pass C: Top macOS TS Header — crisp in intro, smoothly blurs during timed heavy-blur waves!
      if (cs.gfxEditorTab) {
        if (blurProfile.headerBlurStrength > 0.14) {
          this.layerCtx.clearRect(0, 0, VIRTUAL_W, VIRTUAL_H);
          drawPreviousWindow(this.layerCtx, 99, 99, false, true);
          this.compositeBlurredLayer(
            ctx,
            clamp(blurProfile.headerBlurStrength * 0.72, 0, 0.78),
            1.0
          );
        } else {
          drawPreviousWindow(ctx, 99, 99, false, true);
        }
      }
    } else {
      // Fallback if user disables softFocusOldLines
      drawPreviousWindow(ctx, 1, 10, true, cs.gfxEditorTab);
    }

    // 9. ACTIVE RAZOR-SHARP LINE + LIVE TYPING CURSOR + AUTO-GENERATED EMOJIS & FLOATING BURSTS!
    if (activeCue && activeTyping) {
      const totalActiveBlur = clamp(
        blurProfile.activeRackBlur + kf.blurIntensity * 0.85,
        0,
        1
      );

      const drawActiveStage = (target: CanvasRenderingContext2D) => {
        target.save();
        applyEditorTransform(target);

        // Clip cleanly horizontally inside the tilted floating editor window
        target.save();
        roundRectPath(target, -VIRTUAL_W * 0.52, -395, VIRTUAL_W * 1.04, 660, 8);
        target.clip();

        const activeRelY = activeIdx * LINE_HEIGHT - this.camY;

        // 9a. Active Line Highlight Band (subtle warm mood-tinted strip spanning full editor width)
        const ar = Math.round(this.smoothAccentR);
        const ag = Math.round(this.smoothAccentG);
        const ab = Math.round(this.smoothAccentB);
        const bandH = 66;
        const bandTop = activeRelY - 43;

        const bandGrad = target.createLinearGradient(-VIRTUAL_W * 0.52, 0, VIRTUAL_W * 0.52, 0);
        bandGrad.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, 0.11)`);
        bandGrad.addColorStop(0.5, `rgba(${ar}, ${ag}, ${ab}, 0.16)`);
        bandGrad.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0.08)`);
        target.fillStyle = bandGrad;
        target.fillRect(-VIRTUAL_W * 0.52, bandTop, VIRTUAL_W * 1.04, bandH);

        // Crisp hairline borders above & below the active band (matches every frame of video!)
        target.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.28)`;
        target.fillRect(-VIRTUAL_W * 0.52, bandTop, VIRTUAL_W * 1.04, 1.2);
        target.fillRect(-VIRTUAL_W * 0.52, bandTop + bandH - 1.2, VIRTUAL_W * 1.04, 1.2);

        // 9b. Climax Vertical Ghost-Echo Trails (like 0:26–0:28 `"the most alive I've ever been"`!)
        if (activeMeta.hasGhostEcho && activeTyping.bodyProgress > 0.12) {
          const ghostStrength =
            smoothstep((activeTyping.bodyProgress - 0.12) / 0.25) *
            (0.82 + this.smoothBeat * 0.28);
          const offsets = [-46, -24, 24, 46];
          const alphas = [0.11, 0.24, 0.22, 0.10];
          for (let g = 0; g < offsets.length; g++) {
            const breathe = offsets[g] * (1 + Math.sin(timeSec * 4.2 + g) * 0.06);
            this.drawTsLyricLine(
              target,
              activeCue,
              activeMeta,
              -this.camX,
              activeRelY + breathe,
              activeTyping.visibleChars,
              false,
              activeTyping.bodyProgress,
              -1, // no duplicate emojis on ghost echoes
              alphas[g] * ghostStrength * kf.textOpacity,
              timeSec,
              this.smoothBeat,
              effects,
              null,
              0,
              true // ghostOnly
            );
          }
        }

        // 9c. Main Active Razor-Sharp Line + Live Cursor + Inline Emojis + Floating Particle Burst!
        const rgbSplitPx =
          (effects.beatRgbSplit && this.smoothBeat > 0.52
            ? (this.smoothBeat - 0.52) * 5.2
            : 0) +
          kf.rgbSplit * 4.2;

        this.drawTsLyricLine(
          target,
          activeCue,
          activeMeta,
          -this.camX,
          activeRelY,
          activeTyping.visibleChars,
          true,
          activeTyping.bodyProgress,
          activeTyping.emojiElapsed,
          inOut.alpha * kf.textOpacity,
          timeSec,
          this.smoothBeat,
          effects,
          inOut,
          rgbSplitPx,
          false,
          kf.glowScale
        );

        target.restore();
        target.restore();
      };

      if (totalActiveBlur > 0.05 && this.ensureBlurBuffers() && this.layerCtx) {
        this.layerCtx.clearRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        drawActiveStage(this.layerCtx);
        this.compositeBlurredLayer(ctx, totalActiveBlur * 0.72, 1.0);
      } else {
        drawActiveStage(ctx);
      }
    }

    // 10. Foreground Atmospheric Snow / Dust Motes (matches the video's iconic drifting snow flecks!)
    if (effects.starfield) {
      if (cs.bgParticle === 'sparkle-bg' || cs.bgParticle === 'snow') {
        this.drawAtmosphericSnowDust(ctx, timeSec, this.smoothBeat);
      } else if (cs.bgParticle !== 'none') {
        drawBackgroundParticles(
          ctx,
          VIRTUAL_W,
          VIRTUAL_H,
          timeSec,
          this.smoothBeat,
          rhythm.impulse,
          palette,
          cs,
          null,
          48
        );
      }
    }

    // Optional foreground GFX overlays (Audio Bars, REC HUD, Shockwave)
    drawForegroundGfx(
      ctx,
      VIRTUAL_W,
      VIRTUAL_H,
      timeSec,
      this.smoothBeat,
      rhythm.impulse,
      palette,
      cs,
      analysis,
      pulse.shockwave
    );

    // 11. Subtle Dark Edge Vignette (frames the floating dark editor cleanly)
    if (effects.scanlinesVignette) {
      const vig = ctx.createRadialGradient(
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.52,
        VIRTUAL_W * 0.28,
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.52,
        VIRTUAL_H * 0.65
      );
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(0.72, 'rgba(3, 2, 6, 0.28)');
      vig.addColorStop(1, 'rgba(2, 1, 5, 0.78)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // 12. Intro / Outro Video Transition Overlay
    drawVideoIntroOutroOverlay(
      ctx,
      VIRTUAL_W,
      VIRTUAL_H,
      timeSec,
      resolvedDuration,
      palette,
      cs
    );

    ctx.restore();
  }

  private drawMacTsHeader(
    ctx: CanvasRenderingContext2D,
    folderName: string,
    tsFileName: string,
    funcName: string,
    activeMeta: LyricEmojiMeta,
    alpha: number
  ) {
    const winX = -VIRTUAL_W * 0.50;
    const headerY = -500;
    const winW = VIRTUAL_W * 1.00;
    const topBarH = 54;

    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);

    // Top bar dark glass body
    roundRectPath(ctx, winX, headerY, winW, topBarH, 14);
    ctx.fillStyle = 'rgba(18, 17, 25, 0.94)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Subtle bottom divider
    ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.fillRect(winX + 4, headerY + topBarH - 1, winW - 8, 1);

    // 3 macOS Traffic Light Dots
    const dotY = headerY + topBarH * 0.5;
    const dotColors = ['#ff5f56', '#ffbd2e', '#27c93f'];
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(winX + 28 + i * 20, dotY, 5.6, 0, Math.PI * 2);
      ctx.fillStyle = dotColors[i];
      ctx.fill();
    }

    // Active TS Tab Pill (`TS  drop_dead.ts  •`)
    const tabX = winX + 94;
    const tabY = headerY + 9;
    const tabH = 36;
    ctx.font = `600 16px ${CODE_FONT}`;
    const nameW = ctx.measureText(tsFileName).width;
    const tabW = Math.max(150, nameW + 72);

    const [ar, ag, ab] = activeMeta.accentRgb;
    roundRectPath(ctx, tabX, tabY, tabW, tabH, 8);
    ctx.fillStyle = `rgba(${ar}, ${ag}, ${ab}, 0.14)`;
    ctx.fill();
    ctx.strokeStyle = `rgba(${ar}, ${ag}, ${ab}, 0.42)`;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Tiny cyan `TS` badge
    ctx.fillStyle = '#38bdf8';
    ctx.font = `700 13px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('TS', tabX + 14, tabY + tabH * 0.52);

    // Filename text
    ctx.fillStyle = '#f8fafc';
    ctx.font = `600 15px ${CODE_FONT}`;
    ctx.fillText(tsFileName, tabX + 40, tabY + tabH * 0.52);

    // Unsaved dot `•`
    ctx.beginPath();
    ctx.arc(tabX + tabW - 16, tabY + tabH * 0.52, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = activeMeta.accentHex;
    ctx.fill();

    // Breadcrumb row (`src > versailles > drop_dead.ts > f dropDead`)
    const crumbY = headerY + topBarH + 24;
    let cx = winX + 22;
    ctx.font = `500 14.5px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';

    const crumbs: { text: string; color: string }[] = [
      { text: 'src', color: '#7c8498' },
      { text: ' > ', color: '#475064' },
      { text: folderName, color: '#8b93a7' },
      { text: ' > ', color: '#475064' },
      { text: tsFileName, color: '#cbd5e1' },
      { text: ' > ', color: '#475064' },
      { text: 'f ', color: '#c084fc' },
      { text: funcName, color: '#e2e8f0' },
    ];
    for (const seg of crumbs) {
      ctx.fillStyle = seg.color;
      ctx.fillText(seg.text, cx, crumbY);
      cx += ctx.measureText(seg.text).width;
    }

    ctx.restore();
  }

  private drawFunctionDeclaration(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    funcName: string,
    alpha: number
  ) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 ${CODE_SIZE}px ${CODE_FONT}`;

    let curX = x;
    const segs: { text: string; color: string }[] = [
      { text: 'function ', color: '#a855f7' },
      { text: funcName, color: '#f472b6' },
      { text: '() {', color: '#94a3b8' },
    ];
    for (const s of segs) {
      ctx.fillStyle = s.color;
      ctx.fillText(s.text, curX, y);
      curX += ctx.measureText(s.text).width;
    }
    ctx.restore();
  }

  private drawTsLyricLine(
    ctx: CanvasRenderingContext2D,
    cue: LyricCue,
    meta: LyricEmojiMeta,
    worldOffsetX: number,
    lineY: number,
    visibleChars: number,
    isCurrent: boolean,
    bodyProgress: number,
    emojiElapsed: number,
    baseAlpha: number,
    timeSec: number,
    beat: number,
    effects: EffectSettings,
    inOut: ReturnType<typeof computeInOutTransform> | null,
    rgbSplitPx: number,
    ghostOnly = false,
    glowScale = 1.0
  ) {
    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const spans = buildTsLineSpans(cue.rawText, meta);
    const visibleSpans = sliceSpans(spans, visibleChars);
    const visibleText = visibleSpans.map((s) => s.text).join('');

    ctx.save();
    ctx.textBaseline = 'alphabetic';

    if (isCurrent && inOut && !ghostOnly) {
      const anchorX = worldOffsetX + CODE_START_X + 160;
      ctx.translate(anchorX + inOut.offsetX, lineY + inOut.offsetY);
      ctx.scale(inOut.scale, inOut.scale);
      ctx.translate(-anchorX, -lineY);
    }

    // 2-Digit Line Number in Gutter (`02`, `03`, ..., `13`)
    if (!ghostOnly) {
      const lineNumStr = String(cue.index + 1).padStart(2, '0');
      ctx.globalAlpha = clamp(baseAlpha * (isCurrent ? 0.62 : 0.42), 0, 1);
      ctx.font = `500 22px ${CODE_FONT}`;
      ctx.fillStyle = isCurrent ? '#cbd5e1' : '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(lineNumStr, worldOffsetX + GUTTER_X + 20, lineY - 1);
      ctx.textAlign = 'left';
    }

    const drawTextPass = (
      dx: number,
      dy: number,
      alphaMult: number,
      overrideColor?: string,
      drawHighlightBoxes = false
    ): number => {
      let curX = worldOffsetX + CODE_START_X + dx;
      ctx.font = `600 ${CODE_SIZE}px ${CODE_FONT}`;
      const useWave = Boolean(isCurrent && !ghostOnly && inOut && cs.inOutEffect === 'wave-rise');
      let charIdx = 0;

      for (const span of visibleSpans) {
        const w = ctx.measureText(span.text).width;

        // Translucent glowing highlight pill box (like `internet`, `Versailles` in reference video!)
        if (drawHighlightBoxes && span.isHighlightBox && span.boxBg && w > 2) {
          ctx.save();
          ctx.globalAlpha = clamp(baseAlpha * alphaMult, 0, 1);
          roundRectPath(ctx, curX - 5, lineY - CODE_SIZE + 2, w + 10, CODE_SIZE + 10, 6);
          ctx.fillStyle = span.boxBg;
          ctx.fill();
          if (span.boxBorder) {
            ctx.strokeStyle = span.boxBorder;
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
          ctx.restore();
        }

        // Subtle glowing colored underline/halo under highlighted emotional phrases
        if (drawHighlightBoxes && span.underlineGlow && w > 4 && !ghostOnly) {
          ctx.save();
          ctx.globalAlpha = clamp(baseAlpha * 0.45 * glowScale, 0, 0.7);
          const uGrad = ctx.createLinearGradient(curX, lineY, curX + w, lineY);
          uGrad.addColorStop(0, 'rgba(0,0,0,0)');
          uGrad.addColorStop(0.2, span.underlineGlow);
          uGrad.addColorStop(0.8, span.underlineGlow);
          uGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = uGrad;
          ctx.fillRect(curX, lineY + 4, w, 2.5);
          ctx.restore();
        }

        // Subtle luminous text bloom behind highlighted/verb spans
        if (drawHighlightBoxes && span.glowColor && !overrideColor && !ghostOnly) {
          ctx.save();
          ctx.globalAlpha = clamp(baseAlpha * 0.26 * glowScale, 0, 0.55);
          ctx.fillStyle = span.color;
          ctx.fillText(span.text, curX - 1.5, lineY + dy);
          ctx.fillText(span.text, curX + 1.5, lineY + dy);
          ctx.fillText(span.text, curX, lineY + dy - 1.2);
          ctx.fillText(span.text, curX, lineY + dy + 1.2);
          ctx.restore();
        }

        ctx.globalAlpha = clamp(baseAlpha * alphaMult, 0, 1);
        ctx.fillStyle = overrideColor || span.color;
        if (useWave && inOut) {
          let localX = curX;
          for (let c = 0; c < span.text.length; c++) {
            const ch = span.text[c];
            const wy = Math.sin(inOut.wavePhase - charIdx * 0.45) * 4.8;
            ctx.fillText(ch, localX, lineY + dy + wy);
            localX += ctx.measureText(ch).width;
            charIdx++;
          }
        } else {
          ctx.fillText(span.text, curX, lineY + dy);
          charIdx += span.text.length;
        }
        curX += w;
      }

      return curX;
    };

    // Optional RGB split on beat hits or keyframes
    if (isCurrent && !ghostOnly && rgbSplitPx > 0.6) {
      drawTextPass(-rgbSplitPx, 0, 0.28, '#38bdf8', false);
      drawTextPass(rgbSplitPx, 0, 0.28, '#f43f8e', false);
    }

    const endX = drawTextPass(0, 0, 1.0, undefined, true);

    if (ghostOnly) {
      ctx.restore();
      return;
    }

    // Optional custom word highlights / circles / sparkles / shatter if user turns them on
    if (isCurrent) {
      const palette = THEME_PALETTES[cue.theme];
      const lineOriginX = worldOffsetX + CODE_START_X;

      if (cs.textSparkles && cs.sparkleStyle !== 'none') {
        drawTextSparkles(
          ctx,
          lineOriginX,
          endX,
          lineY,
          CODE_SIZE,
          visibleText,
          timeSec,
          beat,
          palette,
          cs
        );
      }

      if (effects.wordCircles && cs.circleStyle !== 'none' && cs.customCircleWords.length > 0) {
        ctx.font = `600 ${CODE_SIZE}px ${CODE_FONT}`;
        const matches = findTargetWordRanges(visibleText, '', cs.customCircleWords);
        for (const match of matches) {
          const sx = lineOriginX + ctx.measureText(visibleText.slice(0, match.start)).width;
          const ex = lineOriginX + ctx.measureText(visibleText.slice(0, match.end)).width;
          drawCustomWordHighlight(
            ctx,
            cs.circleStyle,
            cs.circleColor,
            palette,
            sx,
            ex,
            lineY,
            CODE_SIZE,
            1,
            baseAlpha,
            timeSec
          );
        }
      }

      if (cs.shatterStyle !== 'none') {
        const fullStr = meta.isReturnLine
          ? `return "${cue.rawText.trim()}";`
          : `${meta.tsVerb}("${cue.rawText.trim()}");`;
        const shatterMatches = findShatterWordRanges(
          visibleText,
          fullStr,
          cs.shatterScope,
          cs.shatterWords
        );
        const cueDur = Math.max(0.45, cue.endTime - cue.startTime);
        const cueElapsed = Math.max(0, timeSec - cue.startTime);
        const typeDur = cueDur * clamp(effects.typingSpeedFactor * 1.07, 0.56, 0.94);

        ctx.font = `600 ${CODE_SIZE}px ${CODE_FONT}`;
        for (const sm of shatterMatches) {
          const sx = lineOriginX + ctx.measureText(visibleText.slice(0, sm.start)).width;
          const ex = lineOriginX + ctx.measureText(visibleText.slice(0, sm.end)).width;
          const finishSec = (sm.end / Math.max(1, fullStr.length)) * typeDur;
          const afterFinish = cueElapsed - finishSec;
          if (afterFinish >= -0.04 && afterFinish <= 0.85) {
            const burstP = clamp((afterFinish + 0.04) / 0.85, 0, 1);
            drawTextShatterEffect(
              ctx,
              cs.shatterStyle,
              cs.shatterIntensity,
              sm.word,
              sx,
              ex,
              lineY,
              CODE_SIZE,
              burstP,
              palette,
              baseAlpha
            );
          }
        }
      }
    }

    // ACTIVE TYPING CARET (`|`) + LIVE TYPING-COMPANION EMOJI (follows cursor while typing!)
    if (isCurrent && emojiElapsed < 0.04) {
      const caretBlink = 0.68 + 0.32 * Math.sin(timeSec * 12);
      const caretX = endX + 4;
      const caretH = CODE_SIZE + 8;
      const caretTop = lineY - CODE_SIZE + 1;

      // Glowing vertical caret bar
      const [ar, ag, ab] = meta.accentRgb;
      ctx.save();
      ctx.globalAlpha = clamp(baseAlpha * caretBlink * 0.42, 0, 0.6);
      ctx.fillStyle = `rgb(${ar}, ${ag}, ${ab})`;
      ctx.fillRect(caretX - 3, caretTop - 2, 9, caretH + 4);

      ctx.globalAlpha = clamp(baseAlpha * caretBlink, 0, 1);
      ctx.fillStyle = meta.accentHex;
      ctx.fillRect(caretX, caretTop, 3, caretH);
      ctx.restore();

      // Live companion typing emoji softly gliding right beside the cursor (`of us standing li|💗`)!
      if (bodyProgress >= 0.18) {
        const fadeIn = smoothstep((bodyProgress - 0.18) / 0.22);
        const bobY = Math.sin(timeSec * 6.5) * 2.2;
        const pulseScale = 0.82 + 0.12 * Math.sin(timeSec * 8.5) + beat * 0.08;
        const emojiX = caretX + 24;
        const emojiY = lineY - CODE_SIZE * 0.32 + bobY;

        ctx.save();
        ctx.translate(emojiX, emojiY);
        ctx.scale(pulseScale, pulseScale);

        // Soft glowing aura behind companion typing emoji
        const aura = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
        aura.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${(0.36 * fadeIn).toFixed(3)})`);
        aura.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
        ctx.fillStyle = aura;
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, Math.PI * 2);
        ctx.fill();

        ctx.globalAlpha = clamp(baseAlpha * fadeIn * 0.72, 0, 0.85);
        ctx.font = `28px ${EMOJI_FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(meta.cursorEmoji, 0, 1);
        ctx.restore();
      }
    }

    // COMPLETED INLINE AUTO-GENERATED EMOJIS (`⚡`, `🔥`, `🌙`, `💎`, `🌹💗`, `🦋`, `🪽`, `👑🌹🥰`, `💗💎`, `🌹💗🥰`)
    if (emojiElapsed >= 0 && meta.inlineEmojis.length > 0) {
      const [ar, ag, ab] = meta.accentRgb;
      const startEmojiX = endX + 26;
      const emojiCenterY = lineY - CODE_SIZE * 0.30;

      for (let eIdx = 0; eIdx < meta.inlineEmojis.length; eIdx++) {
        const emoji = meta.inlineEmojis[eIdx];
        const delay = eIdx * 0.055;
        const localElapsed = emojiElapsed - delay;
        if (localElapsed < 0) continue;

        const popT = clamp(localElapsed / 0.24, 0, 1);
        const popScale = isCurrent ? easeOutBack(popT) * (1 + beat * 0.08) : 0.92;
        const ex = startEmojiX + eIdx * 36;
        const ey = emojiCenterY + (isCurrent ? Math.sin(timeSec * 4.5 + eIdx * 1.4) * 1.6 : 0);

        ctx.save();
        ctx.translate(ex, ey);
        ctx.scale(popScale, popScale);

        // Luminous emoji halo
        if (isCurrent) {
          const halo = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
          halo.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${(0.45 * popT).toFixed(3)})`);
          halo.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(0, 0, 26, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.globalAlpha = clamp(baseAlpha * Math.min(1, popT * 1.4), 0, 1);
        ctx.font = `30px ${EMOJI_FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(emoji, 0, 1);
        ctx.restore();
      }

      // FLOATING RISING REACTION EMOJI PARTICLES (e.g. rising pink hearts / golden hearts above `🌹💗`, `👑🌹🥰`, `🌹💗🥰`!)
      if (isCurrent && meta.floatingEmojis.length > 0 && emojiElapsed < 1.8) {
        const burstCenterX = startEmojiX + ((meta.inlineEmojis.length - 1) * 36) * 0.5;
        const particleCount = Math.min(6, Math.max(4, meta.floatingEmojis.length + 2));

        for (let p = 0; p < particleCount; p++) {
          const pEmoji = meta.floatingEmojis[p % meta.floatingEmojis.length];
          const pDelay = p * 0.075;
          const pElapsed = emojiElapsed - pDelay;
          const life = 1.25;
          if (pElapsed <= 0 || pElapsed >= life) continue;

          const t = pElapsed / life; // 0..1
          const seed = cue.index * 31 + p * 17;
          const spreadAngle = ((p / (particleCount - 1)) - 0.5) * 1.5;
          const riseY = -(22 + Math.pow(t, 0.78) * (76 + (seed % 32)));
          const driftX =
            spreadAngle * 48 +
            Math.sin(t * 5.2 + seed) * 14 +
            Math.cos(seed) * 12;
          const pScale =
            t < 0.2
              ? lerp(0.2, 0.74, t / 0.2)
              : lerp(0.74, 0.44, (t - 0.2) / 0.8);
          const pAlpha =
            t < 0.16
              ? t / 0.16
              : t > 0.62
                ? clamp(1 - (t - 0.62) / 0.38, 0, 1)
                : 1;
          const pRot = Math.sin(t * 4.5 + seed) * 0.22;

          ctx.save();
          ctx.translate(burstCenterX + driftX, emojiCenterY + riseY);
          ctx.rotate(pRot);
          ctx.scale(pScale, pScale);

          // Tiny glowing aura behind floating reaction emoji
          const miniGlow = ctx.createRadialGradient(0, 0, 1, 0, 0, 18);
          miniGlow.addColorStop(0, `rgba(${ar}, ${ag}, ${ab}, ${(0.35 * pAlpha).toFixed(3)})`);
          miniGlow.addColorStop(1, `rgba(${ar}, ${ag}, ${ab}, 0)`);
          ctx.fillStyle = miniGlow;
          ctx.beginPath();
          ctx.arc(0, 0, 18, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = clamp(baseAlpha * pAlpha * 0.92, 0, 1);
          ctx.font = `24px ${EMOJI_FONT}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(pEmoji, 0, 0);
          ctx.restore();
        }
      }
    }

    ctx.restore();
  }

  private drawAtmosphericSnowDust(
    ctx: CanvasRenderingContext2D,
    timeSec: number,
    beat: number
  ) {
    ctx.save();
    for (let i = 0; i < this.snowParticles.length; i++) {
      const p = this.snowParticles[i];
      const sway = Math.sin(timeSec * 1.4 + p.phase) * 14;
      const x = (((p.x + timeSec * p.vx + sway) % VIRTUAL_W) + VIRTUAL_W) % VIRTUAL_W;
      const y = (((p.y + timeSec * p.vy) % VIRTUAL_H) + VIRTUAL_H) % VIRTUAL_H;
      const twinkle = 0.72 + 0.28 * Math.sin(timeSec * 2.8 + p.phase);
      const alpha = clamp(p.alpha * twinkle * (0.88 + beat * 0.24), 0.14, 0.92);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(p.rot + Math.sin(timeSec * 0.9 + p.phase) * 0.25);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }
}
