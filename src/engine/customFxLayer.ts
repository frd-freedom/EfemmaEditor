import {
  AudioAnalysis,
  BgParticleId,
  CircleStyleId,
  CustomStyleConfig,
  InOutEffectId,
  PulseEffectId,
  TextShatterScope,
  TextShatterStyleId,
  ThemePalette,
} from '../types/studio';

const bgImageCache = new Map<string, HTMLImageElement>();
const bgImageLoading = new Map<string, Promise<HTMLImageElement | null>>();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - Math.pow(1 - p, 3);
}

function easeInCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return p * p * p;
}

function easeOutBack(t: number): number {
  const p = clamp(t, 0, 1);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

/**
 * Uniform, zero-allocation deterministic SplitMix32 hash returning [0, 1).
 * Fixes 16-bit modulo striping so particles always spread evenly across 100% of screen height!
 */
function hash01(index: number, seed: number): number {
  let x = (Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(seed + 1, 0x85ebca77)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967295;
}

/**
 * Synchronously retrieves a cached background HTMLImageElement (triggering load if needed).
 */
export function getCustomBgImage(url: string | null): HTMLImageElement | null {
  if (!url || typeof Image === 'undefined') return null;
  const cached = bgImageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return cached;
  }
  if (!bgImageLoading.has(url)) {
    preloadCustomBgImage(url);
  }
  return null;
}

/**
 * Preloads a custom background image so offline MP4/WebM export renders it from frame 0.
 */
export function preloadCustomBgImage(url: string | null): Promise<HTMLImageElement | null> {
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);
  const cached = bgImageCache.get(url);
  if (cached && cached.complete && cached.naturalWidth > 0) {
    return Promise.resolve(cached);
  }
  const existing = bgImageLoading.get(url);
  if (existing) return existing;

  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      bgImageCache.set(url, img);
      bgImageLoading.delete(url);
      resolve(img);
    };
    img.onerror = () => {
      bgImageLoading.delete(url);
      resolve(null);
    };
    img.src = url;
  });
  bgImageLoading.set(url, p);
  return p;
}

/**
 * Computes beat pulse motion dynamics for the chosen pulse effect preset.
 */
export function computePulseDynamics(
  pulseEffect: PulseEffectId,
  pulseStrength: number,
  smoothBeat: number,
  beatImpulse: number,
  beatFloat: number
): {
  zoomKick: number;
  bounceY: number;
  shakeX: number;
  glowBoost: number;
  shockwave: number;
} {
  const s = clamp(pulseStrength, 0, 2.2);
  if (pulseEffect === 'none' || s <= 0.01) {
    return { zoomKick: 0, bounceY: 0, shakeX: 0, glowBoost: 0, shockwave: 0 };
  }

  const phase = beatFloat - Math.floor(beatFloat);

  switch (pulseEffect) {
    case 'heartbeat': {
      // Classic lub-dub double heartbeat zoom pulse
      const lub = Math.exp(-Math.pow((phase - 0.06) / 0.075, 2));
      const dub = Math.exp(-Math.pow((phase - 0.27) / 0.09, 2)) * 0.65;
      const hb = clamp((lub + dub) * (0.45 + smoothBeat * 0.75), 0, 1.3);
      return {
        zoomKick: hb * 0.078 * s,
        bounceY: -hb * 5.5 * s,
        shakeX: 0,
        glowBoost: hb * 0.34 * s,
        shockwave: 0,
      };
    }
    case 'bass-punch': {
      return {
        zoomKick: (smoothBeat * 0.048 + beatImpulse * 0.032) * s,
        bounceY: -beatImpulse * 7.0 * s,
        shakeX: 0,
        glowBoost: smoothBeat * 0.25 * s,
        shockwave: 0,
      };
    }
    case 'shockwave': {
      return {
        zoomKick: (smoothBeat * 0.042 + beatImpulse * 0.028) * s,
        bounceY: -beatImpulse * 4.5 * s,
        shakeX: 0,
        glowBoost: beatImpulse * 0.32 * s,
        shockwave: phase,
      };
    }
    case 'neon-breathe': {
      const wave = 0.5 + 0.5 * Math.sin(beatFloat * Math.PI);
      return {
        zoomKick: (wave * 0.045 + smoothBeat * 0.025) * s,
        bounceY: Math.sin(beatFloat * Math.PI) * 5.0 * s,
        shakeX: 0,
        glowBoost: (wave * 0.32 + smoothBeat * 0.22) * s,
        shockwave: 0,
      };
    }
    case 'seismic': {
      const hit = Math.pow(clamp(beatImpulse, 0, 1), 1.3);
      const jitter = Math.sin(beatFloat * 43.0) * hit * 11.5 * s;
      return {
        zoomKick: (hit * 0.075 + smoothBeat * 0.04) * s,
        bounceY: -hit * 10.5 * s,
        shakeX: jitter,
        glowBoost: hit * 0.42 * s,
        shockwave: phase,
      };
    }
    default:
      return { zoomKick: 0, bounceY: 0, shakeX: 0, glowBoost: 0, shockwave: 0 };
  }
}

/**
 * Computes entrance/exit animation transforms for the active lyric line.
 */
export function computeInOutTransform(
  inOutEffect: InOutEffectId,
  elapsed: number,
  duration: number,
  hasNextCue: boolean
): {
  offsetX: number;
  offsetY: number;
  scale: number;
  alpha: number;
  rgbBoost: number;
  shutterDim: number;
  revealAllImmediately: boolean;
  wavePhase: number;
} {
  const inDur = Math.min(0.42, duration * 0.32);
  const outDur = Math.min(0.32, duration * 0.22);
  const inP = clamp(elapsed / Math.max(0.08, inDur), 0, 1);
  const timeLeft = Math.max(0, duration - elapsed);
  const outP = hasNextCue && timeLeft < outDur ? 1 - timeLeft / Math.max(0.06, outDur) : 0;

  switch (inOutEffect) {
    case 'slide-up': {
      const easeIn = easeOutCubic(inP);
      const easeOut = outP * outP;
      return {
        offsetX: 0,
        offsetY: (1 - easeIn) * 44 - easeOut * 28,
        scale: 0.96 + 0.04 * easeIn,
        alpha: clamp(easeIn * (1 - easeOut * 0.78), 0.05, 1),
        rgbBoost: 0,
        shutterDim: 0,
        revealAllImmediately: false,
        wavePhase: 0,
      };
    }
    case 'zoom-pop': {
      const popIn = easeOutBack(inP);
      const popOut = outP * outP;
      return {
        offsetX: 0,
        offsetY: 0,
        scale: clamp(0.74 + 0.26 * popIn + popOut * 0.22, 0.7, 1.25),
        alpha: clamp(inP * 1.6 * (1 - popOut * 0.85), 0.05, 1),
        rgbBoost: inP < 0.35 ? (1 - inP / 0.35) * 0.5 : 0,
        shutterDim: 0,
        revealAllImmediately: false,
        wavePhase: 0,
      };
    }
    case 'glitch-cut': {
      const inGlitch = inP < 0.65 ? 1 - inP / 0.65 : 0;
      const outGlitch = outP;
      const g = Math.max(inGlitch, outGlitch);
      const snapX = g > 0.05 ? Math.sin(elapsed * 92) * g * 24 : 0;
      return {
        offsetX: snapX,
        offsetY: g > 0.2 ? Math.cos(elapsed * 71) * g * 6 : 0,
        scale: 1 + g * 0.04,
        alpha: clamp(1 - outGlitch * 0.65, 0.2, 1),
        rgbBoost: g * 1.15,
        shutterDim: g * 0.22,
        revealAllImmediately: false,
        wavePhase: 0,
      };
    }
    case 'shutter-blink': {
      const inDip = inP < 0.5 ? 1 - inP / 0.5 : 0;
      const outDip = outP;
      const dip = Math.max(inDip, outDip);
      return {
        offsetX: 0,
        offsetY: (1 - easeOutCubic(inP)) * 12,
        scale: 1 - dip * 0.03,
        alpha: clamp(1 - dip * 0.85, 0.12, 1),
        rgbBoost: dip * 0.65,
        shutterDim: dip * 0.72,
        revealAllImmediately: false,
        wavePhase: 0,
      };
    }
    case 'wave-rise': {
      const easeIn = easeOutCubic(inP);
      return {
        offsetX: 0,
        offsetY: (1 - easeIn) * 18,
        scale: 1,
        alpha: clamp(easeIn * (1 - outP * 0.7), 0.1, 1),
        rgbBoost: 0,
        shutterDim: 0,
        revealAllImmediately: false,
        wavePhase: elapsed * 7.5,
      };
    }
    case 'typewriter':
    default:
      return {
        offsetX: 0,
        offsetY: 0,
        scale: 1,
        alpha: 1,
        rgbBoost: 0,
        shutterDim: 0,
        revealAllImmediately: false,
        wavePhase: 0,
      };
  }
}

/**
 * Computes optional camera zoom/shake modulation during Video Intro & Video Outro transitions.
 */
export function computeVideoTransitionCameraMod(
  timeSec: number,
  totalDuration: number,
  customStyle: CustomStyleConfig
): { zoomMult: number; shakeX: number } {
  const dur = clamp(customStyle.videoTransitionDur || 1.2, 0.35, 3.0);
  const safeTotal = Math.max(dur * 2 + 0.5, totalDuration || 36.5);
  let zoomMult = 1.0;
  let shakeX = 0;

  if (customStyle.videoIntroEffect !== 'none' && timeSec < dur) {
    const p = clamp(timeSec / dur, 0, 1);
    const cover = 1 - easeOutCubic(p);
    if (customStyle.videoIntroEffect === 'zoom-fade') {
      zoomMult *= 1 + cover * 0.16;
    } else if (customStyle.videoIntroEffect === 'glitch-in') {
      shakeX += Math.sin(timeSec * 84) * cover * 16;
    }
  }

  const timeLeft = Math.max(0, safeTotal - timeSec);
  if (customStyle.videoOutroEffect !== 'none' && timeLeft < dur) {
    const p = clamp(1 - timeLeft / dur, 0, 1);
    const cover = easeInCubic(p);
    if (customStyle.videoOutroEffect === 'zoom-fade') {
      zoomMult *= 1 - cover * 0.12;
    } else if (customStyle.videoOutroEffect === 'glitch-in') {
      shakeX += Math.sin(timeSec * 92) * cover * 18;
    }
  }

  return { zoomMult, shakeX };
}

/**
 * Draws full-frame GPU-safe Video Intro (opening) and Video Outro (closing) transitions
 * such as Fade In/Out, Zoom Fade, White Flash, Cinema Bars, Glitch, and Iris Circle.
 */
export function drawVideoIntroOutroOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  totalDuration: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig
) {
  const dur = clamp(customStyle.videoTransitionDur || 1.2, 0.35, 3.0);
  const safeTotal = Math.max(dur * 2 + 0.5, totalDuration || 36.5);

  const renderOverlay = (
    effect: CustomStyleConfig['videoIntroEffect'],
    cover: number, // 0 = fully visible, 1 = fully covered/closed
    seedTime: number
  ) => {
    if (effect === 'none' || cover <= 0.005) return;
    const c = clamp(cover, 0, 1);
    ctx.save();

    if (effect === 'fade' || effect === 'zoom-fade') {
      ctx.fillStyle = `rgba(3, 4, 8, ${c.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    } else if (effect === 'flash-white') {
      const [r, g, b] = palette.glowRgb;
      // Warm tinted bloom blending smoothly into crisp white
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(c * 0.32).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `rgba(255, 255, 255, ${Math.pow(c, 1.15).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    } else if (effect === 'cinema-bars') {
      const barH = (h * 0.52) * c;
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, barH);
      ctx.fillRect(0, h - barH, w, barH);
      // Soft dark fade behind the bars as they near fully closed
      if (c > 0.35) {
        ctx.fillStyle = `rgba(2, 3, 6, ${(((c - 0.35) / 0.65) * 0.82).toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
      // Thin luminous cinema seam edge
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.22 * (1 - c)).toFixed(3)})`;
      ctx.fillRect(0, barH - 1.5, w, 1.5);
      ctx.fillRect(0, h - barH, w, 1.5);
    } else if (effect === 'glitch-in') {
      // Base dark fade + horizontal digital tear slices
      ctx.fillStyle = `rgba(3, 4, 9, ${(c * 0.92).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      const bands = 11;
      for (let i = 0; i < bands; i++) {
        const y = hash01(i + Math.floor(seedTime * 24), 701) * h;
        const bh = 8 + hash01(i, 709) * 34;
        const bw = w * (0.25 + 0.75 * c);
        const bx = (hash01(i + Math.floor(seedTime * 30), 719) - 0.5) * 120 * c;
        ctx.fillStyle =
          i % 3 === 0
            ? `rgba(56, 189, 248, ${(c * 0.52).toFixed(3)})`
            : i % 3 === 1
              ? `rgba(244, 63, 142, ${(c * 0.52).toFixed(3)})`
              : `rgba(2, 3, 6, ${(c * 0.9).toFixed(3)})`;
        ctx.fillRect(bx, y, bw, bh);
      }
    } else if (effect === 'iris-circle') {
      const maxR = Math.hypot(w * 0.5, h * 0.5) + 20;
      const radius = Math.max(0, maxR * (1 - c));
      ctx.fillStyle = '#020306';
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      if (radius > 1) {
        ctx.moveTo(w * 0.5 + radius, h * 0.5);
        ctx.arc(w * 0.5, h * 0.5, radius, 0, Math.PI * 2, true);
      }
      ctx.fill('evenodd');
      if (radius > 4 && radius < maxR * 0.96) {
        const [r, g, b] = palette.glowRgb;
        ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${(0.45 * (1 - c * 0.5)).toFixed(3)})`;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, radius, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();
  };

  // Intro transition (0 -> dur)
  if (customStyle.videoIntroEffect !== 'none' && timeSec < dur) {
    const p = clamp(timeSec / dur, 0, 1);
    const cover = 1 - easeOutCubic(p);
    renderOverlay(customStyle.videoIntroEffect, cover, timeSec);
  }

  // Outro transition (safeTotal - dur -> safeTotal)
  const timeLeft = Math.max(0, safeTotal - timeSec);
  if (customStyle.videoOutroEffect !== 'none' && timeLeft < dur) {
    const p = clamp(1 - timeLeft / dur, 0, 1);
    const cover = easeInCubic(p);
    renderOverlay(customStyle.videoOutroEffect, cover, timeSec);
  }
}

/**
 * Draws custom background presets, animated gradients, or user-uploaded custom images.
 */
export function drawCustomBackground(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  beat: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig,
  defaultColor = '#090710'
) {
  const preset = customStyle.bgPreset;

  if (
    preset === 'pure-black' ||
    preset === 'snow-black' ||
    preset === 'sakura-black' ||
    preset === 'rain-black' ||
    preset === 'embers-black' ||
    preset === 'sparkle-black' ||
    preset === 'meteor-black'
  ) {
    ctx.fillStyle = '#010204';
    ctx.fillRect(0, 0, w, h);

    // Subtle even full-width bottom-up atmospheric tint (zero circular blobs)
    let tintRgb: [number, number, number] | null = null;
    let tintStrength = 0.08;
    if (preset === 'snow-black') {
      tintRgb = [186, 230, 253];
      tintStrength = 0.08 + beat * 0.04;
    } else if (preset === 'sakura-black') {
      tintRgb = [244, 114, 182];
      tintStrength = 0.10 + beat * 0.05;
    } else if (preset === 'rain-black') {
      tintRgb = [56, 189, 248];
      tintStrength = 0.09 + beat * 0.04;
    } else if (preset === 'embers-black') {
      tintRgb = [249, 115, 22];
      tintStrength = 0.11 + beat * 0.05;
    } else if (preset === 'sparkle-black') {
      tintRgb = palette.glowRgb;
      tintStrength = 0.11 + beat * 0.05;
    } else if (preset === 'meteor-black') {
      tintRgb = [129, 140, 248];
      tintStrength = 0.09 + beat * 0.04;
    }

    if (tintRgb) {
      const [r, gCol, b] = tintRgb;
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
      g.addColorStop(0.42, `rgba(${r}, ${gCol}, ${b}, ${(tintStrength * 0.35).toFixed(3)})`);
      g.addColorStop(0.82, `rgba(${r}, ${gCol}, ${b}, ${tintStrength.toFixed(3)})`);
      g.addColorStop(1.0, `rgba(${r}, ${gCol}, ${b}, ${(tintStrength * 0.85).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    }
    return;
  }

  if (preset === 'obsidian') {
    const [r, gCol, b] = palette.glowRgb;
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0.0, defaultColor);
    base.addColorStop(0.45, '#0c0815');
    base.addColorStop(1.0, '#120a1c');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Smooth, even full-width lower-to-bottom theme neon wash (zero circular blobs)
    const glow = ctx.createLinearGradient(0, 0, 0, h);
    glow.addColorStop(0.0, `rgba(${r}, ${gCol}, ${b}, ${(0.03 + beat * 0.02).toFixed(3)})`);
    glow.addColorStop(0.40, `rgba(${r}, ${gCol}, ${b}, ${(0.10 + beat * 0.05).toFixed(3)})`);
    glow.addColorStop(0.78, `rgba(${r}, ${gCol}, ${b}, ${(0.24 + beat * 0.09).toFixed(3)})`);
    glow.addColorStop(1.0, `rgba(${r}, ${gCol}, ${b}, ${(0.28 + beat * 0.10).toFixed(3)})`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (preset === 'custom-image') {
    const img = getCustomBgImage(customStyle.bgImageUrl);
    if (img) {
      const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      const canvasAspect = w / h;
      let dw = w;
      let dh = h;
      let dx = 0;
      let dy = 0;
      if (imgAspect > canvasAspect) {
        dh = h;
        dw = h * imgAspect;
        dx = (w - dw) * 0.5;
      } else {
        dw = w;
        dh = w / imgAspect;
        dy = (h - dh) * 0.5;
      }
      // Subtle beat zoom breathing on background photo
      const z = 1.02 + beat * 0.03;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.scale(z, z);
      ctx.translate(-w * 0.5, -h * 0.5);
      ctx.drawImage(img, dx, dy, dw, dh);
      ctx.restore();

      // Measured contrast dimmer scrim so code remains super crisp
      const dim = clamp(customStyle.bgDimmer, 0, 0.88);
      if (dim > 0.01) {
        ctx.fillStyle = `rgba(4, 5, 10, ${dim.toFixed(3)})`;
        ctx.fillRect(0, 0, w, h);
      }
      return;
    }
    // Fallback gradient if image hasn't been uploaded yet
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#131624');
    g.addColorStop(1, '#090b12');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (preset === 'custom-gradient') {
    const rad = ((customStyle.bgAngle || 145) * Math.PI) / 180;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const r = Math.hypot(w, h) * 0.5;
    const grad = ctx.createLinearGradient(
      cx - Math.cos(rad) * r,
      cy - Math.sin(rad) * r,
      cx + Math.cos(rad) * r,
      cy + Math.sin(rad) * r
    );
    grad.addColorStop(0, customStyle.bgColor1 || '#1a0b2e');
    grad.addColorStop(1, customStyle.bgColor2 || '#071726');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    if (customStyle.bgDimmer > 0.02) {
      ctx.fillStyle = `rgba(4, 5, 10, ${(customStyle.bgDimmer * 0.6).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    return;
  }

  if (preset === 'aurora') {
    const base = ctx.createLinearGradient(0, 0, 0, h);
    base.addColorStop(0.0, '#050b18');
    base.addColorStop(0.45, '#091529');
    base.addColorStop(1.0, '#0d0c24');
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, w, h);

    // Smooth, full-width horizontal aurora wash flowing evenly into the lower/bottom area (zero circular blobs)
    const shift = Math.sin(timeSec * 0.45) * 0.06;
    const g1 = ctx.createLinearGradient(0, 0, 0, h);
    g1.addColorStop(0.0, 'rgba(16, 185, 129, 0.03)');
    g1.addColorStop(clamp(0.42 + shift, 0.25, 0.58), `rgba(16, 185, 129, ${(0.14 + beat * 0.08).toFixed(3)})`);
    g1.addColorStop(clamp(0.72 + shift * 0.6, 0.58, 0.84), `rgba(56, 189, 248, ${(0.16 + beat * 0.08).toFixed(3)})`);
    g1.addColorStop(1.0, `rgba(168, 85, 247, ${(0.28 + beat * 0.12).toFixed(3)})`);
    ctx.fillStyle = g1;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (preset === 'synth-sunset') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#0c0618');
    grad.addColorStop(0.38, '#230b33');
    grad.addColorStop(0.72, '#52153d');
    grad.addColorStop(1.0, '#3a1128');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Smooth even horizon glow across the lower/bottom width (zero circular blob)
    const glow = ctx.createLinearGradient(0, h * 0.35, 0, h);
    glow.addColorStop(0.0, 'rgba(244, 63, 142, 0)');
    glow.addColorStop(0.55, `rgba(244, 63, 142, ${(0.16 + beat * 0.08).toFixed(3)})`);
    glow.addColorStop(1.0, `rgba(251, 146, 60, ${(0.24 + beat * 0.10).toFixed(3)})`);
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (preset === 'midnight-blue') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#040a18');
    grad.addColorStop(0.45, '#081833');
    grad.addColorStop(0.82, '#0c2752');
    grad.addColorStop(1.0, '#0a2045');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, 'rgba(56, 189, 248, 0.02)');
    g.addColorStop(0.50, `rgba(56, 189, 248, ${(0.09 + beat * 0.05).toFixed(3)})`);
    g.addColorStop(0.85, `rgba(56, 189, 248, ${(0.20 + beat * 0.09).toFixed(3)})`);
    g.addColorStop(1.0, `rgba(14, 165, 233, ${(0.22 + beat * 0.09).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  if (preset === 'emerald-cyber') {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0.0, '#020b08');
    grad.addColorStop(0.45, '#051d17');
    grad.addColorStop(0.82, '#083328');
    grad.addColorStop(1.0, '#062a21');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0.0, 'rgba(16, 185, 129, 0.02)');
    g.addColorStop(0.50, `rgba(16, 185, 129, ${(0.09 + beat * 0.05).toFixed(3)})`);
    g.addColorStop(0.85, `rgba(16, 185, 129, ${(0.20 + beat * 0.09).toFixed(3)})`);
    g.addColorStop(1.0, `rgba(52, 211, 153, ${(0.22 + beat * 0.09).toFixed(3)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    return;
  }

  ctx.fillStyle = palette ? defaultColor : '#090710';
  ctx.fillRect(0, 0, w, h);
}

/**
 * Finds all character ranges inside `visibleText` that match either the cue's
 * default `circleWord` or any user-specified word in `customCircleWords`.
 */
export function findTargetWordRanges(
  visibleText: string,
  cueCircleWord: string,
  customCircleWords: string[]
): { start: number; end: number; word: string }[] {
  const words = new Set<string>();
  for (const w of customCircleWords) {
    const cleaned = w.trim().toLowerCase();
    if (cleaned.length >= 2) words.add(cleaned);
  }
  if (words.size === 0 && cueCircleWord.trim().length >= 2) {
    words.add(cueCircleWord.trim().toLowerCase());
  } else if (cueCircleWord.trim().length >= 2 && customCircleWords.length === 0) {
    words.add(cueCircleWord.trim().toLowerCase());
  }

  const ranges: { start: number; end: number; word: string }[] = [];
  if (words.size === 0 || !visibleText) return ranges;

  for (const target of words) {
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`(?<![a-zA-Z0-9])(${escaped})(?![a-zA-Z0-9])`, 'gi');
    let m: RegExpExecArray | null;
    while ((m = re.exec(visibleText)) !== null) {
      const start = m.index;
      const end = start + m[1].length;
      const overlaps = ranges.some((r) => !(end <= r.start || start >= r.end));
      if (!overlaps) {
        ranges.push({ start, end, word: m[1] });
      }
      if (ranges.length >= 4) break;
    }
    if (ranges.length >= 4) break;
  }

  return ranges;
}

/**
 * Draws the user's chosen circle / highlight mark around a target word.
 */
export function drawCustomWordHighlight(
  ctx: CanvasRenderingContext2D,
  style: CircleStyleId,
  colorSetting: string,
  palette: ThemePalette,
  wordStartX: number,
  wordEndX: number,
  baselineY: number,
  fontSize: number,
  drawProgress: number,
  baseAlpha: number,
  timeSec: number
) {
  if (style === 'none' || drawProgress <= 0.05) return;

  const strokeCol = colorSetting === 'auto' ? palette.accent : colorSetting || '#ffffff';
  const w = Math.max(18, wordEndX - wordStartX);
  const cx = wordStartX + w * 0.5;
  const cy = baselineY - fontSize * 0.30;
  const rx = w * 0.62 + 8;
  const ry = fontSize * 0.72;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (style === 'hand-oval') {
    ctx.globalAlpha = baseAlpha * 0.94;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.ellipse(
      cx,
      cy,
      rx,
      ry,
      -0.08,
      -Math.PI * 0.6,
      -Math.PI * 0.6 + Math.PI * 2.15 * drawProgress
    );
    ctx.stroke();

    if (drawProgress > 0.7) {
      ctx.globalAlpha = baseAlpha * 0.36;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(cx + 1.5, cy + 1, rx * 1.03, ry * 0.96, 0.05, 0, Math.PI * 1.8);
      ctx.stroke();
    }
  } else if (style === 'double-neon') {
    // Soft outer halo stroke (zero shadowBlur!)
    ctx.globalAlpha = baseAlpha * 0.25;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 7.5;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx + 2, ry + 2, -0.05, 0, Math.PI * 2 * drawProgress);
    ctx.stroke();

    // Inner bright ring
    ctx.globalAlpha = baseAlpha * 0.95;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, -0.05, 0, Math.PI * 2 * drawProgress);
    ctx.stroke();

    // Second counter-tilted thin ring
    ctx.globalAlpha = baseAlpha * 0.62;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx + 5, ry + 4, 0.09, Math.PI * 0.2, Math.PI * (0.2 + 1.85 * drawProgress));
    ctx.stroke();
  } else if (style === 'box-frame') {
    const bx = wordStartX - 8;
    const by = baselineY - fontSize * 0.92;
    const bw = w + 16;
    const bh = fontSize * 1.24;
    const corner = Math.min(12, bw * 0.28, bh * 0.34) * drawProgress;

    // Subtle tinted box backdrop
    ctx.globalAlpha = baseAlpha * 0.14;
    ctx.fillStyle = strokeCol;
    ctx.fillRect(bx, by, bw * drawProgress, bh);

    // Crisp HUD corner brackets
    ctx.globalAlpha = baseAlpha * 0.95;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(bx, by + corner);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + corner, by);
    // Top-right
    ctx.moveTo(bx + bw - corner, by);
    ctx.lineTo(bx + bw, by);
    ctx.lineTo(bx + bw, by + corner);
    // Bottom-right
    ctx.moveTo(bx + bw, by + bh - corner);
    ctx.lineTo(bx + bw, by + bh);
    ctx.lineTo(bx + bw - corner, by + bh);
    // Bottom-left
    ctx.moveTo(bx + corner, by + bh);
    ctx.lineTo(bx, by + bh);
    ctx.lineTo(bx, by + bh - corner);
    ctx.stroke();
  } else if (style === 'glow-underline') {
    const uy = baselineY + 8;
    const curEndX = wordStartX + w * drawProgress;
    // Soft glow pass
    ctx.globalAlpha = baseAlpha * 0.32;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(wordStartX - 2, uy);
    ctx.quadraticCurveTo(cx, uy + 3, curEndX + 2, uy - 1);
    ctx.stroke();

    // Crisp brush line
    ctx.globalAlpha = baseAlpha * 0.96;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(wordStartX - 2, uy);
    ctx.quadraticCurveTo(cx, uy + 3, curEndX + 2, uy - 1);
    ctx.stroke();

    // Crisp 4-point star at underline tip
    const arm = 5.5 + 2.0 * Math.sin(timeSec * 8);
    ctx.fillStyle = '#ffffff';
    drawFourPointStar(ctx, curEndX, uy - 1, arm);
  } else if (style === 'sparkle-halo') {
    // Organic oval circle
    ctx.globalAlpha = baseAlpha * 0.92;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.ellipse(
      cx,
      cy,
      rx,
      ry,
      -0.06,
      -Math.PI * 0.5,
      -Math.PI * 0.5 + Math.PI * 2.08 * drawProgress
    );
    ctx.stroke();

    // 3 orbiting diamond sparkles right along the oval perimeter!
    for (let k = 0; k < 3; k++) {
      const ang = timeSec * 1.9 + (k * Math.PI * 2) / 3;
      const sx = cx + Math.cos(ang) * (rx + 3);
      const sy = cy + Math.sin(ang) * (ry + 2);
      const sz = (4.5 + 2.2 * Math.sin(timeSec * 7 + k * 2)) * drawProgress;

      ctx.globalAlpha = baseAlpha * 0.95;
      ctx.fillStyle = k === 1 ? '#ffffff' : strokeCol;
      ctx.beginPath();
      ctx.moveTo(sx, sy - sz);
      ctx.lineTo(sx + sz * 0.45, sy);
      ctx.lineTo(sx, sy + sz);
      ctx.lineTo(sx - sz * 0.45, sy);
      ctx.closePath();
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Draws text sparkles that CLING TIGHTLY DIRECTLY ONTO the lyric characters themselves
 * (not scattered randomly across the background).
 */
export function drawTextSparkles(
  ctx: CanvasRenderingContext2D,
  textStartX: number,
  textEndX: number,
  baselineY: number,
  fontSize: number,
  visibleText: string,
  timeSec: number,
  beat: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig
) {
  if (!customStyle.textSparkles || customStyle.sparkleStyle === 'none') return;
  const spanWidth = textEndX - textStartX;
  if (spanWidth < 12 || !visibleText.trim()) return;

  const col =
    customStyle.sparkleColor === 'auto'
      ? palette.stringColor
      : customStyle.sparkleColor || '#ffffff';
  const intensity = clamp(customStyle.sparkleIntensity, 0.3, 2.0);
  const count = Math.max(4, Math.min(22, Math.round(9 * intensity)));

  // Build exact non-space character ratios so every sparkle pins directly onto an actual glyph!
  const charCount = Math.max(1, visibleText.length);
  const anchorPositions: number[] = [];
  for (let idx = 0; idx < charCount; idx++) {
    const ch = visibleText[idx];
    if (ch !== ' ' && ch !== '\t') {
      anchorPositions.push((idx + 0.5) / charCount);
    }
  }
  if (anchorPositions.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < count; i++) {
    const pickIdx = (i * 7 + 3) % anchorPositions.length;
    const ratio = anchorPositions[pickIdx];
    const jitterX = Math.sin(i * 4.3 + timeSec * 1.4) * 3.5;
    // Pin vertically strictly onto the letter strokes: top edge, middle stroke, or bottom edge!
    const verticalSlot = (i % 3) === 0 ? -fontSize * 0.78 : (i % 3) === 1 ? -fontSize * 0.38 : -fontSize * 0.08;
    const sx = textStartX + ratio * spanWidth + jitterX;
    const sy = baselineY + verticalSlot + Math.cos(i * 3.1 + timeSec * 2.2) * 2.5;

    const twinklePhase = 0.5 + 0.5 * Math.sin(timeSec * (4.2 + (i % 4) * 1.1) + i * 1.9);
    const pulse = Math.pow(twinklePhase, 1.8);
    if (pulse < 0.14) continue;

    const sz = (3.0 + (i % 3) * 1.6 + beat * 2.6) * (0.65 + pulse * 0.55);
    ctx.globalAlpha = clamp(pulse * 0.96, 0.15, 1.0);

    if (customStyle.sparkleStyle === 'diamond-glint') {
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : col;
      ctx.beginPath();
      ctx.moveTo(sx, sy - sz * 1.45);
      ctx.lineTo(sx + sz * 0.36, sy - sz * 0.36);
      ctx.lineTo(sx + sz * 1.45, sy);
      ctx.lineTo(sx + sz * 0.36, sy + sz * 0.36);
      ctx.lineTo(sx, sy + sz * 1.45);
      ctx.lineTo(sx - sz * 0.36, sy + sz * 0.36);
      ctx.lineTo(sx - sz * 1.45, sy);
      ctx.lineTo(sx - sz * 0.36, sy - sz * 0.36);
      ctx.closePath();
      ctx.fill();
    } else if (customStyle.sparkleStyle === 'heart-spark') {
      ctx.fillStyle = i % 2 === 0 ? col : '#ffffff';
      drawMiniHeart(ctx, sx, sy, sz * 0.72);
    } else if (customStyle.sparkleStyle === 'neon-dust') {
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : col;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(1.5, sz * 0.42), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = pulse * 0.32;
      ctx.beginPath();
      ctx.arc(sx, sy, sz * 0.95, 0, Math.PI * 2);
      ctx.fill();
    } else if (customStyle.sparkleStyle === 'prism-burst') {
      const prismCols = ['#f43f8e', '#38bdf8', '#facc15', '#34d399', '#ffffff'];
      ctx.fillStyle = prismCols[i % prismCols.length];
      drawFourPointStar(ctx, sx, sy, sz * 1.15, timeSec * 1.4 + i);
    } else {
      // True crisp 4-point tapered sparkle star (✦) pinned directly to letter strokes
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : col;
      drawFourPointStar(ctx, sx, sy, sz * 1.15);
    }
  }
  ctx.restore();
}

/**
 * Draws a true tapered 4-point sparkle star (✦) with smooth concave curves — never a boxy '+' sign!
 */
function drawFourPointStar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  r: number,
  rotation = 0
) {
  if (rotation !== 0) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rotation);
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(0, 0, r, 0);
    ctx.quadraticCurveTo(0, 0, 0, r);
    ctx.quadraticCurveTo(0, 0, -r, 0);
    ctx.quadraticCurveTo(0, 0, 0, -r);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.closePath();
  ctx.fill();
}

function drawMiniHeart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.85);
  ctx.bezierCurveTo(x - r * 1.2, y + r * 0.1, x - r * 1.1, y - r * 0.9, x, y - r * 0.25);
  ctx.bezierCurveTo(x + r * 1.1, y - r * 0.9, x + r * 1.2, y + r * 0.1, x, y + r * 0.85);
  ctx.fill();
}

/**
 * Resolves which background particle layer is active based on bgPreset + bgParticle.
 */
export function resolveActiveBgParticle(customStyle: CustomStyleConfig): BgParticleId {
  if (customStyle.bgParticle !== undefined) {
    return customStyle.bgParticle;
  }
  switch (customStyle.bgPreset) {
    case 'snow-black':
      return 'snow';
    case 'sakura-black':
      return 'sakura';
    case 'rain-black':
      return 'rain';
    case 'embers-black':
      return 'embers';
    case 'sparkle-black':
      return 'sparkle-bg';
    case 'meteor-black':
      return 'meteor';
    default:
      return 'none';
  }
}

/**
 * Draws atmospheric background particle layers (Falling Snow, Falling Sakura,
 * Neon Rain, Rising Embers, Background Sparkles, Shooting Meteors) — GPU-safe!
 */
export function drawBackgroundParticles(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  beat: number,
  beatImpulse: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig,
  starGlowSprite: HTMLCanvasElement | null,
  baseCount = 52
) {
  const particleType = resolveActiveBgParticle(customStyle);
  if (particleType === 'none') return;

  if (particleType === 'sparkle-bg') {
    // Strictly decoupled from text sparkle settings (sparkleStyle / sparkleColor / sparkleIntensity)
    // so changing "Sparkle Nempel Teks" NEVER alters the background!
    drawAmbientSparkles(
      ctx,
      w,
      h,
      timeSec,
      beat,
      beatImpulse,
      palette,
      {
        ...customStyle,
        sparkleStyle: 'cross-stars',
        sparkleColor: 'auto',
        sparkleIntensity: 1.0,
      },
      starGlowSprite,
      baseCount
    );
    return;
  }

  ctx.save();
  // Clean, rhythmic beat response (clear pulse without blinding glare)
  const beatPop = clamp(beat * 0.42 + beatImpulse * 0.48, 0, 1.0);

  if (particleType === 'snow') {
    const count = Math.min(82, Math.round(baseCount * 1.3));
    for (let i = 0; i < count; i++) {
      const baseU = hash01(i, 101);
      // Stratified vertical placement guarantees 100% full-screen top-to-bottom coverage at t=0!
      const baseV = (i + hash01(i, 211)) / count;
      const depth = 0.35 + hash01(i, 307) * 0.65;
      const fallSpeed = 38 + depth * 80;
      const swayAmp = 16 + depth * 26;
      const swayFreq = 0.65 + (i % 5) * 0.22;

      const spanX = w + 50;
      const spanY = h + 36;
      const x =
        (((baseU * spanX + Math.sin(timeSec * swayFreq + i * 1.7) * swayAmp + timeSec * 12 * depth) %
          spanX) +
          spanX) %
          spanX -
        25;
      const y = (((baseV * spanY + timeSec * fallSpeed) % spanY) + spanY) % spanY - 18;
      const r = (2.0 + depth * 3.8) * (0.94 + beatPop * 0.24);
      const alpha = clamp(0.30 + depth * 0.50 + beatPop * 0.10, 0.24, 0.86);

      ctx.globalAlpha = alpha;
      ctx.fillStyle = i % 4 === 0 ? '#e0f2fe' : '#f8fafc';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (particleType === 'sakura') {
    const count = Math.min(54, Math.round(baseCount * 0.92));
    for (let i = 0; i < count; i++) {
      const baseU = hash01(i, 401);
      const baseV = (i + hash01(i, 439)) / count;
      const depth = 0.4 + hash01(i, 467) * 0.6;
      const fallSpeed = 34 + depth * 66;
      const spanX = w + 60;
      const spanY = h + 50;
      const x =
        (((baseU * spanX + Math.sin(timeSec * (0.9 + (i % 4) * 0.2) + i) * 38 + timeSec * 22) %
          spanX) +
          spanX) %
          spanX -
        30;
      const y = (((baseV * spanY + timeSec * fallSpeed) % spanY) + spanY) % spanY - 25;
      const rot = timeSec * (1.2 + (i % 4) * 0.45) + i * 2.1;
      const rx = (5.2 + depth * 5.4) * (0.94 + beatPop * 0.24);
      const ry = rx * (0.50 + 0.20 * Math.abs(Math.sin(rot)));
      const alpha = clamp(0.38 + depth * 0.44 + beatPop * 0.10, 0.30, 0.88);

      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(rot);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = i % 3 === 0 ? '#fbcfe8' : i % 3 === 1 ? '#f472b6' : '#fda4af';
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  } else if (particleType === 'rain') {
    const count = Math.min(72, Math.round(baseCount * 1.2));
    ctx.lineCap = 'round';
    for (let i = 0; i < count; i++) {
      const baseU = hash01(i, 503);
      const baseV = (i + hash01(i, 541)) / count;
      const depth = 0.35 + hash01(i, 577) * 0.65;
      const speed = 440 + depth * 460;
      const len = (24 + depth * 38) * (0.94 + beatPop * 0.22);
      const spanX = w + 120;
      const spanY = h + 120;
      const x =
        (((baseU * spanX - timeSec * (68 + depth * 44)) % spanX) + spanX) % spanX - 60;
      const y = (((baseV * spanY + timeSec * speed) % spanY) + spanY) % spanY - 60;
      const alpha = clamp(0.24 + depth * 0.36 + beatPop * 0.12, 0.18, 0.72);

      ctx.strokeStyle =
        i % 3 === 0
          ? `rgba(125, 211, 252, ${alpha.toFixed(3)})`
          : `rgba(226, 232, 240, ${(alpha * 0.80).toFixed(3)})`;
      ctx.lineWidth = (1.1 + depth * 1.1) * (0.96 + beatPop * 0.18);
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.18, y + len);
      ctx.stroke();
    }
  } else if (particleType === 'embers') {
    const count = Math.min(62, Math.round(baseCount * 1.05));
    for (let i = 0; i < count; i++) {
      const baseU = hash01(i, 607);
      const baseV = (i + hash01(i, 641)) / count;
      const depth = 0.35 + hash01(i, 673) * 0.65;
      const riseSpeed = 52 + depth * 92;
      const spanY = h + 70;
      const x =
        (((baseU * w + Math.sin(timeSec * (1.8 + (i % 4) * 0.5) + i * 2.1) * 32) % w) + w) % w;
      const y =
        h - ((((baseV * spanY + timeSec * riseSpeed) % spanY) + spanY) % spanY - 35);
      const heightFade = clamp(0.42 + (y / h) * 0.54, 0.36, 0.92);
      const flicker = 0.58 + 0.42 * Math.sin(timeSec * 11 + i * 3.7);
      const r = (1.9 + depth * 3.2) * (0.92 + beatPop * 0.28);
      const alpha = clamp(heightFade * flicker * (0.76 + beatPop * 0.14), 0.22, 0.88);

      ctx.globalAlpha = alpha;
      ctx.fillStyle = i % 3 === 0 ? '#fde047' : i % 3 === 1 ? '#fb923c' : '#fb7185';
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (particleType === 'meteor') {
    // Clean starry night sky: tiny star dots + occasional crisp 4-point stars (✦)
    const starDots = 44;
    for (let i = 0; i < starDots; i++) {
      const sx = hash01(i, 809) * w;
      const sy = ((i + hash01(i, 827)) / starDots) * h;
      const tw = 0.28 + 0.72 * Math.pow(0.5 + 0.5 * Math.sin(timeSec * 2.2 + i * 1.8), 2);
      const alpha = clamp(tw * (0.52 + beatPop * 0.22), 0.18, 0.82);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = i % 3 === 0 ? '#bfdbfe' : '#f8fafc';
      if (i % 5 === 0) {
        drawFourPointStar(ctx, sx, sy, (4.5 + (i % 3) * 1.8) * (0.92 + beatPop * 0.28));
      } else {
        ctx.beginPath();
        ctx.arc(sx, sy, 1.3 + (i % 2) * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    // Crisp diagonal shooting meteors
    ctx.lineCap = 'round';
    for (let m = 0; m < 6; m++) {
      const cycle = 2.4 + m * 0.6;
      const t = ((timeSec + m * 0.97) % cycle) / cycle;
      if (t > 0.48) continue;
      const p = t / 0.48;
      const startX = w * (0.24 + hash01(m, 853) * 0.72);
      const startY = h * (0.04 + (m / 6) * 0.65);
      const dist = 350 + m * 42;
      const headX = startX - p * dist * 0.72;
      const headY = startY + p * dist * 0.68;
      const tailLen = (110 + beatPop * 24) * Math.sin(p * Math.PI);
      const tailX = headX + tailLen * 0.72;
      const tailY = headY - tailLen * 0.68;

      const grad = ctx.createLinearGradient(headX, headY, tailX, tailY);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
      grad.addColorStop(0.35, `rgba(125, 211, 252, ${clamp(0.50 + beatPop * 0.18, 0, 0.85).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 2.2 + beatPop * 0.8;
      ctx.beginPath();
      ctx.moveTo(headX, headY);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      const flare = (5.5 + beatPop * 2.5) * Math.sin(p * Math.PI);
      if (flare > 1.5) {
        ctx.fillStyle = '#ffffff';
        drawFourPointStar(ctx, headX, headY, flare);
      }
    }
  }

  ctx.restore();
}

/**
 * Finds character ranges that should trigger the Text Shatter / Burst effect:
 * either user-chosen specific words (e.g. "you"), the final word of the line, or both!
 */
export function findShatterWordRanges(
  visibleText: string,
  fullText: string,
  scope: TextShatterScope,
  shatterWords: string[]
): { start: number; end: number; word: string; isEnding: boolean }[] {
  const results: { start: number; end: number; word: string; isEnding: boolean }[] = [];
  if (!visibleText) return results;

  if (scope === 'words' || scope === 'both') {
    for (const rawWord of shatterWords) {
      const target = rawWord.trim().toLowerCase();
      if (target.length < 2) continue;
      const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`(?<![a-zA-Z0-9])(${escaped})(?![a-zA-Z0-9])`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = re.exec(visibleText)) !== null) {
        const start = m.index;
        const end = start + m[1].length;
        if (!results.some((r) => !(end <= r.start || start >= r.end))) {
          results.push({ start, end, word: m[1], isEnding: false });
        }
        if (results.length >= 3) break;
      }
      if (results.length >= 3) break;
    }
  }

  if (scope === 'ending' || scope === 'both') {
    // Find the last alphabetic word in fullText
    const allWords = Array.from(fullText.matchAll(/[a-zA-Z0-9']+/g));
    const lastMatch = allWords.length > 0 ? allWords[allWords.length - 1] : null;
    if (lastMatch && lastMatch.index !== undefined) {
      const start = lastMatch.index;
      const end = start + lastMatch[0].length;
      if (visibleText.length >= end) {
        if (!results.some((r) => !(end <= r.start || start >= r.end))) {
          results.push({ start, end, word: lastMatch[0], isEnding: true });
        }
      }
    }
  }

  return results;
}

const LIVE_ALT_WORDS: Record<string, string> = {
  sorry: 'goodbye',
  worry: 'hurry',
  mind: 'control',
  'my mind': 'control',
  alright: 'all right',
  tight: 'close',
  here: 'with me',
  'right here': 'with me',
  everywhere: 'anywhere',
  miss: 'hold',
  need: 'want',
  dont: 'cant',
  cant: 'wont',
  holding: 'keeping',
  thinking: 'feeling',
  strong: 'brave',
  sink: 'fall',
  leave: 'stay',
  night: 'tonight',
  morning: 'sunrise',
  story: 'memory',
  heart: 'soul',
  love: 'feel',
  cinta: 'rindu',
  hati: 'jiwa',
  sayang: 'selalu',
};

const LIVE_ALT_METHODS = ['still', 'here', 'now', 'again', 'always', 'true'];

/**
 * Dynamically computes IDE autocomplete suggestions matching the EXACT token,
 * chained method (e.g. `am.I`, `out.of`), or string literal (e.g. `"my mind"`)
 * currently being typed at `visibleChars`!
 */
export function getLiveAutocompleteState(
  fullCode: string,
  visibleChars: number,
  cueAutocomplete: [string, string] | null
): {
  anchorIdx: number;
  options: [string, string];
  matchedPrefixLen: number;
} | null {
  if (!fullCode || visibleChars < 2 || visibleChars >= fullCode.length) {
    return null;
  }

  // 1. Check if cursor is currently inside a quoted string literal `"..."` or `'...'`
  const strRegex = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;
  let sm: RegExpExecArray | null;
  while ((sm = strRegex.exec(fullCode)) !== null) {
    const start = sm.index;
    const end = start + sm[0].length;
    if (visibleChars >= start + 2 && visibleChars <= end) {
      const fullStr = sm[0];
      const innerLower = fullStr.slice(1, -1).trim().toLowerCase();
      let secondary = '"tonight"';

      if (
        cueAutocomplete &&
        cueAutocomplete[0].replace(/^["']|["']$/g, '').trim().toLowerCase() === innerLower
      ) {
        secondary = cueAutocomplete[1];
      } else if (LIVE_ALT_WORDS[innerLower]) {
        secondary = `"${LIVE_ALT_WORDS[innerLower]}"`;
      } else {
        const lastWord = innerLower.split(/\s+/).pop() || '';
        secondary = LIVE_ALT_WORDS[lastWord]
          ? `"${LIVE_ALT_WORDS[lastWord]}"`
          : `"${LIVE_ALT_METHODS[start % LIVE_ALT_METHODS.length]}"`;
      }

      return {
        anchorIdx: start,
        options: [fullStr, secondary],
        matchedPrefixLen: Math.min(fullStr.length, visibleChars - start),
      };
    }
  }

  // 2. Check if cursor is typing a chained JS expression / identifier (e.g., `am.I`, `am.I(`, `out.of`)
  let probe = visibleChars - 1;
  // If cursor just typed `(`, inspect the method/chain right before `(` (like `am.I(|`)
  if (fullCode[probe] === '(' && probe > 0) {
    probe -= 1;
  }

  const isIdentOrDot = (ch: string) => /[a-zA-Z0-9_$.]/.test(ch);
  if (!isIdentOrDot(fullCode[probe])) {
    return null;
  }

  let start = probe;
  while (start > 0 && isIdentOrDot(fullCode[start - 1])) {
    start--;
  }
  while (start < probe && fullCode[start] === '.') {
    start++;
  }

  let end = probe + 1;
  while (end < fullCode.length && isIdentOrDot(fullCode[end])) {
    end++;
  }
  while (end > start && fullCode[end - 1] === '.') {
    end--;
  }

  const token = fullCode.slice(start, end);
  const typedLen = Math.max(0, Math.min(token.length, visibleChars - start));
  if (token.length < 2 || typedLen < 2) {
    return null;
  }

  const hasCallParens = fullCode[end] === '(';
  const primary = hasCallParens ? `${token}(...)` : token;

  let secondary: string;
  const dotIdx = token.lastIndexOf('.');
  if (dotIdx > 0) {
    const objPrefix = token.slice(0, dotIdx);
    const propLower = token.slice(dotIdx + 1).toLowerCase();
    const altProp =
      LIVE_ALT_WORDS[propLower] ||
      LIVE_ALT_METHODS[(start + propLower.length) % LIVE_ALT_METHODS.length];
    secondary = hasCallParens ? `${objPrefix}.${altProp}(...)` : `${objPrefix}.${altProp}`;
  } else {
    const lower = token.toLowerCase();
    const altWord =
      LIVE_ALT_WORDS[lower] ||
      LIVE_ALT_METHODS[(start + lower.length) % LIVE_ALT_METHODS.length];
    secondary = hasCallParens ? `${altWord}(...)` : altWord;
  }

  return {
    anchorIdx: start,
    options: [primary, secondary],
    matchedPrefixLen: typedLen,
  };
}

/**
 * Draws dramatic, GPU-safe Text Shatter / Burst fragments exploding off a target
 * word (e.g. "you") or ending word when typed / transitioning out!
 */
export function drawTextShatterEffect(
  ctx: CanvasRenderingContext2D,
  style: TextShatterStyleId,
  intensity: number,
  word: string,
  wordStartX: number,
  wordEndX: number,
  baselineY: number,
  fontSize: number,
  burstProgress: number, // 0..1 animation progress
  palette: ThemePalette,
  baseAlpha: number
) {
  if (style === 'none' || burstProgress <= 0.01 || burstProgress >= 1.0) return;

  const p = clamp(burstProgress, 0, 1);
  const fade = Math.pow(1 - p, 1.35) * baseAlpha;
  if (fade < 0.02) return;

  const w = Math.max(20, wordEndX - wordStartX);
  const cx = wordStartX + w * 0.5;
  const cy = baselineY - fontSize * 0.34;
  const power = clamp(intensity, 0.4, 2.0);
  const shardCount = Math.min(26, Math.round(14 * power));

  ctx.save();

  if (style === 'glass-shards') {
    // Crisp crystalline triangular shards flying outward & spinning
    for (let i = 0; i < shardCount; i++) {
      const ang = (i / shardCount) * Math.PI * 2 + (i % 3) * 0.25;
      const speed = (28 + (i % 5) * 18) * power;
      const sx = wordStartX + ((i + 0.5) / shardCount) * w + Math.cos(ang) * speed * p;
      const sy = cy + Math.sin(ang) * speed * p + p * p * 26;
      const sz = (5 + (i % 4) * 3.2) * (1 - p * 0.45);
      const rot = ang + p * (4.5 + (i % 3) * 2);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(rot);
      ctx.globalAlpha = fade * (0.55 + (i % 3) * 0.15);
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? palette.accent : palette.stringColor;
      ctx.beginPath();
      ctx.moveTo(0, -sz);
      ctx.lineTo(sz * 0.72, sz * 0.55);
      ctx.lineTo(-sz * 0.65, sz * 0.32);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  } else if (style === 'pixel-dissolve') {
    // Glowing square pixels peeling off the word and drifting outward
    const count = Math.min(34, Math.round(20 * power));
    for (let i = 0; i < count; i++) {
      const h1 = ((i * 7919) ^ 104729) & 0xff;
      const h2 = ((i * 3571) ^ 51827) & 0xff;
      const ux = (h1 / 255) * w;
      const uy = (h2 / 255 - 0.5) * fontSize * 0.85;
      const vx = ((h1 / 255) - 0.5) * 95 * power;
      const vy = -((h2 / 255) * 65 + 18) * power;
      const px = wordStartX + ux + vx * p;
      const py = cy + uy + vy * p + p * p * 18;
      const sq = (3.2 + (i % 4) * 1.8) * (1 - p * 0.5);

      ctx.globalAlpha = fade * 0.92;
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? palette.accent : '#38bdf8';
      ctx.fillRect(px, py, sq, sq);
    }
  } else if (style === 'spark-explode') {
    // High-energy radial neon spark streaks bursting out from word center
    ctx.lineCap = 'round';
    for (let i = 0; i < shardCount; i++) {
      const ang = (i / shardCount) * Math.PI * 2 + 0.18;
      const dist0 = (8 + p * 68) * power;
      const dist1 = dist0 + (12 + (i % 4) * 6) * (1 - p * 0.55) * power;
      ctx.globalAlpha = fade;
      ctx.strokeStyle = i % 2 === 0 ? '#ffffff' : palette.accent;
      ctx.lineWidth = 2.0 * (1 - p * 0.5);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(ang) * dist0, cy + Math.sin(ang) * dist0);
      ctx.lineTo(cx + Math.cos(ang) * dist1, cy + Math.sin(ang) * dist1);
      ctx.stroke();
    }
  } else if (style === 'glitch-shatter') {
    // Horizontal sliced RGB fragments tearing left/right around the target word
    const slices = 5;
    const sliceH = (fontSize * 0.95) / slices;
    for (let s = 0; s < slices; s++) {
      const dir = s % 2 === 0 ? 1 : -1;
      const shift = dir * Math.sin(p * Math.PI) * (18 + s * 6) * power;
      const sy = baselineY - fontSize * 0.85 + s * sliceH;
      ctx.globalAlpha = fade * 0.72;
      ctx.fillStyle = s % 2 === 0 ? '#38bdf8' : '#f43f8e';
      ctx.fillRect(wordStartX + shift, sy, w * (0.7 + (s % 3) * 0.14), Math.max(2, sliceH * 0.52));
    }
    // Brief split echo of the word itself
    if (p < 0.7) {
      ctx.globalAlpha = fade * 0.6;
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(word, wordStartX - p * 14 * power, baselineY);
      ctx.fillStyle = '#f43f8e';
      ctx.fillText(word, wordStartX + p * 14 * power, baselineY);
    }
  } else if (style === 'ember-ash') {
    // Glowing orange/rose ash flakes peeling off the word and rising into smoke
    const count = Math.min(28, Math.round(18 * power));
    for (let i = 0; i < count; i++) {
      const frac = (i + 0.5) / count;
      const driftX = Math.sin(p * 6 + i * 1.9) * 18 * power;
      const riseY = -(24 + (i % 5) * 18) * p * power;
      const px = wordStartX + frac * w + driftX;
      const py = cy + ((i % 3) - 1) * 8 + riseY;
      const rad = (2.4 + (i % 4) * 1.4) * (1 - p * 0.55);

      ctx.globalAlpha = fade * 0.92;
      ctx.fillStyle = i % 3 === 0 ? '#fde047' : i % 3 === 1 ? '#fb923c' : '#f43f5e';
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Draws full-frame custom sparkle particles (`cross-stars`, `diamond-glint`,
 * `neon-dust`, `heart-spark`, `prism-burst`) — zero shadowBlur!
 */
export function drawAmbientSparkles(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  beat: number,
  beatImpulse: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig,
  starGlowSprite: HTMLCanvasElement | null,
  baseCount = 46
) {
  const style = customStyle.sparkleStyle;
  if (style === 'none') return;

  const count = Math.max(
    12,
    Math.min(84, Math.round(baseCount * clamp(customStyle.sparkleIntensity, 0.3, 2.0)))
  );
  const accentCol =
    customStyle.sparkleColor === 'auto'
      ? palette.stringColor
      : customStyle.sparkleColor || '#ffffff';

  ctx.save();
  const beatPop = clamp(beat * 0.42 + beatImpulse * 0.45, 0, 1.0);

  for (let i = 0; i < count; i++) {
    // Stratified SplitMix32 distribution -> instant 100% full-screen coverage from top to bottom!
    const u = hash01(i, 907);
    const v = (i + hash01(i, 941)) / count;

    const speed = 11 + (i % 5) * 7.5;
    const x = (((u * w + Math.sin(timeSec * 0.8 + i) * (style === 'neon-dust' ? 18 : 6)) % w) + w) % w;
    const y = (((v * h - timeSec * speed) % h) + h) % h;
    const wave = 0.5 + 0.5 * Math.sin(timeSec * (2.0 + (i % 4) * 0.85) + i * 1.7);
    const twinkle = 0.22 + 0.78 * wave * wave;
    const isHero = i % 6 === 0;
    const alpha = clamp(
      twinkle * (0.48 + beatPop * 0.34),
      0.14,
      0.86
    );
    // Clean, natural star sizing with rhythmic beat pulse (not bloated or blinding)
    const baseSize = (4.8 + (i % 5) * 1.9) * (isHero ? 1.28 : 1.0);
    const size = baseSize * (0.86 + beatPop * 0.36);

    // Subtle soft glow ONLY on the largest hero stars (never glary!)
    if (starGlowSprite && isHero && size > 9) {
      const gs = size * 1.85;
      ctx.globalAlpha = alpha * 0.16;
      ctx.drawImage(starGlowSprite, x - gs * 0.5, y - gs * 0.5, gs, gs);
    }

    ctx.globalAlpha = alpha;
    const col = i % 2 === 0 ? accentCol : '#ffffff';

    if (style === 'cross-stars') {
      // True crisp 4-point tapered sparkle star (✦) — NOT a thick '+' sign!
      ctx.fillStyle = col;
      drawFourPointStar(ctx, x, y, size);
    } else if (style === 'diamond-glint') {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(x, y - size * 1.25);
      ctx.lineTo(x + size * 0.26, y - size * 0.26);
      ctx.lineTo(x + size * 1.25, y);
      ctx.lineTo(x + size * 0.26, y + size * 0.26);
      ctx.lineTo(x, y + size * 1.25);
      ctx.lineTo(x - size * 0.26, y + size * 0.26);
      ctx.lineTo(x - size * 1.25, y);
      ctx.lineTo(x - size * 0.26, y - size * 0.26);
      ctx.closePath();
      ctx.fill();
    } else if (style === 'neon-dust') {
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.6, size * 0.32), 0, Math.PI * 2);
      ctx.fill();
    } else if (style === 'heart-spark') {
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : col;
      drawMiniHeart(ctx, x, y, size * 0.62);
    } else if (style === 'prism-burst') {
      const prismCols = ['#f43f8e', '#38bdf8', '#facc15', '#34d399', '#c084fc'];
      ctx.fillStyle = prismCols[i % prismCols.length];
      drawFourPointStar(ctx, x, y, size, timeSec * 1.1 + i);
    }
  }

  ctx.restore();
}

/**
 * Draws stackable behind-text GFX layers: Cyber 3D Grid, Matrix Rain, Bokeh Orbs, Light Beams.
 */
export function drawBackgroundGfx(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  beat: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig,
  is3D = false
) {
  const [r, g, b] = palette.glowRgb;

  // 1. Diagonal Concert Light Beams
  if (customStyle.gfxLightBeams) {
    ctx.save();
    for (let i = 0; i < 3; i++) {
      const sway = Math.sin(timeSec * (0.6 + i * 0.25) + i * 2.1) * 140;
      const topX = w * (0.18 + i * 0.32);
      const botX = topX + sway;
      const beamGrad = ctx.createLinearGradient(topX, 0, botX, h * 0.85);
      beamGrad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.20 + beat * 0.14).toFixed(3)})`);
      beamGrad.addColorStop(0.65, `rgba(${r}, ${g}, ${b}, 0.05)`);
      beamGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = beamGrad;
      ctx.beginPath();
      ctx.moveTo(topX - 18, 0);
      ctx.lineTo(topX + 18, 0);
      ctx.lineTo(botX + 135, h * 0.88);
      ctx.lineTo(botX - 135, h * 0.88);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  // 2. Floating Soft Bokeh Orbs
  if (customStyle.gfxBokehOrbs) {
    ctx.save();
    for (let i = 0; i < 9; i++) {
      const ox = ((i * 197 + 90) % w) + Math.sin(timeSec * 0.55 + i * 1.4) * 38;
      const oy = (((i * 211 - timeSec * (18 + (i % 3) * 8)) % h) + h) % h;
      const rad = 26 + (i % 4) * 18 + beat * 8;
      const orbG = ctx.createRadialGradient(ox, oy, 2, ox, oy, rad);
      orbG.addColorStop(0, `rgba(${r}, ${g}, ${b}, 0.26)`);
      orbG.addColorStop(0.6, `rgba(${r}, ${g}, ${b}, 0.11)`);
      orbG.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = orbG;
      ctx.beginPath();
      ctx.arc(ox, oy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // 3. Subtle Falling Matrix Code Rain
  if (customStyle.gfxMatrixRain) {
    ctx.save();
    const glyphs = '01{}[]=>();$constlet';
    ctx.font = '500 15px "JetBrains Mono", monospace';
    const cols = 16;
    const colW = w / cols;
    for (let c = 0; c < cols; c++) {
      const speed = 70 + (c % 5) * 34;
      const headY = (((timeSec * speed + c * 173) % (h + 260)) - 130);
      for (let k = 0; k < 8; k++) {
        const gy = headY - k * 22;
        if (gy < -20 || gy > h + 20) continue;
        const alpha = (1 - k / 8) * (0.28 + beat * 0.14);
        ctx.fillStyle =
          k === 0
            ? `rgba(255, 255, 255, ${(alpha * 1.2).toFixed(3)})`
            : `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
        const ch = glyphs[(c * 7 + k + Math.floor(timeSec * 6)) % glyphs.length];
        ctx.fillText(ch, c * colW + 12, gy);
      }
    }
    ctx.restore();
  }

  // 4. Retro 3D Perspective Cyber Floor Grid (2D mode only — avoided in 3D to prevent clashing perspective horizons)
  if (customStyle.gfxCyberGrid && !is3D) {
    ctx.save();
    const horizonY = h * 0.68;
    // Blend theme color toward bright pastel-white so grid lines stay clearly readable over bright neon washes
    const lr = Math.min(255, Math.round(r + (255 - r) * 0.62));
    const lg = Math.min(255, Math.round(g + (255 - g) * 0.62));
    const lb = Math.min(255, Math.round(b + (255 - b) * 0.62));
    const coreColor = `rgb(${lr}, ${lg}, ${lb})`;
    const glowColor = `rgb(${r}, ${g}, ${b})`;
    const beatBoost = beat * 0.16;

    // Horizon glow seam + crisp thin horizon line
    const seam = ctx.createLinearGradient(0, horizonY - 22, 0, horizonY + 26);
    seam.addColorStop(0, 'rgba(0,0,0,0)');
    seam.addColorStop(0.5, `rgba(${lr}, ${lg}, ${lb}, ${(0.22 + beat * 0.10).toFixed(3)})`);
    seam.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = seam;
    ctx.fillRect(0, horizonY - 22, w, 48);

    ctx.strokeStyle = coreColor;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = clamp(0.38 + beatBoost, 0.30, 0.65);
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(w, horizonY);
    ctx.stroke();

    // Horizontal scrolling perspective lines (soft glow + crisp luminous core)
    const scroll = (timeSec * 1.4) % 1;
    for (let i = 0; i < 11; i++) {
      const p = (i + scroll) / 11;
      const y = horizonY + p * p * (h - horizonY);
      const depthAlpha = clamp(0.22 + p * 0.48 + beatBoost, 0.20, 0.78);

      ctx.strokeStyle = glowColor;
      ctx.lineWidth = 3.2;
      ctx.globalAlpha = depthAlpha * 0.42;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();

      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 1.5;
      ctx.globalAlpha = depthAlpha * 0.78;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // Converging vertical perspective rays (gradient fade from horizon -> bright near bottom)
    const rayGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    rayGrad.addColorStop(0.0, `rgba(${lr}, ${lg}, ${lb}, ${(0.24 + beat * 0.08).toFixed(3)})`);
    rayGrad.addColorStop(0.45, `rgba(${lr}, ${lg}, ${lb}, ${(0.44 + beat * 0.14).toFixed(3)})`);
    rayGrad.addColorStop(1.0, `rgba(${lr}, ${lg}, ${lb}, ${(0.62 + beat * 0.16).toFixed(3)})`);

    const rayGlowGrad = ctx.createLinearGradient(0, horizonY, 0, h);
    rayGlowGrad.addColorStop(0.0, `rgba(${r}, ${g}, ${b}, 0.12)`);
    rayGlowGrad.addColorStop(1.0, `rgba(${r}, ${g}, ${b}, 0.34)`);

    const vanishX = w * 0.5;
    ctx.globalAlpha = 1;
    for (let j = -6; j <= 6; j++) {
      const xTop = vanishX + j * 24;
      const xBot = vanishX + j * 160;

      ctx.strokeStyle = rayGlowGrad;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(xTop, horizonY);
      ctx.lineTo(xBot, h);
      ctx.stroke();

      ctx.strokeStyle = rayGrad;
      ctx.lineWidth = 1.45;
      ctx.beginPath();
      ctx.moveTo(xTop, horizonY);
      ctx.lineTo(xBot, h);
      ctx.stroke();
    }

    ctx.restore();
  }
}

/**
 * Draws stackable foreground GFX overlays: Shockwave Rings, Audio Spectrum Bars, REC Camera HUD.
 */
export function drawForegroundGfx(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  beat: number,
  beatImpulse: number,
  palette: ThemePalette,
  customStyle: CustomStyleConfig,
  analysis: AudioAnalysis | null,
  shockwavePhase: number
) {
  const [r, g, b] = palette.glowRgb;

  // 1. Expanding Beat Shockwave Ring (for 'shockwave' & 'seismic' pulse effects!)
  if (
    (customStyle.pulseEffect === 'shockwave' || customStyle.pulseEffect === 'seismic') &&
    customStyle.pulseStrength > 0.05
  ) {
    const p = clamp(shockwavePhase, 0, 1);
    const radius = 56 + p * (w * 0.62);
    const ringAlpha = Math.pow(1 - p, 1.8) * (0.48 + beat * 0.32) * clamp(customStyle.pulseStrength, 0.4, 1.5);
    if (ringAlpha > 0.02) {
      ctx.save();
      ctx.strokeStyle = `rgba(${r}, ${g}, ${b}, ${clamp(ringAlpha, 0, 0.85).toFixed(3)})`;
      ctx.lineWidth = 3.5 * (1 - p * 0.6);
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.49, radius, 0, Math.PI * 2);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 255, 255, ${clamp(ringAlpha * 0.45, 0, 0.5).toFixed(3)})`;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.49, radius * 0.86, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // 2. Beat-Reactive Audio Equalizer Spectrum Bars
  if (customStyle.gfxAudioBars) {
    ctx.save();
    const barCount = 28;
    const totalW = w - 96;
    const startX = 48;
    const baseY = h - 134;
    const barGap = 4;
    const barW = (totalW - barGap * (barCount - 1)) / barCount;

    for (let i = 0; i < barCount; i++) {
      const centerDist = Math.abs(i - (barCount - 1) * 0.5) / (barCount * 0.5);
      const wave1 = 0.5 + 0.5 * Math.sin(timeSec * 9.5 + i * 0.65);
      const wave2 = 0.5 + 0.5 * Math.cos(timeSec * 14.2 - i * 1.15);
      const env = (1 - centerDist * 0.55) * (0.24 + beat * 0.68 + beatImpulse * 0.35);
      const bh = clamp((10 + (wave1 * 0.6 + wave2 * 0.4) * 84) * env, 4, 96);

      const x = startX + i * (barW + barGap);
      ctx.fillStyle = i % 3 === 0 ? '#ffffff' : palette.accent;
      ctx.globalAlpha = 0.72 - centerDist * 0.24;
      ctx.fillRect(x, baseY - bh, barW, bh);

      // Soft mirror bars below baseline
      ctx.globalAlpha = 0.22 - centerDist * 0.08;
      ctx.fillRect(x, baseY + 3, barW, bh * 0.38);
    }
    ctx.restore();
  }

  // 3. Minimalist Camera REC Viewfinder HUD
  if (customStyle.gfxRecHud) {
    ctx.save();
    const m = 34;
    const cLen = 28;
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.58)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    // Top-left
    ctx.moveTo(m, m + cLen);
    ctx.lineTo(m, m);
    ctx.lineTo(m + cLen, m);
    // Top-right
    ctx.moveTo(w - m - cLen, m);
    ctx.lineTo(w - m, m);
    ctx.lineTo(w - m, m + cLen);
    // Bottom-left
    ctx.moveTo(m, h - m - cLen);
    ctx.lineTo(m, h - m);
    ctx.lineTo(m + cLen, h - m);
    // Bottom-right
    ctx.moveTo(w - m - cLen, h - m);
    ctx.lineTo(w - m, h - m);
    ctx.lineTo(w - m, h - m - cLen);
    ctx.stroke();

    // Blinking REC dot + live timecode
    const blinkOn = Math.floor(timeSec * 2) % 2 === 0;
    if (blinkOn) {
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(m + 22, m + 22, 5.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(248, 250, 252, 0.84)';
    ctx.fillText('REC', m + 36, m + 22);

    const mins = Math.floor(timeSec / 60);
    const secs = Math.floor(timeSec % 60);
    const cs = Math.floor((timeSec % 1) * 100);
    const tc = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}:${String(cs).padStart(2, '0')}`;
    ctx.textAlign = 'right';
    ctx.fillText(tc, w - m - 14, m + 22);

    if (analysis?.bpm) {
      ctx.fillStyle = 'rgba(148, 163, 184, 0.72)';
      ctx.font = '500 14px "JetBrains Mono", monospace';
      ctx.fillText(`${analysis.bpm} BPM`, w - m - 14, m + 46);
    }
    ctx.textAlign = 'left';
    ctx.restore();
  }
}
