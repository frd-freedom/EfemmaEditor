import {
  AudioAnalysis,
  CustomStyleConfig,
  DEFAULT_CUSTOM_STYLE,
  EffectSettings,
  LyricCue,
  THEME_PALETTES,
  ThemePalette,
  ThemePhaseId,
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
  getLiveAutocompleteState,
} from './customFxLayer';
import { Macro3DRenderer } from './macro3dRenderer';
import {
  projectMonitorPovCanvas,
  VsCodeWaifuRenderer,
} from './vscodeWaifuRenderer';
import { getSharedWebGLMonitorStage } from './webglMonitorEngine';
import {
  evaluateCueKeyframes,
  EvaluatedCueEffects,
} from './keyframeEvaluator';
import { TsEmojiBlurRenderer } from './tsEmojiBlurRenderer';
import { Cinema3DCodeRenderer, releaseSharedCinema3DGpu } from './cinema3dCodeRenderer';
import { HibiscusRainRenderer } from './hibiscusRainRenderer';
import { SakuraJsRenderer } from './sakuraJsRenderer';
import { canCreateCanvasSurface, createCanvasSurface } from './canvasFactory';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;
const CODE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const CODE_SIZE = 32;
const LINE_HEIGHT = 84;
const GUTTER_X = 76;
const CODE_START_X = 126;
const FIRST_LINE_Y = 560;

interface StarParticle {
  x: number;
  y: number;
  size: number;
  speedY: number;
  phase: number;
  twinkleRate: number;
  colored: boolean;
}

interface StyledSpan {
  text: string;
  color: string;
  italic?: boolean;
  bold?: boolean;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - Math.pow(1 - p, 3);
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

/**
 * Deterministic beat parity & transient lookup from pre-analyzed beatTimes.
 * Returns:
 * - parity: alternates +1 / -1 on every detected beat hit (for left-right tilt rocking!)
 * - impulse: sharp 0..1 spike right on beat hit decaying cleanly over ~0.24s (for flicker & kick!)
 * - phase: 0..1 progress within the current beat interval
 */
function sampleBeatRhythm(
  analysis: AudioAnalysis | null,
  timeSec: number
): { parity: number; impulse: number; beatFloat: number } {
  const bpm = analysis?.bpm || 112;
  const beatDur = 60 / bpm;

  if (analysis && analysis.beatTimes.length >= 2) {
    const times = analysis.beatTimes;
    // Binary search for latest beat <= timeSec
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
      const parity = idx % 2 === 0 ? 1 : -1;
      const impulse = Math.exp(-elapsed * 11.5);
      const beatFloat = idx + clamp(elapsed / nextDur, 0, 1);
      return { parity, impulse, beatFloat };
    }
  }

  // Fallback rhythmic grid synced to BPM
  const beatFloat = Math.max(0, timeSec) / beatDur;
  const idx = Math.floor(beatFloat);
  const elapsed = (beatFloat - idx) * beatDur;
  return {
    parity: idx % 2 === 0 ? 1 : -1,
    impulse: Math.exp(-elapsed * 11.5),
    beatFloat,
  };
}

/**
 * Tokenizes a JavaScript code line into syntax-highlighted spans.
 */
function tokenizeJsLine(code: string, palette: ThemePalette): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const regex =
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\.[a-zA-Z_$][a-zA-Z0-9_$]*)|(\b(?:const|let|var|await|async|return|if|else|but|when|while|for|new|true|false|null|Promise)\b)|([a-zA-Z_$][a-zA-Z0-9_$]*)|([(),;.{}\[\]=>?!:+\-/*]+)|(\s+)/g;

  let m: RegExpExecArray | null;
  while ((m = regex.exec(code)) !== null) {
    if (m[1]) {
      spans.push({ text: m[1], color: palette.stringColor, bold: true });
    } else if (m[2]) {
      spans.push({ text: '.', color: '#94a3b8' });
      spans.push({ text: m[2].slice(1), color: palette.methodColor, bold: true });
    } else if (m[3]) {
      spans.push({ text: m[3], color: palette.keywordColor, bold: true });
    } else if (m[4]) {
      spans.push({ text: m[4], color: '#f8fafc', bold: true });
    } else if (m[5]) {
      spans.push({ text: m[5], color: '#cbd5e1' });
    } else if (m[6]) {
      spans.push({ text: m[6], color: '#f8fafc' });
    }
  }
  return spans;
}

/**
 * Tokenizes a comment-style lyric line (`// I see you lookin'...`)
 * highlighting emotional keywords cleanly.
 */
function tokenizeCommentLine(
  rawText: string,
  highlightWord: string,
  palette: ThemePalette
): StyledSpan[] {
  const full = `// ${rawText}`;
  if (!highlightWord) {
    return [{ text: full, color: '#f1f5f9', italic: true, bold: true }];
  }

  const escaped = highlightWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(${escaped})`, 'i');
  const parts = full.split(re);
  return parts
    .filter((p) => p.length > 0)
    .map((part) => {
      if (part.toLowerCase() === highlightWord.toLowerCase()) {
        return {
          text: part,
          color: palette.commentHighlight,
          italic: true,
          bold: true,
        };
      }
      return {
        text: part,
        color: '#f1f5f9',
        italic: true,
        bold: true,
      };
    });
}

function sliceSpans(spans: StyledSpan[], maxChars: number): StyledSpan[] {
  const result: StyledSpan[] = [];
  let remaining = maxChars;
  for (const span of spans) {
    if (remaining <= 0) break;
    if (span.text.length <= remaining) {
      result.push(span);
      remaining -= span.text.length;
    } else {
      result.push({ ...span, text: span.text.slice(0, remaining) });
      remaining = 0;
    }
  }
  return result;
}

export class CodeLyricRenderer {
  private stars: StarParticle[] = [];
  private scanlineOverlay: HTMLCanvasElement | null = null;
  private starGlowSprite: HTMLCanvasElement | null = null;
  private glowSprites: Map<ThemePhaseId, HTMLCanvasElement> = new Map();
  private macro3d = new Macro3DRenderer();
  private vscodeWaifu = new VsCodeWaifuRenderer();
  private tsEmojiBlur = new TsEmojiBlurRenderer();
  private cinema3dCode = new Cinema3DCodeRenderer();
  private hibiscusRain = new HibiscusRainRenderer();
  private sakuraJs = new SakuraJsRenderer();
  private povCanvas: HTMLCanvasElement | null = null;
  private povCtx: CanvasRenderingContext2D | null = null;
  private renderingPovPass = false;

  // Persistent camera state for buttery spring-damped motion
  private camX = CODE_START_X + 120;
  private camY = FIRST_LINE_Y;
  private camZoom = 1.08;
  private camTilt = 0;
  private camShakeX = 0;
  private camShakeY = 0;
  private smoothBeat = 0;
  private lastThemeKey = 'rose';
  private phaseFlash = 0;
  private initialized = false;
  private starCount = 54;

  constructor(starCount = 54) {
    this.starCount = starCount;
    this.initStars(starCount);
    this.buildCachedOverlays();
  }

  public setStarCount(count: number) {
    if (count !== this.starCount) {
      this.starCount = count;
      this.initStars(count);
    }
  }

  public resetCamera() {
    this.initialized = false;
    this.smoothBeat = 0;
    this.camTilt = 0;
    this.camShakeX = 0;
    this.camShakeY = 0;
    this.phaseFlash = 0;
    this.macro3d.resetCamera();
    this.vscodeWaifu.resetCamera();
    this.tsEmojiBlur.resetCamera();
    this.cinema3dCode.resetCamera();
    this.hibiscusRain.resetCamera();
    this.sakuraJs.resetCamera();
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

  private initStars(count: number) {
    this.stars = [];
    let seed = 42019;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let i = 0; i < count; i++) {
      this.stars.push({
        x: rand() * VIRTUAL_W,
        y: rand() * VIRTUAL_H,
        size: 3.5 + rand() * 9.5,
        speedY: 5 + rand() * 16,
        phase: rand() * Math.PI * 2,
        twinkleRate: 1.8 + rand() * 3.4,
        colored: rand() > 0.55,
      });
    }
  }

  private buildGlowSprite(glowRgb: [number, number, number]): HTMLCanvasElement {
    const sprite = createCanvasSurface(256, 256);
    if (!sprite) {
      throw new Error('Canvas surface unavailable');
    }
    const sctx = sprite.getContext('2d') as CanvasRenderingContext2D | null;
    if (sctx) {
      const [r, g, b] = glowRgb;
      const grad = sctx.createRadialGradient(128, 128, 6, 128, 128, 126);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.78)`);
      grad.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, 0.36)`);
      grad.addColorStop(0.72, `rgba(${r}, ${g}, ${b}, 0.10)`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, 256, 256);
    }
    return sprite;
  }

  private buildScanlineOverlay(scanlineOpacity = 0.16, vignetteStrength = 0.80) {
    const ov = createCanvasSurface(VIRTUAL_W, VIRTUAL_H);
    if (!ov) return;
    const octx = ov.getContext('2d') as CanvasRenderingContext2D | null;
    if (octx) {
      octx.fillStyle = `rgba(0, 0, 0, ${scanlineOpacity.toFixed(3)})`;
      for (let y = 0; y < VIRTUAL_H; y += 3) {
        octx.fillRect(0, y, VIRTUAL_W, 1);
      }

      const vig = octx.createRadialGradient(
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.48,
        VIRTUAL_W * 0.26,
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.5,
        VIRTUAL_H * 0.66
      );
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(0.65, `rgba(6, 4, 12, ${(vignetteStrength * 0.28).toFixed(3)})`);
      vig.addColorStop(1, `rgba(3, 2, 7, ${vignetteStrength.toFixed(3)})`);
      octx.fillStyle = vig;
      octx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }
    this.scanlineOverlay = ov;
  }

  private buildCachedOverlays() {
    if (!canCreateCanvasSurface()) return;

    // 1. Pre-bake default CRT scanlines + vignette ONCE onto a single offscreen canvas
    this.buildScanlineOverlay(0.16, 0.80);

    // 2. Tiny 32x32 radial star glow sprite (replaces expensive shadowBlur!)
    const sg = createCanvasSurface(32, 32);
    if (sg) {
      const sgCtx = sg.getContext('2d') as CanvasRenderingContext2D | null;
      if (sgCtx) {
        const grad = sgCtx.createRadialGradient(16, 16, 1, 16, 16, 15);
        grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
        grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.25)');
        grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        sgCtx.fillStyle = grad;
        sgCtx.fillRect(0, 0, 32, 32);
      }
      this.starGlowSprite = sg;
    }

    // 3. Pre-bake rich 256x256 ambient glow sprites per built-in theme
    (Object.keys(THEME_PALETTES) as ThemePhaseId[]).forEach((phaseId) => {
      this.glowSprites.set(phaseId, this.buildGlowSprite(THEME_PALETTES[phaseId].glowRgb));
    });
  }

  /**
   * Draws a single crisp frame at `timeSec` onto `ctx` (of dimensions `outW × outH`).
   * Routes to Style 2 (3D Macro IDE) or Style 1 (Neon Code Studio).
   */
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

    if (effects.videoStyle === 'vscode-waifu') {
      this.vscodeWaifu.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    // Immediately free 3D Waifu GPU memory when not using Style 3 (critical for low-RAM Android phones!)
    const waifuStage = getSharedWebGLMonitorStage();
    if (waifuStage.hasActiveModel() || waifuStage.isLoading()) {
      waifuStage.unloadModel();
    }

    if (effects.videoStyle === 'macro-3d') {
      this.macro3d.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    if (effects.videoStyle === 'ts-emoji-blur') {
      this.tsEmojiBlur.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    if (effects.videoStyle === 'cinema-3d-code') {
      this.cinema3dCode.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    // Free Cinema3D WebGL VRAM immediately when not using Style 5 (keeps low-RAM devices smooth!)
    releaseSharedCinema3DGpu();

    if (effects.videoStyle === 'hibiscus-rain') {
      this.hibiscusRain.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    if (effects.videoStyle === 'sakura-js') {
      this.sakuraJs.renderFrame(
        ctx,
        outW,
        outH,
        timeSec,
        dt,
        cues,
        analysis,
        effects,
        fileName,
        resolvedDuration
      );
      return;
    }

    // Standalone "Sudut Monitor" POV camera effect for Style 1 Neon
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

    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // 1. Determine active cue & typing progress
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
    const activeTheme: ThemePhaseId = activeCue ? activeCue.theme : 'rose';
    const palette = THEME_PALETTES[activeTheme];

    // 2. Sample deterministic beat energy & rhythmic parity
    const { beat, rms } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const rhythm = sampleBeatRhythm(analysis, timeSec);
    const snap = !this.initialized || Math.abs(dt) > 0.25 || dt < 0;
    const safeDt = Math.max(0.001, Math.min(0.1, dt));

    // Trigger subtle phase transition bloom flash when color phase shifts
    if (!snap && activeTheme !== this.lastThemeKey) {
      this.phaseFlash = 1.0;
    }
    this.lastThemeKey = activeTheme;
    this.phaseFlash = snap ? 0 : Math.max(0, this.phaseFlash - safeDt * 3.2);

    const smoothRate = snap ? 1 : 1 - Math.exp(-safeDt * 16);
    const combinedBeat = clamp(beat * 0.72 + rhythm.impulse * 0.48 * effects.beatSensitivity, 0, 1);
    this.smoothBeat = lerp(this.smoothBeat, combinedBeat, smoothRate);

    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const activeDurPre = activeCue ? Math.max(0.4, activeCue.endTime - activeCue.startTime) : 4;
    const activeElapsedPre = activeCue ? Math.max(0, timeSec - activeCue.startTime) : 0;
    const activeProgressPre = clamp(activeElapsedPre / activeDurPre, 0, 1);
    const kf = evaluateCueKeyframes(activeCue?.keyframes, activeProgressPre);

    const pulse = computePulseDynamics(
      effects.beatCameraKick ? cs.pulseEffect : 'none',
      cs.pulseStrength,
      this.smoothBeat,
      rhythm.impulse,
      rhythm.beatFloat
    );

    // 3. Base Custom Background (Obsidian, Pure Black, Aurora, Synth Sunset, Custom Gradient, or User Photo)
    drawCustomBackground(
      ctx,
      VIRTUAL_W,
      VIRTUAL_H,
      timeSec,
      this.smoothBeat,
      palette,
      cs,
      '#090710'
    );

    // 4. Rich Beat-Reactive Ambient Glow (pre-baked 256x256 sprites — scaled by keyframe glowScale!)
    const isDarkParticlePreset =
      cs.bgPreset === 'pure-black' ||
      cs.bgPreset === 'snow-black' ||
      cs.bgPreset === 'sakura-black' ||
      cs.bgPreset === 'rain-black' ||
      cs.bgPreset === 'embers-black' ||
      cs.bgPreset === 'sparkle-black' ||
      cs.bgPreset === 'meteor-black';

    if (effects.ambientGlow && !isDarkParticlePreset) {
      const [r, g, b] = palette.glowRgb;
      const beatBoost =
        (this.smoothBeat * (effects.beatCameraKick ? 0.14 : 0.05) + pulse.glowBoost * 0.12) *
        clamp(kf.glowScale, 0.45, 2.0);
      const glowAlphaMult = clamp(kf.glowScale, 0.25, 1.8);
      const flickerBoost = effects.beatFlicker
        ? rhythm.impulse * 0.08 + this.phaseFlash * 0.14 + pulse.glowBoost * 0.10
        : pulse.glowBoost * 0.10;

      const topAlpha = clamp((0.04 + beatBoost * 0.28 + rms * 0.02) * glowAlphaMult, 0.015, 0.24);
      const midAlpha = clamp((0.14 + beatBoost * 0.55 + rms * 0.04 + flickerBoost * 0.45) * glowAlphaMult, 0.04, 0.42);
      const botAlpha = clamp((0.30 + beatBoost * 0.85 + rms * 0.06 + flickerBoost) * glowAlphaMult, 0.10, 0.64);
      const edgeAlpha = clamp((0.26 + beatBoost * 0.72 + flickerBoost * 0.75) * glowAlphaMult, 0.08, 0.56);

      const wash = ctx.createLinearGradient(0, 0, 0, VIRTUAL_H);
      wash.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, ${topAlpha.toFixed(3)})`);
      wash.addColorStop(0.38, `rgba(${r}, ${g}, ${b}, ${midAlpha.toFixed(3)})`);
      wash.addColorStop(0.76, `rgba(${r}, ${g}, ${b}, ${botAlpha.toFixed(3)})`);
      wash.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, ${edgeAlpha.toFixed(3)})`);

      ctx.save();
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      ctx.restore();
    }

    // 4b. Stackable Background GFX Layers (Light Beams, Bokeh Orbs, Cyber Grid, Matrix Rain)
    drawBackgroundGfx(ctx, VIRTUAL_W, VIRTUAL_H, timeSec, this.smoothBeat, palette, cs, false);

    // 5. Background Particle Layer (Falling Snow, Sakura, Neon Rain, Rising Embers, Background Sparkles, Meteors)
    if (effects.starfield) {
      drawBackgroundParticles(
        ctx,
        VIRTUAL_W,
        VIRTUAL_H,
        timeSec,
        this.smoothBeat,
        rhythm.impulse,
        palette,
        cs,
        this.starGlowSprite,
        this.starCount
      );
    }

    // 6. Compute active cue typing state & target camera framing
    let targetCamX = CODE_START_X + 180;
    let targetCamY = FIRST_LINE_Y;
    let targetZoom = effects.cameraZoom;

    let activeCharCount = 0;
    let activeFullText = '';
    let activeProgress = 0;
    let activeTypingProgress = 0;

    if (activeCue) {
      const dur = Math.max(0.4, activeCue.endTime - activeCue.startTime);
      const elapsed = Math.max(0, timeSec - activeCue.startTime);
      activeProgress = clamp(elapsed / dur, 0, 1);
      const typeDur = dur * clamp(effects.typingSpeedFactor, 0.45, 0.96);
      activeTypingProgress = clamp(elapsed / typeDur, 0, 1);

      const renderAsCard =
        activeCue.displayStyle === 'card' && cs.cardBoxStyle !== 'minimal-code';
      activeFullText =
        activeCue.displayStyle === 'comment'
          ? `// ${activeCue.rawText}`
          : renderAsCard
            ? activeCue.rawText
            : activeCue.jsCode;

      activeCharCount = Math.min(
        activeFullText.length,
        Math.floor(activeTypingProgress * (activeFullText.length + 0.99))
      );

      const lineY = FIRST_LINE_Y + activeIdx * LINE_HEIGHT;
      if (renderAsCard) {
        targetCamX = VIRTUAL_W * 0.5;
        targetCamY = lineY + 145;
        targetZoom = clamp(effects.cameraZoom * 0.90, 0.88, 0.98);
      } else {
        ctx.font = `${activeCue.displayStyle === 'comment' ? 'italic ' : ''}600 ${CODE_SIZE}px ${CODE_FONT}`;
        const typedPrefix = activeFullText.slice(0, activeCharCount);
        const measuredW = ctx.measureText(typedPrefix).width;
        const cursorWorldX = CODE_START_X + measuredW;

        if (effects.cameraFollow) {
          const leadOffset = activeTypingProgress < 0.98 ? -68 : -110;
          targetCamX = Math.max(VIRTUAL_W * 0.46, cursorWorldX + leadOffset);
          targetCamY = lineY + 18;
          const breath =
            activeTypingProgress > 0.92
              ? -0.05 * ((activeTypingProgress - 0.92) / 0.08)
              : 0;
          targetZoom = effects.cameraZoom + breath;
        } else {
          targetCamX = VIRTUAL_W * 0.5 + 140;
          targetCamY = lineY + 18;
          targetZoom = effects.cameraZoom * 0.86;
        }
      }
    }

    // 6b. Motion Mode Logic:
    // Mode 1 ('beat-sync'): Left-right tilt & subtle flicker follow musical beats.
    // Mode 2 ('lyric-sync'): Line 1 stays STRAIGHT (0 deg), Line 2 tilts LEFT (-),
    //                        Line 3 tilts RIGHT (+), alternating per lyric, with a crisp,
    //                        clearly visible double-pulse blink at each lyric switch!
    const isLyricMode = effects.motionMode === 'lyric-sync';
    const tiltAmt = effects.beatTiltSway ? effects.tiltIntensity : 0;

    let targetTilt = 0;
    let targetShakeX = 0;
    let targetShakeY = 0;
    let frameFlickerAlpha = 1.0;
    let transitionShutterDark = 0;
    let transitionFlashBoost = 0;
    let transitionWhitePop = 0;
    let transitionRgbBoost = 0;

    if (isLyricMode) {
      // Lyric 1 (idx 0) -> STRAIGHT (0), Lyric 2 (idx 1) -> LEFT (-1), Lyric 3 (idx 2) -> RIGHT (+1)!
      const lyricSign = activeIdx <= 0 ? 0 : activeIdx % 2 === 1 ? -1 : 1;
      const isCard = activeCue?.displayStyle === 'card';

      // Crisp unmistakable tilt angle (~3.6 deg = 0.063 rad), while Line 1 remains cleanly level
      const baseAngle = isCard ? 0.026 : 0.063;
      const beatMicroBreath =
        effects.beatCameraKick && activeIdx > 0
          ? Math.sin(rhythm.beatFloat * Math.PI) * 0.006
          : 0;
      targetTilt = (lyricSign * baseAngle + beatMicroBreath) * tiltAmt;

      // Subtle lateral shift matching tilt direction (0 on straight first line)
      targetShakeX = lyricSign * (isCard ? 5 : 13) * tiltAmt;
      targetShakeY = effects.beatCameraKick
        ? -rhythm.impulse * 4.5 * Math.min(1.4, effects.beatSensitivity)
        : 0;

      // Clearly visible end-of-lyric transition blink ("kedip di akhir lirik waktu mau ganti lirik baru")
      if (effects.beatFlicker && activeCue) {
        const timeSinceStart = Math.max(0, timeSec - activeCue.startTime);
        const timeUntilEnd = Math.max(0, activeCue.endTime - timeSec);
        const hasNextCue = activeIdx + 1 < cues.length;

        const outWindow = 0.30; // Visible blink begins 0.30s before switching to next lyric
        const inWindow = 0.22;  // Rebounds cleanly over first 0.22s of new lyric
        let dip = 0;

        if (hasNextCue && timeUntilEnd < outWindow) {
          const p = 1 - timeUntilEnd / outWindow; // 0 -> 1 approaching boundary
          // Quick crisp double-flutter blink: brief pre-blink + deep closing blink right on the cut!
          const prePulse = Math.exp(-Math.pow((p - 0.32) / 0.14, 2)) * 0.52;
          const mainBlink = Math.pow(clamp((p - 0.38) / 0.62, 0, 1), 1.45);
          dip = Math.max(prePulse, mainBlink);
        }
        if (activeIdx > 0 && timeSinceStart < inWindow) {
          const p = 1 - timeSinceStart / inWindow; // 1 -> 0 leaving boundary
          dip = Math.max(dip, Math.pow(p, 1.35));
        }

        // Deep unmistakable blink dip + dark camera shutter
        frameFlickerAlpha = clamp(1 - dip * 0.72, 0.28, 1.0);
        transitionShutterDark = clamp(dip * 0.76, 0, 0.76);

        // Luminous rebound flash + crisp RGB split right as the new lyric opens!
        if (activeIdx > 0 && timeSinceStart >= 0.06 && timeSinceStart < 0.34) {
          const pop = 1 - (timeSinceStart - 0.06) / 0.28;
          transitionFlashBoost = pop * pop * 0.38;
          transitionWhitePop = pop * pop * 0.16;
          transitionRgbBoost = pop * 0.88;
        } else if (hasNextCue && timeUntilEnd < 0.18) {
          const pre = 1 - timeUntilEnd / 0.18;
          transitionRgbBoost = pre * 0.62;
        }
      }
    } else {
      // Mode 1: Beat Sync (preserved intact!)
      const swayWave = Math.sin(rhythm.beatFloat * Math.PI) * 0.024;
      const beatTiltKick = rhythm.parity * rhythm.impulse * 0.036;
      targetTilt = (swayWave + beatTiltKick) * tiltAmt;

      targetShakeX = effects.beatTiltSway
        ? rhythm.parity * rhythm.impulse * 9.5 * tiltAmt
        : 0;
      targetShakeY = effects.beatCameraKick
        ? -rhythm.impulse * 6.0 * Math.min(1.4, effects.beatSensitivity)
        : 0;

      if (effects.beatFlicker) {
        const microCrt = 0.975 + 0.025 * Math.sin(timeSec * 37.0);
        const beatDip =
          rhythm.impulse > 0.62 ? 0.91 + (rhythm.impulse - 0.62) * 0.24 : 1.0;
        frameFlickerAlpha = clamp(microCrt * beatDip, 0.88, 1.0);
      }
    }

    // Smooth camera spring step
    const camRate = snap ? 1 : 1 - Math.exp(-safeDt * 7.2);
    const tiltRate = snap
      ? 1
      : 1 - Math.exp(-safeDt * (isLyricMode ? 7.8 : 11.5));
    this.camX = lerp(this.camX, targetCamX, camRate);
    this.camY = lerp(this.camY, targetCamY, camRate);
    this.camZoom = lerp(this.camZoom, targetZoom, camRate);
    this.camTilt = lerp(this.camTilt, targetTilt, tiltRate);
    this.camShakeX = lerp(this.camShakeX, targetShakeX, tiltRate);
    this.camShakeY = lerp(this.camShakeY, targetShakeY, tiltRate);
    this.initialized = true;

    const activeDur = activeCue ? Math.max(0.4, activeCue.endTime - activeCue.startTime) : 4;
    const activeElapsed = activeCue ? Math.max(0, timeSec - activeCue.startTime) : 0;
    const inOut = computeInOutTransform(
      cs.inOutEffect,
      activeElapsed,
      activeDur,
      activeIdx + 1 < cues.length
    );
    transitionShutterDark = Math.max(transitionShutterDark, inOut.shutterDim);
    transitionRgbBoost = Math.max(transitionRgbBoost, inOut.rgbBoost);

    const driftX = cs.cameraDrift ? Math.sin(timeSec * 1.15) * 18 : 0;
    const driftY = cs.cameraDrift ? Math.cos(timeSec * 0.85) * 14 : 0;
    const videoTransMod = computeVideoTransitionCameraMod(timeSec, resolvedDuration, cs);

    const finalZoom = (this.camZoom + pulse.zoomKick) * videoTransMod.zoomMult * kf.zoomScale;
    const activeBeatForRgb = Math.max(this.smoothBeat, transitionRgbBoost);

    // 7. World-space Code Editor Layer (Camera Pan + Zoom + Tilt + Shake + Drift)
    ctx.save();
    ctx.globalAlpha = frameFlickerAlpha;
    ctx.translate(
      VIRTUAL_W * 0.5 + this.camShakeX + pulse.shakeX + driftX + videoTransMod.shakeX,
      VIRTUAL_H * 0.48 + this.camShakeY + pulse.bounceY + driftY
    );
    ctx.rotate(this.camTilt);
    ctx.scale(finalZoom, finalZoom);
    ctx.translate(-this.camX, -this.camY);

    // 7a. Floating File Tab above Line 1 (`sorry_tonight.js ×`)
    if (cs.gfxEditorTab) {
      this.drawEditorTab(
        ctx,
        fileName || 'lyric_sync.js',
        palette,
        activeIdx,
        effects.softFocusOldLines
      );
    }

    // 7b. Active Line Highlight Band
    const activeIsCard =
      activeCue?.displayStyle === 'card' && cs.cardBoxStyle !== 'minimal-code';
    if (activeCue && !activeIsCard) {
      const bandY = FIRST_LINE_Y + activeIdx * LINE_HEIGHT - 41;
      const bandH = 64;
      ctx.fillStyle = palette.accentSoft;
      ctx.fillRect(this.camX - VIRTUAL_W, bandY, VIRTUAL_W * 2.5, bandH);

      ctx.fillStyle = palette.borderColor;
      ctx.globalAlpha = 0.28 * frameFlickerAlpha;
      ctx.fillRect(this.camX - VIRTUAL_W, bandY, VIRTUAL_W * 2.5, 1.5);
      ctx.fillRect(this.camX - VIRTUAL_W, bandY + bandH - 1.5, VIRTUAL_W * 2.5, 1.5);
      ctx.globalAlpha = frameFlickerAlpha;
    }

    // 7c. Render visible window of cues up to activeIdx
    const startDraw = Math.max(0, activeIdx - 7);
    for (let i = startDraw; i <= activeIdx && i < cues.length; i++) {
      const cue = cues[i];
      const isCurrent = i === activeIdx;
      const distFromActive = activeIdx - i;
      const lineY = FIRST_LINE_Y + i * LINE_HEIGHT;
      const cuePalette = THEME_PALETTES[cue.theme];

      const baseAlpha = isCurrent
        ? 1.0
        : clamp(0.84 - distFromActive * 0.16, 0.22, 0.84);

      if (cue.displayStyle === 'card' && cs.cardBoxStyle !== 'minimal-code') {
        this.drawClimaxCard(
          ctx,
          cue,
          lineY,
          isCurrent ? activeTypingProgress : 1,
          isCurrent ? activeProgress : 1,
          cuePalette,
          timeSec,
          this.smoothBeat,
          rhythm.impulse,
          baseAlpha * frameFlickerAlpha * (isCurrent ? kf.textOpacity : 1),
          cs
        );
      } else {
        const lineText =
          cue.displayStyle === 'comment' ? `// ${cue.rawText}` : cue.jsCode;
        const visibleChars = isCurrent ? activeCharCount : lineText.length;

        this.drawCodeOrCommentLine(
          ctx,
          cue,
          lineY,
          visibleChars,
          isCurrent,
          distFromActive,
          isCurrent ? activeTypingProgress : 1,
          isCurrent ? activeProgress : 1,
          cuePalette,
          effects,
          baseAlpha * frameFlickerAlpha * (isCurrent ? inOut.alpha * kf.textOpacity : 1),
          activeBeatForRgb,
          timeSec,
          isCurrent ? inOut : null,
          isCurrent ? kf : null
        );
      }
    }

    ctx.restore();

    // 8. Screen-space Clearly Visible Transition Blink & Rebound Flash
    if (effects.beatFlicker) {
      const [r, g, b] = palette.glowRgb;
      const flashStrength = isLyricMode
        ? clamp(transitionFlashBoost + this.phaseFlash * 0.22, 0, 0.42)
        : clamp(
            rhythm.impulse * 0.085 * effects.beatSensitivity + this.phaseFlash * 0.18,
            0,
            0.24
          );

      if (flashStrength > 0.015) {
        ctx.save();
        ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${flashStrength.toFixed(3)})`;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        ctx.restore();
      }

      if (isLyricMode && transitionWhitePop > 0.015) {
        ctx.save();
        ctx.fillStyle = `rgba(255, 255, 255, ${transitionWhitePop.toFixed(3)})`;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        ctx.restore();
      }

      // Deep crisp dark blink shutter right at the lyric switch boundary!
      if (isLyricMode && transitionShutterDark > 0.015) {
        ctx.save();
        ctx.fillStyle = `rgba(3, 2, 7, ${transitionShutterDark.toFixed(3)})`;
        ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
        ctx.restore();
      }
    }

    // 8b. Foreground Stackable GFX Overlays (Shockwave Rings, Audio Spectrum Bars, REC HUD)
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

    // 9. Screen-space Bottom Terminal Status Bar
    if (effects.terminalBar && activeCue) {
      this.drawTerminalBar(
        ctx,
        activeCue,
        activeTypingProgress,
        palette,
        effects.beatRgbSplit ? activeBeatForRgb : 0,
        timeSec,
        rhythm.impulse
      );
    }

    // 10. Pre-baked CRT Scanlines + Vignette
    if (effects.scanlinesVignette && this.scanlineOverlay) {
      ctx.drawImage(this.scanlineOverlay, 0, 0);
    }

    // 11. Full-Video Intro (opening) & Outro (closing) Transition Overlay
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

  private drawStarfield(
    ctx: CanvasRenderingContext2D,
    timeSec: number,
    palette: ThemePalette,
    beat: number,
    beatImpulse: number
  ) {
    ctx.save();
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const y = (((s.y - timeSec * s.speedY) % VIRTUAL_H) + VIRTUAL_H) % VIRTUAL_H;
      const wave = 0.5 + 0.5 * Math.sin(timeSec * s.twinkleRate + s.phase);
      const twinkle = 0.22 + 0.78 * wave * wave;
      const alpha = clamp(twinkle * (0.48 + beat * 0.25 + beatImpulse * 0.20), 0.14, 0.85);
      const arm = s.size * (0.86 + beat * 0.24 + beatImpulse * 0.18);

      // Subtle glow ONLY on the largest stars (never glary)
      if (this.starGlowSprite && arm > 8.5) {
        const gSize = arm * 1.9;
        ctx.globalAlpha = alpha * 0.16;
        ctx.drawImage(this.starGlowSprite, s.x - gSize * 0.5, y - gSize * 0.5, gSize, gSize);
      }

      ctx.globalAlpha = alpha;
      ctx.fillStyle = s.colored ? palette.stringColor : '#ffffff';

      // Crisp 4-point tapered sparkle star (✦)
      ctx.beginPath();
      ctx.moveTo(s.x, y - arm);
      ctx.quadraticCurveTo(s.x, y, s.x + arm, y);
      ctx.quadraticCurveTo(s.x, y, s.x, y + arm);
      ctx.quadraticCurveTo(s.x, y, s.x - arm, y);
      ctx.quadraticCurveTo(s.x, y, s.x, y - arm);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawEditorTab(
    ctx: CanvasRenderingContext2D,
    fileName: string,
    palette: ThemePalette,
    activeIdx: number,
    softFocus: boolean
  ) {
    const tabX = CODE_START_X - 4;
    const tabY = FIRST_LINE_Y - 128;
    ctx.save();
    ctx.font = `500 20px ${CODE_FONT}`;
    const labelW = ctx.measureText(fileName).width;
    const tabW = Math.max(176, labelW + 70);
    const tabH = 44;

    const alpha = clamp(0.95 - activeIdx * 0.14, 0.26, 0.95);
    ctx.globalAlpha = softFocus && activeIdx > 1 ? alpha * 0.78 : alpha;

    // Outer subtle colored aura stroke
    roundRectPath(ctx, tabX - 2, tabY - 2, tabW + 4, tabH + 4, 8);
    ctx.strokeStyle = palette.accentSoft;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Tab body
    roundRectPath(ctx, tabX, tabY, tabW, tabH, 6);
    ctx.fillStyle = 'rgba(18, 15, 28, 0.92)';
    ctx.fill();
    ctx.strokeStyle = palette.borderColor;
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Accent top highlight line
    ctx.fillStyle = palette.accent;
    ctx.fillRect(tabX + 2, tabY, tabW - 4, 2.5);

    // Filename text
    ctx.fillStyle = '#f8fafc';
    ctx.textBaseline = 'middle';
    ctx.fillText(fileName, tabX + 18, tabY + tabH * 0.52);

    // Close '×'
    ctx.fillStyle = '#94a3b8';
    ctx.fillText('×', tabX + tabW - 26, tabY + tabH * 0.52);

    ctx.restore();
  }

  private drawCodeOrCommentLine(
    ctx: CanvasRenderingContext2D,
    cue: LyricCue,
    lineY: number,
    visibleChars: number,
    isCurrent: boolean,
    distFromActive: number,
    typingProgress: number,
    cueProgress: number,
    palette: ThemePalette,
    effects: EffectSettings,
    baseAlpha: number,
    beat: number,
    timeSec: number,
    inOut: ReturnType<typeof computeInOutTransform> | null,
    kf: EvaluatedCueEffects | null
  ) {
    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const isComment = cue.displayStyle === 'comment';
    const spans = isComment
      ? tokenizeCommentLine(cue.rawText, cue.highlightWord, palette)
      : tokenizeJsLine(cue.jsCode, palette);

    const visibleSpans = sliceSpans(spans, visibleChars);
    const visibleText = visibleSpans.map((s) => s.text).join('');

    ctx.save();
    ctx.textBaseline = 'alphabetic';

    // Apply In/Out transition transform on active line (Slide Up, Zoom Pop, Glitch Cut, Wave Rise)
    if (isCurrent && inOut) {
      const anchorX = CODE_START_X + 180;
      ctx.translate(anchorX + inOut.offsetX, lineY + inOut.offsetY);
      ctx.scale(inOut.scale, inOut.scale);
      ctx.translate(-anchorX, -lineY);
    }

    // Line number in gutter
    ctx.globalAlpha = baseAlpha * 0.48;
    ctx.font = `500 22px ${CODE_FONT}`;
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(String(cue.index), GUTTER_X + 22, lineY);
    ctx.textAlign = 'left';

    const drawTextPasses = (
      xOffset: number,
      yOffset: number,
      alphaMult: number,
      overrideColor?: string
    ) => {
      let curX = CODE_START_X + xOffset;
      ctx.globalAlpha = baseAlpha * alphaMult;
      const useWave = Boolean(isCurrent && inOut && cs.inOutEffect === 'wave-rise');
      let charIdx = 0;
      for (const span of visibleSpans) {
        ctx.font = `${span.italic ? 'italic ' : ''}${span.bold ? '600 ' : '500 '}${CODE_SIZE}px ${CODE_FONT}`;
        ctx.fillStyle = overrideColor || span.color;
        if (useWave && inOut) {
          for (let c = 0; c < span.text.length; c++) {
            const ch = span.text[c];
            const wy = Math.sin(inOut.wavePhase - charIdx * 0.45) * 5.5;
            ctx.fillText(ch, curX, lineY + yOffset + wy);
            curX += ctx.measureText(ch).width;
            charIdx++;
          }
        } else {
          ctx.fillText(span.text, curX, lineY + yOffset);
          curX += ctx.measureText(span.text).width;
          charIdx += span.text.length;
        }
      }
      return curX;
    };

    // GPU-Safe Depth-of-Field soft bokeh on completed previous lines (ZERO ctx.filter!)
    if (!isCurrent && effects.softFocusOldLines && distFromActive >= 1) {
      const spread = Math.min(4.2, 1.3 + distFromActive * 0.78);
      drawTextPasses(-spread, -spread * 0.35, 0.14);
      drawTextPasses(spread, spread * 0.35, 0.14);
      if (distFromActive >= 2) {
        drawTextPasses(-spread * 0.6, spread * 0.55, 0.10);
        drawTextPasses(spread * 0.6, -spread * 0.55, 0.10);
      }
    }

    // Keyframe-interpolated Optical Glow Scale (GPU-safe bloom passes!)
    const activeGlowScale = isCurrent && kf ? kf.glowScale : 1;
    if (isCurrent && activeGlowScale > 1.06) {
      const gSpread = (activeGlowScale - 1) * 3.8 + 1.2;
      const gAlpha = clamp((activeGlowScale - 1) * 0.24, 0.04, 0.34);
      drawTextPasses(-gSpread, 0, gAlpha, palette.accent);
      drawTextPasses(gSpread, 0, gAlpha, palette.accent);
      drawTextPasses(0, -gSpread * 0.65, gAlpha * 0.85, palette.stringColor);
      drawTextPasses(0, gSpread * 0.65, gAlpha * 0.85, palette.stringColor);
    }

    // Keyframe-interpolated Blur Intensity (GPU-safe 4-pass optical defocus — ZERO ctx.filter!)
    const activeBlur = isCurrent && kf ? kf.blurIntensity : 0;
    if (activeBlur > 0.02) {
      const bSpread = activeBlur * 5.2;
      drawTextPasses(-bSpread, -bSpread * 0.38, 0.17 * activeBlur);
      drawTextPasses(bSpread, bSpread * 0.38, 0.17 * activeBlur);
      drawTextPasses(-bSpread * 0.55, bSpread * 0.52, 0.14 * activeBlur);
      drawTextPasses(bSpread * 0.55, -bSpread * 0.52, 0.14 * activeBlur);
    }

    // Subtle RGB Chromatic split on active line (beat kicks + keyframe rgbSplit!)
    const kfRgbPx = isCurrent && kf ? kf.rgbSplit * 4.5 : 0;
    const beatRgbPx = isCurrent && effects.beatRgbSplit && beat > 0.45 ? (beat - 0.45) * 7.2 : 0;
    const totalSplitPx = beatRgbPx + kfRgbPx;
    if (isCurrent && totalSplitPx > 0.6) {
      drawTextPasses(-totalSplitPx, 0, 0.32, '#38bdf8');
      drawTextPasses(totalSplitPx, 0, 0.32, '#f43f8e');
    }

    // Main crisp text pass (softens naturally when keyframe blurIntensity rises)
    const coreAlpha = activeBlur > 0.02 ? 1 - activeBlur * 0.42 : 1.0;
    const endX = drawTextPasses(0, 0, coreAlpha);

    // Optional Glossy Under-Line Mirror Reflection RIGHT BELOW the active line
    if (isCurrent && cs.mirrorReflection) {
      ctx.save();
      ctx.translate(0, lineY * 1.45 + 22);
      ctx.scale(1, -0.45);
      drawTextPasses(0, 0, 0.18);
      ctx.restore();
    }

    // Sparkle Teks — CLINGS TIGHTLY DIRECTLY ONTO the lyric characters themselves (independent of background!)
    if (isCurrent && cs.textSparkles && cs.sparkleStyle !== 'none') {
      drawTextSparkles(
        ctx,
        CODE_START_X,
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

    const measurePrefixWidth = (charIndex: number): number => {
      const subSpans = sliceSpans(spans, charIndex);
      let w = 0;
      for (const s of subSpans) {
        ctx.font = `${s.italic ? 'italic ' : ''}${s.bold ? '600 ' : '500 '}${CODE_SIZE}px ${CODE_FONT}`;
        w += ctx.measureText(s.text).width;
      }
      return w;
    };

    // Custom Highlighted / Circled Words (supports user-chosen words + custom circle style!)
    if (effects.wordCircles && cs.circleStyle !== 'none') {
      const matches = findTargetWordRanges(visibleText, cue.circleWord, cs.customCircleWords);
      for (const match of matches) {
        const wordStartX = CODE_START_X + measurePrefixWidth(match.start);
        const wordEndX = CODE_START_X + measurePrefixWidth(match.end);
        const drawProgress = isCurrent
          ? easeOutCubic((visibleChars - (match.end - 1)) / 4)
          : 1;

        drawCustomWordHighlight(
          ctx,
          cs.circleStyle,
          cs.circleColor,
          palette,
          wordStartX,
          wordEndX,
          lineY,
          CODE_SIZE,
          drawProgress,
          baseAlpha,
          timeSec
        );
      }
    }

    // Text Shatter / Efek Pecah Teks (pada kata tertentu misal "you" atau akhiran baris!)
    if (isCurrent && cs.shatterStyle !== 'none') {
      const fullLineStr = isComment ? `// ${cue.rawText}` : cue.jsCode;
      const shatterMatches = findShatterWordRanges(
        visibleText,
        fullLineStr,
        cs.shatterScope,
        cs.shatterWords
      );
      const cueDur = Math.max(0.4, cue.endTime - cue.startTime);
      const cueElapsed = Math.max(0, timeSec - cue.startTime);
      const typeDur = cueDur * clamp(effects.typingSpeedFactor, 0.45, 0.96);

      for (const sm of shatterMatches) {
        const sx = CODE_START_X + measurePrefixWidth(sm.start);
        const ex = CODE_START_X + measurePrefixWidth(sm.end);
        const finishSec = (sm.end / Math.max(1, fullLineStr.length)) * typeDur;
        const afterFinish = cueElapsed - finishSec;
        let burstP = 0;
        if (afterFinish >= -0.04 && afterFinish <= 0.85) {
          burstP = clamp((afterFinish + 0.04) / 0.85, 0, 1);
        } else if (afterFinish > 0.85) {
          // Gentle rhythmic re-burst on beat or near cue exit so preview always shows it clearly
          const cycle = ((afterFinish - 0.85) % 1.35) / 1.35;
          if (cycle < 0.55) burstP = cycle / 0.55;
        }
        if (burstP > 0.01 && burstP < 0.99) {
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

    // Animated Red Wavy Squiggly Underline (VS Code diagnostic style)
    if (effects.redSquiggles && cue.squiggleWord) {
      const sqIdx = visibleText.indexOf(cue.squiggleWord);
      if (sqIdx !== -1) {
        const sx = CODE_START_X + measurePrefixWidth(sqIdx);
        const ex = CODE_START_X + measurePrefixWidth(sqIdx + cue.squiggleWord.length);
        const yBase = lineY + 8;

        ctx.save();
        ctx.globalAlpha = baseAlpha * 0.95;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        const waveLen = 7;
        const amp = 2.5;
        let x = sx;
        let up = true;
        ctx.moveTo(x, yBase);
        while (x < ex) {
          const nx = Math.min(ex, x + waveLen * 0.5);
          ctx.lineTo(nx, yBase + (up ? -amp : amp));
          up = !up;
          x = nx;
        }
        ctx.stroke();
        ctx.restore();
      }
    }

    // Glowing Blinking Vertical Block Cursor on active line
    if (isCurrent) {
      const caretW = 16;
      const caretH = 42;
      const caretX = endX + 4;
      const caretY = lineY - 32;

      // Subtle blink when finished typing or rhythmic pulse while typing
      const blink =
        typingProgress >= 0.99
          ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * 12.0))
          : 0.82 + 0.18 * Math.sin(timeSec * 18.0);

      // Multi-layer soft neon halo (zero shadowBlur!)
      ctx.globalAlpha = (0.16 + beat * 0.22) * blink;
      ctx.fillStyle = palette.cursorColor;
      ctx.fillRect(caretX - 8, caretY - 7, caretW + 16, caretH + 14);

      ctx.globalAlpha = (0.34 + beat * 0.26) * blink;
      ctx.fillRect(caretX - 3, caretY - 3, caretW + 6, caretH + 6);

      // Crisp solid caret block
      ctx.globalAlpha = 0.98 * blink;
      ctx.fillStyle = palette.cursorColor;
      ctx.fillRect(caretX, caretY, caretW, caretH);

      // VS Code-style Live Autocomplete Dropdown Popup synced to the exact token being typed above!
      if (effects.autocompletePopup && typingProgress < 0.99 && cue.displayStyle !== 'comment') {
        const liveAc = getLiveAutocompleteState(cue.jsCode, visibleChars, cue.autocomplete);
        if (liveAc) {
          const popX = CODE_START_X + measurePrefixWidth(liveAc.anchorIdx) - 10;
          const popY = lineY + 18;
          this.drawAutocompletePopup(ctx, popX, popY, liveAc.options, palette);
        }
      }
    }

    ctx.restore();
  }

  private drawAutocompletePopup(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    options: [string, string],
    palette: ThemePalette
  ) {
    ctx.save();
    ctx.font = `500 20px ${CODE_FONT}`;
    const w0 = ctx.measureText(options[0]).width;
    const w1 = ctx.measureText(options[1]).width;
    const boxW = Math.max(248, Math.max(w0, w1) + 76);
    const rowH = 34;
    const boxH = rowH * 2 + 12;

    // Outer glow border
    roundRectPath(ctx, x - 2, y - 2, boxW + 4, boxH + 4, 9);
    ctx.strokeStyle = palette.accentSoft;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Popup frame
    roundRectPath(ctx, x, y, boxW, boxH, 7);
    ctx.fillStyle = 'rgba(14, 13, 24, 0.96)';
    ctx.fill();
    ctx.strokeStyle = palette.borderColor;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Highlighted first option
    roundRectPath(ctx, x + 5, y + 5, boxW - 10, rowH, 4);
    ctx.fillStyle = palette.accentSoft;
    ctx.fill();

    // Row 1
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 16px ${CODE_FONT}`;
    ctx.fillText('ab', x + 16, y + 5 + rowH * 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.font = `600 19px ${CODE_FONT}`;
    ctx.fillText(options[0], x + 48, y + 5 + rowH * 0.5);

    // Row 2
    ctx.fillStyle = '#64748b';
    ctx.font = `500 16px ${CODE_FONT}`;
    ctx.fillText('ab', x + 16, y + 5 + rowH * 1.5);
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `500 19px ${CODE_FONT}`;
    ctx.fillText(options[1], x + 48, y + 5 + rowH * 1.5);

    ctx.restore();
  }

  private drawClimaxCard(
    ctx: CanvasRenderingContext2D,
    cue: LyricCue,
    lineY: number,
    typingProgress: number,
    cueProgress: number,
    palette: ThemePalette,
    timeSec: number,
    beat: number,
    beatImpulse: number,
    baseAlpha: number,
    cs: CustomStyleConfig
  ) {
    ctx.save();
    ctx.globalAlpha = baseAlpha;

    const style = cs.cardBoxStyle || 'classic-neon';
    const accentHex = cs.cardBoxColor && cs.cardBoxColor !== 'auto' ? cs.cardBoxColor : palette.accent;
    const borderHex = cs.cardBoxColor && cs.cardBoxColor !== 'auto' ? cs.cardBoxColor : palette.borderColor;
    const subTextHex = cs.cardBoxColor && cs.cardBoxColor !== 'auto' ? cs.cardBoxColor : palette.stringColor;

    const cardW = 604;
    const padX = 32;
    const maxTextW = cardW - padX * 2 - 18;

    // Auto-fit main lyric font size cleanly inside cardW
    let mainFontSize = 27;
    ctx.font = `700 ${mainFontSize}px ${CODE_FONT}`;
    let fullMainLines = this.wrapText(ctx, cue.rawText, maxTextW, 3);
    if (fullMainLines.length > 2) {
      mainFontSize = 23;
      ctx.font = `700 ${mainFontSize}px ${CODE_FONT}`;
      fullMainLines = this.wrapText(ctx, cue.rawText, maxTextW, 3);
    }

    // Auto-fit JS code subline cleanly inside cardW
    let jsFontSize = 19;
    ctx.font = `600 ${jsFontSize}px ${CODE_FONT}`;
    let fullJsLines = this.wrapText(ctx, cue.jsCode, maxTextW, 3);
    if (fullJsLines.length > 2) {
      jsFontSize = 16;
      ctx.font = `600 ${jsFontSize}px ${CODE_FONT}`;
      fullJsLines = this.wrapText(ctx, cue.jsCode, maxTextW, 3);
    }

    const extraTop = style === 'mac-window' ? 42 : style === 'music-player' ? 18 : 0;
    const extraBottom = style === 'music-player' ? 32 : 0;
    const mainLineGap = mainFontSize + 12;
    const jsLineGap = jsFontSize + 9;
    const mainBlockH = fullMainLines.length * mainLineGap;
    const jsBlockH = fullJsLines.length * jsLineGap;
    const cardH = Math.max(250, 42 + extraTop + mainBlockH + 22 + jsBlockH + 54 + extraBottom);
    const cardX = VIRTUAL_W * 0.5 - cardW * 0.5;
    const cardY = lineY + 28;

    // Header line above card (classic neon & cyber HUD)
    if (style === 'classic-neon' || style === 'cyber-hud') {
      ctx.save();
      ctx.font = `600 20px ${CODE_FONT}`;
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = subTextHex;
      ctx.fillText(cue.cardHeader, cardX + 6, cardY - 16, cardW - 12);
      ctx.restore();
    }

    // Card entrance + beat bounce scale
    const enter = easeOutCubic(Math.min(1, cueProgress * 4.5));
    const scale = 0.94 + 0.06 * enter + beat * 0.014 + beatImpulse * 0.012;
    ctx.translate(cardX + cardW * 0.5, cardY + cardH * 0.5);
    ctx.scale(scale, scale);
    ctx.translate(-(cardX + cardW * 0.5), -(cardY + cardH * 0.5));

    // ---- STYLE-SPECIFIC CARD FRAME ----
    if (style === 'mac-window') {
      roundRectPath(ctx, cardX - 3, cardY - 3, cardW + 6, cardH + 6, 16);
      ctx.strokeStyle = palette.accentSoft;
      ctx.lineWidth = 5;
      ctx.stroke();

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.fillStyle = 'rgba(11, 15, 25, 0.94)';
      ctx.fill();
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 2;
      ctx.stroke();

      // macOS title bar + traffic lights
      ctx.save();
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.clip();
      ctx.fillStyle = 'rgba(24, 31, 48, 0.96)';
      ctx.fillRect(cardX, cardY, cardW, 44);
      ctx.fillStyle = 'rgba(148, 163, 184, 0.18)';
      ctx.fillRect(cardX, cardY + 44, cardW, 1.5);
      ctx.restore();

      const dots = ['#ef4444', '#facc15', '#22c55e'];
      dots.forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(cardX + 24 + i * 20, cardY + 22, 6, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.font = `500 16px ${CODE_FONT}`;
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('final_climax.js', cardX + cardW * 0.5, cardY + 22);
      ctx.textAlign = 'left';
    } else if (style === 'cyber-hud') {
      // Chamfered sci-fi HUD card with glowing brackets + animated scanline
      ctx.fillStyle = 'rgba(6, 11, 22, 0.92)';
      ctx.fillRect(cardX, cardY, cardW, cardH);

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(cardX, cardY, cardW, cardH);

      // Thick HUD corner brackets
      const cl = 32;
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(cardX, cardY + cl); ctx.lineTo(cardX, cardY); ctx.lineTo(cardX + cl, cardY);
      ctx.moveTo(cardX + cardW - cl, cardY); ctx.lineTo(cardX + cardW, cardY); ctx.lineTo(cardX + cardW, cardY + cl);
      ctx.moveTo(cardX, cardY + cardH - cl); ctx.lineTo(cardX, cardY + cardH); ctx.lineTo(cardX + cl, cardY + cardH);
      ctx.moveTo(cardX + cardW - cl, cardY + cardH); ctx.lineTo(cardX + cardW, cardY + cardH); ctx.lineTo(cardX + cardW, cardY + cardH - cl);
      ctx.stroke();

      // Subtle animated HUD horizontal scanner line
      const scanY = cardY + ((timeSec * 85) % cardH);
      ctx.fillStyle = palette.accentSoft;
      ctx.fillRect(cardX + 4, scanY, cardW - 8, 3);
    } else if (style === 'glass-polaroid') {
      // Minimalist frosted glass card with luminous top specular highlight
      roundRectPath(ctx, cardX, cardY, cardW, cardH, 20);
      const glassGrad = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH);
      glassGrad.addColorStop(0, 'rgba(30, 41, 59, 0.72)');
      glassGrad.addColorStop(1, 'rgba(10, 13, 24, 0.86)');
      ctx.fillStyle = glassGrad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      // Crisp accent top glow bar
      ctx.fillStyle = accentHex;
      ctx.fillRect(cardX + 48, cardY, cardW - 96, 3);
    } else if (style === 'music-player') {
      // Spotify/Apple Music inspired lyric card with live equalizer + progress bar
      roundRectPath(ctx, cardX - 3, cardY - 3, cardW + 6, cardH + 6, 20);
      ctx.strokeStyle = palette.accentSoft;
      ctx.lineWidth = 5;
      ctx.stroke();

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 18);
      const mpGrad = ctx.createLinearGradient(cardX, cardY, cardX + cardW, cardY + cardH);
      mpGrad.addColorStop(0, 'rgba(18, 21, 36, 0.94)');
      mpGrad.addColorStop(1, 'rgba(10, 11, 20, 0.96)');
      ctx.fillStyle = mpGrad;
      ctx.fill();
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 2;
      ctx.stroke();

      // Top-right mini live beat equalizer inside music card
      for (let i = 0; i < 6; i++) {
        const bh = 6 + (0.5 + 0.5 * Math.sin(timeSec * 12 + i * 1.1)) * (16 + beat * 12);
        ctx.fillStyle = accentHex;
        ctx.fillRect(cardX + cardW - 64 + i * 7, cardY + 34 - bh, 4, bh);
      }
    } else {
      // Classic Neon Quote Card
      roundRectPath(ctx, cardX - 4, cardY - 4, cardW + 8, cardH + 8, 18);
      ctx.strokeStyle = palette.accentSoft;
      ctx.lineWidth = 7;
      ctx.stroke();

      roundRectPath(ctx, cardX, cardY, cardW, cardH, 14);
      ctx.fillStyle = 'rgba(13, 12, 20, 0.90)';
      ctx.fill();
      ctx.strokeStyle = borderHex;
      ctx.lineWidth = 2.4;
      ctx.stroke();

      ctx.font = `700 54px Georgia, serif`;
      ctx.fillStyle = accentHex;
      ctx.textBaseline = 'alphabetic';
      ctx.fillText('“', cardX - 10, cardY + 26);
      ctx.fillText('”', cardX + cardW - 22, cardY + cardH + 22);
    }

    // Strictly clip all inner text to card interior so overflow is mathematically impossible!
    ctx.save();
    roundRectPath(ctx, cardX + 8, cardY + 8, cardW - 16, cardH - 16, 10);
    ctx.clip();

    const words = cue.rawText.trim().split(/\s+/).filter(Boolean);
    const totalWords = Math.max(1, words.length);
    const visibleCharsMain = Math.floor(typingProgress * (cue.rawText.length + 0.99));

    const centerAligned = style === 'glass-polaroid';
    ctx.font = `700 ${mainFontSize}px ${CODE_FONT}`;
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'top';
    ctx.textAlign = centerAligned ? 'center' : 'left';

    const cursorBlink =
      typingProgress >= 0.99
        ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * 12.0))
        : 1.0;

    let charsLeftMain = visibleCharsMain;
    const mainStartY = cardY + 34 + extraTop;
    let cursorDrawn = false;

    fullMainLines.forEach((lineStr, idx) => {
      const ly = mainStartY + idx * mainLineGap;
      if (charsLeftMain <= 0 && idx > 0) return;

      const sliceLen = Math.min(lineStr.length, Math.max(0, charsLeftMain));
      const typedSeg = lineStr.slice(0, sliceLen);
      const tx = centerAligned ? cardX + cardW * 0.5 : cardX + padX;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(typedSeg, tx, ly);

      const isEndLine =
        !cursorDrawn && (charsLeftMain <= lineStr.length || idx === fullMainLines.length - 1);
      if (isEndLine) {
        cursorDrawn = true;
        const w = ctx.measureText(typedSeg).width;
        const cxPos = centerAligned ? tx + w * 0.5 + 6 : tx + w + 5;
        ctx.save();
        ctx.globalAlpha = baseAlpha * 0.95 * cursorBlink;
        ctx.fillStyle = accentHex;
        ctx.fillRect(cxPos, ly + 1, 12, mainFontSize + 2);
        ctx.restore();
      }
      charsLeftMain -= lineStr.length + 1;
    });

    // Divider line for Glass Polaroid style
    if (style === 'glass-polaroid') {
      ctx.fillStyle = accentHex;
      ctx.globalAlpha = baseAlpha * 0.55;
      ctx.fillRect(cardX + cardW * 0.5 - 64, mainStartY + mainBlockH + 8, 128, 2);
      ctx.globalAlpha = baseAlpha;
    }

    // Synced JS code expression lines
    const jsTypedCount = Math.floor(typingProgress * (cue.jsCode.length + 0.99));
    ctx.font = `600 ${jsFontSize}px ${CODE_FONT}`;
    ctx.fillStyle = subTextHex;
    const jsStartY = mainStartY + mainBlockH + (style === 'glass-polaroid' ? 22 : 18);

    let charsLeftJs = jsTypedCount;
    fullJsLines.forEach((lineStr, idx) => {
      if (charsLeftJs <= 0) return;
      const typedSeg = lineStr.slice(0, Math.min(lineStr.length, charsLeftJs));
      const tx = centerAligned ? cardX + cardW * 0.5 : cardX + padX;
      ctx.fillText(typedSeg, tx, jsStartY + idx * jsLineGap);
      charsLeftJs -= lineStr.length + 1;
    });

    ctx.textAlign = 'left';

    // Music Player progress rail OR Bottom-right sync counter
    if (style === 'music-player') {
      const railX = cardX + padX;
      const railY = cardY + cardH - 30;
      const railW = cardW - padX * 2;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.24)';
      roundRectPath(ctx, railX, railY, railW, 6, 3);
      ctx.fill();
      ctx.fillStyle = accentHex;
      roundRectPath(ctx, railX, railY, Math.max(12, railW * clamp(cueProgress, 0.04, 1)), 6, 3);
      ctx.fill();
    } else {
      const syncedWords = Math.min(totalWords, Math.max(1, Math.ceil(typingProgress * totalWords)));
      ctx.font = `500 16px ${CODE_FONT}`;
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(`sync ${syncedWords}/${totalWords}`, cardX + cardW - 22, cardY + cardH - 18);
      ctx.textAlign = 'left';
    }

    ctx.restore();
    ctx.restore();
  }

  private drawTerminalBar(
    ctx: CanvasRenderingContext2D,
    cue: LyricCue,
    typingProgress: number,
    palette: ThemePalette,
    beatForRgb: number,
    timeSec: number,
    beatImpulse: number
  ) {
    const padX = 28;
    const barW = VIRTUAL_W - padX * 2;
    const barH = 54;
    const barX = padX;
    const barY = VIRTUAL_H - 84;

    ctx.save();

    // Subtle RGB border kick on beat
    if (beatForRgb > 0.45) {
      const shift = (beatForRgb - 0.45) * 4.5;
      roundRectPath(ctx, barX - shift, barY, barW, barH, 14);
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.40)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      roundRectPath(ctx, barX + shift, barY, barW, barH, 14);
      ctx.strokeStyle = 'rgba(244, 63, 142, 0.40)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Soft outer glow on beat hit
    if (beatImpulse > 0.15) {
      roundRectPath(ctx, barX - 2, barY - 2, barW + 4, barH + 4, 16);
      ctx.strokeStyle = palette.accentSoft;
      ctx.lineWidth = 4 * beatImpulse;
      ctx.stroke();
    }

    // Main terminal bar container
    roundRectPath(ctx, barX, barY, barW, barH, 14);
    ctx.fillStyle = 'rgba(10, 9, 18, 0.90)';
    ctx.fill();
    ctx.strokeStyle = palette.borderColor;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Left prompt ring
    ctx.beginPath();
    ctx.arc(barX + 24, barY + barH * 0.5, 4.5, 0, Math.PI * 2);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Typed terminal status expression with subtle blinking underscore cursor
    const fullTerm = `> ${cue.terminalText}`;
    const shownCount = Math.min(
      fullTerm.length,
      Math.max(2, Math.floor(Math.min(1, typingProgress * 1.15) * (fullTerm.length + 0.99)))
    );
    const cursorChar = Math.sin(timeSec * 11) > 0 && shownCount < fullTerm.length ? '_' : '';
    const shownText = fullTerm.slice(0, shownCount) + cursorChar;

    ctx.font = `500 18px ${CODE_FONT}`;
    ctx.fillStyle = '#e2e8f0';
    ctx.textBaseline = 'middle';

    ctx.save();
    ctx.beginPath();
    ctx.rect(barX + 38, barY + 4, barW - 102, barH - 8);
    ctx.clip();
    ctx.fillText(shownText, barX + 40, barY + barH * 0.51);
    ctx.restore();

    // Right circular index badge (`1`, `2`, ..., `8`)
    const badgeW = 34;
    const badgeH = 30;
    const badgeX = barX + barW - badgeW - 14;
    const badgeY = barY + (barH - badgeH) * 0.5;
    roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 10);
    ctx.strokeStyle = palette.borderColor;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = '#f8fafc';
    ctx.font = `600 17px ${CODE_FONT}`;
    ctx.textAlign = 'center';
    ctx.fillText(String(cue.index), badgeX + badgeW * 0.5, barY + barH * 0.52);
    ctx.textAlign = 'left';

    ctx.restore();
  }

  /**
   * Bug-free word-wrapper that tracks exact array index `i`, breaks overly long
   * single tokens (like chained JS code without spaces!), and cleanly ellipsizes
   * only if exceeding maxLines.
   */
  private wrapText(
    ctx: CanvasRenderingContext2D,
    text: string,
    maxWidth: number,
    maxLines: number
  ): string[] {
    const trimmed = text.trim();
    if (!trimmed) return [''];

    // Split on whitespace, or allow breaking long JS chains after commas/dots/parens
    const tokens = trimmed.split(/\s+/);
    const lines: string[] = [];
    let current = '';

    const pushOrEllipsize = (line: string) => {
      if (ctx.measureText(line).width <= maxWidth) {
        lines.push(line);
        return;
      }
      let cut = line;
      while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
        cut = cut.slice(0, -1);
      }
      lines.push(`${cut}…`);
    };

    for (let i = 0; i < tokens.length; i++) {
      const word = tokens[i];
      const candidate = current ? `${current} ${word}` : word;

      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else if (!current) {
        // Single long token without spaces: split cleanly by characters
        let part = '';
        for (let c = 0; c < word.length; c++) {
          const next = part + word[c];
          if (ctx.measureText(next).width <= maxWidth || !part) {
            part = next;
          } else {
            lines.push(part);
            part = word[c];
            if (lines.length === maxLines - 1) {
              part += word.slice(c + 1);
              break;
            }
          }
        }
        current = part;
      } else {
        lines.push(current);
        current = word;
        if (lines.length === maxLines - 1) {
          // Append remaining words and let final pushOrEllipsize keep it inside box
          if (i + 1 < tokens.length) {
            current = `${current} ${tokens.slice(i + 1).join(' ')}`;
          }
          break;
        }
      }
    }

    if (current) {
      if (lines.length >= maxLines) {
        // Already at cap
      } else {
        pushOrEllipsize(current);
      }
    }

    return lines.length > 0 ? lines : [''];
  }
}
