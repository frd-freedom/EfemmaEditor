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
  resolveActiveBgParticle,
} from './customFxLayer';
import { evaluateCueKeyframes } from './keyframeEvaluator';
import { getSharedWebGLMonitorStage } from './webglMonitorEngine';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;
const CODE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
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

/**
 * Wraps a lyric line cleanly at word boundaries so NOT A SINGLE CHARACTER
 * ever clips off the right edge of the VS Code Output panel.
 */
function wrapLineToWidth(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const clean = text.trim();
  if (!clean) return [''];
  if (ctx.measureText(clean).width <= maxWidth) return [clean];

  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        let chunk = '';
        for (let i = 0; i < word.length; i++) {
          if (ctx.measureText(chunk + word[i]).width > maxWidth && chunk.length > 0) {
            lines.push(chunk);
            chunk = word[i];
          } else {
            chunk += word[i];
          }
        }
        current = chunk;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Lightweight optical-bloom text helper (ZERO ctx.filter -> 60fps mobile safe!).
 * Replicates the luminous halation of bright monitor text filmed by a phone in a dark room.
 */
function drawGlowingText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  color: string,
  glowAlpha = 0.22
) {
  if (glowAlpha > 0.01) {
    const prevAlpha = ctx.globalAlpha;
    ctx.fillStyle = color;
    ctx.globalAlpha = prevAlpha * glowAlpha * 0.55;
    ctx.fillText(text, x - 1.4, y);
    ctx.fillText(text, x + 1.4, y);
    ctx.fillText(text, x, y - 1.1);
    ctx.fillText(text, x, y + 1.1);
    ctx.globalAlpha = prevAlpha;
  }
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

/**
 * Ultra-Fast Anti-Aliased True 1-Point Perspective Monitor Projector (Pure Canvas 2D, ZERO WebGL!).
 * Uses sheared trapezoidal strips (matching exact local top/bottom slant!) so:
 * - ZERO staircase / pixelation artifacts!
 * - True 3D foreshortening (left edge farther & smaller, right edge closer & larger)!
 * - Top lines slope UP-RIGHT while bottom bezel slopes DOWN-RIGHT — exact match to reference video!
 */
function drawPerspectiveQuadSheared(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  dx0: number,
  dx1: number,
  yTop0: number,
  yBot0: number,
  yTop1: number,
  yBot1: number,
  zLeft = 1.26,
  zRight = 0.86,
  strips = 42
) {
  const srcW = src.width;
  const srcH = src.height;
  const totalW = dx1 - dx0;
  const invZ0 = 1 / zLeft;
  const invZ1 = 1 / zRight;

  // 3 vertical bands ensure upper code (sloping up-right), middle Output lyrics, and lower edge
  // (sloping down-right) each match their EXACT local perspective slope with <0.5px error -> ZERO pixelation!
  const bands: [number, number][] = [
    [0.0, 0.36],
    [0.36, 0.70],
    [0.70, 1.0],
  ];

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  for (let i = 0; i < strips; i++) {
    const s0 = i / strips;
    const s1 = (i + 1) / strips;

    const inv0 = lerp(invZ0, invZ1, s0);
    const inv1 = lerp(invZ0, invZ1, s1);
    const u0 = (s0 * invZ1) / inv0;
    const u1 = (s1 * invZ1) / inv1;

    const sx = clamp(u0 * srcW, 0, srcW - 1);
    const sw = Math.max(1, clamp(u1 * srcW, sx + 1, srcW) - sx);

    const x0 = dx0 + s0 * totalW;
    const x1 = dx0 + s1 * totalW;
    const dw = x1 - x0;

    const yt0 = lerp(yTop0, yTop1, s0);
    const yt1 = lerp(yTop0, yTop1, s1);
    const yb0 = lerp(yBot0, yBot1, s0);
    const yb1 = lerp(yBot0, yBot1, s1);

    const padX = i < strips - 1 ? 0.8 : 0;
    const padSrcX = (padX / Math.max(1, dw)) * sw;
    const drawSw = Math.min(srcW - sx, sw + padSrcX);

    for (let b = 0; b < bands.length; b++) {
      const [vA, vB] = bands[b];
      const yA0 = lerp(yt0, yb0, vA);
      const yB0 = lerp(yt0, yb0, vB);
      const yA1 = lerp(yt1, yb1, vA);
      const yB1 = lerp(yt1, yb1, vB);

      const h0 = yB0 - yA0;
      const h1 = yB1 - yA1;
      const hMid = (h0 + h1) * 0.5;
      const yMid0 = (yA0 + yB0) * 0.5;
      const yMid1 = (yA1 + yB1) * 0.5;
      const slope = (yMid1 - yMid0) / Math.max(0.5, dw);

      const sy = vA * srcH;
      const sh = (vB - vA) * srcH;
      const padY = b < bands.length - 1 ? 0.9 : 0;
      const drawSh = Math.min(srcH - sy, sh + (padY / Math.max(1, hMid)) * sh);

      ctx.save();
      ctx.translate(x0, yMid0 - hMid * 0.5);
      ctx.transform(1, slope, 0, 1, 0, 0);
      ctx.drawImage(src, sx, sy, drawSw, drawSh, 0, 0, dw + padX, hMid + padY);
      ctx.restore();
    }
  }
  ctx.restore();
}

/**
 * Pure Ultra-Fast Anti-Aliased Canvas 2D Monitor-POV Projector (ZERO WebGL, ZERO sawtooth pixelation!).
 * Used when the standalone "Sudut Monitor" camera effect is enabled on Style 1 Neon.
 */
export function projectMonitorPovCanvas(
  ctx: CanvasRenderingContext2D,
  srcCanvas: HTMLCanvasElement,
  outW: number,
  outH: number,
  timeSec: number,
  beat: number,
  options: {
    intensity?: number;
    zoomMult?: number;
    rollExtra?: number;
    offsetX?: number;
    offsetY?: number;
    showGlassSheen?: boolean;
    showBottomBezelShadow?: boolean;
  } = {}
) {
  const intensity = clamp(options.intensity ?? 1.0, 0.3, 1.4);
  const zoomMult = clamp(options.zoomMult ?? 1.0, 0.85, 1.15);
  const rollExtra = options.rollExtra ?? 0;
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;

  const breathX =
    (Math.sin(timeSec * 0.72) * 4.5 + Math.cos(timeSec * 1.35) * 2.0) * intensity;
  const breathY =
    (Math.cos(timeSec * 0.64) * 4.0 + Math.sin(timeSec * 1.18) * 1.8) * intensity;
  const breathRoll =
    (Math.sin(timeSec * 0.55) * 0.007 + Math.cos(timeSec * 1.05) * 0.003) * intensity;

  ctx.fillStyle = '#040508';
  ctx.fillRect(0, 0, outW, outH);

  // True 1-point perspective monitor frame matching reference video (smaller left -> larger right!)
  // Right edge stays safely inset inside outW so ZERO text ever clips on the right!
  const yTopL = outH * (0.055 * intensity);
  const yBotL = outH * (1 - 0.095 * intensity);
  const yTopR = outH * (-0.015 * intensity);
  const yBotR = outH * (1 + 0.015 * intensity);

  ctx.save();
  ctx.translate(outW * 0.5 + breathX + offsetX, outH * 0.5 + breathY + offsetY);
  ctx.rotate(breathRoll + rollExtra);
  const z = (0.97 + beat * 0.008) * zoomMult;
  ctx.scale(z, z);
  ctx.translate(-outW * 0.5, -outH * 0.5);

  drawPerspectiveQuadSheared(
    ctx,
    srcCanvas,
    -outW * 0.02,
    outW * 0.995,
    yTopL,
    yBotL,
    yTopR,
    yBotR,
    1 + 0.22 * intensity,
    1 - 0.12 * intensity,
    36
  );
  ctx.restore();

  if (options.showGlassSheen !== false) {
    ctx.save();
    const sheen = ctx.createLinearGradient(0, 0, outW, outH * 0.72);
    sheen.addColorStop(0.0, 'rgba(16, 20, 32, 0.16)');
    sheen.addColorStop(0.32, 'rgba(186, 208, 255, 0.05)');
    sheen.addColorStop(0.68, 'rgba(255, 255, 255, 0.015)');
    sheen.addColorStop(1.0, 'rgba(0, 0, 0, 0.18)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  }
}

export class VsCodeWaifuRenderer {
  private starGlowSprite: HTMLCanvasElement | null = null;
  private lcdOverlayCanvas: HTMLCanvasElement | null = null;
  private screenCanvas: HTMLCanvasElement | null = null;
  private screenCtx: CanvasRenderingContext2D | null = null;
  private smoothBeat = 0;
  private smoothScrollY = 0;
  private camTilt = 0;
  private initialized = false;

  constructor() {
    this.initSprites();
  }

  public resetCamera() {
    this.initialized = false;
    this.smoothBeat = 0;
    this.smoothScrollY = 0;
    this.camTilt = 0;
  }

  private initSprites() {
    if (typeof document === 'undefined') return;

    // 1. Soft sparkle glow sprite
    const sg = document.createElement('canvas');
    sg.width = 32;
    sg.height = 32;
    const sctx = sg.getContext('2d');
    if (sctx) {
      const grad = sctx.createRadialGradient(16, 16, 1, 16, 16, 15);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(0.38, 'rgba(216, 180, 254, 0.32)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      sctx.fillStyle = grad;
      sctx.fillRect(0, 0, 32, 32);
    }
    this.starGlowSprite = sg;

    // 2. Pre-baked subtle dark-room LCD pixel scanlines + cinematic corner vignette (ZERO per-frame cost!)
    const ov = document.createElement('canvas');
    ov.width = VIRTUAL_W;
    ov.height = VIRTUAL_H;
    const octx = ov.getContext('2d');
    if (octx) {
      // Ultra-subtle real LCD scanline texture matching phone camera filming a monitor
      octx.fillStyle = 'rgba(0, 0, 0, 0.075)';
      for (let y = 0; y < VIRTUAL_H; y += 3) {
        octx.fillRect(0, y, VIRTUAL_W, 1);
      }

      // Soft dark-room peripheral camera lens vignette
      const vig = octx.createRadialGradient(
        VIRTUAL_W * 0.44,
        VIRTUAL_H * 0.44,
        VIRTUAL_W * 0.24,
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.5,
        VIRTUAL_H * 0.72
      );
      vig.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(0.62, 'rgba(4, 5, 10, 0.14)');
      vig.addColorStop(1.0, 'rgba(2, 2, 5, 0.56)');
      octx.fillStyle = vig;
      octx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }
    this.lcdOverlayCanvas = ov;

    // 3. Dedicated lightweight flat VS Code screen buffer (720x960 pure 2D -> ~2.7MB, ZERO WebGL!)
    // Projected with smooth sheared perspective strips so left is farther/smaller & right is closer/larger!
    const sc = document.createElement('canvas');
    sc.width = VIRTUAL_W;
    sc.height = 960;
    this.screenCanvas = sc;
    this.screenCtx = sc.getContext('2d');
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

    // 1. Active cue & typing state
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
      beat * 0.7 + rhythm.impulse * 0.45 * effects.beatSensitivity,
      0,
      1
    );
    this.smoothBeat = lerp(
      this.smoothBeat,
      combinedBeat,
      snap ? 1 : 1 - Math.exp(-safeDt * 15)
    );

    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const palette = THEME_PALETTES[activeCue?.theme || 'rose'];
    const kf = evaluateCueKeyframes(activeCue?.keyframes, cueProgress);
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
    const videoTransMod = computeVideoTransitionCameraMod(timeSec, resolvedDuration, cs);

    const isLyricMode = effects.motionMode === 'lyric-sync';
    const tiltAmt = effects.beatTiltSway ? effects.tiltIntensity * 0.28 : 0;
    const lyricSign = activeIdx <= 0 ? 0 : activeIdx % 2 === 1 ? -1 : 1;
    const targetTilt = isLyricMode
      ? lyricSign * 0.014 * tiltAmt
      : Math.sin(rhythm.beatFloat * Math.PI) * 0.01 * tiltAmt;
    this.camTilt = lerp(
      this.camTilt,
      targetTilt,
      snap ? 1 : 1 - Math.exp(-safeDt * 6.5)
    );

    let shutterDim = inOut.shutterDim * 0.65;
    if (effects.beatFlicker && activeCue && isLyricMode) {
      const timeSinceStart = Math.max(0, timeSec - activeCue.startTime);
      const timeUntilEnd = Math.max(0, activeCue.endTime - timeSec);
      const hasNext = activeIdx + 1 < cues.length;
      let dip = 0;
      if (hasNext && timeUntilEnd < 0.24) {
        dip = Math.pow(1 - timeUntilEnd / 0.24, 1.5) * 0.34;
      }
      if (activeIdx > 0 && timeSinceStart < 0.18) {
        dip = Math.max(dip, Math.pow(1 - timeSinceStart / 0.18, 1.4) * 0.34);
      }
      shutterDim = Math.max(shutterDim, dip);
    }

    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // Deep dark bedroom ambient backdrop
    ctx.fillStyle = '#030306';
    ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

    // Subtle organic handheld camera breathing (matching the reference video's real-phone feel!)
    const povIntensity = cs.cameraMonitorAngle ? 1.24 : 1.0;
    const breathX =
      (Math.sin(timeSec * 0.68) * 3.5 + Math.cos(timeSec * 1.25) * 1.4) * povIntensity;
    const breathY =
      (Math.cos(timeSec * 0.58) * 3.0 + Math.sin(timeSec * 1.12) * 1.2) * povIntensity;
    const driftX =
      (cs.cameraDrift ? Math.sin(timeSec * 1.05) * 10 : 0) +
      pulse.shakeX +
      videoTransMod.shakeX;
    const driftY =
      (cs.cameraDrift ? Math.cos(timeSec * 0.82) * 8 : 0) + pulse.bounceY;
    const userZoom = clamp(
      (effects.cameraZoom / 1.08) * kf.zoomScale * videoTransMod.zoomMult,
      0.92,
      1.15
    );

    // EXACT Reference-Video 1-Point Perspective Monitor Camera Geometry:
    // - Viewed from the lower-left looking right & slightly up across a real monitor!
    // - Left edge of screen is FARTHER & SMALLER (yTop = -14 -> yBot = 874, height = 888)
    // - Right edge of screen is CLOSER & LARGER (yTop = -196 -> yBot = 992, height = 1188, 1.34x larger!)
    // - Top edge stays safely above y=0 (zero black corner gaps!), upper code & Output tabs slope UP-RIGHT,
    //   and the bottom crimson bezel slopes DOWN-RIGHT just like the reference video!
    const extraTilt = cs.cameraMonitorAngle ? 1.10 : 1.0;
    const screenTopLeftY = -14;
    const screenTopRightY = -196 * extraTilt;
    const bezelLeftY = 874;
    const bezelRightY = 992;
    const bezelThickness = 74;

    ctx.save();
    ctx.translate(
      VIRTUAL_W * 0.5 + breathX + driftX,
      VIRTUAL_H * 0.5 + breathY + driftY
    );
    ctx.rotate(this.camTilt);
    ctx.scale(userZoom + pulse.zoomKick * 0.35, userZoom + pulse.zoomKick * 0.35);
    ctx.translate(-VIRTUAL_W * 0.5, -VIRTUAL_H * 0.5);

    // 3. Render flat crisp VS Code screen onto cached 720x960 2D buffer, then project in true 3D perspective!
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-120, -180);
    ctx.lineTo(VIRTUAL_W + 120, -180);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY + 12);
    ctx.lineTo(-120, bezelLeftY + 12);
    ctx.closePath();
    ctx.clip();

    if (this.screenCanvas && this.screenCtx) {
      this.screenCtx.save();
      this.screenCtx.setTransform(1, 0, 0, 1, 0, 0);
      this.drawVsCodeFlatContent(
        this.screenCtx,
        cues,
        activeIdx,
        typingProgress,
        timeSec,
        resolvedDuration,
        safeDt,
        snap,
        effects,
        fileName || 'sing_here.py',
        palette,
        inOut,
        rhythm.impulse,
        kf,
        this.screenCanvas.height
      );
      this.screenCtx.restore();

      // True perspective projection extending cleanly beyond left/right edges (ZERO black bars, ZERO staircases!)
      drawPerspectiveQuadSheared(
        ctx,
        this.screenCanvas,
        -24,
        VIRTUAL_W + 24,
        screenTopLeftY,
        bezelLeftY + 4,
        screenTopRightY,
        bezelRightY + 4,
        1.28,
        0.84,
        38
      );
    }
    ctx.restore();

    // 3b. Authentic Dark-Room LCD Optical Lighting & Screen Glow (matches reference video's dreamy monitor glow!)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-120, -160);
    ctx.lineTo(VIRTUAL_W + 120, -160);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY + 2);
    ctx.lineTo(-120, bezelLeftY + 2);
    ctx.closePath();
    ctx.clip();

    // Soft glowing LCD backlight bloom centered over the active code & Output area
    const lcdBloomAlpha = 0.14 + this.smoothBeat * 0.045;
    const screenGlow = ctx.createRadialGradient(
      VIRTUAL_W * 0.52,
      VIRTUAL_H * 0.24,
      20,
      VIRTUAL_W * 0.52,
      VIRTUAL_H * 0.32,
      VIRTUAL_W * 0.85
    );
    screenGlow.addColorStop(0.0, `rgba(175, 204, 255, ${lcdBloomAlpha.toFixed(3)})`);
    screenGlow.addColorStop(0.45, `rgba(116, 138, 205, ${(lcdBloomAlpha * 0.38).toFixed(3)})`);
    screenGlow.addColorStop(1.0, 'rgba(8, 10, 18, 0)');
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = screenGlow;
    ctx.fillRect(-60, -60, VIRTUAL_W + 120, bezelRightY + 120);

    // Subtle warm crimson desk/bezel ambient glow rising softly from the lower-left edge
    const bottomBounce = ctx.createLinearGradient(0, bezelLeftY - 170, 0, bezelRightY + 10);
    bottomBounce.addColorStop(0.0, 'rgba(120, 22, 34, 0)');
    bottomBounce.addColorStop(0.68, 'rgba(110, 20, 30, 0.06)');
    bottomBounce.addColorStop(1.0, 'rgba(135, 28, 38, 0.16)');
    ctx.fillStyle = bottomBounce;
    ctx.fillRect(-60, bezelLeftY - 170, VIRTUAL_W + 120, 320);

    // Realistic angled matte LCD glass sheen + soft far-right depth shadow
    ctx.globalCompositeOperation = 'source-over';
    const lcdDepth = ctx.createLinearGradient(0, 0, VIRTUAL_W, bezelRightY);
    lcdDepth.addColorStop(0.0, 'rgba(10, 12, 22, 0.14)');
    lcdDepth.addColorStop(0.32, 'rgba(205, 222, 255, 0.035)');
    lcdDepth.addColorStop(0.72, 'rgba(8, 10, 18, 0.08)');
    lcdDepth.addColorStop(1.0, 'rgba(3, 4, 9, 0.34)');
    ctx.fillStyle = lcdDepth;
    ctx.fillRect(-60, -60, VIRTUAL_W + 120, bezelRightY + 120);
    ctx.restore();

    // 4. Moody Dark-Crimson Monitor Bottom Bezel (EXACT reference video color, slope, & subtle lighting!)
    // Pure crisp 2D vector polygon — ZERO Three.js, ZERO jagged edges, NOT glaring neon pink!
    ctx.save();
    // Deep dark bedroom void below monitor bezel
    ctx.beginPath();
    ctx.moveTo(-120, bezelLeftY + bezelThickness - 6);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY + bezelThickness - 6);
    ctx.lineTo(VIRTUAL_W + 120, VIRTUAL_H + 140);
    ctx.lineTo(-120, VIRTUAL_H + 140);
    ctx.closePath();
    ctx.fillStyle = '#030204';
    ctx.fill();

    // Dark matte burgundy-crimson monitor bezel body (matches ssstik reference video!)
    ctx.beginPath();
    ctx.moveTo(-120, bezelLeftY);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY + bezelThickness);
    ctx.lineTo(-120, bezelLeftY + bezelThickness);
    ctx.closePath();

    const bezelGrad = ctx.createLinearGradient(
      0,
      bezelLeftY,
      0,
      bezelRightY + bezelThickness
    );
    bezelGrad.addColorStop(0.0, '#4d1920');
    bezelGrad.addColorStop(0.16, '#361016');
    bezelGrad.addColorStop(0.58, '#1e080c');
    bezelGrad.addColorStop(0.88, '#0b0305');
    bezelGrad.addColorStop(1.0, '#030204');
    ctx.fillStyle = bezelGrad;
    ctx.fill();

    // Soft warm-lit top bevel edge of the monitor chin (subtle realistic specular grazing light!)
    ctx.beginPath();
    ctx.moveTo(-120, bezelLeftY);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY);
    const lipGrad = ctx.createLinearGradient(0, bezelLeftY, VIRTUAL_W, bezelRightY);
    lipGrad.addColorStop(0.0, 'rgba(148, 56, 66, 0.65)');
    lipGrad.addColorStop(0.28, 'rgba(165, 62, 72, 0.78)');
    lipGrad.addColorStop(0.68, 'rgba(110, 36, 44, 0.48)');
    lipGrad.addColorStop(1.0, 'rgba(65, 20, 26, 0.25)');
    ctx.strokeStyle = lipGrad;
    ctx.lineWidth = 2.6;
    ctx.stroke();

    // Subtle thin inner screen-to-bezel recess shadow right above the lip
    ctx.beginPath();
    ctx.moveTo(-120, bezelLeftY - 3);
    ctx.lineTo(VIRTUAL_W + 120, bezelRightY - 3);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Soft subtle red desk/room reflection fading smoothly below the monitor into pitch darkness
    const spillGrad = ctx.createLinearGradient(
      0,
      bezelLeftY + bezelThickness - 12,
      0,
      VIRTUAL_H
    );
    spillGrad.addColorStop(0.0, 'rgba(62, 14, 20, 0.24)');
    spillGrad.addColorStop(0.35, 'rgba(26, 5, 9, 0.08)');
    spillGrad.addColorStop(1.0, 'rgba(3, 2, 4, 0)');
    ctx.fillStyle = spillGrad;
    ctx.fillRect(
      -120,
      bezelLeftY + bezelThickness - 12,
      VIRTUAL_W + 240,
      VIRTUAL_H - bezelLeftY + 80
    );
    ctx.restore();

    // 5. Composite ONLY the Lightweight 3D Waifu Seated Flush ON the Left Bezel Edge!
    // Her butt & thighs sit right ON `waifuBezelY` while her lower legs & shoes dangle DOWN in front of the dark red bezel!
    const waifuStage = getSharedWebGLMonitorStage();
    const waifuPose = cs.waifuPose || 'sitting';
    const waifuSprite = waifuStage.renderWaifuSprite(
      cs.waifuModel || 'reze',
      cs.waifuCustomUrl || null,
      waifuPose,
      timeSec,
      this.smoothBeat,
      Boolean(activeCue && typingProgress < 0.97)
    );

    const waifuAnchorX = 136;
    const waifuBezelY = lerp(bezelLeftY, bezelRightY, waifuAnchorX / VIRTUAL_W);

    // 5a. Authentic Glowing LCD Optical Halation Behind the Bright Anime Companion (reference video look!)
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const haloY = waifuPose === 'sitting' ? waifuBezelY - 82 : waifuBezelY - 145;
    const waifuHalo = ctx.createRadialGradient(
      waifuAnchorX + 4,
      haloY,
      14,
      waifuAnchorX + 4,
      haloY,
      148
    );
    const haloBoost = 0.24 + this.smoothBeat * 0.08;
    waifuHalo.addColorStop(0.0, `rgba(218, 224, 255, ${haloBoost.toFixed(3)})`);
    waifuHalo.addColorStop(0.42, `rgba(170, 140, 235, ${(haloBoost * 0.42).toFixed(3)})`);
    waifuHalo.addColorStop(1.0, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = waifuHalo;
    ctx.beginPath();
    ctx.arc(waifuAnchorX + 4, haloY, 148, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5b. Tight Soft Contact Shadow Directly Under Seated Thighs/Butt on the Bezel Lip!
    ctx.save();
    const shadowY = waifuBezelY + 4;
    const shadowGrad = ctx.createRadialGradient(
      waifuAnchorX,
      shadowY,
      6,
      waifuAnchorX,
      shadowY,
      58
    );
    shadowGrad.addColorStop(0, 'rgba(3, 1, 4, 0.78)');
    shadowGrad.addColorStop(0.55, 'rgba(8, 2, 6, 0.36)');
    shadowGrad.addColorStop(1, 'rgba(8, 2, 6, 0)');
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(waifuAnchorX, shadowY, 58, 15, 0.16, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (waifuSprite) {
      const drawW = 286;
      const drawH = 388;
      const anchorFrac = waifuStage.getAnchorCanvasFrac(waifuPose);
      const drawX = waifuAnchorX - drawW * 0.5;
      // Align exact seated-hips (0.545) directly onto `waifuBezelY` so legs dangle naturally OVER the red bezel!
      const drawY = waifuBezelY - drawH * anchorFrac;

      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      // Subtle soft screen-bloom glow pass behind the 3D anime character (phone camera halation!)
      ctx.globalAlpha = 0.24;
      ctx.globalCompositeOperation = 'screen';
      ctx.drawImage(waifuSprite, drawX - 3, drawY - 3, drawW + 6, drawH + 6);

      // Crisp main 3D character render
      ctx.globalAlpha = 1.0;
      ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(waifuSprite, drawX, drawY, drawW, drawH);
      ctx.restore();

      // Subtle warm crimson bezel light kissing the very bottom dangling feet so she blends into the room lighting
      if (waifuPose === 'sitting') {
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        const legGlow = ctx.createRadialGradient(
          waifuAnchorX + 10,
          waifuBezelY + 56,
          8,
          waifuAnchorX + 10,
          waifuBezelY + 56,
          78
        );
        legGlow.addColorStop(0, 'rgba(150, 38, 48, 0.20)');
        legGlow.addColorStop(1, 'rgba(150, 38, 48, 0)');
        ctx.fillStyle = legGlow;
        ctx.beginPath();
        ctx.arc(waifuAnchorX + 10, waifuBezelY + 56, 78, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (waifuStage.isLoading()) {
      ctx.save();
      ctx.font = `500 13px ${CODE_FONT}`;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.textAlign = 'center';
      ctx.fillText('Loading 3D...', waifuAnchorX, waifuBezelY - 40);
      ctx.restore();
    }

    ctx.restore(); // End camera transform

    // 6. Pre-baked Subtle Real-Monitor LCD Scanlines + Dark-Room Camera Vignette
    if (this.lcdOverlayCanvas) {
      ctx.drawImage(this.lcdOverlayCanvas, 0, 0);
    }

    // 7. Foreground stackable GFX (Audio Bars, Shockwave Rings, REC HUD)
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

    if (shutterDim > 0.015) {
      ctx.fillStyle = `rgba(3, 3, 7, ${clamp(shutterDim, 0, 0.72).toFixed(3)})`;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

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
    this.initialized = true;
  }

  private drawVsCodeFlatContent(
    ctx: CanvasRenderingContext2D,
    cues: LyricCue[],
    activeIdx: number,
    typingProgress: number,
    timeSec: number,
    totalDuration: number,
    safeDt: number,
    snap: boolean,
    effects: EffectSettings,
    fileName: string,
    palette: (typeof THEME_PALETTES)['rose'],
    inOut: ReturnType<typeof computeInOutTransform>,
    beatImpulse: number,
    kf: ReturnType<typeof evaluateCueKeyframes>,
    maxHeight: number
  ) {
    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const screenW = VIRTUAL_W;
    const sidebarW = 104;
    const panelTopY = 402;
    const outputHeaderH = 48;

    ctx.save();

    // Rich dark-room glowing VS Code LCD background (NOT flat muddy gray!)
    const useCustomBg = cs.bgPreset !== 'obsidian' && cs.bgPreset !== 'pure-black';
    if (useCustomBg) {
      drawCustomBackground(ctx, screenW + 60, maxHeight, timeSec, this.smoothBeat, palette, cs, '#191b24');
      ctx.fillStyle = 'rgba(18, 20, 29, 0.56)';
      ctx.fillRect(-60, -100, screenW + 140, maxHeight + 160);
    } else {
      const lcdGrad = ctx.createRadialGradient(
        screenW * 0.46,
        240,
        40,
        screenW * 0.46,
        400,
        screenW * 0.92
      );
      lcdGrad.addColorStop(0.0, '#1e212e');
      lcdGrad.addColorStop(0.55, '#171923');
      lcdGrad.addColorStop(1.0, '#11131b');
      ctx.fillStyle = lcdGrad;
      ctx.fillRect(-60, -100, screenW + 140, maxHeight + 160);
    }

    drawBackgroundGfx(ctx, screenW, maxHeight, timeSec, this.smoothBeat, palette, cs, true);

    const activeParticle = effects.starfield ? resolveActiveBgParticle(cs) : 'none';
    if (activeParticle !== 'none' && activeParticle !== 'sparkle-bg') {
      drawBackgroundParticles(
        ctx,
        screenW,
        maxHeight,
        timeSec,
        this.smoothBeat,
        beatImpulse,
        palette,
        cs,
        this.starGlowSprite,
        28
      );
    }

    // Left Explorer Sidebar (extends off left edge like the reference video!)
    ctx.fillStyle = 'rgba(16, 18, 25, 0.92)';
    ctx.fillRect(-60, -100, sidebarW + 60, maxHeight + 160);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.fillRect(sidebarW, -100, 1.5, maxHeight + 160);

    const pyName = fileName.replace(/\.(js|ts|jsx|tsx)$/i, '.py');
    const shortPy = pyName.length > 10 ? `${pyName.slice(0, 7)}.py` : pyName;
    const sidebarFiles = ['main.py', 'song.py', 'ours.py', shortPy];
    ctx.font = `500 14px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';
    sidebarFiles.forEach((f, idx) => {
      const fy = 26 + idx * 30;
      if (idx === 3) {
        ctx.fillStyle = 'rgba(59, 130, 246, 0.16)';
        ctx.fillRect(-40, fy - 13, sidebarW + 40, 26);
      }
      ctx.fillStyle = idx === 3 ? '#d8e3f5' : '#7b859c';
      ctx.fillText(f, 8, fy);
    });

    // Upper Python Code Pane (Lines 34-42 with authentic glowing VS Code syntax colors!)
    const editorX = sidebarW + 24;
    const codeLines: { num: number; tokens: [string, string][] }[] = [
      {
        num: 34,
        tokens: [
          ['    for ', '#d295f5'],
          ['t ', '#e2ebff'],
          ['in ', '#d295f5'],
          ['threads:', '#e2ebff'],
        ],
      },
      {
        num: 35,
        tokens: [
          ['        t.', '#e2ebff'],
          ['start', '#89d8ff'],
          ['()', '#9ec5ff'],
        ],
      },
      { num: 36, tokens: [] },
      {
        num: 37,
        tokens: [
          ['    for ', '#d295f5'],
          ['thread ', '#e2ebff'],
          ['in ', '#d295f5'],
          ['threads:', '#e2ebff'],
        ],
      },
      {
        num: 38,
        tokens: [
          ['        thread.', '#e2ebff'],
          ['join', '#89d8ff'],
          ['()', '#9ec5ff'],
        ],
      },
      { num: 39, tokens: [] },
      {
        num: 40,
        tokens: [
          ['if ', '#d295f5'],
          ['__name__ ', '#e2ebff'],
          ['== ', '#9db0d4'],
          ['"__main__"', '#96e4ff'],
          [':', '#dbe6ff'],
        ],
      },
      {
        num: 41,
        tokens: [
          ['    ', '#e2ebff'],
          ['sing_song', '#f66ca0'],
          ['()', '#9ec5ff'],
        ],
      },
      { num: 42, tokens: [] },
    ];

    const codeStartY = 66;
    const codeLineH = 34;
    ctx.textBaseline = 'alphabetic';
    codeLines.forEach((row, idx) => {
      const ly = codeStartY + idx * codeLineH;
      ctx.font = `500 18px ${CODE_FONT}`;
      ctx.fillStyle = '#68738a';
      ctx.textAlign = 'right';
      ctx.fillText(String(row.num), editorX + 34, ly);
      ctx.textAlign = 'left';

      ctx.font = `500 21px ${CODE_FONT}`;
      let tx = editorX + 54;
      for (const [text, color] of row.tokens) {
        drawGlowingText(ctx, text, tx, ly, color, 0.30);
        tx += ctx.measureText(text).width;
      }
    });

    // Bottom Panel (`Problems  Output  Debug Console  Terminal`)
    ctx.fillStyle = 'rgba(22, 24, 33, 0.94)';
    ctx.fillRect(sidebarW + 1, panelTopY, screenW - sidebarW + 80, maxHeight - panelTopY + 120);
    ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.fillRect(sidebarW + 1, panelTopY, screenW - sidebarW + 80, 1.5);

    const tabs = ['Problems', 'Output', 'Debug Console', 'Terminal'];
    ctx.font = `500 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
    ctx.textBaseline = 'middle';
    let tabX = editorX + 26;
    const tabCenterY = panelTopY + outputHeaderH * 0.5;
    tabs.forEach((tab) => {
      const isActive = tab === 'Output';
      if (isActive) {
        drawGlowingText(ctx, tab, tabX, tabCenterY, '#f8fafc', 0.28);
      } else {
        ctx.fillStyle = '#9aa4b8';
        ctx.fillText(tab, tabX, tabCenterY);
      }
      const tw = ctx.measureText(tab).width;
      if (isActive) {
        ctx.fillStyle = '#93c5fd';
        ctx.fillRect(tabX - 2, panelTopY + outputHeaderH - 5, tw + 4, 2.5);
      }
      tabX += tw + 26;
    });

    // Output Terminal Body with AUTO WORD-WRAP -> ZERO RIGHT-EDGE CLIPPING in perspective projection!
    const outTopY = panelTopY + outputHeaderH + 14;
    const outX = editorX + 24;
    const rightMargin = 48;
    const maxTextW = screenW - outX - rightMargin;
    // Keep lyrics framed cleanly in the middle Output area (well above the seated waifu!)
    const lyricSafeBottomY = 740;

    const lyricFontSize = 21;
    const subLineStep = 33;
    const cueGap = 9;
    ctx.font = `500 ${lyricFontSize}px ${CODE_FONT}`;

    const wrappedRows: {
      cueIdx: number;
      cue: LyricCue;
      isCurrent: boolean;
      subLines: string[];
      startY: number;
    }[] = [];

    let cursorRelY = 64;
    for (let i = 0; i <= activeIdx && i < cues.length; i++) {
      const cue = cues[i];
      const fullLine = (cue.rawText || cue.jsCode || '').trim();
      const subLines = wrapLineToWidth(ctx, fullLine, maxTextW);
      wrappedRows.push({
        cueIdx: i,
        cue,
        isCurrent: i === activeIdx,
        subLines,
        startY: cursorRelY,
      });
      cursorRelY += subLines.length * subLineStep + cueGap;
    }

    const visibleHeight = lyricSafeBottomY - outTopY;
    const targetScrollY = Math.max(0, cursorRelY - visibleHeight + 16);
    this.smoothScrollY = lerp(
      this.smoothScrollY,
      targetScrollY,
      snap ? 1 : 1 - Math.exp(-safeDt * 8.5)
    );

    ctx.save();
    ctx.beginPath();
    ctx.rect(sidebarW + 2, outTopY - 10, screenW - sidebarW + 40, maxHeight - outTopY);
    ctx.clip();

    const cmdY = outTopY + 18 - this.smoothScrollY;
    ctx.textBaseline = 'alphabetic';
    ctx.font = `500 17px ${CODE_FONT}`;
    const cmdText = `[Running] python -u "c:\\VSCode Projects\\${pyName}"`;
    const fittedCmd =
      ctx.measureText(cmdText).width <= maxTextW
        ? cmdText
        : `[Running] python -u "c:\\VSCode\\${pyName}"`;
    drawGlowingText(ctx, fittedCmd, outX, cmdY, '#b4c9f8', 0.25);

    ctx.font = `500 ${lyricFontSize}px ${CODE_FONT}`;

    for (const row of wrappedRows) {
      const { cue, isCurrent, subLines } = row;
      const fullJoined = subLines.join(' ');
      const totalChars = fullJoined.length;
      let remainingChars = isCurrent
        ? Math.min(totalChars, Math.floor(typingProgress * (totalChars + 0.99)))
        : totalChars;

      const lineAlpha = isCurrent
        ? clamp(0.98 * inOut.alpha * kf.textOpacity, 0.15, 1.0)
        : 0.90;

      for (let sIdx = 0; sIdx < subLines.length; sIdx++) {
        const subText = subLines[sIdx];
        const ly = outTopY + 18 + row.startY + sIdx * subLineStep - this.smoothScrollY;
        if (ly < outTopY - 28 || ly > maxHeight - 40) {
          remainingChars = Math.max(0, remainingChars - subText.length - 1);
          continue;
        }

        const take = Math.min(subText.length, Math.max(0, remainingChars));
        const visibleText = subText.slice(0, take);
        const isCursorHere =
          isCurrent &&
          typingProgress < 0.99 &&
          (take < subText.length || sIdx === subLines.length - 1) &&
          remainingChars >= 0;
        remainingChars = Math.max(0, remainingChars - subText.length - 1);

        if (!visibleText && !isCursorHere) continue;

        ctx.save();
        if (isCurrent) {
          ctx.translate(outX + inOut.offsetX, ly + inOut.offsetY);
          ctx.scale(inOut.scale, inOut.scale);
          ctx.translate(-outX, -ly);
        }

        if (isCurrent && kf.glowScale > 1.08) {
          ctx.globalAlpha = clamp((kf.glowScale - 1) * 0.26, 0.05, 0.35);
          ctx.fillStyle = palette.accent;
          ctx.fillText(visibleText, outX - 1.6, ly);
          ctx.fillText(visibleText, outX + 1.6, ly);
        }

        ctx.globalAlpha = lineAlpha;
        // Luminous white-silver Output text with authentic soft monitor optical bloom!
        drawGlowingText(
          ctx,
          visibleText,
          outX,
          ly,
          isCurrent ? '#f8fafc' : '#dfe7f5',
          isCurrent ? 0.30 : 0.18
        );

        const textW = ctx.measureText(visibleText).width;

        if (isCursorHere) {
          const blink = 0.55 + 0.45 * Math.sin(timeSec * 14);
          ctx.globalAlpha = blink * 0.82;
          ctx.fillStyle = '#dbeafe';
          ctx.fillRect(outX + textW + 2, ly - 17, 2.5, 21);
        }

        if (isCurrent && visibleText.length > 0 && cs.textSparkles && cs.sparkleStyle !== 'none') {
          drawTextSparkles(
            ctx,
            outX,
            outX + textW,
            ly,
            lyricFontSize,
            visibleText,
            timeSec,
            this.smoothBeat,
            palette,
            cs
          );
        }

        if (visibleText.length > 0 && effects.wordCircles && cs.circleStyle !== 'none') {
          const matches = findTargetWordRanges(visibleText, cue.circleWord, cs.customCircleWords);
          for (const match of matches) {
            const beforeW = ctx.measureText(visibleText.slice(0, match.start)).width;
            const matchW = ctx.measureText(visibleText.slice(match.start, match.end)).width;
            drawCustomWordHighlight(
              ctx,
              cs.circleStyle,
              cs.circleColor,
              palette,
              outX + beforeW,
              outX + beforeW + matchW,
              ly,
              lyricFontSize,
              isCurrent ? clamp(typingProgress * 1.4, 0.2, 1) : 1,
              lineAlpha,
              timeSec
            );
          }
        }

        if (visibleText.length > 0 && cs.shatterStyle !== 'none') {
          const ranges = findShatterWordRanges(
            visibleText,
            subText,
            cs.shatterScope,
            cs.shatterWords
          );
          const shatterAmt = isCurrent ? clamp((typingProgress - 0.55) / 0.45, 0, 1) : 0;
          if (shatterAmt > 0.02) {
            for (const rng of ranges) {
              const beforeW = ctx.measureText(visibleText.slice(0, rng.start)).width;
              const wordText = visibleText.slice(rng.start, rng.end);
              const wordW = ctx.measureText(wordText).width;
              drawTextShatterEffect(
                ctx,
                cs.shatterStyle,
                cs.shatterIntensity,
                wordText,
                outX + beforeW,
                outX + beforeW + wordW,
                ly,
                lyricFontSize,
                shatterAmt,
                palette,
                lineAlpha
              );
            }
          }
        }

        ctx.restore();
      }
    }

    // [Done] exited with code=0 line at end of song
    const lastCue = cues.length > 0 ? cues[cues.length - 1] : null;
    if (lastCue && activeIdx === cues.length - 1 && typingProgress >= 0.98) {
      const doneY = outTopY + 18 + cursorRelY + 14 - this.smoothScrollY;
      if (doneY > outTopY && doneY < maxHeight - 50) {
        const doneFade = clamp(
          (timeSec - (lastCue.startTime + (lastCue.endTime - lastCue.startTime) * 0.8)) * 4,
          0.35,
          1
        );
        ctx.globalAlpha = doneFade * 0.92;
        ctx.font = `500 17px ${CODE_FONT}`;
        drawGlowingText(
          ctx,
          `[Done] exited with code=0 in ${Math.max(1, totalDuration).toFixed(3)} seconds`,
          outX,
          doneY,
          '#b0c6f6',
          0.22
        );
      }
    }

    ctx.restore();
    ctx.restore();
  }
}
