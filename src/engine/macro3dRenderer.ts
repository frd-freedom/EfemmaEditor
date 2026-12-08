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
  getLiveAutocompleteState,
  resolveActiveBgParticle,
} from './customFxLayer';
import {
  evaluateCueKeyframes,
  EvaluatedCueEffects,
} from './keyframeEvaluator';
import { canCreateCanvasSurface, createCanvasSurface } from './canvasFactory';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;

// Offscreen IDE board dynamically centered around camera focusX -> ZERO horizontal clipping!
const BOARD_W = 1440;
const BOARD_H = 980;
const IDE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const CODE_FONT_SIZE = 34;
const LINE_STEP = 64;
const CODE_ORIGIN_X = 110;
const CODE_TOP_Y = 230;

interface MacroSpan {
  text: string;
  color: string;
  glowColor?: string;
}

interface CaretTrailPoint {
  x: number;
  y: number;
  isRed: boolean;
}

const INDENT_PATTERN = [1, 1, 2, 1, 2, 1, 2, 1];

const RED_EMOTIONAL_WORDS = new Set([
  'sorry',
  'worry',
  'mind',
  'killing',
  'pain',
  'hurt',
  'leave',
  'miss',
  'sink',
  'passed_out',
  'passed',
  'defeat',
  'alone',
  'broken',
  'cry',
  'tears',
  'dead',
  'bleed',
  'rosered',
  'lost',
  'gone',
  'never',
  'night',
  'tonight',
  'dont',
  'cant',
  'hard',
]);

const PURPLE_KEYWORDS = new Set([
  'but',
  'when',
  'while',
  'if',
  'else',
  'return',
  'const',
  'let',
  'var',
  'await',
  'async',
  'im',
  'its',
  'that',
  'am',
  'with',
  'dont',
  'cant',
  'wont',
  'gotta',
  'gonna',
  'wanna',
  'fn',
  'is_never',
]);

const ORANGE_SUBJECTS = new Set([
  'you',
  'your',
  'i',
  'me',
  'my',
  'we',
  'us',
  'wake',
  'all',
  'pain',
  'less',
  'everything',
  'a',
  'the',
  'at',
  'on',
  'in',
  'of',
  'to',
  'aku',
  'kamu',
  'kau',
  'hati',
  'cause',
]);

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
        impulse: Math.exp(-elapsed * 10.5),
        beatFloat: idx + clamp(elapsed / nextDur, 0, 1),
      };
    }
  }

  const beatFloat = Math.max(0, timeSec) / beatDur;
  const idx = Math.floor(beatFloat);
  const elapsed = (beatFloat - idx) * beatDur;
  return {
    parity: idx % 2 === 0 ? 1 : -1,
    impulse: Math.exp(-elapsed * 10.5),
    beatFloat,
  };
}

function tokenizeMacroLine(
  code: string,
  highlightRedLine: boolean
): { spans: MacroSpan[]; redSpanRange: [number, number] | null } {
  const spans: MacroSpan[] = [];
  let redSpanRange: [number, number] | null = null;
  let charCursor = 0;

  const regex =
    /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(\.[a-zA-Z_$][a-zA-Z0-9_$]*)|(::[a-zA-Z_$][a-zA-Z0-9_$]*)|([a-zA-Z_$][a-zA-Z0-9_$]*)|([(),;.{}\[\]=>?!:+\-/*]+)|(\s+)/g;

  let m: RegExpExecArray | null;
  while ((m = regex.exec(code)) !== null) {
    const raw = m[0];
    const startIdx = charCursor;
    charCursor += raw.length;

    if (m[1]) {
      const inner = m[1].slice(1, -1).toLowerCase();
      const isRed =
        highlightRedLine ||
        Array.from(RED_EMOTIONAL_WORDS).some((w) => inner.includes(w));
      if (isRed) {
        redSpanRange = [startIdx, charCursor];
        spans.push({ text: raw, color: '#ff4254', glowColor: 'rgba(255, 50, 72, 0.55)' });
      } else {
        spans.push({ text: raw, color: '#facc15', glowColor: 'rgba(250, 204, 21, 0.45)' });
      }
    } else if (m[2]) {
      const methodName = m[2].slice(1);
      const lower = methodName.toLowerCase();
      spans.push({ text: '.', color: '#64748b' });
      if (RED_EMOTIONAL_WORDS.has(lower) || (highlightRedLine && methodName.length >= 4)) {
        redSpanRange = [startIdx + 1, charCursor];
        spans.push({
          text: methodName,
          color: '#ff4254',
          glowColor: 'rgba(255, 50, 72, 0.50)',
        });
      } else if (PURPLE_KEYWORDS.has(lower)) {
        spans.push({
          text: methodName,
          color: '#c084fc',
          glowColor: 'rgba(192, 132, 252, 0.45)',
        });
      } else {
        spans.push({
          text: methodName,
          color: '#22d3ee',
          glowColor: 'rgba(34, 211, 238, 0.48)',
        });
      }
    } else if (m[3]) {
      spans.push({ text: '::', color: '#94a3b8' });
      spans.push({
        text: m[3].slice(2),
        color: '#22d3ee',
        glowColor: 'rgba(34, 211, 238, 0.48)',
      });
    } else if (m[4]) {
      const lower = m[4].toLowerCase();
      if (RED_EMOTIONAL_WORDS.has(lower)) {
        redSpanRange = [startIdx, charCursor];
        spans.push({ text: raw, color: '#ff4254', glowColor: 'rgba(255, 50, 72, 0.52)' });
      } else if (PURPLE_KEYWORDS.has(lower)) {
        spans.push({ text: raw, color: '#a855f7', glowColor: 'rgba(168, 85, 247, 0.48)' });
      } else if (ORANGE_SUBJECTS.has(lower)) {
        spans.push({ text: raw, color: '#fb923c', glowColor: 'rgba(251, 146, 60, 0.48)' });
      } else {
        spans.push({ text: raw, color: '#38bdf8', glowColor: 'rgba(56, 189, 248, 0.45)' });
      }
    } else if (m[5]) {
      const isBracket = raw === '(' || raw === ')' || raw === '{' || raw === '}';
      spans.push({
        text: raw,
        color: isBracket ? '#f59e0b' : '#94a3b8',
      });
    } else {
      spans.push({ text: raw, color: '#e2e8f0' });
    }
  }

  return { spans, redSpanRange };
}

function sliceMacroSpans(spans: MacroSpan[], maxChars: number): MacroSpan[] {
  const out: MacroSpan[] = [];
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

function roundRect(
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

export class Macro3DRenderer {
  private boardCanvas: HTMLCanvasElement | null = null;
  private boardCtx: CanvasRenderingContext2D | null = null;
  private macroMaskCanvas: HTMLCanvasElement | null = null;
  private starGlowSprite: HTMLCanvasElement | null = null;

  // Smooth spring-damped 3D camera state (starts at NORMAL establishing view!)
  private focusX = CODE_ORIGIN_X + 260;
  private focusY = CODE_TOP_Y - 10;
  private zoom = 0.88;
  private pitch = 0.08;
  private yaw = 0.02;
  private roll = 0.0;
  private smoothBeat = 0;
  private initialized = false;

  // Smooth Neovide-style cursor comet trail history (in WORLD coordinates!)
  private caretTrail: CaretTrailPoint[] = [];
  private lastCaretX = CODE_ORIGIN_X;
  private lastCaretY = CODE_TOP_Y;

  constructor() {
    this.initOffscreenCanvases();
  }

  public resetCamera() {
    this.initialized = false;
    this.smoothBeat = 0;
    this.caretTrail = [];
  }

  private initOffscreenCanvases() {
    if (!canCreateCanvasSurface()) return;

    const bc = createCanvasSurface(BOARD_W, BOARD_H);
    if (!bc) return;
    this.boardCanvas = bc;
    this.boardCtx = bc.getContext('2d', { alpha: true }) as CanvasRenderingContext2D | null;

    // Pre-baked macro shallow-DOF dark cinema lens vignette (top/bottom fade to black)
    const mc = createCanvasSurface(VIRTUAL_W, VIRTUAL_H);
    if (mc) {
      const mctx = mc.getContext('2d') as CanvasRenderingContext2D | null;
      if (mctx) {
        const vGrad = mctx.createLinearGradient(0, 0, 0, VIRTUAL_H);
        vGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.98)');
        vGrad.addColorStop(0.16, 'rgba(0, 0, 0, 0.88)');
        vGrad.addColorStop(0.28, 'rgba(0, 0, 0, 0.24)');
        vGrad.addColorStop(0.41, 'rgba(0, 0, 0, 0.0)');
        vGrad.addColorStop(0.61, 'rgba(0, 0, 0, 0.0)');
        vGrad.addColorStop(0.75, 'rgba(0, 0, 0, 0.30)');
        vGrad.addColorStop(0.86, 'rgba(0, 0, 0, 0.90)');
        vGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.98)');
        mctx.fillStyle = vGrad;
        mctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

        const hGrad = mctx.createLinearGradient(0, 0, VIRTUAL_W, 0);
        hGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.38)');
        hGrad.addColorStop(0.11, 'rgba(0, 0, 0, 0.0)');
        hGrad.addColorStop(0.89, 'rgba(0, 0, 0, 0.0)');
        hGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0.38)');
        mctx.fillStyle = hGrad;
        mctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
      }
      this.macroMaskCanvas = mc;
    }

    // Pre-baked 32x32 luminous glow sprite for crisp beat-reactive sparkles & snow (zero shadowBlur!)
    const sg = createCanvasSurface(32, 32);
    if (sg) {
      const sctx = sg.getContext('2d') as CanvasRenderingContext2D | null;
      if (sctx) {
        const rad = sctx.createRadialGradient(16, 16, 0, 16, 16, 16);
        rad.addColorStop(0, 'rgba(255, 255, 255, 0.96)');
        rad.addColorStop(0.32, 'rgba(244, 180, 218, 0.45)');
        rad.addColorStop(1, 'rgba(255, 255, 255, 0)');
        sctx.fillStyle = rad;
        sctx.fillRect(0, 0, 32, 32);
      }
      this.starGlowSprite = sg;
    }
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
    if (!this.boardCanvas || !this.boardCtx) {
      this.initOffscreenCanvases();
      if (!this.boardCanvas || !this.boardCtx) return;
    }

    const resolvedDuration =
      totalDurationSec ??
      Math.max(
        analysis?.duration ?? 0,
        cues.length > 0 ? cues[cues.length - 1].endTime : 36.5
      );

    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    // 1. Resolve active cue & progress
    let activeIdx = -1;
    for (let i = 0; i < cues.length; i++) {
      if (timeSec >= cues[i].startTime) activeIdx = i;
      else break;
    }
    if (activeIdx === -1 && cues.length > 0) activeIdx = 0;

    const activeCue = activeIdx >= 0 ? cues[activeIdx] : null;
    const dur = activeCue ? Math.max(0.4, activeCue.endTime - activeCue.startTime) : 4;
    const elapsed = activeCue ? Math.max(0, timeSec - activeCue.startTime) : 0;
    const cueProgress = clamp(elapsed / dur, 0, 1);
    const typeDur = dur * clamp(effects.typingSpeedFactor, 0.5, 0.94);
    const typingProgress = clamp(elapsed / typeDur, 0, 1);

    // 2. Beat energy & rhythm
    const { beat } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const rhythm = sampleBeatRhythm(analysis, timeSec);
    const snap = !this.initialized || Math.abs(dt) > 0.25 || dt < 0;
    const safeDt = Math.max(0.001, Math.min(0.1, dt));
    const combinedBeat = clamp(
      beat * 0.72 + rhythm.impulse * 0.45 * effects.beatSensitivity,
      0,
      1
    );
    this.smoothBeat = lerp(
      this.smoothBeat,
      combinedBeat,
      snap ? 1 : 1 - Math.exp(-safeDt * 15)
    );

    // 3. Measure exact world caret coordinates FIRST so camera & board scroll never clip!
    const scrollOffsetLines = Math.max(0, activeIdx - 5);
    const activeRow = Math.max(0, activeIdx - scrollOffsetLines);
    const activeIndent = INDENT_PATTERN[Math.max(0, activeIdx) % INDENT_PATTERN.length];
    const activeLineStartX = CODE_ORIGIN_X + activeIndent * 30;
    const activeLineY = CODE_TOP_Y + activeRow * LINE_STEP;

    this.boardCtx.font = `600 ${CODE_FONT_SIZE}px ${IDE_FONT}`;
    const activeCodeStr = activeCue ? activeCue.jsCode : '';
    const visibleChars = activeCue
      ? Math.min(activeCodeStr.length, Math.floor(typingProgress * (activeCodeStr.length + 0.99)))
      : 0;
    const typedWidth = this.boardCtx.measureText(activeCodeStr.slice(0, visibleChars)).width;
    const fullLineWidth = this.boardCtx.measureText(activeCodeStr).width;
    const worldCaretX = activeLineStartX + typedWidth;
    const worldCaretY = activeLineY;
    const worldLineMidX = activeLineStartX + Math.min(fullLineWidth * 0.42, 340);

    // 4. Camera Choreography:
    //    - Starts at NORMAL wide IDE camera at t=0.0s (straight/gentle view showing tabs,
    //      breadcrumbs, fn header, and code!), then smoothly zooms IN over 0.0s -> 1.5s
    //      right into the 3D tilted macro close-up tracking the typing lyric!
    //    - Pulls cleanly back to normal/medium wide at every 2nd phrase boundary & final outro!
    const firstCueStart = cues.length > 0 ? cues[0].startTime : 0;
    const introElapsed = Math.max(0, timeSec - firstCueStart);
    const introNormalToZoom = 1 - smoothstep(introElapsed / 1.55); // 1.0 at start (normal) -> 0.0 at 1.55s (zoomed in!)

    const isLastCue = activeIdx === cues.length - 1;
    let phrasePullback = 0;
    if (isLastCue && cueProgress > 0.78) {
      phrasePullback = smoothstep((cueProgress - 0.78) / 0.18);
    } else if (activeIdx % 2 === 1 && cueProgress > 0.78) {
      phrasePullback = smoothstep((cueProgress - 0.78) / 0.16);
    } else if (activeIdx % 2 === 0 && activeIdx > 0 && cueProgress < 0.15) {
      phrasePullback = 1 - smoothstep(cueProgress / 0.15);
    }

    // Combined wide-view weight: 1.0 = normal establishing camera, 0.0 = 3D macro close-up
    const wideWeight = Math.max(introNormalToZoom, phrasePullback * 0.85);

    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const palette = THEME_PALETTES[activeCue?.theme || 'cyan'];
    const pulse = computePulseDynamics(
      effects.beatCameraKick ? cs.pulseEffect : 'none',
      cs.pulseStrength,
      this.smoothBeat,
      rhythm.impulse,
      rhythm.beatFloat
    );
    const inOut = computeInOutTransform(
      cs.inOutEffect,
      elapsed,
      dur,
      activeIdx + 1 < cues.length
    );

    const kf = evaluateCueKeyframes(activeCue?.keyframes, cueProgress);

    const userZoomBias = effects.cameraZoom / 1.08;
    const normalViewZoom = 0.86 * userZoomBias;
    const macroCloseZoom = 1.72 * userZoomBias;
    const baseZoom = lerp(macroCloseZoom, normalViewZoom, wideWeight);

    const beatPush = pulse.zoomKick * 1.45 * (1 - introNormalToZoom * 0.5);
    const targetZoom = (baseZoom + beatPush) * kf.zoomScale;

    // Focus point smoothly transitions from centered normal IDE framing -> tight cursor lock!
    const normalFocusX = CODE_ORIGIN_X + 275;
    const normalFocusY = activeIdx === 0 ? CODE_TOP_Y - 22 : worldCaretY - 26;
    const macroFocusX = effects.cameraFollow ? worldCaretX - 38 : worldLineMidX;
    const macroFocusY = worldCaretY - 10;

    const targetFocusX = lerp(macroFocusX, Math.max(normalFocusX, worldLineMidX), wideWeight);
    const targetFocusY = lerp(
      macroFocusY,
      normalFocusY + (isLastCue ? 42 : 0),
      wideWeight
    );

    // 3D Angles: starts nearly level at t=0 (normal camera!), then tilts smoothly into 3D perspective!
    const tiltAmt = effects.beatTiltSway ? effects.tiltIntensity : 0;
    const isLyricMode = effects.motionMode === 'lyric-sync';
    const introEngage = 1 - introNormalToZoom; // 0 at t=0 -> 1 when zoomed in

    // Line 1 stays level/centered -> Line 2 tilts Left (-) -> Line 3 tilts Right (+), alternating!
    const lyricDir = activeIdx <= 0 ? 0 : activeIdx % 2 === 1 ? -1 : 1;

    // Pitch: gentle 0.06 at normal view -> dramatic 0.25..0.39 3D perspective tilt
    const baseTargetPitch =
      lerp(0.06, 0.25 + phrasePullback * 0.14 + Math.sin(timeSec * 0.9) * 0.035, introEngage) *
      Math.max(0.55, tiltAmt);

    // Yaw: 0 at normal view -> expressive 3D horizontal swivel left/right
    const yawDir = isLyricMode ? lyricDir : rhythm.parity;
    const baseTargetYaw =
      introEngage *
      (yawDir * (0.17 + phrasePullback * 0.08) + Math.sin(timeSec * 0.7) * 0.045) *
      tiltAmt;

    // Roll: crisp diagonal cinema roll following Lyric or Beat Tilt & Blink mode
    const baseTargetRoll =
      introEngage *
      (isLyricMode
        ? (lyricDir * (0.11 + phrasePullback * 0.035) +
            (activeIdx > 0 ? Math.sin(rhythm.beatFloat * Math.PI) * 0.014 : 0)) *
          tiltAmt
        : (Math.sin(rhythm.beatFloat * Math.PI) * 0.055 +
            rhythm.parity * rhythm.impulse * 0.078) *
          tiltAmt);

    // Sudut Monitor POV Camera Angle: locks an angled handheld monitor perspective (right side closer, left receding)
    // Calibrated so lyrics never clip off the right border!
    const monitorPov = Boolean(cs.cameraMonitorAngle);
    const targetPitch = monitorPov
      ? 0.08 + baseTargetPitch * 0.24 + Math.sin(timeSec * 0.68) * 0.015
      : baseTargetPitch;
    const targetYaw = monitorPov
      ? 0.24 + baseTargetYaw * 0.28 + Math.sin(timeSec * 0.62) * 0.018
      : baseTargetYaw;
    const targetRoll = monitorPov
      ? -0.028 + baseTargetRoll * 0.26 + Math.sin(timeSec * 0.54) * 0.010
      : baseTargetRoll;

    const effectiveTargetZoom = monitorPov ? Math.min(targetZoom, 1.05 * userZoomBias) : targetZoom;
    const effectiveFocusX = monitorPov ? targetFocusX + 42 : targetFocusX;

    // Smooth camera spring step
    const posRate = snap ? 1 : 1 - Math.exp(-safeDt * 8.0);
    const zoomRate = snap ? 1 : 1 - Math.exp(-safeDt * 6.5);
    const angleRate = snap ? 1 : 1 - Math.exp(-safeDt * 5.8);

    this.focusX = lerp(this.focusX, effectiveFocusX, posRate);
    this.focusY = lerp(this.focusY, targetFocusY, posRate);
    this.zoom = lerp(this.zoom, effectiveTargetZoom, zoomRate);
    this.pitch = lerp(this.pitch, targetPitch, angleRate);
    this.yaw = lerp(this.yaw, targetYaw, angleRate);
    this.roll = lerp(this.roll, targetRoll, angleRate);
    this.initialized = true;

    // Center offscreen board horizontally around `this.focusX` -> ZERO CLIPPING at any length!
    const boardScrollX = this.focusX - BOARD_W * 0.5;
    const activeBgParticle = effects.starfield ? resolveActiveBgParticle(cs) : 'none';
    const useTransparentBoard =
      cs.bgPreset !== 'pure-black' ||
      activeBgParticle !== 'none' ||
      cs.gfxMatrixRain ||
      cs.gfxBokehOrbs ||
      cs.gfxLightBeams;

    // 5. Render full IDE board translated by `-boardScrollX`
    const { isRedCaret } = this.drawIdeBoard(
      this.boardCtx,
      cues,
      activeIdx,
      scrollOffsetLines,
      typingProgress,
      cueProgress,
      effects,
      fileName || 'december.js',
      timeSec,
      snap,
      boardScrollX,
      useTransparentBoard,
      palette,
      inOut,
      this.smoothBeat,
      kf
    );

    // Transition Blink (crisp double-pulse blink at lyric changes in Lyric mode, beat blink in Beat mode)
    let shutterDim = inOut.shutterDim;
    let flashPop = 0;
    let rgbSplitPx = inOut.rgbBoost * 6.5;
    if (effects.beatFlicker && activeCue) {
      if (isLyricMode) {
        const timeSinceStart = Math.max(0, timeSec - activeCue.startTime);
        const timeUntilEnd = Math.max(0, activeCue.endTime - timeSec);
        const hasNext = activeIdx + 1 < cues.length;
        const outWindow = 0.30;
        const inWindow = 0.22;
        let dip = 0;
        if (hasNext && timeUntilEnd < outWindow) {
          const p = 1 - timeUntilEnd / outWindow;
          const prePulse = Math.exp(-Math.pow((p - 0.32) / 0.14, 2)) * 0.52;
          const mainBlink = Math.pow(clamp((p - 0.38) / 0.62, 0, 1), 1.45);
          dip = Math.max(prePulse, mainBlink);
        }
        if (activeIdx > 0 && timeSinceStart < inWindow) {
          const p = 1 - timeSinceStart / inWindow;
          dip = Math.max(dip, Math.pow(p, 1.35));
        }
        shutterDim = Math.max(shutterDim, dip * 0.76);
        if (activeIdx > 0 && timeSinceStart >= 0.06 && timeSinceStart < 0.32) {
          const pop = 1 - (timeSinceStart - 0.06) / 0.26;
          flashPop = pop * pop * 0.18;
        }
        if (effects.beatRgbSplit) {
          rgbSplitPx = Math.max(
            rgbSplitPx,
            dip * 7.2,
            this.smoothBeat > 0.55 ? (this.smoothBeat - 0.55) * 7 : 0
          );
        }
      } else {
        const beatDip = rhythm.impulse > 0.58 ? (rhythm.impulse - 0.58) * 0.62 : 0;
        shutterDim = Math.max(shutterDim, beatDip);
        if (effects.beatRgbSplit && this.smoothBeat > 0.48) {
          rgbSplitPx = Math.max(rgbSplitPx, (this.smoothBeat - 0.48) * 8.5);
        }
      }
    }

    // Add keyframe-interpolated RGB chromatic split!
    if (kf.rgbSplit > 0.01) {
      rgbSplitPx += kf.rgbSplit * 5.2;
    }

    // 6. Project IDE Board (3D Perspective or Flat 2D!) onto main output canvas
    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // Custom Background behind IDE plane!
    drawCustomBackground(
      ctx,
      VIRTUAL_W,
      VIRTUAL_H,
      timeSec,
      this.smoothBeat,
      palette,
      cs,
      '#010204'
    );

    const isDarkParticlePreset =
      cs.bgPreset === 'pure-black' ||
      cs.bgPreset === 'snow-black' ||
      cs.bgPreset === 'sakura-black' ||
      cs.bgPreset === 'rain-black' ||
      cs.bgPreset === 'embers-black' ||
      cs.bgPreset === 'sparkle-black' ||
      cs.bgPreset === 'meteor-black';

    if (effects.ambientGlow && !isDarkParticlePreset) {
      const [gr, gg, gb] = isRedCaret ? [255, 45, 70] : palette.glowRgb;
      const topA = clamp((0.02 + pulse.glowBoost * 0.025) * kf.glowScale, 0.01, 0.14);
      const midA = clamp((0.075 + pulse.glowBoost * 0.06) * kf.glowScale, 0.02, 0.28);
      const botA = clamp((0.18 + pulse.glowBoost * 0.11) * kf.glowScale, 0.05, 0.44);
      const wash = ctx.createLinearGradient(0, 0, 0, VIRTUAL_H);
      wash.addColorStop(0.0, `rgba(${gr}, ${gg}, ${gb}, ${topA.toFixed(3)})`);
      wash.addColorStop(0.45, `rgba(${gr}, ${gg}, ${gb}, ${midA.toFixed(3)})`);
      wash.addColorStop(0.82, `rgba(${gr}, ${gg}, ${gb}, ${botA.toFixed(3)})`);
      wash.addColorStop(1.0, `rgba(${gr}, ${gg}, ${gb}, ${(botA * 0.90).toFixed(3)})`);
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // Behind-board Stackable GFX (3D-compatible only) & Background Particle Layer
    drawBackgroundGfx(ctx, VIRTUAL_W, VIRTUAL_H, timeSec, this.smoothBeat, palette, cs, true);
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
        54
      );
    }

    const videoTransMod = computeVideoTransitionCameraMod(timeSec, resolvedDuration, cs);
    const povBreathX = monitorPov
      ? Math.sin(timeSec * 0.72) * 5.5 + Math.cos(timeSec * 1.35) * 2.5
      : 0;
    const povBreathY = monitorPov
      ? Math.cos(timeSec * 0.64) * 4.8 + Math.sin(timeSec * 1.18) * 2.2
      : 0;
    const driftX =
      (cs.cameraDrift ? Math.sin(timeSec * 1.1) * 16 : 0) +
      povBreathX +
      pulse.shakeX +
      videoTransMod.shakeX;
    const driftY =
      (cs.cameraDrift ? Math.cos(timeSec * 0.8) * 12 : 0) + povBreathY + pulse.bounceY;

    ctx.save();
    ctx.translate(VIRTUAL_W * 0.5 + driftX, VIRTUAL_H * 0.5 + driftY);
    ctx.scale(videoTransMod.zoomMult, videoTransMod.zoomMult);
    ctx.translate(-VIRTUAL_W * 0.5, -VIRTUAL_H * 0.5);
    this.projectBoard3D(ctx, effects.softFocusOldLines, rgbSplitPx);
    ctx.restore();

    // Subtle LCD glass sheen when Sudut Monitor POV is active
    if (monitorPov) {
      const sheen = ctx.createLinearGradient(0, 0, VIRTUAL_W, VIRTUAL_H * 0.85);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.045)');
      sheen.addColorStop(0.28, 'rgba(255, 255, 255, 0.0)');
      sheen.addColorStop(0.68, 'rgba(180, 210, 255, 0.025)');
      sheen.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
      ctx.fillStyle = sheen;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // Subtle cinema lens vignette
    if (this.macroMaskCanvas) {
      ctx.save();
      ctx.globalAlpha =
        activeBgParticle !== 'none'
          ? 0.24
          : cs.bgPreset === 'pure-black'
            ? 0.85
            : 0.36;
      ctx.drawImage(this.macroMaskCanvas, 0, 0);
      ctx.restore();
    }

    // Foreground Stackable GFX Overlays (Shockwave Ring, Audio Equalizer, REC HUD)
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

    if (flashPop > 0.01) {
      ctx.fillStyle = `rgba(186, 230, 253, ${flashPop.toFixed(3)})`;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    if (shutterDim > 0.01) {
      ctx.fillStyle = `rgba(0, 0, 0, ${shutterDim.toFixed(3)})`;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // Full-Video Intro (opening) & Outro (closing) Transition Overlay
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

  /**
   * Projects `boardCanvas` (which is already horizontally centered around camera focusX!)
   * with true 3D perspective foreshortening (Pitch + Yaw + Roll + Zoom) and continuous
   * per-strip affine yaw shear so letters NEVER slice or break horizontally!
   */
  private projectBoard3D(
    ctx: CanvasRenderingContext2D,
    softFocusDof: boolean,
    rgbSplitPx: number
  ) {
    if (!this.boardCanvas) return;

    const focal = 660;
    const sinP = Math.sin(this.pitch);
    const cosP = Math.cos(this.pitch);
    const sinY = Math.sin(this.yaw);
    const cosY = Math.cos(this.yaw * 0.55);

    // 96 thin strips + continuous affine yaw shear -> zero stair-stepping or broken glyphs!
    const numStrips = 96;
    const halfSpanY = 440;
    const startWorldY = this.focusY - halfSpanY;
    const stripWorldH = (halfSpanY * 2) / numStrips;

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.translate(VIRTUAL_W * 0.5, VIRTUAL_H * 0.50);
    ctx.rotate(this.roll);

    for (let s = 0; s < numStrips; s++) {
      const srcY = startWorldY + s * stripWorldH;
      if (srcY + stripWorldH < 0 || srcY > BOARD_H) continue;

      const clampedSrcY = Math.max(0, srcY);
      const clampedEndY = Math.min(BOARD_H, srcY + stripWorldH);
      const actualSrcH = clampedEndY - clampedSrcY;
      if (actualSrcH <= 0.4) continue;

      const midY = clampedSrcY + actualSrcH * 0.5;
      const dy0 = clampedSrcY - this.focusY;
      const dy1 = clampedEndY - this.focusY;
      const dyMid = midY - this.focusY;

      const z0 = Math.max(220, focal - dy0 * sinP);
      const z1 = Math.max(220, focal - dy1 * sinP);
      const zMid = Math.max(220, focal - dyMid * sinP);

      const pScale0 = (focal / z0) * this.zoom;
      const pScale1 = (focal / z1) * this.zoom;
      const pScaleMid = (focal / zMid) * this.zoom;

      const dstY0 = dy0 * cosP * pScale0;
      const dstY1 = dy1 * cosP * pScale1;
      const rawDstH = Math.max(0.5, dstY1 - dstY0);
      const dstH = rawDstH + 0.55;

      // Exact top & bottom horizontal yaw shift -> continuous affine skewX (0px discontinuity!)
      const yawX0 = dy0 * sinY * 0.45 * pScale0;
      const yawX1 = dy1 * sinY * 0.45 * pScale1;
      const skewX = (yawX1 - yawX0) / rawDstH;

      const dstW = BOARD_W * pScaleMid * cosY;
      const dstX = -(BOARD_W * 0.5) * pScaleMid * cosY;

      const distNorm = Math.abs(dyMid) / 310;
      const stripAlpha = softFocusDof
        ? clamp(1.0 - Math.pow(distNorm, 1.9) * 0.58, 0.28, 1.0)
        : 1.0;

      ctx.save();
      ctx.transform(1, 0, skewX, 1, yawX0, dstY0);

      if (softFocusDof && distNorm > 0.46) {
        const blurSpread = Math.min(5.5, (distNorm - 0.46) * 7.5);
        ctx.globalAlpha = stripAlpha * 0.26;
        ctx.drawImage(
          this.boardCanvas,
          0,
          clampedSrcY,
          BOARD_W,
          actualSrcH,
          dstX - blurSpread,
          0,
          dstW,
          dstH
        );
        ctx.drawImage(
          this.boardCanvas,
          0,
          clampedSrcY,
          BOARD_W,
          actualSrcH,
          dstX + blurSpread,
          0,
          dstW,
          dstH
        );
      }

      if (rgbSplitPx > 0.8 && distNorm < 0.55) {
        ctx.globalAlpha = stripAlpha * 0.24;
        ctx.drawImage(
          this.boardCanvas,
          0,
          clampedSrcY,
          BOARD_W,
          actualSrcH,
          dstX - rgbSplitPx,
          0,
          dstW,
          dstH
        );
      }

      ctx.globalAlpha = stripAlpha;
      ctx.drawImage(
        this.boardCanvas,
        0,
        clampedSrcY,
        BOARD_W,
        actualSrcH,
        dstX,
        0,
        dstW,
        dstH
      );
      ctx.restore();
    }

    ctx.restore();
  }

  private drawIdeBoard(
    ctx: CanvasRenderingContext2D,
    cues: LyricCue[],
    activeIdx: number,
    scrollOffsetLines: number,
    typingProgress: number,
    cueProgress: number,
    effects: EffectSettings,
    fileName: string,
    timeSec: number,
    snap: boolean,
    boardScrollX: number,
    transparentBg: boolean,
    palette: (typeof THEME_PALETTES)['cyan'],
    inOut: ReturnType<typeof computeInOutTransform>,
    smoothBeat: number,
    kf: EvaluatedCueEffects
  ): { isRedCaret: boolean } {
    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    ctx.save();
    if (transparentBg) {
      ctx.clearRect(0, 0, BOARD_W, BOARD_H);
    } else {
      ctx.fillStyle = '#030508';
      ctx.fillRect(0, 0, BOARD_W, BOARD_H);
    }

    // Translate into world X coordinates shifted by `-boardScrollX`
    // so ANY horizontal position on long lines renders completely inside BOARD_W!
    ctx.translate(-boardScrollX, 0);

    const worldLeft = boardScrollX - 100;
    const worldSpanW = BOARD_W + 200;

    // 1. Top IDE Tab Bar + Breadcrumbs (controlled by GFX Editor Tab toggle!)
    if (cs.gfxEditorTab) {
      const tabY = 44;
      ctx.fillStyle = transparentBg ? 'rgba(7, 10, 16, 0.72)' : '#070a10';
      ctx.fillRect(worldLeft, tabY, worldSpanW, 44);
      ctx.fillStyle = '#151c28';
      ctx.fillRect(worldLeft, tabY + 44, worldSpanW, 1);

      ctx.font = `500 18px ${IDE_FONT}`;
      ctx.textBaseline = 'middle';
      const tabTextW = ctx.measureText(fileName).width;
      const tabW = Math.max(176, tabTextW + 58);
      ctx.fillStyle = '#0b1018';
      ctx.fillRect(CODE_ORIGIN_X - 24, tabY, tabW, 44);
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(CODE_ORIGIN_X - 24, tabY, tabW, 2.5);
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(fileName, CODE_ORIGIN_X - 6, tabY + 22);

      ctx.beginPath();
      ctx.arc(CODE_ORIGIN_X - 24 + tabW - 20, tabY + 22, 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();

      ctx.fillStyle = '#334155';
      ctx.fillText('lyrics_sync.ts', CODE_ORIGIN_X + tabW + 14, tabY + 22);

      const crumbY = tabY + 64;
      ctx.font = `500 16px ${IDE_FONT}`;
      ctx.fillStyle = '#475569';
      const crumbPrefix = `PROJECT   ›   src   ›   ${fileName}   ›   `;
      ctx.fillText(crumbPrefix, CODE_ORIGIN_X - 18, crumbY);
      const crumbPrefixW = ctx.measureText(crumbPrefix).width;
      ctx.fillStyle = '#eab308';
      ctx.fillText('fn lyric()', CODE_ORIGIN_X - 18 + crumbPrefixW, crumbY);
    }

    // 2. Function header line (`fn sorry_tonight() -> Feel {`)
    const fnName =
      fileName
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-zA-Z0-9_]/g, '_')
        .slice(0, 14) || 'tonight';
    const headerY = CODE_TOP_Y - 56;
    ctx.textBaseline = 'alphabetic';
    ctx.font = `600 ${CODE_FONT_SIZE}px ${IDE_FONT}`;
    let hx = CODE_ORIGIN_X - 18;
    const headerParts: [string, string][] = [
      ['fn ', '#a855f7'],
      [`${fnName}()`, '#22d3ee'],
      [' -> ', '#94a3b8'],
      ['Feel', '#14b8a6'],
      [' {', '#f59e0b'],
    ];
    for (const [txt, col] of headerParts) {
      ctx.fillStyle = col;
      ctx.fillText(txt, hx, headerY);
      hx += ctx.measureText(txt).width;
    }

    // 3. Draw stacked indented code lines up to activeIdx
    let isRedCaret = false;
    const startLine = Math.max(0, scrollOffsetLines - 1);
    const endLine = Math.min(cues.length - 1, activeIdx);

    for (let i = startLine; i <= endLine; i++) {
      const cue = cues[i];
      const isCurrent = i === activeIdx;
      const visualRow = i - scrollOffsetLines;
      const lineY = CODE_TOP_Y + visualRow * LINE_STEP;
      const indentCols = INDENT_PATTERN[i % INDENT_PATTERN.length];
      const lineStartX = CODE_ORIGIN_X + indentCols * 30;

      const codeStr = cue.jsCode;
      const isRedMoodLine =
        Boolean(cue.squiggleWord) ||
        i % 3 === 1 ||
        codeStr.toLowerCase().includes('sorry') ||
        codeStr.toLowerCase().includes('miss') ||
        codeStr.toLowerCase().includes('worry');

      const { spans, redSpanRange } = tokenizeMacroLine(codeStr, isRedMoodLine);
      const visibleChars = isCurrent
        ? Math.min(codeStr.length, Math.floor(typingProgress * (codeStr.length + 0.99)))
        : codeStr.length;
      const visibleSpans = sliceMacroSpans(spans, visibleChars);

      // Active-line dark glass highlight bar + left emerald gutter bar
      if (isCurrent) {
        const barY = lineY - 36;
        const barH = 50;
        const barGrad = ctx.createLinearGradient(worldLeft, barY, worldLeft + worldSpanW, barY);
        barGrad.addColorStop(0, 'rgba(30, 41, 59, 0.30)');
        barGrad.addColorStop(0.55, 'rgba(30, 41, 59, 0.28)');
        barGrad.addColorStop(1, 'rgba(15, 23, 42, 0.08)');
        ctx.fillStyle = barGrad;
        ctx.fillRect(worldLeft, barY, worldSpanW, barH);

        ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
        ctx.fillRect(worldLeft, barY, worldSpanW, 1);
        ctx.fillRect(worldLeft, barY + barH - 1, worldSpanW, 1);

        ctx.fillStyle = '#22c55e';
        ctx.fillRect(CODE_ORIGIN_X - 42, barY + 2, 3.5, barH - 4);
      }

      // Gutter line number
      ctx.font = `500 18px ${IDE_FONT}`;
      ctx.fillStyle = isCurrent ? '#94a3b8' : '#334155';
      ctx.textAlign = 'right';
      ctx.fillText(String(90 + cue.index), CODE_ORIGIN_X - 52, lineY - 2);
      ctx.textAlign = 'left';

      ctx.font = `600 ${CODE_FONT_SIZE}px ${IDE_FONT}`;
      const lineAlpha = isCurrent
        ? clamp(1.0 * inOut.alpha * kf.textOpacity, 0.1, 1.0)
        : clamp(0.84 - (activeIdx - i) * 0.11, 0.32, 0.84);

      ctx.save();
      if (isCurrent) {
        const lineAnchorX = lineStartX + 160;
        ctx.translate(lineAnchorX + inOut.offsetX, lineY + inOut.offsetY);
        ctx.scale(inOut.scale, inOut.scale);
        ctx.translate(-lineAnchorX, -lineY);
      }

      let curX = lineStartX;
      const useWave = isCurrent && cs.inOutEffect === 'wave-rise';
      const activeBlur = isCurrent ? kf.blurIntensity : 0;
      const activeGlowMult = isCurrent ? kf.glowScale : 1;
      const coreAlpha = activeBlur > 0.02 ? lineAlpha * (1 - activeBlur * 0.42) : lineAlpha;
      let charCounter = 0;
      for (const sp of visibleSpans) {
        if (useWave) {
          for (let c = 0; c < sp.text.length; c++) {
            const ch = sp.text[c];
            const cw = ctx.measureText(ch).width;
            const wy = Math.sin(inOut.wavePhase - charCounter * 0.45) * 5.0;
            if (activeBlur > 0.02) {
              const bSpread = activeBlur * 4.8;
              ctx.globalAlpha = lineAlpha * 0.17 * activeBlur;
              ctx.fillStyle = sp.color;
              ctx.fillText(ch, curX - bSpread, lineY + wy - bSpread * 0.35);
              ctx.fillText(ch, curX + bSpread, lineY + wy + bSpread * 0.35);
            }
            ctx.globalAlpha = coreAlpha;
            ctx.fillStyle = sp.color;
            ctx.fillText(ch, curX, lineY + wy);
            curX += cw;
            charCounter++;
          }
        } else {
          const w = ctx.measureText(sp.text).width;
          if (isCurrent && (sp.glowColor || activeGlowMult > 1.08)) {
            const gSpread = 1.5 * clamp(activeGlowMult, 0.5, 2.2);
            ctx.globalAlpha = clamp(0.24 * activeGlowMult * inOut.alpha * kf.textOpacity, 0, 0.52);
            ctx.fillStyle = sp.glowColor || sp.color;
            ctx.fillText(sp.text, curX - gSpread, lineY);
            ctx.fillText(sp.text, curX + gSpread, lineY);
            if (activeGlowMult > 1.35) {
              ctx.globalAlpha = clamp(0.16 * (activeGlowMult - 1.1) * inOut.alpha * kf.textOpacity, 0, 0.36);
              ctx.fillText(sp.text, curX, lineY - gSpread * 0.75);
              ctx.fillText(sp.text, curX, lineY + gSpread * 0.75);
            }
          }
          if (activeBlur > 0.02) {
            const bSpread = activeBlur * 5.2;
            ctx.globalAlpha = lineAlpha * 0.17 * activeBlur;
            ctx.fillStyle = sp.color;
            ctx.fillText(sp.text, curX - bSpread, lineY - bSpread * 0.38);
            ctx.fillText(sp.text, curX + bSpread, lineY + bSpread * 0.38);
            ctx.fillText(sp.text, curX - bSpread * 0.55, lineY + bSpread * 0.52);
            ctx.fillText(sp.text, curX + bSpread * 0.55, lineY - bSpread * 0.52);
          }
          ctx.globalAlpha = coreAlpha;
          ctx.fillStyle = sp.color;
          ctx.fillText(sp.text, curX, lineY);
          curX += w;
          charCounter += sp.text.length;
        }
      }
      ctx.globalAlpha = 1.0;

      // Custom Highlighted / Circled Words directly on 3D IDE code!
      if (effects.wordCircles && cs.circleStyle !== 'none') {
        const visibleStr = codeStr.slice(0, visibleChars);
        const matches = findTargetWordRanges(visibleStr, cue.circleWord, cs.customCircleWords);
        for (const match of matches) {
          const sx = lineStartX + ctx.measureText(visibleStr.slice(0, match.start)).width;
          const ex = lineStartX + ctx.measureText(visibleStr.slice(0, match.end)).width;
          const prog = isCurrent ? clamp((visibleChars - (match.end - 1)) / 4, 0, 1) : 1;
          drawCustomWordHighlight(
            ctx,
            cs.circleStyle,
            cs.circleColor,
            palette,
            sx,
            ex,
            lineY,
            CODE_FONT_SIZE,
            prog,
            lineAlpha,
            timeSec
          );
        }
      }

      // Red wavy diagnostic squiggle
      if (effects.redSquiggles && redSpanRange && visibleChars > redSpanRange[0] + 1) {
        const prefixText = codeStr.slice(0, redSpanRange[0]);
        const targetEnd = Math.min(visibleChars, redSpanRange[1]);
        const segText = codeStr.slice(redSpanRange[0], targetEnd);
        const sx = lineStartX + ctx.measureText(prefixText).width;
        const ex = sx + ctx.measureText(segText).width;
        const wy = lineY + 7;

        ctx.save();
        ctx.globalAlpha = lineAlpha * 0.92;
        ctx.strokeStyle = '#ef4444';
        ctx.lineWidth = 2.1;
        ctx.beginPath();
        let x = sx;
        let up = true;
        ctx.moveTo(x, wy);
        while (x < ex) {
          const nx = Math.min(ex, x + 4.2);
          ctx.lineTo(nx, wy + (up ? -2.3 : 2.3));
          up = !up;
          x = nx;
        }
        ctx.stroke();
        ctx.restore();
      }

      if (isCurrent) {
        const visibleStr = codeStr.slice(0, visibleChars);

        // Sparkle Teks — CLINGS TIGHTLY DIRECTLY ONTO the 3D code characters (independent of background!)
        if (cs.textSparkles && cs.sparkleStyle !== 'none') {
          drawTextSparkles(
            ctx,
            lineStartX,
            curX,
            lineY,
            CODE_FONT_SIZE,
            visibleStr,
            timeSec,
            smoothBeat,
            palette,
            cs
          );
        }

        // Text Shatter / Efek Pecah Teks directly on target words or line ending!
        if (cs.shatterStyle !== 'none') {
          const shatterMatches = findShatterWordRanges(
            visibleStr,
            codeStr,
            cs.shatterScope,
            cs.shatterWords
          );
          const cueDur = Math.max(0.4, cue.endTime - cue.startTime);
          const cueElapsed = Math.max(0, timeSec - cue.startTime);
          const typeDur = cueDur * clamp(effects.typingSpeedFactor, 0.5, 0.94);

          for (const sm of shatterMatches) {
            const sx = lineStartX + ctx.measureText(visibleStr.slice(0, sm.start)).width;
            const ex = lineStartX + ctx.measureText(visibleStr.slice(0, sm.end)).width;
            const finishSec = (sm.end / Math.max(1, codeStr.length)) * typeDur;
            const afterFinish = cueElapsed - finishSec;
            let burstP = 0;
            if (afterFinish >= -0.04 && afterFinish <= 0.85) {
              burstP = clamp((afterFinish + 0.04) / 0.85, 0, 1);
            } else if (afterFinish > 0.85) {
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
                CODE_FONT_SIZE,
                burstP,
                palette,
                lineAlpha
              );
            }
          }
        }

        const caretX = curX;
        const caretY = lineY;
        isRedCaret = Boolean(
          redSpanRange && visibleChars >= redSpanRange[0] && visibleChars <= redSpanRange[1] + 2
        );

        // Smooth comet caret trail ring buffer (`| | | |`)
        if (snap) {
          this.caretTrail = [{ x: caretX, y: caretY, isRed: isRedCaret }];
          this.lastCaretX = caretX;
          this.lastCaretY = caretY;
        } else {
          const jumpDist = Math.hypot(caretX - this.lastCaretX, caretY - this.lastCaretY);
          if (jumpDist > 4) {
            const steps = Math.min(5, Math.max(1, Math.floor(jumpDist / 24)));
            for (let k = 1; k <= steps; k++) {
              const t = k / steps;
              this.caretTrail.push({
                x: lerp(this.lastCaretX, caretX, t),
                y: lerp(this.lastCaretY, caretY, t),
                isRed: isRedCaret,
              });
            }
          } else {
            this.caretTrail.push({ x: caretX, y: caretY, isRed: isRedCaret });
          }
          if (this.caretTrail.length > 7) {
            this.caretTrail.splice(0, this.caretTrail.length - 7);
          }
          this.lastCaretX = caretX;
          this.lastCaretY = caretY;
        }

        for (let t = 0; t < this.caretTrail.length - 1; t++) {
          const pt = this.caretTrail[t];
          const ratio = (t + 1) / this.caretTrail.length;
          ctx.globalAlpha = ratio * 0.34;
          ctx.fillStyle = pt.isRed ? '#ff4254' : '#e2e8f0';
          ctx.fillRect(pt.x + 2, pt.y - 30, 4, 38);
        }

        // Primary tall glowing vertical caret
        const blink =
          typingProgress >= 0.99
            ? 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(timeSec * 12))
            : 1.0;
        const caretCol = isRedCaret ? '#ff4254' : '#f8fafc';
        const haloCol = isRedCaret
          ? 'rgba(255, 66, 84, 0.36)'
          : 'rgba(186, 230, 253, 0.34)';

        ctx.globalAlpha = 0.45 * blink;
        ctx.fillStyle = haloCol;
        ctx.fillRect(caretX - 3, caretY - 33, 14, 44);

        ctx.globalAlpha = 0.98 * blink;
        ctx.fillStyle = caretCol;
        ctx.fillRect(caretX + 1.5, caretY - 31, 4.8, 39);
        ctx.globalAlpha = 1.0;

        // IDE Blue Autocomplete Popup — dynamically follows EVERY expression & string
        // currently being typed above the cursor (e.g. am.I -> out.of -> "my mind")!
        if (effects.autocompletePopup && typingProgress < 0.99) {
          const liveAc = getLiveAutocompleteState(codeStr, visibleChars, cue.autocomplete);
          if (liveAc) {
            const triggerWorldX =
              lineStartX + ctx.measureText(codeStr.slice(0, liveAc.anchorIdx)).width;
            ctx.save();
            ctx.font = `500 16px ${IDE_FONT}`;
            const w0 = ctx.measureText(liveAc.options[0]).width;
            const w1 = ctx.measureText(liveAc.options[1]).width;
            const popW = Math.max(196, Math.max(w0, w1) + 42);
            const popH = 66;
            const popX = triggerWorldX - 8;
            const popY = lineY + 20;

            roundRect(ctx, popX, popY, popW, popH, 6);
            ctx.fillStyle = 'rgba(11, 16, 26, 0.96)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.42)';
            ctx.lineWidth = 1.4;
            ctx.stroke();

            ctx.fillStyle = 'rgba(2, 132, 199, 0.48)';
            ctx.fillRect(popX + 4, popY + 5, popW - 8, 26);

            // Row 1: highlight already-typed prefix in bright cyan + remaining suggestion in crisp white
            ctx.textBaseline = 'middle';
            const opt0 = liveAc.options[0];
            const typedPart = opt0.slice(0, liveAc.matchedPrefixLen);
            const restPart = opt0.slice(liveAc.matchedPrefixLen);
            ctx.fillStyle = '#38bdf8';
            ctx.fillText(typedPart, popX + 12, popY + 18);
            const typedW = ctx.measureText(typedPart).width;
            ctx.fillStyle = '#ffffff';
            ctx.fillText(restPart, popX + 12 + typedW, popY + 18);

            // Row 2: secondary suggestion
            ctx.fillStyle = '#94a3b8';
            ctx.fillText(liveAc.options[1], popX + 12, popY + 46);
            ctx.restore();
          }
        }
      }
      ctx.restore();
    }

    // 4. Bottom IDE TERMINAL Drawer (revealed during Zoom-OUT)
    if (effects.terminalBar) {
      const termTop = CODE_TOP_Y + Math.max(5, endLine - scrollOffsetLines + 2) * LINE_STEP + 20;
      if (termTop < BOARD_H - 85) {
        ctx.fillStyle = '#05070c';
        ctx.fillRect(worldLeft, termTop, worldSpanW, BOARD_H - termTop);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(worldLeft, termTop, worldSpanW, 1.5);

        ctx.font = `600 14px ${IDE_FONT}`;
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('TERMINAL', CODE_ORIGIN_X - 10, termTop + 12);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(CODE_ORIGIN_X - 10, termTop + 31, 72, 1.8);

        ctx.fillStyle = '#475569';
        ctx.fillText('DEBUG CONSOLE', CODE_ORIGIN_X + 86, termTop + 12);

        ctx.font = `500 16px ${IDE_FONT}`;
        ctx.fillStyle = '#64748b';
        ctx.fillText(
          `~/codelyric (main*) $ node ${fileName}`,
          CODE_ORIGIN_X - 10,
          termTop + 48
        );

        if (cues[activeIdx]) {
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(
            `↳ ${cues[activeIdx].terminalText}`,
            CODE_ORIGIN_X - 10,
            termTop + 74
          );
        }
      }
    }

    ctx.restore();
    return { isRedCaret };
  }
}
