import {
  AudioAnalysis,
  DEFAULT_CUSTOM_STYLE,
  EffectSettings,
  LyricCue,
  THEME_PALETTES,
} from '../types/studio';
import { sampleBeatEnergy } from './audioAnalyzer';
import {
  computeVideoTransitionCameraMod,
  drawVideoIntroOutroOverlay,
  getCustomBgImage,
} from './customFxLayer';
import { canCreateCanvasSurface, createCanvasSurface } from './canvasFactory';

const SANS_FONT =
  '"Plus Jakarta Sans", "Noto Sans", -apple-system, BlinkMacSystemFont, sans-serif';

const HIBISCUS_ASSET_URL = '/assets/hibiscus-hd.png';

type DrawableImage = CanvasImageSource & {
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  complete?: boolean;
};

let serverHibiscusImage: DrawableImage | null = null;
let browserHibiscusImage: HTMLImageElement | null = null;
let browserHibiscusPromise: Promise<void> | null = null;

/**
 * Registers a preloaded HD hibiscus image in Node/Server Skia mode so frame 0 renders immediately.
 */
export function setServerHibiscusImage(img: unknown): void {
  serverHibiscusImage = (img as DrawableImage) || null;
}

/**
 * Preloads the 1024x1024 HD lavender hibiscus asset in browser environments (used by preview & exporter).
 */
export function preloadHibiscusImage(): Promise<void> {
  if (serverHibiscusImage) return Promise.resolve();
  if (typeof Image === 'undefined') return Promise.resolve();
  if (browserHibiscusImage && browserHibiscusImage.complete && browserHibiscusImage.naturalWidth > 0) {
    return Promise.resolve();
  }
  if (!browserHibiscusPromise) {
    browserHibiscusPromise = new Promise<void>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        browserHibiscusImage = img;
        resolve();
      };
      img.onerror = () => {
        resolve();
      };
      img.src = HIBISCUS_ASSET_URL;
      browserHibiscusImage = img;
    });
  }
  return browserHibiscusPromise;
}

function getReadyHibiscusImage(): DrawableImage | null {
  if (serverHibiscusImage) return serverHibiscusImage;
  if (typeof Image !== 'undefined') {
    if (!browserHibiscusImage) {
      void preloadHibiscusImage();
    }
    if (
      browserHibiscusImage &&
      browserHibiscusImage.complete &&
      browserHibiscusImage.naturalWidth > 0
    ) {
      return browserHibiscusImage;
    }
  }
  return null;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - Math.pow(1 - p, 3);
}

function easeInOutSine(t: number): number {
  const p = clamp(t, 0, 1);
  return 0.5 - 0.5 * Math.cos(Math.PI * p);
}

function hash01(seed: number): number {
  let x = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967295;
}

function formatSongHeader(fileName: string, analysis: AudioAnalysis | null): {
  title: string;
  artist: string;
  tag: string;
} {
  const rawSource =
    (analysis && !analysis.isDemo && analysis.fileName
      ? analysis.fileName
      : fileName) || 'Love me not';
  const cleaned = rawSource
    .replace(/\.(js|ts|mp3|wav|m4a|ogg|mp4|lrc)$/i, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.includes(' - ')) {
    const parts = cleaned.split(' - ').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return {
        artist: parts[0].slice(0, 24),
        title: parts[1].slice(0, 28),
        tag: 'Lyrics',
      };
    }
  }

  const title = cleaned
    ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1)
    : 'Love me not';

  return {
    title: title.slice(0, 28),
    artist: 'Studio',
    tag: 'Lyrics',
  };
}

function wrapLyricLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (ctx.measureText(trimmed).width <= maxWidth) return [trimmed];

  const words = trimmed.split(/\s+/);
  if (words.length <= 1) return [trimmed];

  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3);
}

interface SlidingDropSpec {
  id: number;
  baseX: number; // 0..1
  speed: number; // screen heights per second
  phase: number; // initial normalized y offset
  radiusX: number; // relative to min(W,H)
  radiusY: number;
  meanderAmp: number;
  meanderFreq: number;
  trailLen: number; // normalized screen height
  stickFreq: number;
}

interface CreepingBeadSpec {
  id: number;
  baseX: number;
  baseY: number;
  speed: number;
  radiusX: number;
  radiusY: number;
  tilt: number;
  meanderPhase: number;
}

interface MicroDewSpec {
  x: number;
  y: number;
  r: number;
  alpha: number;
}

const SLIDING_DROPS: SlidingDropSpec[] = Array.from({ length: 14 }, (_, i) => {
  const rx = 0.0085 + hash01(i * 17 + 3) * 0.0095;
  return {
    id: i,
    baseX: 0.06 + hash01(i * 31 + 11) * 0.88,
    speed: 0.065 + hash01(i * 23 + 5) * 0.085,
    phase: hash01(i * 41 + 7) * 1.4,
    radiusX: rx,
    radiusY: rx * (1.35 + hash01(i * 19 + 9) * 0.45),
    meanderAmp: 0.004 + hash01(i * 29 + 13) * 0.008,
    meanderFreq: 5.5 + hash01(i * 37 + 15) * 5.0,
    trailLen: 0.16 + hash01(i * 47 + 21) * 0.24,
    stickFreq: 2.2 + hash01(i * 53 + 27) * 2.8,
  };
});

const CREEPING_BEADS: CreepingBeadSpec[] = Array.from({ length: 22 }, (_, i) => {
  const rx = 0.0055 + hash01(i * 59 + 101) * 0.0072;
  return {
    id: i,
    baseX: 0.04 + hash01(i * 61 + 107) * 0.92,
    baseY: hash01(i * 67 + 113),
    speed: 0.007 + hash01(i * 71 + 127) * 0.015,
    radiusX: rx,
    radiusY: rx * (1.12 + hash01(i * 73 + 131) * 0.35),
    tilt: (hash01(i * 79 + 137) - 0.5) * 0.28,
    meanderPhase: hash01(i * 83 + 139) * Math.PI * 2,
  };
});

const MICRO_DEW: MicroDewSpec[] = Array.from({ length: 36 }, (_, i) => ({
  x: 0.03 + hash01(i * 89 + 211) * 0.94,
  y: 0.04 + hash01(i * 97 + 223) * 0.92,
  r: 0.0018 + hash01(i * 101 + 227) * 0.0032,
  alpha: 0.22 + hash01(i * 103 + 229) * 0.38,
}));

/**
 * Style 6: Hibiscus Rain Wave Renderer
 * Photorealistic HD backlit lavender hibiscus with silky 2-pass continuous liquid wave warp,
 * obsidian velvet studio backdrop, verified song header, atmospheric glowing lyric fades,
 * and physically inspired glass-lens raindrop & wet rivulet refraction.
 * 100% zero-WebGL, zero shadowBlur/ctx.filter — runs smoothly on Browser Canvas2D & Server Skia FFmpeg.
 */
export class HibiscusRainRenderer {
  private sceneCanvas: HTMLCanvasElement | null = null;
  private sceneCtx: CanvasRenderingContext2D | null = null;
  private sceneW = 0;
  private sceneH = 0;

  private wavePassCanvas: HTMLCanvasElement | null = null;
  private wavePassCtx: CanvasRenderingContext2D | null = null;
  private waveBufSize = 0;

  private fallbackFlowerCanvas: HTMLCanvasElement | null = null;

  constructor() {
    void preloadHibiscusImage();
  }

  public resetCamera(): void {
    // Deterministic continuous wave & rain physics require no stateful reset.
  }

  private ensureSceneBuffer(w: number, h: number): boolean {
    if (!canCreateCanvasSurface()) return false;
    if (this.sceneCanvas && this.sceneCtx && this.sceneW === w && this.sceneH === h) {
      return true;
    }
    const c = createCanvasSurface(w, h);
    if (!c) return false;
    const cCtx = c.getContext('2d');
    if (!cCtx) return false;
    this.sceneCanvas = c;
    this.sceneCtx = cCtx;
    this.sceneW = w;
    this.sceneH = h;
    return true;
  }

  private ensureWaveBuffer(size: number): boolean {
    if (!canCreateCanvasSurface()) return false;
    if (this.wavePassCanvas && this.wavePassCtx && this.waveBufSize === size) {
      return true;
    }
    const c = createCanvasSurface(size, size);
    if (!c) return false;
    const cCtx = c.getContext('2d');
    if (!cCtx) return false;
    this.wavePassCanvas = c;
    this.wavePassCtx = cCtx;
    this.waveBufSize = size;
    return true;
  }

  /**
   * High-contrast procedural lavender hibiscus fallback used only during the brief initial
   * browser fetch before /assets/hibiscus-hd.png finishes decoding.
   */
  private getFallbackFlower(): HTMLCanvasElement | null {
    if (this.fallbackFlowerCanvas) return this.fallbackFlowerCanvas;
    if (!canCreateCanvasSurface()) return null;
    const S = 512;
    const canvas = createCanvasSurface(S, S);
    if (!canvas) return null;
    const c = canvas.getContext('2d');
    if (!c) return null;
    const cx = S * 0.5;
    const cy = S * 0.5;

    for (let i = 0; i < 5; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / 5;
      c.save();
      c.translate(cx, cy);
      c.rotate(ang);
      const pg = c.createRadialGradient(0, -105, 16, 0, -90, 175);
      pg.addColorStop(0, '#F5EDFF');
      pg.addColorStop(0.35, '#C4A5F2');
      pg.addColorStop(0.75, '#724FA8');
      pg.addColorStop(1, 'rgba(24, 14, 44, 0)');
      c.fillStyle = pg;
      c.beginPath();
      c.moveTo(0, 10);
      c.bezierCurveTo(-110, -40, -135, -180, 0, -215);
      c.bezierCurveTo(135, -180, 110, -40, 0, 10);
      c.closePath();
      c.fill();
      c.restore();
    }

    const core = c.createRadialGradient(cx, cy, 6, cx, cy, 85);
    core.addColorStop(0, '#1C0B2E');
    core.addColorStop(0.6, 'rgba(46, 20, 74, 0.78)');
    core.addColorStop(1, 'rgba(46, 20, 74, 0)');
    c.fillStyle = core;
    c.beginPath();
    c.arc(cx, cy, 85, 0, Math.PI * 2);
    c.fill();

    // Warm peach-gold hibiscus stamen
    c.save();
    c.translate(cx, cy);
    c.rotate(0.24);
    const stemGrad = c.createLinearGradient(0, 0, 0, -110);
    stemGrad.addColorStop(0, '#C25B92');
    stemGrad.addColorStop(1, '#F6B19A');
    c.strokeStyle = stemGrad;
    c.lineWidth = 6;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(0, 6);
    c.lineTo(0, -108);
    c.stroke();
    for (let k = 0; k < 18; k++) {
      const a = hash01(k * 7) * Math.PI * 2;
      const r = 8 + hash01(k * 11) * 16;
      const py = -64 - hash01(k * 13) * 34;
      c.fillStyle = '#F5BA5C';
      c.beginPath();
      c.arc(Math.cos(a) * r, py, 3.2, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();

    this.fallbackFlowerCanvas = canvas;
    return canvas;
  }

  /**
   * 2-Pass Separable Smooth Liquid Wave Warp matching the reference video's organic
   * ~2.25s sinusoidal breathing undulation across the HD hibiscus petals.
   */
  private drawWaveWarpedHibiscus(
    ctx: CanvasRenderingContext2D,
    centerX: number,
    centerY: number,
    drawSize: number,
    timeSec: number,
    beatEnergy: number,
    lowPower: boolean
  ): void {
    const img = getReadyHibiscusImage() || this.getFallbackFlower();
    if (!img) return;

    const srcW =
      (img as HTMLImageElement).naturalWidth ||
      (img as HTMLCanvasElement).width ||
      1024;
    const srcH =
      (img as HTMLImageElement).naturalHeight ||
      (img as HTMLCanvasElement).height ||
      1024;

    // Gentle synchronized lavender-violet atmospheric backlight behind flower
    const swayX = Math.sin(timeSec * 1.38) * drawSize * 0.008;
    const swayY = Math.cos(timeSec * 1.12) * drawSize * 0.006;
    const auraR = drawSize * (0.64 + 0.015 * Math.sin(timeSec * 1.8) + beatEnergy * 0.018);
    const aura = ctx.createRadialGradient(
      centerX + swayX,
      centerY + swayY,
      drawSize * 0.06,
      centerX + swayX,
      centerY + swayY,
      auraR
    );
    aura.addColorStop(0, 'rgba(155, 114, 224, 0.24)');
    aura.addColorStop(0.45, 'rgba(92, 62, 148, 0.14)');
    aura.addColorStop(0.78, 'rgba(34, 22, 58, 0.05)');
    aura.addColorStop(1, 'rgba(2, 1, 5, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(centerX + swayX, centerY + swayY, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle organic breathing scale (keeps flower crisp & alive)
    const breathe = 1 + 0.011 * Math.sin(timeSec * 1.42) + beatEnergy * 0.009;
    const finalSize = drawSize * breathe;

    // Constant buffer size per output resolution -> zero per-frame canvas reallocation!
    const bufSize = lowPower
      ? 384
      : Math.min(768, Math.max(480, Math.round(drawSize * 1.08)));

    if (!this.ensureWaveBuffer(bufSize) || !this.wavePassCanvas || !this.wavePassCtx) {
      ctx.drawImage(
        img,
        centerX - finalSize * 0.5,
        centerY - finalSize * 0.5,
        finalSize,
        finalSize
      );
      return;
    }

    const wCtx = this.wavePassCtx;
    wCtx.clearRect(0, 0, bufSize, bufSize);

    // Measured reference wave: period ~2.26s (omega = 2.78 rad/s) + secondary organic ripple
    const omega = 2.78;
    const slices = lowPower ? 40 : 64;
    const pad = bufSize * 0.036;
    const innerSize = bufSize - pad * 2;
    const ampX = innerSize * 0.0145; // smooth ~7px horizontal wave on 1024px frame
    const ampY = finalSize * 0.0115; // smooth ~5.5px vertical quadrature wave

    // PASS 1: Horizontal liquid sine ripple into wavePassCanvas
    const srcStripH = srcH / slices;
    const dstStripH = innerSize / slices;
    for (let i = 0; i < slices; i++) {
      const yNorm = (i + 0.5) / slices;
      // Smooth envelope slightly stronger toward outer petals & stamen
      const dx =
        ampX * Math.sin(timeSec * omega + yNorm * 4.6) +
        ampX * 0.36 * Math.sin(timeSec * 1.62 - yNorm * 7.4 + 1.15);

      const sy = i * srcStripH;
      const sh = Math.min(srcH - sy, srcStripH + 1.4);
      const dy = pad + i * dstStripH;
      const dh = dstStripH + 1.25;

      wCtx.drawImage(
        img,
        0,
        sy,
        srcW,
        sh,
        pad + dx,
        dy,
        innerSize,
        dh
      );
    }

    // PASS 2: Vertical quadrature liquid sine ripple onto sceneCtx
    const dstLeft = centerX - finalSize * 0.5 - (finalSize * pad) / innerSize;
    const dstTop = centerY - finalSize * 0.5 - (finalSize * pad) / innerSize;
    const totalDraw = (finalSize * bufSize) / innerSize;

    const passStripW = bufSize / slices;
    const dstStripW = totalDraw / slices;
    for (let j = 0; j < slices; j++) {
      const xNorm = (j + 0.5) / slices;
      const dy =
        ampY * Math.cos(timeSec * omega + xNorm * 4.25 + 0.35) +
        ampY * 0.34 * Math.sin(timeSec * 1.78 + xNorm * 6.8 - 0.7);

      const sx = j * passStripW;
      const sw = Math.min(bufSize - sx, passStripW + 1.4);
      const dx = dstLeft + j * dstStripW;
      const dw = dstStripW + 1.25;

      ctx.drawImage(
        this.wavePassCanvas,
        sx,
        0,
        sw,
        bufSize,
        dx,
        dstTop + dy,
        dw,
        totalDraw
      );
    }
  }

  /**
   * Draws clean soft optical glow text without expensive ctx.shadowBlur (identical on Skia + Browser).
   */
  private drawSoftGlowText(
    ctx: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    alpha: number,
    coreColor: string,
    glowStrength: number,
    fontSize: number
  ): void {
    if (alpha <= 0.004) return;
    ctx.save();

    if (glowStrength > 0.02) {
      // Soft atmospheric outer white-lavender bloom (3 concentric micro-offset passes)
      const spread = Math.max(1.2, fontSize * 0.055);
      ctx.globalAlpha = alpha * 0.11 * glowStrength;
      ctx.fillStyle = '#E8E0FF';
      ctx.fillText(text, x - spread, y);
      ctx.fillText(text, x + spread, y);
      ctx.fillText(text, x, y - spread);
      ctx.fillText(text, x, y + spread);

      ctx.globalAlpha = alpha * 0.16 * glowStrength;
      ctx.fillStyle = '#FFFFFF';
      const inner = spread * 0.48;
      ctx.fillText(text, x - inner, y - inner);
      ctx.fillText(text, x + inner, y + inner);
    }

    ctx.globalAlpha = alpha;
    ctx.fillStyle = coreColor;
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /**
   * Draws the reference-accurate song title + artist + blue verified checkmark + Lyrics subtitle.
   */
  private drawHeaderBlock(
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    isLandscape: boolean,
    fileName: string,
    analysis: AudioAnalysis | null
  ): void {
    const header = formatSongHeader(fileName, analysis);
    const minDim = Math.min(outW, outH);

    const titleSize = isLandscape
      ? Math.round(minDim * 0.072)
      : Math.round(outW * 0.068);
    const subSize = Math.round(titleSize * 0.49);

    ctx.save();
    ctx.textBaseline = 'middle';

    if (isLandscape) {
      // Reference 16:9 layout: left-aligned upper-right quadrant (x ~ 51.5% W, y ~ 21% H)
      const anchorX = outW * 0.515;
      const titleY = outH * 0.205;
      const subY = titleY + titleSize * 0.96;

      ctx.textAlign = 'left';
      ctx.font = `700 ${titleSize}px ${SANS_FONT}`;
      this.drawSoftGlowText(ctx, header.title, anchorX, titleY, 0.96, '#FFFFFF', 0.85, titleSize);

      // Subtitle row: Artist [blue verified check] Lyrics
      ctx.font = `600 ${subSize}px ${SANS_FONT}`;
      const artistW = ctx.measureText(header.artist).width;
      const badgeR = subSize * 0.52;
      const gap = subSize * 0.36;

      this.drawSoftGlowText(ctx, header.artist, anchorX, subY, 0.9, '#F3F2F8', 0.45, subSize);

      const badgeCx = anchorX + artistW + gap + badgeR;
      this.drawVerifiedBadge(ctx, badgeCx, subY, badgeR);

      const tagX = badgeCx + badgeR + gap;
      this.drawSoftGlowText(ctx, header.tag, tagX, subY, 0.9, '#F3F2F8', 0.45, subSize);
    } else {
      // Portrait 9:16 layout: centered cleanly above the glowing hibiscus
      const centerX = outW * 0.5;
      const titleY = outH * 0.115;
      const subY = titleY + titleSize * 0.96;

      ctx.textAlign = 'center';
      ctx.font = `700 ${titleSize}px ${SANS_FONT}`;
      this.drawSoftGlowText(ctx, header.title, centerX, titleY, 0.96, '#FFFFFF', 0.85, titleSize);

      ctx.font = `600 ${subSize}px ${SANS_FONT}`;
      const artistW = ctx.measureText(header.artist).width;
      const tagW = ctx.measureText(header.tag).width;
      const badgeR = subSize * 0.52;
      const gap = subSize * 0.36;
      const totalSubW = artistW + gap + badgeR * 2 + gap + tagW;
      const startX = centerX - totalSubW * 0.5;

      ctx.textAlign = 'left';
      this.drawSoftGlowText(ctx, header.artist, startX, subY, 0.9, '#F3F2F8', 0.45, subSize);
      const badgeCx = startX + artistW + gap + badgeR;
      this.drawVerifiedBadge(ctx, badgeCx, subY, badgeR);
      this.drawSoftGlowText(
        ctx,
        header.tag,
        badgeCx + badgeR + gap,
        subY,
        0.9,
        '#F3F2F8',
        0.45,
        subSize
      );
    }

    ctx.restore();
  }

  private drawVerifiedBadge(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    r: number
  ): void {
    ctx.save();
    // Soft blue aura
    const g = ctx.createRadialGradient(cx, cy, r * 0.2, cx, cy, r * 1.9);
    g.addColorStop(0, 'rgba(98, 128, 255, 0.48)');
    g.addColorStop(1, 'rgba(98, 128, 255, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.9, 0, Math.PI * 2);
    ctx.fill();

    // Solid periwinkle-blue circle
    ctx.fillStyle = '#5B7EFF';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();

    // Crisp white checkmark
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = Math.max(1.5, r * 0.26);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.38, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.08, cy + r * 0.34);
    ctx.lineTo(cx + r * 0.42, cy - r * 0.3);
    ctx.stroke();
    ctx.restore();
  }

  /**
   * Draws the active lyric cue with the reference's signature smooth atmospheric fade-in,
   * soft white optical bloom, subtle serene wave float, and smooth dark fade-out.
   */
  private drawAtmosphericLyric(
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    isLandscape: boolean,
    timeSec: number,
    cues: LyricCue[]
  ): void {
    if (!cues.length) return;

    // Find currently active cue (with a tiny fade tail overlap window for seamless crossfades)
    let activeCue: LyricCue | null = null;
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (timeSec >= c.startTime && timeSec <= c.endTime) {
        activeCue = c;
        break;
      }
    }
    if (!activeCue) return;

    const cueDur = Math.max(0.25, activeCue.endTime - activeCue.startTime);
    const localT = timeSec - activeCue.startTime;
    const remT = activeCue.endTime - timeSec;

    // Smooth atmospheric fade in (0.34s) & fade out (0.30s) — calm, zero jarring jump
    const fadeInDur = Math.min(0.36, cueDur * 0.32);
    const fadeOutDur = Math.min(0.32, cueDur * 0.28);

    const inP = fadeInDur > 0.01 ? easeOutCubic(clamp(localT / fadeInDur, 0, 1)) : 1;
    const outP = fadeOutDur > 0.01 ? easeInOutSine(clamp(remT / fadeOutDur, 0, 1)) : 1;
    const visibility = clamp(Math.min(inP, outP), 0, 1);
    if (visibility <= 0.005) return;

    // Luminance curve: rises from soft smoky gray (#5A5764) -> luminous glowing white (#FFFFFF)
    const lumP = Math.pow(visibility, 0.72);
    const ch = Math.round(92 + (255 - 92) * lumP);
    const coreColor = `rgb(${ch}, ${ch}, ${Math.min(255, ch + 3)})`;

    // Calm organic float synced gently with the flower wave
    const entryFloat = (1 - inP) * 7.5;
    const exitFloat = (1 - outP) * -4.0;
    const waveFloatY = Math.sin(timeSec * 2.15 + 0.5) * 1.8;
    const waveFloatX = Math.cos(timeSec * 1.48) * 1.2;

    const minDim = Math.min(outW, outH);
    const fontSize = isLandscape
      ? Math.round(minDim * 0.068)
      : Math.round(outW * 0.068);

    const centerX = isLandscape ? outW * 0.72 : outW * 0.5;
    const centerY = isLandscape ? outH * 0.545 : outH * 0.765;
    const maxTextW = isLandscape ? outW * 0.43 : outW * 0.84;

    const rawLyric = (activeCue.rawText || activeCue.jsCode || '').trim();
    if (!rawLyric) return;

    ctx.save();
    ctx.font = `800 ${fontSize}px ${SANS_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const lines = wrapLyricLines(ctx, rawLyric, maxTextW);
    const lineH = fontSize * 1.28;
    const blockStartY = centerY - ((lines.length - 1) * lineH) * 0.5;

    const glowStrength = Math.pow(visibility, 1.35);

    for (let i = 0; i < lines.length; i++) {
      const ly = blockStartY + i * lineH + entryFloat + exitFloat + waveFloatY;
      this.drawSoftGlowText(
        ctx,
        lines[i],
        centerX + waveFloatX,
        ly,
        visibility,
        coreColor,
        glowStrength * 1.05,
        fontSize
      );
    }

    ctx.restore();
  }

  /**
   * Traces an organic gravity-weighted water blob silhouette (natural rounded bead with subtle
   * asymmetry & gravity sag at bottom — matching real rain on window glass).
   */
  private traceTeardropPath(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    rx: number,
    ry: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(cx, cy - ry * 0.92);
    ctx.bezierCurveTo(
      cx + rx * 0.85,
      cy - ry * 0.75,
      cx + rx * 1.14,
      cy + ry * 0.14,
      cx + rx * 0.82,
      cy + ry * 0.78
    );
    ctx.bezierCurveTo(
      cx + rx * 0.45,
      cy + ry * 1.08,
      cx - rx * 0.48,
      cy + ry * 1.06,
      cx - rx * 0.84,
      cy + ry * 0.74
    );
    ctx.bezierCurveTo(
      cx - rx * 1.12,
      cy + ry * 0.12,
      cx - rx * 0.82,
      cy - ry * 0.72,
      cx,
      cy - ry * 0.92
    );
    ctx.closePath();
  }

  /**
   * Renders a photorealistic transparent water droplet on glass:
   * - Real convex-lens refraction (vertically inverted + magnified slice of sceneCanvas)
   * - Subtle dark contact shadow & dark top meniscus cavity (so bright petals & white letters
   *   bend dramatically inside the drop while dark areas stay naturally quiet & transparent!)
   */
  private drawRefractiveDroplet(
    ctx: CanvasRenderingContext2D,
    scene: HTMLCanvasElement,
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    outW: number,
    outH: number,
    alphaScale = 1
  ): void {
    if (rx < 1.2 || ry < 1.2) return;
    if (cx + rx * 2 < 0 || cx - rx * 2 > outW || cy + ry * 2 < 0 || cy - ry * 2 > outH) {
      return;
    }

    ctx.save();
    ctx.globalAlpha = alphaScale;

    // 1. Soft dark contact shadow just underneath the heavy bottom meniscus
    ctx.fillStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.beginPath();
    ctx.ellipse(cx + rx * 0.08, cy + ry * 0.24, rx * 1.05, ry * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Clip to organic water bead & render convex glass-lens refraction of scene behind it
    this.traceTeardropPath(ctx, cx, cy, rx, ry);
    ctx.save();
    ctx.clip();

    const sampleW = clamp(rx * 3.4, 5, outW * 0.25);
    const sampleH = clamp(ry * 3.4, 5, outH * 0.25);
    const sx = clamp(cx - sampleW * 0.5, 0, Math.max(0, outW - sampleW));
    const sy = clamp(cy - sampleH * 0.5, 0, Math.max(0, outH - sampleH));

    ctx.translate(cx, cy);
    ctx.scale(1.12, -1.12); // authentic optical inversion through convex water drop
    ctx.drawImage(
      scene,
      sx,
      sy,
      sampleW,
      sampleH,
      -rx * 1.22,
      -ry * 1.22,
      rx * 2.44,
      ry * 2.44
    );
    ctx.restore();

    // 3. Internal glass meniscus shading: deep dark upper crescent + whisper-soft lower caustic
    ctx.save();
    this.traceTeardropPath(ctx, cx, cy, rx, ry);
    ctx.clip();

    const meniscus = ctx.createLinearGradient(cx, cy - ry, cx, cy + ry);
    meniscus.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
    meniscus.addColorStop(0.42, 'rgba(6, 4, 12, 0.14)');
    meniscus.addColorStop(0.84, 'rgba(215, 205, 245, 0.06)');
    meniscus.addColorStop(1, 'rgba(255, 255, 255, 0.22)');
    ctx.fillStyle = meniscus;
    ctx.fillRect(cx - rx * 1.3, cy - ry * 1.3, rx * 2.6, ry * 2.6);
    ctx.restore();

    // 4. Whisper-delicate dark glass rim (visible mainly over bright flower/text, invisible on black)
    this.traceTeardropPath(ctx, cx, cy, rx, ry);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.lineWidth = Math.max(0.7, rx * 0.11);
    ctx.stroke();

    // 5. Ultra-subtle lower rim light catch (no cartoonish thick white outline!)
    ctx.strokeStyle = 'rgba(240, 234, 255, 0.26)';
    ctx.lineWidth = Math.max(0.65, rx * 0.09);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy + ry * 0.12, Math.min(rx, ry) * 0.74, Math.PI * 0.22, Math.PI * 0.64);
    ctx.stroke();

    // 6. Tiny crisp glass specular pinpoint
    ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
    ctx.beginPath();
    ctx.ellipse(
      cx - rx * 0.26,
      cy - ry * 0.28,
      Math.max(0.55, rx * 0.13),
      Math.max(0.7, ry * 0.14),
      -0.45,
      0,
      Math.PI * 2
    );
    ctx.fill();

    ctx.restore();
  }

  /**
   * Renders the full Rain-on-Glass layer: sliding heavy teardrops with organic meandering
   * wet refractive vertical rivulets, slow-creeping medium glass beads, and fine dew droplets.
   */
  private drawRainOnGlassLayer(
    ctx: CanvasRenderingContext2D,
    scene: HTMLCanvasElement,
    outW: number,
    outH: number,
    timeSec: number,
    lowPower: boolean
  ): void {
    const minDim = Math.min(outW, outH);

    // 1. Fine static micro-dew beads glistening across the glass
    const dewCount = lowPower ? 18 : MICRO_DEW.length;
    for (let i = 0; i < dewCount; i++) {
      const d = MICRO_DEW[i];
      const dx = d.x * outW;
      const dy = d.y * outH;
      const r = Math.max(1.1, d.r * minDim);
      const shimmer = 0.75 + 0.25 * Math.sin(timeSec * 1.4 + i * 2.1);

      ctx.save();
      ctx.globalAlpha = d.alpha * shimmer;
      ctx.fillStyle = 'rgba(18, 12, 30, 0.5)';
      ctx.beginPath();
      ctx.arc(dx, dy + r * 0.25, r * 1.05, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(232, 222, 255, 0.65)';
      ctx.beginPath();
      ctx.arc(dx - r * 0.22, dy - r * 0.22, r * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 2. Slow-creeping medium refractive glass beads
    const beadCount = lowPower ? 12 : CREEPING_BEADS.length;
    for (let i = 0; i < beadCount; i++) {
      const b = CREEPING_BEADS[i];
      const normY = ((b.baseY + timeSec * b.speed) % 1.16) - 0.08;
      const normX =
        b.baseX + Math.sin(normY * 9.0 + b.meanderPhase) * 0.0045;
      const cx = normX * outW;
      const cy = normY * outH;
      const rx = Math.max(2.2, b.radiusX * minDim);
      const ry = Math.max(2.6, b.radiusY * minDim);

      this.drawRefractiveDroplet(ctx, scene, cx, cy, rx, ry, outW, outH, 0.92);
    }

    // 3. Heavy sliding teardrops + shimmering wet vertical refractive rivulet trails!
    const slideCount = lowPower ? 8 : SLIDING_DROPS.length;
    for (let i = 0; i < slideCount; i++) {
      const s = SLIDING_DROPS[i];
      // Organic stick-slip gravity progression (deterministic continuous function of timeSec)
      const smoothProg =
        s.phase +
        timeSec * s.speed +
        (0.016 / s.stickFreq) * Math.sin(timeSec * s.stickFreq + i * 1.9);
      const cycle = ((smoothProg % 1.38) + 1.38) % 1.38;
      const headNormY = cycle - 0.14; // -0.14 .. +1.24

      const evalTrackX = (ny: number): number =>
        (s.baseX +
          Math.sin(ny * s.meanderFreq + i * 2.3) * s.meanderAmp +
          Math.cos(ny * s.meanderFreq * 1.9 - i) * s.meanderAmp * 0.42) *
        outW;

      const headX = evalTrackX(headNormY);
      const headY = headNormY * outH;
      const rx = Math.max(3.2, s.radiusX * minDim);
      const ry = Math.max(4.4, s.radiusY * minDim);

      // Draw shimmering wet rivulet trail behind the sliding droplet
      const trailSteps = lowPower ? 10 : 18;
      const trailStartNormY = headNormY - s.trailLen;
      const trailPxW = Math.max(1.6, rx * 0.46);

      ctx.save();
      // Subtle refractive split along the wet streak (draws horizontally shifted micro-slice from scene!)
      for (let st = 0; st < trailSteps; st++) {
        const f0 = st / trailSteps;
        const f1 = (st + 1) / trailSteps;
        const ny0 = trailStartNormY + (headNormY - trailStartNormY) * f0;
        const ny1 = trailStartNormY + (headNormY - trailStartNormY) * f1;
        const y0 = ny0 * outH;
        const y1 = ny1 * outH;
        if (y1 < 0 || y0 > outH) continue;

        const x0 = evalTrackX(ny0);
        const segH = Math.max(1, y1 - y0 + 1);
        const w = trailPxW * (0.35 + 0.65 * f1);
        const fade = Math.pow(f1, 1.35);

        // Refracted glass streak sampling offset pixels from sceneCanvas
        const sx = clamp(x0 - w * 0.5 + 3.0, 0, Math.max(0, outW - w));
        const sy = clamp(y0, 0, Math.max(0, outH - segH));
        ctx.globalAlpha = 0.58 * fade;
        ctx.drawImage(scene, sx, sy, Math.max(1, w), segH, x0 - w * 0.5, y0, w, segH);
      }

      // Thin glass-refraction vertical rivulet streak (delicate silver hairline + dark edge)
      ctx.beginPath();
      for (let st = 0; st <= trailSteps; st++) {
        const frac = st / trailSteps;
        const ny = trailStartNormY + (headNormY - trailStartNormY) * frac;
        const px = evalTrackX(ny);
        const py = ny * outH;
        if (st === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      const trailGrad = ctx.createLinearGradient(
        headX,
        trailStartNormY * outH,
        headX,
        headY
      );
      trailGrad.addColorStop(0, 'rgba(220, 215, 240, 0)');
      trailGrad.addColorStop(0.55, 'rgba(230, 226, 248, 0.14)');
      trailGrad.addColorStop(1, 'rgba(255, 255, 255, 0.34)');
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = Math.max(0.75, trailPxW * 0.32);
      ctx.lineCap = 'round';
      ctx.stroke();

      // Companion dark refractive shadow beside the glass hairline
      ctx.save();
      ctx.translate(trailPxW * 0.45, 0);
      const darkTrailGrad = ctx.createLinearGradient(
        headX,
        trailStartNormY * outH,
        headX,
        headY
      );
      darkTrailGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      darkTrailGrad.addColorStop(0.5, 'rgba(0, 0, 0, 0.42)');
      darkTrailGrad.addColorStop(1, 'rgba(0, 0, 0, 0.65)');
      ctx.strokeStyle = darkTrailGrad;
      ctx.lineWidth = Math.max(0.85, trailPxW * 0.42);
      ctx.stroke();
      ctx.restore();
      ctx.restore();

      // Residual tiny droplets left clinging along the wet rivulet track
      const beadSlots = lowPower ? 2 : 4;
      for (let b = 0; b < beadSlots; b++) {
        const bf = 0.22 + b * 0.21 + hash01(i * 13 + b * 7) * 0.06;
        const bny = trailStartNormY + (headNormY - trailStartNormY) * bf;
        const bx = evalTrackX(bny);
        const by = bny * outH;
        const br = Math.max(1.3, rx * (0.24 + 0.16 * bf));
        this.drawRefractiveDroplet(ctx, scene, bx, by, br, br * 1.2, outW, outH, 0.65 * bf);
      }

      // Main sliding heavy teardrop head
      this.drawRefractiveDroplet(ctx, scene, headX, headY, rx, ry, outW, outH, 1.0);
    }
  }

  public renderFrame(
    ctx: CanvasRenderingContext2D,
    outW: number,
    outH: number,
    timeSec: number,
    _dt: number,
    cues: LyricCue[],
    analysis: AudioAnalysis | null,
    effects: EffectSettings,
    fileName: string,
    durationSec: number
  ): void {
    const cs = effects.customStyle ?? DEFAULT_CUSTOM_STYLE;
    const { beat: beatEnergy } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const lowPower = Math.min(outW, outH) <= 420;
    const isLandscape = outW >= outH * 1.15;

    const hasSceneBuf = this.ensureSceneBuffer(outW, outH);
    const targetCtx = hasSceneBuf && this.sceneCtx ? this.sceneCtx : ctx;

    // 1. Pure obsidian studio black background (#010103) — matches OLED dark reference!
    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.fillStyle = '#010103';
    targetCtx.fillRect(0, 0, outW, outH);

    // Tight velvety lavender-violet ambient falloff strictly hugging the hibiscus zone
    const bgGrad = targetCtx.createRadialGradient(
      isLandscape ? outW * 0.275 : outW * 0.5,
      isLandscape ? outH * 0.505 : outH * 0.435,
      Math.min(outW, outH) * 0.06,
      isLandscape ? outW * 0.275 : outW * 0.5,
      isLandscape ? outH * 0.505 : outH * 0.435,
      Math.min(outW, outH) * 0.62
    );
    bgGrad.addColorStop(0, '#140E21');
    bgGrad.addColorStop(0.5, '#07050C');
    bgGrad.addColorStop(1, '#010103');
    targetCtx.fillStyle = bgGrad;
    targetCtx.fillRect(0, 0, outW, outH);

    // Optional user custom background photo blended gently if explicitly uploaded
    const customBg = cs.bgImageUrl ? getCustomBgImage(cs.bgImageUrl) : null;
    if (customBg && customBg.naturalWidth > 0) {
      const imgAspect = customBg.naturalWidth / customBg.naturalHeight;
      const canvasAspect = outW / outH;
      let dw = outW;
      let dh = outH;
      let dx = 0;
      let dy = 0;
      if (imgAspect > canvasAspect) {
        dw = outH * imgAspect;
        dx = (outW - dw) * 0.5;
      } else {
        dh = outW / imgAspect;
        dy = (outH - dh) * 0.5;
      }
      targetCtx.save();
      targetCtx.globalAlpha = clamp(1 - (cs.bgDimmer ?? 0.65), 0.08, 0.85);
      targetCtx.drawImage(customBg, dx, dy, dw, dh);
      targetCtx.restore();
    }

    // Optional subtle intro/outro camera transform from user settings
    const transMod = computeVideoTransitionCameraMod(timeSec, durationSec, cs);
    if (transMod.zoomMult !== 1 || transMod.shakeX !== 0) {
      targetCtx.translate(outW * 0.5 + transMod.shakeX, outH * 0.5);
      targetCtx.scale(transMod.zoomMult, transMod.zoomMult);
      targetCtx.translate(-outW * 0.5, -outH * 0.5);
    }

    // 2. Photorealistic HD Hibiscus Flower with smooth 2-pass liquid wave warp
    const flowerCx = isLandscape ? outW * 0.275 : outW * 0.5;
    const flowerCy = isLandscape ? outH * 0.505 : outH * 0.435;
    const flowerSize = isLandscape ? outH * 0.85 : outW * 0.88;

    this.drawWaveWarpedHibiscus(
      targetCtx,
      flowerCx,
      flowerCy,
      flowerSize,
      timeSec,
      beatEnergy,
      lowPower
    );

    // 3. Static Song Title + Verified Subtitle Header
    this.drawHeaderBlock(targetCtx, outW, outH, isLandscape, fileName, analysis);

    // 4. Smooth Atmospheric Glowing Lyric Line
    this.drawAtmosphericLyric(targetCtx, outW, outH, isLandscape, timeSec, cues);

    targetCtx.restore();

    // 5. Copy clean scene to main output canvas and layer authentic glass-lens raindrops + rivulets!
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (hasSceneBuf && this.sceneCanvas) {
      ctx.drawImage(this.sceneCanvas, 0, 0, outW, outH);
      this.drawRainOnGlassLayer(ctx, this.sceneCanvas, outW, outH, timeSec, lowPower);
    }

    // Respect user intro/outro overlay when explicitly enabled
    if (cs.videoIntroEffect !== 'none' || cs.videoOutroEffect !== 'none') {
      drawVideoIntroOutroOverlay(ctx, outW, outH, timeSec, durationSec, THEME_PALETTES.rose, cs);
    }
    ctx.restore();
  }
}
