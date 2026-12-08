import * as THREE from 'three';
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
  drawForegroundGfx,
  drawTextSparkles,
  drawVideoIntroOutroOverlay,
} from './customFxLayer';
import { evaluateCueKeyframes } from './keyframeEvaluator';
import { fileNameToTsInfo } from './lyricEmojiEngine';
import { projectMonitorPovCanvas } from './vscodeWaifuRenderer';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;
const CODE_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

// Mobile-fast wide Code Plane Texture (1536x1024 = 63% fewer pixels than 2048x2048!)
// Plus 2 tiny pre-filtered bokeh tiers (384x256 & 192x128) updated ONLY when text changes!
const TEX_W = 1536;
const TEX_H = 1024;
const MID_W = 384;
const MID_H = 256;
const DEEP_W = 192;
const DEEP_H = 128;

const PX_TO_WORLD = 0.01;
const PLANE_W = TEX_W * PX_TO_WORLD;
const PLANE_H = TEX_H * PX_TO_WORLD;

const GUTTER_X = 76;
const CODE_START_X = 114;
const INDENT_X = 28;

const ARG_PALETTE = [
  { main: '#5eead4', glow: 'rgba(94, 234, 212, 0.58)' }, // Mint Aqua
  { main: '#fb923c', glow: 'rgba(251, 146, 60, 0.58)' }, // Warm Coral Orange
  { main: '#4ade80', glow: 'rgba(74, 222, 128, 0.56)' }, // Emerald Mint
  { main: '#f472b6', glow: 'rgba(244, 114, 182, 0.60)' }, // Neon Orchid Pink
  { main: '#38bdf8', glow: 'rgba(56, 189, 248, 0.58)' }, // Electric Sky
  { main: '#facc15', glow: 'rgba(250, 204, 21, 0.56)' }, // Warm Gold
] as const;

const BG_GHOST_CODE_LINES = [
  'import { useState, useEffect } from "react";',
  'const memori = new Map<string, Rasa>();',
  'for (const hari of masa) {',
  '  if (hari.cerah) continue;',
  '  jejak.push(hari.warna);',
  '}',
  'export default class Kenangan {',
  '  private arsip: Lembar[] = [];',
  '  simpan(foto: Lembar) {',
  '    return this.arsip.add(foto);',
  '  }',
  '  await semua.selesai();',
  '  const rindu = () => Promise.resolve(nanti);',
  '  while (malam.panjang) hitung(bintang);',
  '  type Rasa = "hangat" | "sepi";',
  '  const jejak = [hari.cerah, hari.warna];',
  '  if (sendiri) return kenangan.indah;',
  '}',
];

interface CodeSpan {
  text: string;
  color: string;
  glow?: string;
}

interface FormattedCodeLine {
  lineNumber: number;
  spans: CodeSpan[];
  plainText: string;
}

interface SpringState {
  value: number;
  velocity: number;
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

function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return 1 - Math.pow(1 - x, 3);
}

/**
 * Critically/smoothly damped second-order spring step (C1-continuous velocity, zero jitter).
 */
function stepSpring(
  state: SpringState,
  target: number,
  omega: number,
  dampingRatio: number,
  dt: number,
  snap: boolean
): number {
  if (snap) {
    state.value = target;
    state.velocity = 0;
    return target;
  }
  const steps = dt > 0.025 ? 2 : 1;
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    const disp = state.value - target;
    const accel = -omega * omega * disp - 2 * dampingRatio * omega * state.velocity;
    state.velocity += accel * h;
    state.value += state.velocity * h;
  }
  return state.value;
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

function sanitizeIdent(word: string): string {
  const clean = word.replace(/[^a-zA-Z0-9\u00C0-\u024F_]/g, '');
  if (!clean) return 'rasa';
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

function toCamel(words: string[]): string {
  const cleaned = words
    .map((w) => w.replace(/[^a-zA-Z0-9\u00C0-\u024F]/g, ''))
    .filter(Boolean);
  if (cleaned.length === 0) return 'kenangan';
  return cleaned
    .map((w, idx) =>
      idx === 0
        ? w.charAt(0).toLowerCase() + w.slice(1)
        : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .join('');
}

/**
 * Formats EVERY single word of a lyric line into a TypeScript call expression
 * with ZERO truncation regardless of lyric length!
 */
function buildCinemaLyricLine(rawText: string, lineIdx: number): FormattedCodeLine {
  const tokens = rawText
    .replace(/['’]/g, '') // keep contractions natural: "you're" -> "youre", "don't" -> "dont"
    .replace(/[.,!?;:"()\[\]{}]/g, ' ')
    .replace(/[-–—]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const primary = ARG_PALETTE[lineIdx % ARG_PALETTE.length];
  const secondary = ARG_PALETTE[(lineIdx + 2) % ARG_PALETTE.length];
  const spans: CodeSpan[] = [];

  const purple = '#e58cff';
  const purpleGlow = 'rgba(229, 140, 255, 0.62)';
  const cyan = '#60a5fa';
  const cyanGlow = 'rgba(96, 165, 250, 0.60)';
  const gold = '#facc15';
  const goldGlow = 'rgba(250, 204, 21, 0.54)';
  const punct = '#cbd5e1';

  if (tokens.length === 0) {
    spans.push({ text: 'kenangan', color: purple, glow: purpleGlow });
    spans.push({ text: '()', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  } else if (tokens.length === 1) {
    spans.push({ text: sanitizeIdent(tokens[0]), color: purple, glow: purpleGlow });
    spans.push({ text: '(', color: gold, glow: goldGlow });
    spans.push({ text: ')', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  } else if (tokens.length === 2) {
    spans.push({ text: sanitizeIdent(tokens[0]), color: purple, glow: purpleGlow });
    spans.push({ text: '.', color: punct });
    spans.push({ text: sanitizeIdent(tokens[1]), color: cyan, glow: cyanGlow });
    spans.push({ text: '(', color: gold, glow: goldGlow });
    spans.push({ text: ')', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  } else if (tokens.length === 3) {
    spans.push({ text: sanitizeIdent(tokens[0]), color: purple, glow: purpleGlow });
    spans.push({ text: '.', color: punct });
    spans.push({ text: sanitizeIdent(tokens[1]), color: cyan, glow: cyanGlow });
    spans.push({ text: '(', color: gold, glow: goldGlow });
    spans.push({
      text: sanitizeIdent(tokens[2]),
      color: primary.main,
      glow: primary.glow,
    });
    spans.push({ text: ')', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  } else if (tokens.length === 4 && tokens[2].length + tokens[3].length <= 15) {
    spans.push({ text: sanitizeIdent(tokens[0]), color: purple, glow: purpleGlow });
    spans.push({ text: '.', color: punct });
    spans.push({ text: sanitizeIdent(tokens[1]), color: cyan, glow: cyanGlow });
    spans.push({ text: '(', color: gold, glow: goldGlow });
    spans.push({
      text: toCamel([tokens[2], tokens[3]]),
      color: primary.main,
      glow: primary.glow,
    });
    spans.push({ text: ')', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  } else {
    // Preserve 100% of all remaining words — never slice or drop words!
    const rem = tokens.slice(2);
    let arg1: string;
    let arg2: string;
    if (rem.length <= 6) {
      // Classic reference style: `obj.method(word3, camelCaseRest);`
      arg1 = sanitizeIdent(rem[0]);
      arg2 = toCamel(rem.slice(1));
    } else {
      // Longer lyrics (e.g. 9-16 words): split cleanly into two balanced camelCase arguments!
      const splitIdx = Math.max(2, Math.floor(rem.length * 0.44));
      arg1 = toCamel(rem.slice(0, splitIdx));
      arg2 = toCamel(rem.slice(splitIdx));
    }

    spans.push({ text: sanitizeIdent(tokens[0]), color: purple, glow: purpleGlow });
    spans.push({ text: '.', color: punct });
    spans.push({ text: sanitizeIdent(tokens[1]), color: cyan, glow: cyanGlow });
    spans.push({ text: '(', color: gold, glow: goldGlow });
    spans.push({ text: arg1, color: primary.main, glow: primary.glow });
    spans.push({ text: ', ', color: punct });
    spans.push({ text: arg2, color: secondary.main, glow: secondary.glow });
    spans.push({ text: ')', color: gold, glow: goldGlow });
    spans.push({ text: ';', color: punct });
  }

  return {
    lineNumber: lineIdx + 2,
    spans,
    plainText: spans.map((s) => s.text).join(''),
  };
}

function buildFunctionHeaderLine(funcName: string): FormattedCodeLine {
  const spans: CodeSpan[] = [
    { text: 'export ', color: '#e58cff', glow: 'rgba(229, 140, 255, 0.62)' },
    { text: 'function ', color: '#c88cff', glow: 'rgba(200, 140, 255, 0.58)' },
    { text: funcName, color: '#fbbf24', glow: 'rgba(251, 191, 36, 0.58)' },
    { text: '() {', color: '#facc15', glow: 'rgba(250, 204, 21, 0.52)' },
  ];
  return {
    lineNumber: 1,
    spans,
    plainText: spans.map((s) => s.text).join(''),
  };
}

function buildClosingBraceLine(lineNumber: number): FormattedCodeLine {
  return {
    lineNumber,
    spans: [{ text: '}', color: '#facc15', glow: 'rgba(250, 204, 21, 0.60)' }],
    plainText: '}',
  };
}

function sliceSpans(spans: CodeSpan[], maxChars: number): CodeSpan[] {
  const out: CodeSpan[] = [];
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

function deriveTerminalOutput(cues: LyricCue[], funcName: string): string {
  for (const c of cues) {
    const lower = c.rawText.toLowerCase();
    if (lower.includes('terima kasih')) return 'terima kasih.';
    if (lower.includes('thank you')) return 'thank you.';
    if (lower.includes('love you')) return 'love you.';
  }
  if (cues.length > 0) {
    const lastWords = cues[cues.length - 1].rawText
      .replace(/[.,!?;:"'()]/g, '')
      .trim()
      .split(/\s+/)
      .slice(-3)
      .join(' ')
      .toLowerCase();
    if (lastWords.length >= 3) return `${lastWords}.`;
  }
  return `${funcName}.`;
}

function sampleBeatRhythm(
  analysis: AudioAnalysis | null,
  timeSec: number
): { parity: number; impulse: number; beatFloat: number } {
  const bpm = analysis?.bpm || 96;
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
          ? Math.max(0.24, Math.min(1.4, times[idx + 1] - times[idx]))
          : beatDur;
      return {
        parity: idx % 2 === 0 ? 1 : -1,
        impulse: Math.exp(-elapsed * 8.5),
        beatFloat: idx + clamp(elapsed / nextDur, 0, 1),
      };
    }
  }

  const beatFloat = Math.max(0, timeSec) / beatDur;
  const idx = Math.floor(beatFloat);
  const elapsed = (beatFloat - idx) * beatDur;
  return {
    parity: idx % 2 === 0 ? 1 : -1,
    impulse: Math.exp(-elapsed * 8.5),
    beatFloat,
  };
}

// ============================================================================
// ULTRA-LIGHTWEIGHT MOBILE-SAFE 3D WEBGL STAGE
// Uses a 3-Tier Pre-Filtered Optical Bokeh Pyramid (1-3 GPU fetches per pixel!)
// instead of heavy 16-tap per-pixel loops -> silky 60fps even on potato phones!
// ============================================================================

const CODE_PLANE_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vViewDepth;

  void main() {
    vUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vec4 mvPos = viewMatrix * worldPos;
    vViewDepth = -mvPos.z;
    gl_Position = projectionMatrix * mvPos;
  }
`;

const CODE_PLANE_FRAG = /* glsl */ `
  precision mediump float;

  uniform sampler2D uMapSharp;
  uniform sampler2D uMapMid;
  uniform sampler2D uMapDeep;
  uniform vec2 uFocusPos;
  uniform float uFocusDepth;
  uniform float uDofStrength;
  uniform float uActiveLineY;
  uniform float uLineWorldH;
  uniform float uRgbSplit;
  uniform float uGlobalBlur;
  uniform float uGlowBoost;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying float vViewDepth;

  void main() {
    // True 3D optical Circle of Confusion combining:
    // 1) Row distance from active focal line (with crisp active-line focal guard)
    // 2) True 3D camera depth distance (upper receding lines blur smoothly!)
    float lineDist = abs(vWorldPos.y - uActiveLineY) / max(0.18, uLineWorldH);
    float rowCoc = smoothstep(0.55, 3.6, lineDist);
    float depthCoc = clamp(abs(vViewDepth - uFocusDepth) / 2.6, 0.0, 1.0);
    float horizEdgeCoc = smoothstep(2.6, 7.6, abs(vWorldPos.x - uFocusPos.x)) * 0.36;

    float activeGuard = smoothstep(0.46, 0.90, lineDist);
    float coc = clamp((rowCoc * 0.72 + depthCoc * 0.48) * activeGuard + horizEdgeCoc * 0.5, 0.0, 1.0);
    coc = max(coc * uDofStrength, uGlobalBlur);

    vec4 col;
    if (coc < 0.03) {
      // Fast-path: single crisp texture fetch on the razor-sharp active line!
      if (uRgbSplit > 0.0001) {
        vec4 baseC = texture2D(uMapSharp, vUv);
        float rC = texture2D(uMapSharp, vUv + vec2(uRgbSplit, 0.0)).r;
        float bC = texture2D(uMapSharp, vUv - vec2(uRgbSplit, 0.0)).b;
        col = vec4(max(baseC.r, rC * 0.9), baseC.g, max(baseC.b, bC * 0.9), baseC.a);
      } else {
        col = texture2D(uMapSharp, vUv);
      }
    } else if (coc < 0.44) {
      // Tier 1 -> Tier 2 smooth optical rack-focus (only 2 fetches!)
      float t = smoothstep(0.03, 0.44, coc);
      vec4 sharp = texture2D(uMapSharp, vUv);
      vec4 mid = texture2D(uMapMid, vUv);
      col = mix(sharp, mid, t);
    } else {
      // Tier 2 -> Tier 3 creamy cinema macro bokeh (only 3 fetches, ZERO speckling!)
      float t = smoothstep(0.44, 1.0, coc);
      vec4 mid = texture2D(uMapMid, vUv);
      vec2 off = vec2(0.0045, 0.0055) * t;
      vec4 deepA = texture2D(uMapDeep, clamp(vUv + off, vec2(0.002), vec2(0.998)));
      vec4 deepB = texture2D(uMapDeep, clamp(vUv - off, vec2(0.002), vec2(0.998)));
      vec4 deep = (deepA + deepB) * 0.5;
      // Creamy bokeh highlight lift so glowing purple/cyan/coral tokens bloom softly
      deep.rgb *= 1.16;
      col = mix(mid, deep, t);
      col.rgb *= (1.0 - t * 0.14);
    }

    float luma = dot(col.rgb, vec3(0.299, 0.587, 0.114));
    col.rgb *= (1.0 + smoothstep(0.30, 0.95, luma) * 0.14 * uGlowBoost);

    if (col.a < 0.004) discard;
    gl_FragColor = col;
  }
`;

const GHOST_PLANE_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const GHOST_PLANE_FRAG = /* glsl */ `
  precision mediump float;
  uniform sampler2D uMap;
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    vec4 c = texture2D(uMap, vUv);
    c.a *= uOpacity;
    if (c.a < 0.004) discard;
    gl_FragColor = c;
  }
`;

const PARTICLE_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;
  uniform float uDriftSpeed;
  uniform float uSpanY;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;
    float travel = mod(pos.y + uTime * uDriftSpeed + aPhase * 1.7, uSpanY) - (uSpanY * 0.5);
    pos.y = travel;
    pos.x += sin(uTime * 0.65 + aPhase * 6.2831) * 0.14;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(1.2, -mvPos.z);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aSize * uPixelRatio * 180.0) / dist, 1.5, 190.0);

    float twinkle = 0.55 + 0.45 * sin(uTime * 2.1 + aPhase * 12.566);
    float normY = (travel + uSpanY * 0.5) / uSpanY;
    float edgeFade = smoothstep(0.0, 0.15, normY) * smoothstep(0.0, 0.15, 1.0 - normY);
    vColor = aColor;
    vAlpha = uOpacity * twinkle * edgeFade;
  }
`;

const DUST_FRAG = /* glsl */ `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d);
    if (r > 0.5) discard;
    float core = smoothstep(0.5, 0.05, r);
    gl_FragColor = vec4(vColor, core * core * vAlpha);
  }
`;

const BOKEH_ORB_FRAG = /* glsl */ `
  precision mediump float;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 d = gl_PointCoord - vec2(0.5);
    float r = length(d);
    if (r > 0.5) discard;
    float disc = smoothstep(0.5, 0.16, r);
    float inner = 0.72 + 0.28 * smoothstep(0.12, 0.42, r);
    gl_FragColor = vec4(vColor, disc * inner * vAlpha);
  }
`;

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return (
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (typeof window !== 'undefined' && window.innerWidth < 768)
  );
}

class Cinema3DWebGLStage {
  private renderer: THREE.WebGLRenderer | null = null;
  private available = false;
  private contextLost = false;
  private rebuildAttempts = 0;
  private forceFinishNext = true;
  private curW = 0;
  private curH = 0;

  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;

  // 2D Texture buffers are created INDEPENDENTLY of WebGL so they ALWAYS exist
  // even if WebGL fails, loses context, or falls back to 2D 3D-perspective projection!
  private codeCanvas: HTMLCanvasElement | null = null;
  private codeCtx: CanvasRenderingContext2D | null = null;
  private midCanvas: HTMLCanvasElement | null = null;
  private midCtx: CanvasRenderingContext2D | null = null;
  private deepCanvas: HTMLCanvasElement | null = null;
  private deepCtx: CanvasRenderingContext2D | null = null;
  private ghostCanvas: HTMLCanvasElement | null = null;

  private sharpTex: THREE.CanvasTexture | null = null;
  private midTex: THREE.CanvasTexture | null = null;
  private deepTex: THREE.CanvasTexture | null = null;
  private codeMaterial: THREE.ShaderMaterial | null = null;
  private codeMesh: THREE.Mesh | null = null;

  private ghostTexture: THREE.CanvasTexture | null = null;
  private ghostMaterial: THREE.ShaderMaterial | null = null;
  private ghostMesh: THREE.Mesh | null = null;

  private dustPoints: THREE.Points | null = null;
  private dustMaterial: THREE.ShaderMaterial | null = null;
  private bokehPoints: THREE.Points | null = null;
  private bokehMaterial: THREE.ShaderMaterial | null = null;
  private particleGroup: THREE.Group;

  // Dirty key so GPU texture upload ONLY runs when visible text/cursor actually changes (~10Hz vs 60Hz!)
  private lastTexKey = '';

  constructor() {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, VIRTUAL_W / VIRTUAL_H, 0.2, 120);
    this.particleGroup = new THREE.Group();
    this.scene.add(this.particleGroup);
  }

  public ensure2DBuffers(): boolean {
    if (this.codeCanvas && this.codeCtx && this.midCanvas && this.deepCanvas && this.ghostCanvas) {
      return true;
    }
    if (typeof document === 'undefined') return false;

    const mk2d = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const g = c.getContext('2d');
      if (g) {
        g.imageSmoothingEnabled = true;
        g.imageSmoothingQuality = 'high';
      }
      return { c, g };
    };

    if (!this.codeCanvas || !this.codeCtx) {
      const sharp = mk2d(TEX_W, TEX_H);
      this.codeCanvas = sharp.c;
      this.codeCtx = sharp.g;
    }
    if (!this.midCanvas || !this.midCtx) {
      const mid = mk2d(MID_W, MID_H);
      this.midCanvas = mid.c;
      this.midCtx = mid.g;
    }
    if (!this.deepCanvas || !this.deepCtx) {
      const deep = mk2d(DEEP_W, DEEP_H);
      this.deepCanvas = deep.c;
      this.deepCtx = deep.g;
    }
    if (!this.ghostCanvas) {
      const ghostSrc = document.createElement('canvas');
      ghostSrc.width = 512;
      ghostSrc.height = 512;
      const gsCtx = ghostSrc.getContext('2d');
      if (gsCtx) {
        gsCtx.clearRect(0, 0, 512, 512);
        gsCtx.font = `500 13px ${CODE_FONT}`;
        gsCtx.fillStyle = 'rgba(72, 122, 212, 0.9)';
        gsCtx.textBaseline = 'alphabetic';
        for (let i = 0; i < BG_GHOST_CODE_LINES.length; i++) {
          gsCtx.fillText(BG_GHOST_CODE_LINES[i], 28, 34 + i * 26);
        }
      }
      const ghostBlur = document.createElement('canvas');
      ghostBlur.width = 256;
      ghostBlur.height = 256;
      const gbCtx = ghostBlur.getContext('2d');
      if (gbCtx) {
        gbCtx.imageSmoothingEnabled = true;
        gbCtx.imageSmoothingQuality = 'high';
        gbCtx.drawImage(ghostSrc, 0, 0, 256, 256);
      }
      this.ghostCanvas = ghostBlur;
    }

    return Boolean(this.codeCtx);
  }

  private disposeWebGLOnly() {
    this.sharpTex?.dispose();
    this.midTex?.dispose();
    this.deepTex?.dispose();
    this.codeMaterial?.dispose();
    if (this.codeMesh) {
      this.scene.remove(this.codeMesh);
      this.codeMesh.geometry.dispose();
    }
    this.ghostTexture?.dispose();
    this.ghostMaterial?.dispose();
    if (this.ghostMesh) {
      this.scene.remove(this.ghostMesh);
      this.ghostMesh.geometry.dispose();
    }
    if (this.dustPoints) {
      this.particleGroup.remove(this.dustPoints);
      this.dustPoints.geometry.dispose();
    }
    this.dustMaterial?.dispose();
    if (this.bokehPoints) {
      this.particleGroup.remove(this.bokehPoints);
      this.bokehPoints.geometry.dispose();
    }
    this.bokehMaterial?.dispose();
    this.renderer?.dispose();

    this.sharpTex = null;
    this.midTex = null;
    this.deepTex = null;
    this.codeMaterial = null;
    this.codeMesh = null;
    this.ghostTexture = null;
    this.ghostMaterial = null;
    this.ghostMesh = null;
    this.dustPoints = null;
    this.dustMaterial = null;
    this.bokehPoints = null;
    this.bokehMaterial = null;
    this.renderer = null;
    this.available = false;
    this.curW = 0;
    this.curH = 0;
    this.lastTexKey = '';
  }

  public forceRebuildCompact(): boolean {
    this.disposeWebGLOnly();
    this.contextLost = false;
    this.forceFinishNext = true;
    return this.ensureInitialized(480, 854, true);
  }

  public ensureInitialized(outW: number, outH: number, compactOverride = false): boolean {
    if (typeof document === 'undefined') return false;
    this.ensure2DBuffers();

    // Detect silent WebGL context loss (common on Android Chrome when 1080p VideoEncoder allocates GPU memory)
    if (this.renderer) {
      const gl = this.renderer.getContext();
      if (this.contextLost || !gl || gl.isContextLost()) {
        this.disposeWebGLOnly();
        this.contextLost = false;
        this.rebuildAttempts++;
        if (this.rebuildAttempts > 2) {
          this.available = false;
          return false;
        }
        compactOverride = true;
      }
    }

    if (!this.renderer) {
      try {
        const renderer = new THREE.WebGLRenderer({
          antialias: false,
          alpha: true,
          depth: false,
          stencil: false,
          powerPreference: 'default',
          preserveDrawingBuffer: true,
        });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setClearColor(0x000000, 0);
        renderer.setPixelRatio(1);

        renderer.domElement.addEventListener(
          'webglcontextlost',
          (ev) => {
            ev.preventDefault();
            this.contextLost = true;
          },
          false
        );
        renderer.domElement.addEventListener(
          'webglcontextrestored',
          () => {
            this.contextLost = false;
            this.lastTexKey = '';
            this.forceFinishNext = true;
            if (this.sharpTex) this.sharpTex.needsUpdate = true;
            if (this.midTex) this.midTex.needsUpdate = true;
            if (this.deepTex) this.deepTex.needsUpdate = true;
            if (this.ghostTexture) this.ghostTexture.needsUpdate = true;
          },
          false
        );

        this.renderer = renderer;
        this.available = true;
        this.forceFinishNext = true;
        this.buildSceneObjects();
      } catch {
        this.available = false;
        return false;
      }
    }

    if (!this.available || !this.renderer) return false;

    // Cap internal WebGL buffer safely so 1080x1920 VideoEncoder export NEVER OOMs or evicts WebGL on Android!
    // Mobile: max 540x960 (3.5x less VRAM than 1080p); Desktop: max 720x1280 (2.25x less VRAM).
    const maxW = compactOverride ? 480 : isMobileDevice() ? 540 : 720;
    const maxH = compactOverride ? 854 : isMobileDevice() ? 960 : 1280;
    const scaleDown = Math.min(1, maxW / Math.max(1, outW), maxH / Math.max(1, outH));
    const targetW = clamp(Math.round(outW * scaleDown), 270, maxW);
    const targetH = clamp(Math.round(outH * scaleDown), 480, maxH);

    if (targetW !== this.curW || targetH !== this.curH) {
      this.curW = targetW;
      this.curH = targetH;
      this.renderer.setSize(targetW, targetH, false);
      this.camera.aspect = targetW / targetH;
      this.camera.updateProjectionMatrix();
      this.lastTexKey = '';
      this.forceFinishNext = true;
      if (this.sharpTex) this.sharpTex.needsUpdate = true;
      if (this.midTex) this.midTex.needsUpdate = true;
      if (this.deepTex) this.deepTex.needsUpdate = true;
      if (this.ghostTexture) this.ghostTexture.needsUpdate = true;
    }

    const gl = this.renderer.getContext();
    if (!gl || gl.isContextLost() || gl.drawingBufferWidth <= 0 || gl.drawingBufferHeight <= 0) {
      return false;
    }
    return true;
  }

  private buildSceneObjects() {
    if (!this.renderer || !this.codeCanvas || !this.midCanvas || !this.deepCanvas || !this.ghostCanvas) {
      return;
    }
    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());

    const bindTex = (c: HTMLCanvasElement, aniso = 1) => {
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      tex.magFilter = THREE.LinearFilter;
      if (aniso > 1) tex.anisotropy = aniso;
      tex.needsUpdate = true;
      return tex;
    };

    const sharpTex = bindTex(this.codeCanvas, maxAniso);
    const midTex = bindTex(this.midCanvas);
    const deepTex = bindTex(this.deepCanvas);

    this.sharpTex = sharpTex;
    this.midTex = midTex;
    this.deepTex = deepTex;

    const codeMat = new THREE.ShaderMaterial({
      uniforms: {
        uMapSharp: { value: sharpTex },
        uMapMid: { value: midTex },
        uMapDeep: { value: deepTex },
        uFocusPos: { value: new THREE.Vector2(3, -3) },
        uFocusDepth: { value: 6.8 },
        uDofStrength: { value: 1.0 },
        uActiveLineY: { value: -2.0 },
        uLineWorldH: { value: 0.50 },
        uRgbSplit: { value: 0.0 },
        uGlobalBlur: { value: 0.0 },
        uGlowBoost: { value: 1.0 },
      },
      vertexShader: CODE_PLANE_VERT,
      fragmentShader: CODE_PLANE_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.codeMaterial = codeMat;

    const codeGeo = new THREE.PlaneGeometry(PLANE_W, PLANE_H);
    const codeMesh = new THREE.Mesh(codeGeo, codeMat);
    // Anchor top-left pixel (0,0) to World (0,0,0) so pixel (x,y) == World (x*0.01, -y*0.01, 0)
    codeMesh.position.set(PLANE_W * 0.5, -PLANE_H * 0.5, 0);
    codeMesh.renderOrder = 2;
    this.codeMesh = codeMesh;
    this.scene.add(codeMesh);

    // 2. Pre-Softened 3D Background Ghost Code Plane (tiny 256x256 texture -> 1 single GPU fetch!)
    const ghostTex = bindTex(this.ghostCanvas);
    this.ghostTexture = ghostTex;

    const ghostMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: ghostTex },
        uOpacity: { value: 0.22 },
      },
      vertexShader: GHOST_PLANE_VERT,
      fragmentShader: GHOST_PLANE_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });
    this.ghostMaterial = ghostMat;

    const ghostGeo = new THREE.PlaneGeometry(12.8, 12.8);
    const ghostMesh = new THREE.Mesh(ghostGeo, ghostMat);
    ghostMesh.position.set(6.4, -5.1, -1.35);
    ghostMesh.renderOrder = 1;
    this.ghostMesh = ghostMesh;
    this.scene.add(ghostMesh);

    // 3. Lightweight 3D Floating Dust & Soft Bokeh Orbs
    this.buildParticleLayers();
  }

  private buildParticleLayers() {
    let seed = 73913;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };

    const dustCount = 74;
    const dustPos = new Float32Array(dustCount * 3);
    const dustSize = new Float32Array(dustCount);
    const dustPhase = new Float32Array(dustCount);
    const dustCol = new Float32Array(dustCount * 3);

    for (let i = 0; i < dustCount; i++) {
      const inRibbon = i < dustCount * 0.65;
      dustPos[i * 3] = inRibbon ? (rand() - 0.5) * 2.2 : (rand() - 0.5) * 8.5;
      dustPos[i * 3 + 1] = (rand() - 0.5) * 10.0;
      dustPos[i * 3 + 2] = (rand() - 0.35) * 3.8;
      dustSize[i] = inRibbon ? 0.065 + rand() * 0.11 : 0.05 + rand() * 0.095;
      dustPhase[i] = rand();

      const tinted = rand() > 0.62;
      dustCol[i * 3] = tinted ? 0.84 : 0.96;
      dustCol[i * 3 + 1] = tinted ? 0.78 : 0.98;
      dustCol[i * 3 + 2] = 1.0;
    }

    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    dustGeo.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
    dustGeo.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));
    dustGeo.setAttribute('aColor', new THREE.BufferAttribute(dustCol, 3));

    const dustMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uOpacity: { value: 0.78 },
        uDriftSpeed: { value: 0.30 },
        uSpanY: { value: 10.0 },
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: DUST_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const dustPts = new THREE.Points(dustGeo, dustMat);
    dustPts.frustumCulled = false;
    dustPts.renderOrder = 4;
    this.dustPoints = dustPts;
    this.dustMaterial = dustMat;
    this.particleGroup.add(dustPts);

    const orbCount = 10;
    const orbPos = new Float32Array(orbCount * 3);
    const orbSize = new Float32Array(orbCount);
    const orbPhase = new Float32Array(orbCount);
    const orbCol = new Float32Array(orbCount * 3);

    const orbColors = [
      [0.72, 0.58, 0.88],
      [0.54, 0.68, 0.94],
      [0.86, 0.78, 0.96],
      [0.62, 0.52, 0.84],
    ];

    for (let i = 0; i < orbCount; i++) {
      orbPos[i * 3] = (rand() - 0.5) * 7.2;
      orbPos[i * 3 + 1] = (rand() - 0.5) * 9.0;
      orbPos[i * 3 + 2] = -1.6 + rand() * 3.2;
      orbSize[i] = 1.3 + rand() * 2.2;
      orbPhase[i] = rand();

      const rgb = orbColors[i % orbColors.length];
      orbCol[i * 3] = rgb[0];
      orbCol[i * 3 + 1] = rgb[1];
      orbCol[i * 3 + 2] = rgb[2];
    }

    const orbGeo = new THREE.BufferGeometry();
    orbGeo.setAttribute('position', new THREE.BufferAttribute(orbPos, 3));
    orbGeo.setAttribute('aSize', new THREE.BufferAttribute(orbSize, 1));
    orbGeo.setAttribute('aPhase', new THREE.BufferAttribute(orbPhase, 1));
    orbGeo.setAttribute('aColor', new THREE.BufferAttribute(orbCol, 3));

    const orbMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uOpacity: { value: 0.17 },
        uDriftSpeed: { value: 0.12 },
        uSpanY: { value: 9.0 },
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: BOKEH_ORB_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const orbPts = new THREE.Points(orbGeo, orbMat);
    orbPts.frustumCulled = false;
    orbPts.renderOrder = 3;
    this.bokehPoints = orbPts;
    this.bokehMaterial = orbMat;
    this.particleGroup.add(orbPts);
  }

  public needsTextureRedraw(key: string): boolean {
    return key !== this.lastTexKey;
  }

  public getCodeContext(): CanvasRenderingContext2D | null {
    this.ensure2DBuffers();
    return this.codeCtx;
  }

  public get2DBuffers(): {
    sharp: HTMLCanvasElement | null;
    mid: HTMLCanvasElement | null;
    deep: HTMLCanvasElement | null;
    ghost: HTMLCanvasElement | null;
  } {
    this.ensure2DBuffers();
    return {
      sharp: this.codeCanvas,
      mid: this.midCanvas,
      deep: this.deepCanvas,
      ghost: this.ghostCanvas,
    };
  }

  public invalidateTextureKey() {
    this.lastTexKey = '';
  }

  public commitCodeTexture(key: string, buildBokehPyramid: boolean) {
    this.lastTexKey = key;
    if (this.sharpTex) {
      this.sharpTex.needsUpdate = true;
    }
    if (buildBokehPyramid && this.codeCanvas && this.midCtx && this.midCanvas && this.deepCtx) {
      this.midCtx.clearRect(0, 0, MID_W, MID_H);
      this.midCtx.drawImage(this.codeCanvas, 0, 0, MID_W, MID_H);
      if (this.midTex) this.midTex.needsUpdate = true;

      this.deepCtx.clearRect(0, 0, DEEP_W, DEEP_H);
      this.deepCtx.drawImage(this.midCanvas, 0, 0, DEEP_W, DEEP_H);
      if (this.deepTex) this.deepTex.needsUpdate = true;
    }
  }

  public render3D(params: {
    lookX: number;
    lookY: number;
    dist: number;
    yaw: number;
    pitch: number;
    roll: number;
    focusX: number;
    focusY: number;
    activeLineY: number;
    lineWorldH: number;
    dofStrength: number;
    rgbSplitUv: number;
    globalBlur: number;
    glowBoost: number;
    ghostOpacity: number;
    showDust: boolean;
    showBokehOrbs: boolean;
    dustOpacity: number;
    bokehOpacity: number;
    timeSec: number;
  }): HTMLCanvasElement | null {
    if (!this.renderer || !this.available || !this.codeMaterial || this.contextLost) return null;
    const gl = this.renderer.getContext();
    if (!gl || gl.isContextLost() || gl.drawingBufferWidth <= 0 || gl.drawingBufferHeight <= 0) {
      return null;
    }

    const cosPitch = Math.cos(params.pitch);
    const sinPitch = Math.sin(params.pitch);
    const sinYaw = Math.sin(params.yaw);
    const cosYaw = Math.cos(params.yaw);

    const horizDist = params.dist * cosPitch;
    const camX = params.lookX + horizDist * sinYaw;
    const camY = params.lookY - params.dist * sinPitch;
    const camZ = Math.max(0.7, horizDist * cosYaw);

    this.camera.position.set(camX, camY, camZ);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(params.lookX, params.lookY, 0);
    this.camera.rotateZ(params.roll);
    this.camera.updateMatrixWorld(true);

    const u = this.codeMaterial.uniforms;
    (u.uFocusPos.value as THREE.Vector2).set(params.focusX, params.focusY);
    u.uFocusDepth.value = params.dist;
    u.uDofStrength.value = params.dofStrength;
    u.uActiveLineY.value = params.activeLineY;
    u.uLineWorldH.value = params.lineWorldH;
    u.uRgbSplit.value = params.rgbSplitUv;
    u.uGlobalBlur.value = params.globalBlur;
    u.uGlowBoost.value = params.glowBoost;

    if (this.ghostMesh && this.ghostMaterial) {
      this.ghostMesh.visible = params.ghostOpacity > 0.01;
      this.ghostMesh.position.set(params.lookX + 1.2, params.lookY - 1.8, -1.35);
      this.ghostMaterial.uniforms.uOpacity.value = params.ghostOpacity;
    }

    this.particleGroup.position.set(params.lookX, params.lookY, 0);
    const scaleFactor = this.curH / 960;

    if (this.dustPoints && this.dustMaterial) {
      this.dustPoints.visible = params.showDust && params.dustOpacity > 0.01;
      this.dustMaterial.uniforms.uTime.value = params.timeSec;
      this.dustMaterial.uniforms.uPixelRatio.value = scaleFactor;
      this.dustMaterial.uniforms.uOpacity.value = params.dustOpacity;
    }

    if (this.bokehPoints && this.bokehMaterial) {
      this.bokehPoints.visible = params.showBokehOrbs && params.bokehOpacity > 0.01;
      this.bokehMaterial.uniforms.uTime.value = params.timeSec;
      this.bokehMaterial.uniforms.uPixelRatio.value = scaleFactor;
      this.bokehMaterial.uniforms.uOpacity.value = params.bokehOpacity;
    }

    this.renderer.render(this.scene, this.camera);
    // Guarantee GPU commands are submitted BEFORE Canvas2D.drawImage(webglCanvas) reads the buffer
    // (critical for tight non-rAF WebCodecs export loops on Android Chromium!)
    if (this.forceFinishNext) {
      gl.finish();
      this.forceFinishNext = false;
    } else {
      gl.flush();
    }
    return this.renderer.domElement;
  }

  public dispose() {
    this.disposeWebGLOnly();
  }
}

let sharedCinema3DStage: Cinema3DWebGLStage | null = null;

function getSharedCinema3DStage(): Cinema3DWebGLStage {
  if (!sharedCinema3DStage) {
    sharedCinema3DStage = new Cinema3DWebGLStage();
  }
  return sharedCinema3DStage;
}

export function releaseSharedCinema3DGpu(): void {
  if (sharedCinema3DStage) {
    sharedCinema3DStage.dispose();
  }
}

// ============================================================================
// CINEMA 3D CODE LYRIC RENDERER (6-DOF Spring Camera + Complete Outro)
// ============================================================================

export class Cinema3DCodeRenderer {
  private povCanvas: HTMLCanvasElement | null = null;
  private povCtx: CanvasRenderingContext2D | null = null;
  private renderingPovPass = false;

  // Second-order cinematic springs for silky 6-DOF 3D camera motion
  private lookXSpring: SpringState = { value: 2.2, velocity: 0 };
  private lookYSpring: SpringState = { value: -1.6, velocity: 0 };
  private distSpring: SpringState = { value: 6.8, velocity: 0 };
  private yawSpring: SpringState = { value: -0.22, velocity: 0 };
  private pitchSpring: SpringState = { value: 0.36, velocity: 0 };
  private rollSpring: SpringState = { value: 0.13, velocity: 0 };
  private smoothBeat = 0;
  private initialized = false;

  // Cached formatted lines + measured widths keyed by cue content & font size
  private cachedCuesKey = '';
  private cachedLines: FormattedCodeLine[] = [];
  private cachedMeasureKey = '';
  private cachedMaxLinePxWidth = 520;
  private cachedLineScales: number[] = [];

  // End-to-end WebGL -> Canvas2D pixel probe (runs on frame 0 & frame 5 of each session)
  // Auto-recovers or seamlessly falls back to true-3D Canvas2D projection if WebGL outputs blank pixels!
  private probeCanvas: HTMLCanvasElement | null = null;
  private probeCtx: CanvasRenderingContext2D | null = null;
  private sessionFrameCount = 0;
  private webglRebuildTried = false;
  private use2DFallback = false;

  public resetCamera() {
    this.initialized = false;
    this.smoothBeat = 0;
    this.lookXSpring = { value: 2.2, velocity: 0 };
    this.lookYSpring = { value: -1.6, velocity: 0 };
    this.distSpring = { value: 6.8, velocity: 0 };
    this.yawSpring = { value: -0.22, velocity: 0 };
    this.pitchSpring = { value: 0.36, velocity: 0 };
    this.rollSpring = { value: 0.13, velocity: 0 };
    this.sessionFrameCount = 0;
    this.webglRebuildTried = false;
    this.use2DFallback = false;
  }

  private probeCanvasHasPixels(src: HTMLCanvasElement): boolean {
    if (typeof document === 'undefined') return true;
    try {
      if (!this.probeCanvas) {
        const c = document.createElement('canvas');
        c.width = 24;
        c.height = 24;
        this.probeCanvas = c;
        this.probeCtx = c.getContext('2d', { willReadFrequently: true });
      }
      const pctx = this.probeCtx;
      if (!pctx) return true;
      pctx.clearRect(0, 0, 24, 24);
      pctx.drawImage(src, 0, 0, 24, 24);
      const data = pctx.getImageData(0, 0, 24, 24).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] > 6 && data[i] + data[i + 1] + data[i + 2] > 14) {
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  private getFormattedLines(cues: LyricCue[]): FormattedCodeLine[] {
    const key = cues.map((c) => `${c.id}:${c.rawText}`).join('|');
    if (key !== this.cachedCuesKey) {
      this.cachedCuesKey = key;
      this.cachedMeasureKey = '';
      this.cachedLines = cues.map((c, idx) => buildCinemaLyricLine(c.rawText, idx));
    }
    return this.cachedLines;
  }

  private ensurePovBuffer(): boolean {
    if (this.povCanvas && this.povCtx) return true;
    if (typeof document === 'undefined') return false;
    const c = document.createElement('canvas');
    c.width = VIRTUAL_W;
    c.height = VIRTUAL_H;
    const g = c.getContext('2d');
    if (!g) return false;
    this.povCanvas = c;
    this.povCtx = g;
    return true;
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
        cues.length > 0 ? cues[cues.length - 1].endTime : 32
      );

    // Optional standalone "Sudut Monitor" POV camera wrap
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
      projectMonitorPovCanvas(ctx, this.povCanvas!, outW, outH, timeSec, this.smoothBeat, {
        intensity: 0.94,
        zoomMult: 1.0,
        showGlassSheen: true,
        showBottomBezelShadow: true,
      });
      ctx.restore();
      return;
    }

    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    const tsInfo = fileNameToTsInfo(fileName);
    const funcLine = buildFunctionHeaderLine(tsInfo.funcName);
    const formattedCues = this.getFormattedLines(cues);
    const closingLine = buildClosingBraceLine(formattedCues.length + 2);
    const totalScriptLines = formattedCues.length + 2;

    // 1. GUARANTEED FINALE OUTRO TIMING:
    // Always reserve enough room (3.2s-4.6s) BEFORE video ends so:
    // (a) the last lyric finishes typing 100%,
    // (b) `}` types,
    // (c) 3D camera pulls back to show the ENTIRE code block,
    // (d) terminal slides in, types `$ node <file>.ts` AND `> <closing output>` 100% completely
    //     BEFORE any outro fade or end-of-video!
    const lastCue = cues.length > 0 ? cues[cues.length - 1] : null;
    const outroReserve =
      cs.videoOutroEffect !== 'none' ? Math.min(0.65, cs.videoTransitionDur * 0.45) : 0.25;
    const finaleFinishTime = Math.max(1.2, resolvedDuration - outroReserve);

    let finaleStart = Math.max(0.8, resolvedDuration - 3.8);
    let lastCueTypeDur = 2.0;

    if (lastCue) {
      const remainingFromLast = Math.max(0.8, resolvedDuration - lastCue.startTime);
      const desiredFinaleDur = clamp(resolvedDuration * 0.13, 3.3, 4.6);
      const naturalLastDur = Math.max(0.45, lastCue.endTime - lastCue.startTime);
      const naturalTypeDur =
        naturalLastDur * clamp(effects.typingSpeedFactor * 0.86, 0.50, 0.80);

      if (lastCue.startTime + naturalTypeDur + 0.25 + desiredFinaleDur <= resolvedDuration) {
        // Plenty of instrumental tail after last cue -> let last lyric type naturally!
        lastCueTypeDur = naturalTypeDur;
        finaleStart = Math.max(
          lastCue.startTime + lastCueTypeDur + 0.22,
          resolvedDuration - desiredFinaleDur
        );
      } else {
        // Last cue runs right up to the end of the song (like the 36.5s demo!) ->
        // split remaining window cleanly: ~38% finishes typing last lyric 100%, ~62% runs complete 3D pull-back + terminal outro!
        lastCueTypeDur = clamp(remainingFromLast * 0.36, 0.65, 2.2);
        finaleStart = lastCue.startTime + lastCueTypeDur + 0.16;
      }
    }

    const finaleSpan = Math.max(0.8, finaleFinishTime - finaleStart);
    const inFinale = cues.length > 0 && timeSec >= finaleStart;
    const finaleP = inFinale ? clamp((timeSec - finaleStart) / finaleSpan, 0, 1) : 0;

    let activeCueIdx = -1;
    for (let i = 0; i < cues.length; i++) {
      if (timeSec >= cues[i].startTime) {
        activeCueIdx = i;
      } else {
        break;
      }
    }

    const firstCueStart = cues.length > 0 ? cues[0].startTime : 1.0;
    const introDur = firstCueStart >= 0.45 ? Math.min(1.15, firstCueStart) : 0.42;
    const isIntroPhase = timeSec < introDur && activeCueIdx <= 0;

    let activeScriptRow = 0;
    if (inFinale) {
      activeScriptRow = totalScriptLines - 1;
    } else if (isIntroPhase) {
      activeScriptRow = 0;
    } else if (activeCueIdx >= 0) {
      activeScriptRow = activeCueIdx + 1;
    }

    const activeCue = activeCueIdx >= 0 ? cues[activeCueIdx] : null;
    const palette = THEME_PALETTES[activeCue?.theme || 'rose'];

    // 2. Audio Beat Dynamics
    const { beat, rms } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const rhythm = sampleBeatRhythm(analysis, timeSec);
    const snap = !this.initialized || Math.abs(dt) > 0.25 || dt < 0;
    const safeDt = Math.max(0.001, Math.min(0.08, dt));

    const combinedBeat = clamp(
      beat * 0.65 + rhythm.impulse * 0.35 * effects.beatSensitivity,
      0,
      1
    );
    this.smoothBeat = lerp(
      this.smoothBeat,
      combinedBeat,
      snap ? 1 : 1 - Math.exp(-safeDt * 12)
    );

    const activeDur = activeCue ? Math.max(0.45, activeCue.endTime - activeCue.startTime) : 3.0;
    const activeElapsed = activeCue ? Math.max(0, timeSec - activeCue.startTime) : 0;
    const activeProgress = clamp(activeElapsed / activeDur, 0, 1);
    const kf = evaluateCueKeyframes(activeCue?.keyframes, activeProgress);

    const pulse = computePulseDynamics(
      effects.beatCameraKick ? cs.pulseEffect : 'none',
      cs.pulseStrength * 0.42,
      this.smoothBeat,
      rhythm.impulse,
      rhythm.beatFloat
    );

    // 3. Character Typing Progression (always finishes 100% of every lyric line!)
    const headerTypeP = clamp(timeSec / Math.max(0.32, introDur), 0, 1);
    const headerVisibleChars = Math.max(
      1,
      Math.ceil(easeOutCubic(headerTypeP) * funcLine.plainText.length)
    );

    let activeLineVisibleChars = 0;
    let activeLineTypingP = 0;
    let isAtPauseHold = false;
    let holdP = 0;

    if (activeScriptRow === 0) {
      activeLineVisibleChars = headerVisibleChars;
      activeLineTypingP = headerTypeP;
    } else if (inFinale) {
      activeLineVisibleChars = finaleP > 0.02 ? 1 : 0;
      activeLineTypingP = clamp(finaleP / 0.12, 0, 1);
      isAtPauseHold = finaleP >= 0.12;
    } else if (activeCue && activeCueIdx >= 0) {
      const formatted = formattedCues[activeCueIdx];
      const fullLen = formatted.plainText.length;
      const isLastCue = activeCueIdx === cues.length - 1;
      // Brief 0.09s camera whip-return arrival lead so the left gutter & first word are always centered before typing races right
      const leadDelay = Math.min(0.09, activeDur * 0.08);
      const effElapsed = Math.max(0, activeElapsed - leadDelay);
      const baseTypeDur = isLastCue
        ? Math.max(0.45, lastCueTypeDur - leadDelay)
        : Math.max(0.28, activeDur * clamp(effects.typingSpeedFactor * 0.85, 0.50, 0.80) - leadDelay);
      const rawP = clamp(effElapsed / baseTypeDur, 0, 1);
      activeLineTypingP = rawP;
      activeLineVisibleChars = clamp(Math.ceil(rawP * fullLen), 1, fullLen);
      isAtPauseHold = rawP >= 0.985;
      if (isAtPauseHold) {
        holdP = clamp((effElapsed - baseTypeDur) / Math.max(0.22, activeDur - leadDelay - baseTypeDur), 0, 1);
      }
    }

    // Finale 3D Pull-Back Ramp (completes cleanly by finaleP = 0.46 so full code + terminal have plenty of room!)
    const zoomOutT = inFinale ? easeInOutCubic(clamp((finaleP - 0.10) / 0.36, 0, 1)) : 0;

    // 4. Adaptive Layout on Compact 1536x1024 Plane (fits ALL lines + FULL length with zero clipping!)
    const chromeTopY = 26;
    const firstLineBaseY = 152;
    const availH = TEX_H - firstLineBaseY - 34;
    const lineH = clamp(Math.floor(availH / Math.max(1, totalScriptLines)), 28, 52);
    const codeFontSize = Math.round(lineH * 0.59); // ~31px for 10-16 lines, ~27px for 18 lines

    const stage = getSharedCinema3DStage();
    const webglReady = stage.ensureInitialized(outW, outH);
    const tctx = stage.getCodeContext();

    // Measure & cache per-line font scales once per cues/fontSize change so ZERO lines ever overflow TEX_W!
    const measureKey = `${this.cachedCuesKey}|${tsInfo.funcName}|${codeFontSize}`;
    if (tctx && measureKey !== this.cachedMeasureKey) {
      this.cachedMeasureKey = measureKey;
      tctx.font = `600 ${codeFontSize}px ${CODE_FONT}`;
      const maxAvailW = TEX_W - CODE_START_X - INDENT_X - 48;
      let maxW = Math.max(380, tctx.measureText(funcLine.plainText).width);
      const scales: number[] = [];
      for (let i = 0; i < formattedCues.length; i++) {
        const rawW = tctx.measureText(formattedCues[i].plainText).width;
        const sc = rawW > maxAvailW ? maxAvailW / rawW : 1.0;
        scales.push(sc);
        const effW = INDENT_X + rawW * sc;
        if (effW > maxW) maxW = effW;
      }
      this.cachedLineScales = scales;
      this.cachedMaxLinePxWidth = maxW;
    }

    const maxLinePxWidth = this.cachedMaxLinePxWidth;
    const activeLineTexY = firstLineBaseY + activeScriptRow * lineH;

    // Measure current caret X quickly (single measureText call!)
    let caretTexX = CODE_START_X + 70;
    if (tctx) {
      if (activeScriptRow === 0) {
        tctx.font = `600 ${codeFontSize}px ${CODE_FONT}`;
        caretTexX =
          CODE_START_X +
          tctx.measureText(funcLine.plainText.slice(0, activeLineVisibleChars)).width;
      } else if (inFinale) {
        tctx.font = `600 ${codeFontSize}px ${CODE_FONT}`;
        caretTexX = CODE_START_X + tctx.measureText('}').width;
      } else if (activeCueIdx >= 0 && formattedCues[activeCueIdx]) {
        const lineScale = this.cachedLineScales[activeCueIdx] ?? 1.0;
        const effFont = Math.max(15, Math.round(codeFontSize * lineScale));
        tctx.font = `600 ${effFont}px ${CODE_FONT}`;
        const typed = formattedCues[activeCueIdx].plainText.slice(0, activeLineVisibleChars);
        caretTexX = CODE_START_X + INDENT_X + tctx.measureText(typed).width;
      }
    }

    const inOut = computeInOutTransform(
      cs.inOutEffect,
      activeElapsed,
      activeDur,
      activeCueIdx + 1 < cues.length
    );

    // 5. DIRTY-CACHED TEXTURE REDRAW (Only uploads when visible chars/row/blink/zoomOut actually change!)
    // Cuts CPU->GPU texture uploads by ~6x-10x on mobile devices!
    const glassFade = 1 - smoothstep(clamp((zoomOutT - 0.04) / 0.34, 0, 1));
    const caretBlinkBucket =
      isAtPauseHold || activeLineTypingP >= 0.99
        ? Math.round((0.42 + 0.58 * (0.5 + 0.5 * Math.sin(timeSec * 8.5))) * 5)
        : 5;
    const glassBucket = Math.round(glassFade * 16);
    const inOutActive =
      zoomOutT < 0.1 &&
      cs.inOutEffect !== 'typewriter' &&
      (Math.abs(inOut.offsetX) > 0.5 ||
        Math.abs(inOut.offsetY) > 0.5 ||
        Math.abs(inOut.scale - 1) > 0.01 ||
        cs.inOutEffect === 'wave-rise');
    const inOutKey = inOutActive ? Math.round(timeSec * 24) : 0;

    const texKey = `${measureKey}|r${activeScriptRow}|c${activeLineVisibleChars}|b${caretBlinkBucket}|g${glassBucket}|t${cs.gfxEditorTab ? 1 : 0}|f${inFinale ? 1 : 0}|z${Math.round(zoomOutT * 12)}|io${inOutKey}|op${Math.round(kf.textOpacity * 10)}`;

    if (tctx && stage.needsTextureRedraw(texKey)) {
      tctx.clearRect(0, 0, TEX_W, TEX_H);

      // Top VS Code Chrome
      if (cs.gfxEditorTab) {
        this.drawTopIdeChrome(
          tctx,
          CODE_START_X - 12,
          chromeTopY,
          tsInfo.tsFileName,
          tsInfo.funcName,
          1.0
        );
      }

      // Frosted Glass Active Row Strip
      if (glassFade > 0.01) {
        const stripX = 12;
        const stripW = TEX_W - 24;
        const stripH = Math.round(lineH * 0.94);
        const stripTop = activeLineTexY - Math.round(lineH * 0.66);

        tctx.save();
        tctx.globalAlpha = glassFade;
        const stripGrad = tctx.createLinearGradient(
          stripX,
          stripTop,
          stripX + stripW * 0.72,
          stripTop + stripH
        );
        stripGrad.addColorStop(0, 'rgba(186, 206, 240, 0.045)');
        stripGrad.addColorStop(0.38, 'rgba(218, 232, 255, 0.095)');
        stripGrad.addColorStop(0.82, 'rgba(168, 190, 232, 0.055)');
        stripGrad.addColorStop(1, 'rgba(120, 140, 180, 0.02)');
        tctx.fillStyle = stripGrad;
        tctx.fillRect(stripX, stripTop, stripW, stripH);

        tctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
        tctx.fillRect(stripX, stripTop, stripW, 1.3);
        tctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
        tctx.fillRect(stripX, stripTop + stripH - 1.3, stripW, 1.3);
        tctx.restore();
      }

      // Draw all typed lines up to activeScriptRow
      for (let row = 0; row < totalScriptLines; row++) {
        if (row > activeScriptRow && !inFinale) continue;

        const lineObj =
          row === 0
            ? funcLine
            : row === totalScriptLines - 1
              ? closingLine
              : formattedCues[row - 1];
        if (!lineObj) continue;

        const isCurrent = row === activeScriptRow;
        const distFromActive = Math.abs(activeScriptRow - row);
        const lineY = firstLineBaseY + row * lineH;
        const isIndented = row > 0 && row < totalScriptLines - 1;
        const xBase = CODE_START_X + (isIndented ? INDENT_X : 0);
        const lineScale = isIndented ? (this.cachedLineScales[row - 1] ?? 1.0) : 1.0;
        const effFontSize = Math.max(15, Math.round(codeFontSize * lineScale));

        const visibleChars =
          isCurrent && zoomOutT < 0.22 ? activeLineVisibleChars : lineObj.plainText.length;

        const macroAlpha = isCurrent
          ? inOut.alpha * lerp(kf.textOpacity, 1, zoomOutT)
          : clamp(0.92 - (distFromActive - 1) * 0.08, 0.44, 0.92);
        const lineAlpha = lerp(macroAlpha, 0.98, zoomOutT);

        this.drawCodeLineOnTexture(
          tctx,
          lineObj,
          xBase,
          GUTTER_X,
          lineY,
          effFontSize,
          visibleChars,
          isCurrent && glassFade > 0.12,
          lineAlpha,
          caretBlinkBucket / 5,
          effects,
          isCurrent && zoomOutT < 0.1 ? inOut : null,
          lerp(kf.glowScale, 0.72, zoomOutT),
          zoomOutT < 0.45 || isCurrent
        );
      }

      // Build the tiny 384x256 & 192x128 bokeh pyramid ONLY when optical blur is active
      const needPyramid = effects.softFocusOldLines && zoomOutT < 0.95;
      stage.commitCodeTexture(texKey, needPyramid);
    }

    // 6. MULTI-DIRECTIONAL 6-DOF 3D CINEMA CAMERA CHOREOGRAPHY
    const caretWX = caretTexX * PX_TO_WORLD;
    const activeLineWY = -activeLineTexY * PX_TO_WORLD;
    const lineWorldH = lineH * PX_TO_WORLD;

    const tiltAmt = effects.beatTiltSway ? effects.tiltIntensity : 0.45;
    const zoomUserMult = clamp(effects.cameraZoom / 1.08, 0.78, 1.32);

    // Calibrated macro distance (~15-17 chars visible across 9:16 screen so left text stays comfortably readable!)
    const baseMacroDist = (7.45 / zoomUserMult) * (lineH / 50);

    // Keep line number & first word centered on the left when a line begins,
    // and keep 70%+ of the viewport to the LEFT of the caret as it types rightward!
    const lineStartLookX = (CODE_START_X + 36) * PX_TO_WORLD;
    let macroLookX = Math.max(lineStartLookX, caretWX - 0.78);
    const macroLookY = activeLineWY + lineWorldH * 0.18;

    let targetRoll = -0.145;
    let targetYaw = 0.0;
    let targetPitch = 0.36;
    let macroDist = baseMacroDist;

    const tp = smoothstep(activeLineTypingP);
    const beatAccent =
      effects.motionMode === 'beat-sync' ? rhythm.parity * rhythm.impulse * 0.018 : 0;

    if (activeScriptRow === 0) {
      // Shot 0 (Intro `export function`): Clockwise slant (+roll) banking smoothly into CCW sweep
      const introSweep = smoothstep(headerTypeP);
      targetRoll = lerp(0.155, -0.075, introSweep) * clamp(tiltAmt, 0.45, 1.4);
      targetYaw = lerp(-0.24, 0.18, introSweep);
      targetPitch = lerp(0.34, 0.38, introSweep);
      macroDist = baseMacroDist * lerp(0.86, 1.0, introSweep);
      macroLookX = Math.max((CODE_START_X + 26) * PX_TO_WORLD, caretWX - 0.55);
    } else if (!inFinale) {
      // 6 distinct multi-directional 3D camera movements cycling per line:
      // alternates CCW & CW rolls, low-angle & high-angle crane pitch, left->right & right->left yaw orbits,
      // push-in & pull-back dollies, and smooth mid-line barrel twists!
      const shotIdx = (activeScriptRow - 1) % 6;
      const organicSway = Math.sin(timeSec * 0.78) * 0.018 + beatAccent;
      let shotDistMult = 1.0;

      if (shotIdx === 0) {
        // Shot 1: Classic Up-Right CCW Dutch Track + Low-Angle Pitch + Left->Right Orbit + Push-In
        targetRoll = lerp(-0.165, -0.130, tp) + organicSway;
        targetPitch = lerp(0.40, 0.34, tp);
        targetYaw = lerp(-0.22, 0.24, tp) + (isAtPauseHold ? holdP * 0.07 : 0);
        shotDistMult = lerp(1.03, 0.91, tp);
      } else if (shotIdx === 1) {
        // Shot 2: Opposite Clockwise CW Drift + High-Angle Top-Down Pitch + Right->Left Orbit + Pull-Back
        targetRoll = lerp(0.148, 0.115, tp) + organicSway;
        targetPitch = lerp(-0.24, -0.16, tp);
        targetYaw = lerp(0.24, -0.20, tp) - (isAtPauseHold ? holdP * 0.06 : 0);
        shotDistMult = lerp(0.93, 1.05, tp);
      } else if (shotIdx === 2) {
        // Shot 3: Dynamic Barrel-Twist Across 0° (CCW -> CW) + Leveling Tilt + Dramatic Macro Push-In
        targetRoll = lerp(-0.130, 0.108, tp) + organicSway;
        targetPitch = lerp(0.32, 0.10, tp);
        targetYaw = lerp(-0.18, 0.20, tp) + (isAtPauseHold ? holdP * 0.06 : 0);
        shotDistMult = lerp(1.08, 0.86, tp);
      } else if (shotIdx === 3) {
        // Shot 4: Steep Dramatic Up-Right CCW Bank + Deep Low-Angle Bokeh + Wide Left->Right Orbit
        targetRoll = lerp(-0.195, -0.155, tp) + organicSway;
        targetPitch = lerp(0.44, 0.38, tp);
        targetYaw = lerp(-0.26, 0.26, tp) + (isAtPauseHold ? holdP * 0.07 : 0);
        shotDistMult = lerp(0.99, 0.89, tp);
      } else if (shotIdx === 4) {
        // Shot 5: Bold Clockwise CW Crane-Up (Low -> High Pitch Flip) + Opposite Right->Left Sweep
        targetRoll = lerp(0.175, 0.125, tp) + organicSway;
        targetPitch = lerp(0.24, -0.22, tp);
        targetYaw = lerp(0.25, -0.22, tp) - (isAtPauseHold ? holdP * 0.06 : 0);
        shotDistMult = lerp(0.90, 1.04, tp);
      } else {
        // Shot 6: Reverse Twist (CW -> CCW) + Crane-Dive (High -> Low Pitch) + Subtle Push-In
        targetRoll = lerp(0.132, -0.148, tp) + organicSway;
        targetPitch = lerp(-0.22, 0.36, tp);
        targetYaw = lerp(0.18, -0.20, tp) + (isAtPauseHold ? holdP * 0.05 : 0);
        shotDistMult = lerp(1.04, 0.90, tp);
      }

      targetRoll *= clamp(tiltAmt, 0.4, 1.45);

      // Gentle Z-pull-back arc during rapid line-to-line whip-return + push-in on vocal sustain
      const horizJumpDist = Math.abs(macroLookX - this.lookXSpring.value);
      const whipPullBack = clamp(horizJumpDist * 0.24, 0, 1.65);
      const sustainPushIn = isAtPauseHold ? smoothstep(holdP) * 0.52 : 0;
      macroDist = baseMacroDist * shotDistMult + whipPullBack - sustainPushIn;

      if (!effects.cameraFollow) {
        macroLookX = (CODE_START_X + 165) * PX_TO_WORLD;
      }
    } else {
      // Closing brace `}` macro shot before pulling back cleanly to overview
      macroLookX = (CODE_START_X + 42) * PX_TO_WORLD;
      macroDist = baseMacroDist * 0.90;
      targetRoll = -0.155 * clamp(tiltAmt, 0.45, 1.4);
      targetYaw = -0.12;
      targetPitch = 0.34;
    }

    // Exact Finale 3D Overview framing (entire code block centered cleanly in upper 58% above terminal!)
    const fullBlockWidthW = (maxLinePxWidth + 92) * PX_TO_WORLD;
    const fullBlockHeightW = (totalScriptLines * lineH + 170) * PX_TO_WORLD;
    const fovTan = Math.tan(THREE.MathUtils.degToRad(36 * 0.5));
    const aspect = VIRTUAL_W / VIRTUAL_H;
    const distFitW = (fullBlockWidthW * 1.14) / (2 * fovTan * aspect);
    const distFitH = (fullBlockHeightW * 1.72) / (2 * fovTan);
    const overviewDist = clamp(Math.max(distFitW, distFitH, 15.5), 14.5, 42);

    const overviewLookX = (CODE_START_X + maxLinePxWidth * 0.47) * PX_TO_WORLD;
    const blockMidY =
      -((chromeTopY + firstLineBaseY + totalScriptLines * lineH) * 0.5) * PX_TO_WORLD;
    const overviewLookY = blockMidY - overviewDist * 0.135;

    const overviewRoll = -0.145 * clamp(tiltAmt, 0.5, 1.3);
    const overviewYaw = 0.095 + Math.sin(timeSec * 0.45) * 0.015;
    const overviewPitch = 0.195;

    const finalTargetLookX = lerp(macroLookX, overviewLookX, zoomOutT);
    const finalTargetLookY = lerp(macroLookY, overviewLookY, zoomOutT);
    const finalTargetDist = lerp(macroDist, overviewDist, zoomOutT);
    const finalTargetYaw = lerp(targetYaw, overviewYaw, zoomOutT);
    const finalTargetPitch = lerp(targetPitch, overviewPitch, zoomOutT);
    const finalTargetRoll = lerp(targetRoll, overviewRoll, zoomOutT);

    // Snappy whip-return when jumping back left to a new line, silky glide while tracking along a line!
    const horizDelta = Math.abs(finalTargetLookX - this.lookXSpring.value);
    const omegaLookX = inFinale ? 6.4 : horizDelta > 1.05 ? 14.2 : 8.4;
    const omegaLookY = inFinale ? 6.4 : 8.8;
    const omegaAng = inFinale ? 5.8 : 5.2;

    const camLookX = stepSpring(this.lookXSpring, finalTargetLookX, omegaLookX, 0.96, safeDt, snap);
    const camLookY = stepSpring(this.lookYSpring, finalTargetLookY, omegaLookY, 0.94, safeDt, snap);
    const camDist = stepSpring(
      this.distSpring,
      finalTargetDist,
      inFinale ? 6.0 : 5.8,
      0.92,
      safeDt,
      snap
    );
    const camYaw = stepSpring(this.yawSpring, finalTargetYaw, omegaAng, 0.90, safeDt, snap);
    const camPitch = stepSpring(this.pitchSpring, finalTargetPitch, omegaAng, 0.92, safeDt, snap);
    const camRoll = stepSpring(this.rollSpring, finalTargetRoll, omegaAng, 0.90, safeDt, snap);
    this.initialized = true;

    const videoTransMod = computeVideoTransitionCameraMod(timeSec, resolvedDuration, cs);
    const driftYaw = cs.cameraDrift ? Math.sin(timeSec * 0.85) * 0.06 : 0;
    const driftPitch = cs.cameraDrift ? Math.cos(timeSec * 0.72) * 0.04 : 0;
    const totalZoomScale =
      (1 + pulse.zoomKick * 0.36 * (1 - zoomOutT)) *
      videoTransMod.zoomMult *
      lerp(kf.zoomScale, 1, zoomOutT);
    const effectiveDist = camDist / Math.max(0.6, totalZoomScale);

    // 7. Deep Midnight Obsidian Background + Subtle Ambient Optical Wash
    if (cs.bgPreset !== 'obsidian' && cs.bgPreset !== 'pure-black') {
      drawCustomBackground(
        ctx,
        VIRTUAL_W,
        VIRTUAL_H,
        timeSec,
        this.smoothBeat,
        palette,
        cs,
        '#02040a'
      );
    } else {
      const bgGrad = ctx.createLinearGradient(0, 0, VIRTUAL_W, VIRTUAL_H);
      bgGrad.addColorStop(0, '#010308');
      bgGrad.addColorStop(0.5, '#040712');
      bgGrad.addColorStop(1, '#010207');
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    if (effects.ambientGlow) {
      const glowMult = clamp(kf.glowScale, 0.45, 1.8) * (1 - zoomOutT * 0.35);
      const washX = VIRTUAL_W * (0.52 + Math.sin(timeSec * 0.34) * 0.07);
      const washY = VIRTUAL_H * 0.49;
      const wash = ctx.createRadialGradient(washX, washY, 24, washX, washY, 410);
      wash.addColorStop(
        0,
        `rgba(62, 110, 214, ${clamp((0.14 + rms * 0.07 + this.smoothBeat * 0.05) * glowMult, 0.04, 0.24).toFixed(3)})`
      );
      wash.addColorStop(0.52, 'rgba(98, 56, 168, 0.065)');
      wash.addColorStop(1, 'rgba(2, 4, 10, 0)');
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    drawBackgroundGfx(ctx, VIRTUAL_W, VIRTUAL_H, timeSec, this.smoothBeat, palette, cs, false);

    // 8. RENDER ULTRA-FAST 3D WEBGL SCENE & COMPOSITE (WITH SELF-VERIFYING AUTO-RECOVERY & 3D 2D FALLBACK!)
    const dofStrength = effects.softFocusOldLines ? clamp(1 - zoomOutT * 1.05, 0, 1) : 0;
    const rgbSplitPx =
      (effects.beatRgbSplit && this.smoothBeat > 0.56
        ? (this.smoothBeat - 0.56) * 3.4 * (1 - zoomOutT)
        : 0) +
      kf.rgbSplit * 3.8 * (1 - zoomOutT);

    const renderParams = {
      lookX: camLookX + pulse.shakeX * 0.005 + videoTransMod.shakeX * 0.006,
      lookY: camLookY - pulse.bounceY * 0.004,
      dist: effectiveDist,
      yaw: camYaw + driftYaw,
      pitch: camPitch + driftPitch,
      roll: camRoll,
      focusX: caretWX,
      focusY: activeLineWY + lineWorldH * 0.18,
      activeLineY: activeLineWY + lineWorldH * 0.18,
      lineWorldH,
      dofStrength,
      rgbSplitUv: rgbSplitPx / TEX_W,
      globalBlur: clamp(kf.blurIntensity * 0.65 * (1 - zoomOutT), 0, 0.75),
      glowBoost: clamp(kf.glowScale, 0.6, 1.8),
      ghostOpacity: clamp(0.24 * (1 - zoomOutT * 0.72), 0, 0.26),
      showDust: effects.starfield && (cs.bgParticle === 'sparkle-bg' || cs.bgParticle === 'snow'),
      showBokehOrbs: effects.ambientGlow,
      dustOpacity: clamp(0.84 * (1 - zoomOutT * 0.42), 0.12, 0.9),
      bokehOpacity: clamp((0.18 + this.smoothBeat * 0.05) * (1 - zoomOutT * 0.55), 0.04, 0.28),
      timeSec,
    };

    const frameIdx = this.sessionFrameCount++;
    const shouldProbe = frameIdx === 0 || frameIdx === 5;

    let drewWebGL = false;
    if (webglReady && !this.use2DFallback) {
      let webglCanvas = stage.render3D(renderParams);

      // End-to-end verification on frame 0 and frame 5 (after VideoFrame/MediaCodec warmup):
      // Catches both initial AND delayed WebGL blank readbacks during Android 1080p export!
      if (webglCanvas && shouldProbe) {
        if (!this.probeCanvasHasPixels(webglCanvas)) {
          if (!this.webglRebuildTried) {
            this.webglRebuildTried = true;
            if (stage.forceRebuildCompact()) {
              stage.commitCodeTexture(texKey, effects.softFocusOldLines && zoomOutT < 0.95);
              webglCanvas = stage.render3D(renderParams);
              if (!webglCanvas || !this.probeCanvasHasPixels(webglCanvas)) {
                this.use2DFallback = true;
                webglCanvas = null;
              }
            } else {
              this.use2DFallback = true;
              webglCanvas = null;
            }
          } else {
            this.use2DFallback = true;
            webglCanvas = null;
          }
        }
      }

      if (webglCanvas && !this.use2DFallback) {
        ctx.drawImage(webglCanvas, 0, 0, VIRTUAL_W, VIRTUAL_H);
        drewWebGL = true;
      }
    }

    // Guaranteed true-3D perspective Canvas2D fallback if WebGL is unavailable or failed readback!
    if (!drewWebGL) {
      const bufs = stage.get2DBuffers();
      this.render3DCanvas2DFallback(ctx, bufs, renderParams);
    }

    // Optional non-default user particle presets
    if (
      effects.starfield &&
      cs.bgParticle !== 'none' &&
      cs.bgParticle !== 'sparkle-bg' &&
      cs.bgParticle !== 'snow'
    ) {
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
        36
      );
    }

    if (cs.textSparkles && cs.sparkleStyle !== 'none' && !inFinale && activeCue) {
      drawTextSparkles(
        ctx,
        VIRTUAL_W * 0.22,
        VIRTUAL_W * 0.76,
        VIRTUAL_H * 0.5,
        34,
        activeCue.rawText.slice(0, Math.min(16, activeLineVisibleChars)),
        timeSec,
        this.smoothBeat,
        palette,
        { ...cs, sparkleIntensity: cs.sparkleIntensity * 0.5 }
      );
    }

    // 9. COMPLETE FINALE INTEGRATED TERMINAL OUTRO
    // Enters cleanly at finaleP = 0.26 -> command finishes at 0.64 -> output finishes 100% by 0.88!
    if (inFinale && finaleP > 0.24 && effects.terminalBar) {
      const termEnterP = easeOutCubic(clamp((finaleP - 0.24) / 0.20, 0, 1));
      const cmdTypeP = clamp((finaleP - 0.36) / 0.28, 0, 1);
      const outTypeP = clamp((finaleP - 0.64) / 0.24, 0, 1);
      const outputText = deriveTerminalOutput(cues, tsInfo.funcName);
      this.drawFinaleTerminal(
        ctx,
        tsInfo.tsFileName,
        outputText,
        termEnterP,
        cmdTypeP,
        outTypeP,
        timeSec
      );
    }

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

    // 10. Deep Cinema Radial Vignette
    if (effects.scanlinesVignette) {
      const vig = ctx.createRadialGradient(
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.48,
        VIRTUAL_W * 0.28,
        VIRTUAL_W * 0.5,
        VIRTUAL_H * 0.5,
        VIRTUAL_H * 0.68
      );
      vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
      vig.addColorStop(0.68, 'rgba(2, 4, 10, 0.34)');
      vig.addColorStop(1, 'rgba(1, 2, 6, 0.86)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);
    }

    // 11. Intro / Outro Video Transition Overlay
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
   * True 3D perspective-projected Canvas2D fallback renderer.
   * Uses the EXACT same 6-DOF camera basis (lookX/lookY/dist/yaw/pitch/roll + 36° FOV),
   * 2x28 projective strip mesh, and 3-tier optical DOF bokeh buffers (`sharp`/`mid`/`deep`)
   * so exported videos remain 100% crisp and 3D even if a mobile GPU loses WebGL during encoding!
   */
  private render3DCanvas2DFallback(
    ctx: CanvasRenderingContext2D,
    bufs: {
      sharp: HTMLCanvasElement | null;
      mid: HTMLCanvasElement | null;
      deep: HTMLCanvasElement | null;
      ghost: HTMLCanvasElement | null;
    },
    p: {
      lookX: number;
      lookY: number;
      dist: number;
      yaw: number;
      pitch: number;
      roll: number;
      activeLineY: number;
      lineWorldH: number;
      dofStrength: number;
      globalBlur: number;
      ghostOpacity: number;
      showDust: boolean;
      showBokehOrbs: boolean;
      dustOpacity: number;
      bokehOpacity: number;
      timeSec: number;
    }
  ) {
    const cosPitch = Math.cos(p.pitch);
    const sinPitch = Math.sin(p.pitch);
    const sinYaw = Math.sin(p.yaw);
    const cosYaw = Math.cos(p.yaw);

    const horizDist = p.dist * cosPitch;
    const camX = p.lookX + horizDist * sinYaw;
    const camY = p.lookY - p.dist * sinPitch;
    const camZ = Math.max(0.7, horizDist * cosYaw);

    // Build exact camera orthonormal basis matching THREE.PerspectiveCamera + lookAt + rotateZ(roll)
    let fx = p.lookX - camX;
    let fy = p.lookY - camY;
    let fz = -camZ;
    const fLen = Math.hypot(fx, fy, fz) || 1;
    fx /= fLen;
    fy /= fLen;
    fz /= fLen;

    // right0 = normalize(cross(forward, (0, 1, 0))) = (-fz, 0, fx)
    let r0x = -fz;
    let r0y = 0;
    let r0z = fx;
    const r0Len = Math.hypot(r0x, r0y, r0z) || 1;
    r0x /= r0Len;
    r0y /= r0Len;
    r0z /= r0Len;

    // up0 = cross(right0, forward)
    const u0x = r0y * fz - r0z * fy;
    const u0y = r0z * fx - r0x * fz;
    const u0z = r0x * fy - r0y * fx;

    const cR = Math.cos(p.roll);
    const sR = Math.sin(p.roll);
    const rx = r0x * cR + u0x * sR;
    const ry = r0y * cR + u0y * sR;
    const rz = r0z * cR + u0z * sR;
    const ux = -r0x * sR + u0x * cR;
    const uy = -r0y * sR + u0y * cR;
    const uz = -r0z * sR + u0z * cR;

    const focal = (VIRTUAL_H * 0.5) / Math.tan(THREE.MathUtils.degToRad(36 * 0.5));

    const project = (wx: number, wy: number, wz: number) => {
      const dx = wx - camX;
      const dy = wy - camY;
      const dz = wz - camZ;
      const cz = dx * fx + dy * fy + dz * fz;
      if (cz <= 0.25) return null;
      const cx = dx * rx + dy * ry + dz * rz;
      const cy = dx * ux + dy * uy + dz * uz;
      return {
        sx: VIRTUAL_W * 0.5 + (cx / cz) * focal,
        sy: VIRTUAL_H * 0.5 - (cy / cz) * focal,
        cz,
      };
    };

    const drawQuadCell = (
      src: HTMLCanvasElement,
      sx0: number,
      sy0: number,
      sw: number,
      sh: number,
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      alpha = 1
    ) => {
      if (sw < 1 || sh < 1 || alpha <= 0.01) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.transform(
        (x1 - x0) / sw,
        (y1 - y0) / sw,
        (x2 - x0) / sh,
        (y2 - y0) / sh,
        x0,
        y0
      );
      ctx.drawImage(src, sx0, sy0, sw, sh, 0, 0, sw + 0.65, sh + 0.65);
      ctx.restore();
    };

    // 1. Background 3D Ghost Code Layer
    if (bufs.ghost && p.ghostOpacity > 0.01) {
      const gHalf = 6.4;
      const gx = p.lookX + 1.2;
      const gy = p.lookY - 1.8;
      const gz = -1.35;
      const gTL = project(gx - gHalf, gy + gHalf, gz);
      const gTR = project(gx + gHalf, gy + gHalf, gz);
      const gBL = project(gx - gHalf, gy - gHalf, gz);
      if (gTL && gTR && gBL) {
        drawQuadCell(
          bufs.ghost,
          0,
          0,
          bufs.ghost.width,
          bufs.ghost.height,
          gTL.sx,
          gTL.sy,
          gTR.sx,
          gTR.sy,
          gBL.sx,
          gBL.sy,
          p.ghostOpacity
        );
      }
    }

    // 2. Main 3D Code Plane with True Perspective Foreshortening & 3-Tier Optical DOF
    if (bufs.sharp) {
      const cols = 3;
      const rows = 28;
      for (let r = 0; r < rows; r++) {
        const v0 = r / rows;
        const v1 = (r + 1) / rows;
        const wyTop = -v0 * PLANE_H;
        const wyBot = -v1 * PLANE_H;
        const wyMid = (wyTop + wyBot) * 0.5;

        const lineDist = Math.abs(wyMid - p.activeLineY) / Math.max(0.18, p.lineWorldH);
        const rowCoc = smoothstep((lineDist - 0.55) / 3.05);
        const activeGuard = smoothstep((lineDist - 0.46) / 0.44);

        for (let c = 0; c < cols; c++) {
          const u0 = c / cols;
          const u1 = (c + 1) / cols;
          const wxL = u0 * PLANE_W;
          const wxR = u1 * PLANE_W;

          const pTL = project(wxL, wyTop, 0);
          const pTR = project(wxR, wyTop, 0);
          const pBL = project(wxL, wyBot, 0);
          if (!pTL || !pTR || !pBL) continue;

          const minX = Math.min(pTL.sx, pTR.sx, pBL.sx);
          const maxX = Math.max(pTL.sx, pTR.sx, pBL.sx);
          const minY = Math.min(pTL.sy, pTR.sy, pBL.sy);
          const maxY = Math.max(pTL.sy, pTR.sy, pBL.sy);
          if (maxX < -80 || minX > VIRTUAL_W + 80 || maxY < -80 || minY > VIRTUAL_H + 80) {
            continue;
          }

          const avgDepth = (pTL.cz + pTR.cz + pBL.cz) / 3;
          const depthCoc = clamp(Math.abs(avgDepth - p.dist) / 2.6, 0, 1);
          let coc = clamp((rowCoc * 0.72 + depthCoc * 0.48) * activeGuard, 0, 1);
          coc = Math.max(coc * p.dofStrength, p.globalBlur);

          let src = bufs.sharp;
          let alpha = 1.0;
          if (coc >= 0.48 && bufs.deep) {
            src = bufs.deep;
            alpha = 0.88;
          } else if (coc >= 0.16 && bufs.mid) {
            src = bufs.mid;
            alpha = 0.94;
          }

          const sx0 = u0 * src.width;
          const sy0 = v0 * src.height;
          const sw = (u1 - u0) * src.width;
          const sh = (v1 - v0) * src.height;
          drawQuadCell(src, sx0, sy0, sw, sh, pTL.sx, pTL.sy, pTR.sx, pTR.sy, pBL.sx, pBL.sy, alpha);
        }
      }
    }

    // 3. Soft 3D Bokeh Orbs & Floating Dust Particles (exact 3D parallax!)
    if ((p.showBokehOrbs && p.bokehOpacity > 0.01) || (p.showDust && p.dustOpacity > 0.01)) {
      let seed = 73913;
      const rand = () => {
        seed = (seed * 16807) % 2147483647;
        return seed / 2147483647;
      };

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      if (p.showDust && p.dustOpacity > 0.01) {
        for (let i = 0; i < 48; i++) {
          const inRibbon = i < 32;
          const bx = (inRibbon ? (rand() - 0.5) * 2.2 : (rand() - 0.5) * 8.5);
          const by = (rand() - 0.5) * 10.0;
          const bz = (rand() - 0.35) * 3.8;
          const size = inRibbon ? 0.065 + rand() * 0.11 : 0.05 + rand() * 0.095;
          const phase = rand();
          const tinted = rand() > 0.62;

          const spanY = 10.0;
          const travel = ((((by + p.timeSec * 0.30 + phase * 1.7) % spanY) + spanY) % spanY) - spanY * 0.5;
          const wx = p.lookX + bx + Math.sin(p.timeSec * 0.65 + phase * 6.2831) * 0.14;
          const wy = p.lookY + travel;
          const proj = project(wx, wy, bz);
          if (!proj) continue;

          const rad = clamp((size * 95) / Math.max(1.2, proj.cz), 1.0, 5.5);
          const twinkle = 0.55 + 0.45 * Math.sin(p.timeSec * 2.1 + phase * 12.566);
          const alpha = clamp(p.dustOpacity * twinkle * 0.72, 0, 0.85);
          ctx.globalAlpha = alpha;
          ctx.fillStyle = tinted ? '#d6c7ff' : '#f5f9ff';
          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (p.showBokehOrbs && p.bokehOpacity > 0.01) {
        const orbPalette = ['#b894e0', '#8aadf0', '#dbc7f5', '#9e85d6'];
        for (let i = 0; i < 8; i++) {
          const bx = (rand() - 0.5) * 7.2;
          const by = (rand() - 0.5) * 9.0;
          const bz = -1.6 + rand() * 3.2;
          const size = 1.3 + rand() * 2.2;
          const phase = rand();
          const spanY = 9.0;
          const travel = ((((by + p.timeSec * 0.12 + phase * 1.7) % spanY) + spanY) % spanY) - spanY * 0.5;
          const proj = project(p.lookX + bx, p.lookY + travel, bz);
          if (!proj) continue;

          const rad = clamp((size * 95) / Math.max(1.2, proj.cz), 14, 72);
          ctx.globalAlpha = clamp(p.bokehOpacity * 0.65, 0.02, 0.22);
          ctx.fillStyle = orbPalette[i % orbPalette.length];
          ctx.beginPath();
          ctx.arc(proj.sx, proj.sy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  private drawTopIdeChrome(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    tsFileName: string,
    funcName: string,
    alpha: number
  ) {
    ctx.save();
    ctx.globalAlpha = clamp(alpha, 0, 1);

    ctx.font = `600 19px ${CODE_FONT}`;
    const nameW = ctx.measureText(tsFileName).width;
    const tabW = Math.max(185, nameW + 86);
    const tabH = 42;

    roundRectPath(ctx, x, y, tabW, tabH, 9);
    ctx.fillStyle = 'rgba(24, 28, 42, 0.90)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = 'rgba(229, 140, 255, 0.42)';
    ctx.fillRect(x + 9, y, tabW - 18, 1.8);

    // Blue TS square badge
    roundRectPath(ctx, x + 14, y + 11, 21, 20, 4);
    ctx.fillStyle = '#3178c6';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 11px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText('TS', x + 18, y + 21.5);

    // Tab filename
    ctx.fillStyle = '#f8fafc';
    ctx.font = `600 18px ${CODE_FONT}`;
    ctx.fillText(tsFileName, x + 43, y + 22);

    // Golden unsaved dot
    ctx.beginPath();
    ctx.arc(x + tabW - 20, y + 21, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = '#fbbf24';
    ctx.fill();

    // Dimmed sibling tab (`README.md`)
    ctx.fillStyle = 'rgba(148, 163, 184, 0.36)';
    ctx.font = `500 18px ${CODE_FONT}`;
    ctx.fillText('README.md', x + tabW + 24, y + 22);

    // Breadcrumb row
    const crumbY = y + tabH + 29;
    let cx = x + 4;
    const crumbs: { text: string; color: string; italic?: boolean }[] = [
      { text: 'src', color: 'rgba(148, 163, 184, 0.68)' },
      { text: '  >  ', color: 'rgba(100, 116, 139, 0.52)' },
      { text: tsFileName, color: 'rgba(203, 213, 225, 0.78)' },
      { text: '  >  ', color: 'rgba(100, 116, 139, 0.52)' },
      { text: 'ƒ ', color: '#c084fc', italic: true },
      { text: funcName, color: 'rgba(226, 232, 240, 0.84)' },
    ];
    for (const seg of crumbs) {
      ctx.font = `${seg.italic ? 'italic ' : ''}500 15px ${CODE_FONT}`;
      ctx.fillStyle = seg.color;
      ctx.fillText(seg.text, cx, crumbY);
      cx += ctx.measureText(seg.text).width;
    }

    ctx.restore();
  }

  private drawCodeLineOnTexture(
    ctx: CanvasRenderingContext2D,
    line: FormattedCodeLine,
    codeX: number,
    gutterX: number,
    lineY: number,
    fontSize: number,
    visibleChars: number,
    showCaret: boolean,
    baseAlpha: number,
    caretBlinkAlpha: number,
    effects: EffectSettings,
    inOut: ReturnType<typeof computeInOutTransform> | null,
    glowScale: number,
    showLineNumber: boolean
  ) {
    const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
    const visSpans = sliceSpans(line.spans, visibleChars);

    ctx.save();
    ctx.textBaseline = 'alphabetic';

    if (inOut) {
      const anchorX = codeX + 110;
      ctx.translate(anchorX + inOut.offsetX * 0.68, lineY + inOut.offsetY * 0.68);
      ctx.scale(inOut.scale, inOut.scale);
      ctx.translate(-anchorX, -lineY);
    }

    // Left Gutter Line Number
    if (showLineNumber) {
      ctx.save();
      ctx.globalAlpha = clamp(baseAlpha * (showCaret ? 0.80 : 0.42), 0, 1);
      ctx.font = `500 ${Math.max(12, Math.round(fontSize * 0.56))}px ${CODE_FONT}`;
      ctx.fillStyle = showCaret ? '#cbd5e1' : '#64748b';
      ctx.textAlign = 'right';
      ctx.fillText(String(line.lineNumber), gutterX + 10, lineY - 2);
      ctx.restore();
    }

    ctx.font = `600 ${fontSize}px ${CODE_FONT}`;
    const useWave = Boolean(showCaret && inOut && cs.inOutEffect === 'wave-rise');
    let curX = codeX;
    let charIdx = 0;

    for (const span of visSpans) {
      const w = ctx.measureText(span.text).width;

      // Zero-shadowBlur GPU-fast luminous neon halo (instant on budget Android phones!)
      if (span.glow) {
        const haloAlpha = clamp(baseAlpha * (showCaret ? 0.30 : 0.22) * glowScale, 0, 0.52);
        const spread = showCaret ? 2.1 : 1.6;
        ctx.fillStyle = span.color;
        ctx.globalAlpha = haloAlpha;
        ctx.fillText(span.text, curX - spread, lineY);
        ctx.fillText(span.text, curX + spread, lineY);
        ctx.fillText(span.text, curX, lineY - spread * 0.85);
        ctx.fillText(span.text, curX, lineY + spread * 0.85);
        if (showCaret) {
          ctx.globalAlpha = haloAlpha * 0.45;
          ctx.fillText(span.text, curX - spread * 1.9, lineY - spread);
          ctx.fillText(span.text, curX + spread * 1.9, lineY + spread);
        }
      }

      // Crisp Core Glyph Pass
      ctx.globalAlpha = clamp(baseAlpha, 0, 1);
      ctx.fillStyle = span.color;
      if (useWave && inOut) {
        let lx = curX;
        for (let c = 0; c < span.text.length; c++) {
          const ch = span.text[c];
          const wy = Math.sin(inOut.wavePhase - charIdx * 0.45) * 4.0;
          ctx.fillText(ch, lx, lineY + wy);
          lx += ctx.measureText(ch).width;
          charIdx++;
        }
      } else {
        ctx.fillText(span.text, curX, lineY);
        charIdx += span.text.length;
      }
      curX += w;
    }

    // Blazing Luminous White Vertical Typing Caret `|` (zero shadowBlur -> multi-rect optical halo!)
    if (showCaret) {
      const caretX = curX + 3;
      const caretH = Math.round(fontSize * 1.16);
      const caretY = lineY - Math.round(fontSize * 0.88);
      const caretW = Math.max(2.6, fontSize * 0.09);
      const a = clamp(baseAlpha * caretBlinkAlpha, 0, 1);

      ctx.fillStyle = '#bae6fd';
      ctx.globalAlpha = a * 0.16;
      ctx.fillRect(caretX - 6, caretY - 5, caretW + 12, caretH + 10);
      ctx.globalAlpha = a * 0.34;
      ctx.fillRect(caretX - 2.5, caretY - 2, caretW + 5, caretH + 4);

      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = a;
      ctx.fillRect(caretX, caretY, caretW, caretH);
    }

    ctx.restore();
  }

  private drawFinaleTerminal(
    ctx: CanvasRenderingContext2D,
    tsFileName: string,
    outputText: string,
    enterP: number,
    cmdTypeP: number,
    outTypeP: number,
    timeSec: number
  ) {
    const slideY = (1 - enterP) * 76;
    const panelX = 46;
    const panelW = VIRTUAL_W - 92;
    const tabsY = 918 + slideY;
    const boxY = 948 + slideY;
    const boxH = 196;

    ctx.save();
    ctx.globalAlpha = clamp(enterP, 0, 1);

    // Top Terminal Tabs (`PROBLEMS   OUTPUT   TERMINAL`)
    ctx.font = `600 14px ${CODE_FONT}`;
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    ctx.fillText('PROBLEMS', panelX + 22, tabsY);
    ctx.fillText('OUTPUT', panelX + 124, tabsY);

    ctx.fillStyle = '#f8fafc';
    ctx.fillText('TERMINAL', panelX + 206, tabsY);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(panelX + 204, tabsY + 8, 76, 1.8);

    // Dark Rounded Terminal Card
    roundRectPath(ctx, panelX, boxY, panelW, boxH, 12);
    ctx.fillStyle = 'rgba(7, 9, 16, 0.95)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Line 1: `$ node <filename>.ts`
    const fullCmd = `node ${tsFileName}`;
    const cmdChars = Math.min(fullCmd.length, Math.ceil(easeOutCubic(cmdTypeP) * fullCmd.length));
    const visibleCmd = fullCmd.slice(0, cmdChars);

    ctx.font = `500 22px ${CODE_FONT}`;
    const line1Y = boxY + 62;
    ctx.fillStyle = '#64748b';
    ctx.fillText('$', panelX + 26, line1Y);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillText(visibleCmd, panelX + 52, line1Y);

    if (outTypeP <= 0.01) {
      const cmdEndX = panelX + 52 + ctx.measureText(visibleCmd).width + 4;
      const blink = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(timeSec * 10));
      ctx.globalAlpha = clamp(enterP * blink, 0, 1);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(cmdEndX, line1Y - 19, 10, 23);
    }

    // Line 2: `> terima kasih.█`
    if (outTypeP > 0.01) {
      const outChars = Math.min(
        outputText.length,
        Math.max(1, Math.ceil(easeOutCubic(outTypeP) * outputText.length))
      );
      const visibleOut = outputText.slice(0, outChars);
      const line2Y = boxY + 108;

      ctx.globalAlpha = clamp(enterP, 0, 1);
      ctx.fillStyle = '#64748b';
      ctx.fillText('>', panelX + 26, line2Y);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(visibleOut, panelX + 52, line2Y);

      const outEndX = panelX + 52 + ctx.measureText(visibleOut).width + 4;
      const blink = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(timeSec * 8.5));
      ctx.globalAlpha = clamp(enterP * blink, 0, 1);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(outEndX, line2Y - 19, 11, 23);
    }

    ctx.restore();
  }
}
