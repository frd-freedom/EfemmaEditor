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
} from './customFxLayer';

const VIRTUAL_W = 720;
const VIRTUAL_H = 1280;

const CODE_FONT =
  '"JetBrains Mono", "DejaVu Sans Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
const UI_FONT =
  '"Plus Jakarta Sans", "Noto Sans", -apple-system, BlinkMacSystemFont, sans-serif';

// Exact Pastel Sakura-Light VS Code Palette sampled from reference video
const PAL = {
  bgCenter: '#FCF9FF',
  bgEdge: '#EDE6F8',
  windowBg: '#FFFFFF',
  titleBarBg: '#F1EDF8',
  tabInactiveBg: '#E7E2F2',
  sidebarBg: '#F8F5FD',
  borderSoft: '#E6E0F0',
  textMuted: '#8B849B',
  lineNum: '#A7A1B7',
  lineNumActive: '#262433',
  gutterAdd: '#9CE3C3',
  gutterActive: '#2FA36B',
  activeRowFill: 'rgba(249, 206, 230, 0.56)',
  pinkAccent: '#E02475',
  pinkSoftBg: '#FCE0EE',
  // Syntax colors
  synKeyword: '#D81B60', // let, const, if, return, in, of
  synIdent: '#22212C', // I, dont, the, my, you, console
  synProp: '#007C9B', // start, heart, shape, never, dark
  synMethod: '#6E35E0', // know, show, play, keep, log
  synBracket: '#C78D00', // ( ) { } [ ]
  synString: '#0F9D58', // "back", "things", "done"
  synPunct: '#353344', // . , ; = :
};

interface SyntaxSpan {
  text: string;
  color: string;
  kind: 'keyword' | 'ident' | 'prop' | 'method' | 'bracket' | 'string' | 'punct' | 'space';
}

interface PillBadgeInfo {
  variant: 'warn' | 'star' | 'done' | 'err';
  text: string;
  icon: 'warn' | 'star' | 'check' | 'x';
  endIcon: 'heart' | 'star' | 'check' | 'dot';
}

interface HoverTooltipInfo {
  header: string; // e.g. "(property) heart" or "(method) shape"
  body: string; // e.g. "the shape of my heart"
  anchorChar: number;
}

interface EditorLine {
  lineNum: number;
  indent: number;
  rawCode: string;
  spans: SyntaxSpan[];
  cueIndex: number;
  startTime: number;
  endTime: number;
  isBlank?: boolean;
  pillAfter?: PillBadgeInfo;
  hoverTip?: HoverTooltipInfo;
  triggerHearts?: boolean;
  triggerConfetti?: boolean;
  autocompleteWord?: string;
  autocompleteSuggestions?: Array<{ icon: 'f' | 'd'; label: string }>;
}

interface PetalParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rx: number;
  ry: number;
  rot: number;
  vRot: number;
  color: string;
  alpha: number;
}

interface HeartParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  bokeh: boolean;
  color: string;
}

interface ConfettiParticle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  rot: number;
  vRot: number;
  life: number;
  maxLife: number;
  color: string;
}

const JS_KEYWORDS = new Set([
  'let',
  'const',
  'var',
  'if',
  'else',
  'return',
  'for',
  'while',
  'in',
  'of',
  'new',
  'async',
  'await',
  'try',
  'catch',
  'true',
  'false',
  'null',
  'undefined',
  'function',
]);

const SUGGESTION_POOL = [
  'shape',
  'show',
  'start',
  'string',
  'same',
  'heart',
  'window',
  'wanna',
  'where',
  'Promise',
  'play',
  'part',
  'keep',
  'know',
  'never',
  'number',
  'default',
  'dark',
  'looking',
  'log',
  'let',
];

const PETAL_COLORS = ['#F69CC6', '#C9A2F5', '#F7B7D4', '#B8D4F8', '#F9C4A4'];
const CONFETTI_COLORS = ['#FF4D8D', '#00B8D9', '#FFB400', '#7C4DFF', '#22C55E', '#FF6B9D'];

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function easeOutCubic(t: number): number {
  const p = clamp(t, 0, 1);
  return 1 - Math.pow(1 - p, 3);
}

function easeOutBack(t: number): number {
  const p = clamp(t, 0, 1);
  const c1 = 1.6;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(p - 1, 3) + c1 * Math.pow(p - 1, 2);
}

function hash01(seed: number): number {
  let x = Math.imul(seed + 1, 0x9e3779b1) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d) >>> 0;
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x / 4294967295;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rr = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function sanitizeIdent(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned) return 'it';
  if (/^[0-9]/.test(cleaned)) return `_${cleaned}`;
  return cleaned;
}

function escapeStr(raw: string): string {
  return raw.replace(/"/g, "'").trim();
}

/**
 * Tokenizes a line of JavaScript into exact Pastel Sakura-Light syntax spans.
 */
function tokenizeSakuraJs(code: string): SyntaxSpan[] {
  const spans: SyntaxSpan[] = [];
  let i = 0;
  const n = code.length;
  let afterDot = false;

  while (i < n) {
    const ch = code[i];

    // Whitespace
    if (ch === ' ' || ch === '\t') {
      let j = i + 1;
      while (j < n && (code[j] === ' ' || code[j] === '\t')) j++;
      spans.push({ text: code.slice(i, j), color: PAL.synIdent, kind: 'space' });
      i = j;
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < n && code[j] !== quote) {
        if (code[j] === '\\' && j + 1 < n) j += 2;
        else j++;
      }
      if (j < n) j++;
      spans.push({ text: code.slice(i, j), color: PAL.synString, kind: 'string' });
      afterDot = false;
      i = j;
      continue;
    }

    // Brackets & parens (warm golden ochre!)
    if ('(){}[]'.includes(ch)) {
      spans.push({ text: ch, color: PAL.synBracket, kind: 'bracket' });
      afterDot = false;
      i++;
      continue;
    }

    // Punctuation
    if ('.,;:=+-*/!?<>|&'.includes(ch)) {
      spans.push({ text: ch, color: PAL.synPunct, kind: 'punct' });
      afterDot = ch === '.';
      i++;
      continue;
    }

    // Identifiers / keywords / methods / properties
    if (/[a-zA-Z0-9_$]/.test(ch)) {
      let j = i + 1;
      while (j < n && /[a-zA-Z0-9_$]/.test(code[j])) j++;
      const word = code.slice(i, j);
      const nextNonSpace = code[j];
      const isCall = nextNonSpace === '(';

      if (afterDot) {
        if (isCall) {
          spans.push({ text: word, color: PAL.synMethod, kind: 'method' });
        } else {
          spans.push({ text: word, color: PAL.synProp, kind: 'prop' });
        }
      } else if (JS_KEYWORDS.has(word)) {
        spans.push({ text: word, color: PAL.synKeyword, kind: 'keyword' });
      } else if (isCall) {
        spans.push({ text: word, color: PAL.synMethod, kind: 'method' });
      } else {
        spans.push({ text: word, color: PAL.synIdent, kind: 'ident' });
      }
      afterDot = false;
      i = j;
      continue;
    }

    spans.push({ text: ch, color: PAL.synIdent, kind: 'punct' });
    afterDot = false;
    i++;
  }

  return spans;
}

function buildSuggestions(targetWord: string): Array<{ icon: 'f' | 'd'; label: string }> {
  const clean = sanitizeIdent(targetWord);
  const lower = clean.toLowerCase();
  const matches = SUGGESTION_POOL.filter(
    (w) => w.toLowerCase() !== lower && w.toLowerCase().startsWith(lower.slice(0, 1))
  );
  const fallbacks = SUGGESTION_POOL.filter(
    (w) => w.toLowerCase() !== lower && !matches.includes(w)
  );
  const picks = [...matches, ...fallbacks].slice(0, 2);
  return [
    { icon: hash01(clean.length * 7) > 0.45 ? 'd' : 'f', label: clean },
    { icon: 'f', label: picks[0] || 'show' },
    { icon: 'f', label: picks[1] || 'string' },
  ];
}

/**
 * Extracts the last meaningful word in a JS line for autocomplete dropdown suggestions.
 */
function findAutocompleteTarget(code: string): string | null {
  const m = code.match(/\.([a-zA-Z_][a-zA-Z0-9_]{2,})/);
  if (m) return m[1];
  const m2 = code.match(/\b([a-zA-Z_][a-zA-Z0-9_]{3,})\b/);
  if (m2 && !JS_KEYWORDS.has(m2[1])) return m2[1];
  return null;
}

/**
 * Converts user LRC lyric cues into authentic, idiomatic multi-line Sakura JavaScript
 * blocks (`let a = b.c(...)`, `if (...) { ... }`, `const obj = { k: "v" };`, `console.log(...)`)
 * complete with inline pastel status pills, hover tooltips, and emotional heart/confetti triggers!
 */
function compileCuesToSakuraScript(cues: LyricCue[]): EditorLine[] {
  const lines: EditorLine[] = [];
  let lineNo = 1;

  const pushLine = (
    code: string,
    indent: number,
    cueIndex: number,
    startTime: number,
    endTime: number,
    opts?: Partial<EditorLine>
  ) => {
    const autoWord = opts?.autocompleteWord ?? findAutocompleteTarget(code) ?? undefined;
    lines.push({
      lineNum: lineNo++,
      indent,
      rawCode: code,
      spans: tokenizeSakuraJs(code),
      cueIndex,
      startTime,
      endTime,
      autocompleteWord: autoWord,
      autocompleteSuggestions: autoWord ? buildSuggestions(autoWord) : undefined,
      ...opts,
    });
  };

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const raw = (cue.rawText || cue.jsCode || '').trim();
    if (!raw) continue;

    const words = raw
      .replace(/[^\w\s'-]/g, ' ')
      .split(/\s+/)
      .filter(Boolean);
    const idents = words.map(sanitizeIdent).filter(Boolean);
    const dur = Math.max(0.45, cue.endTime - cue.startTime);
    const pattern = i % 5;

    // Pattern 0: `let A = b.c(\n  d,\n  e.f\n);` + warm warning pill
    if (pattern === 0) {
      const w0 = idents[0] || 'I';
      const w1 = idents[1] || 'dont';
      const w2 = idents[2] || 'know';
      const rest = idents.slice(3);

      if (rest.length >= 2) {
        const t1 = cue.startTime + dur * 0.42;
        const t2 = cue.startTime + dur * 0.72;
        const t3 = cue.startTime + dur * 0.90;
        pushLine(`let ${w0} = ${w1}.${w2}(`, 0, i, cue.startTime, t1);
        pushLine(`${rest[0]},`, 1, i, t1, t2);
        const tailProp = rest.slice(1).join('.');
        pushLine(`${tailProp}`, 1, i, t2, t3);
        pushLine(`);`, 0, i, t3, cue.endTime, {
          autocompleteWord: undefined,
          pillAfter: {
            variant: 'warn',
            icon: 'warn',
            text: `${rest[rest.length - 1] || w2}: undefined`,
            endIcon: 'star',
          },
        });
      } else {
        const tail = rest.length === 1 ? `(${rest[0]})` : '()';
        pushLine(`let ${w0} = ${w1}.${w2}${tail};`, 0, i, cue.startTime, cue.endTime, {
          pillAfter: {
            variant: 'warn',
            icon: 'warn',
            text: `${w2}: undefined`,
            endIcon: 'star',
          },
        });
      }
      // Subtle empty breathing spacer line
      lines.push({
        lineNum: lineNo++,
        indent: 0,
        rawCode: '',
        spans: [],
        cueIndex: i,
        startTime: cue.endTime,
        endTime: cue.endTime,
        isBlank: true,
      });
      continue;
    }

    // Pattern 1: `if (cond) {\n  a.b(c);\n  d.e(\n    f.g\n  );\n}` + hover tooltip + heart burst!
    if (pattern === 1) {
      const cond = idents[0] || 'but';
      const mObj = idents[1] || 'to';
      const mFn = idents[2] || 'show';
      const mArg = idents[3] || 'you';
      const tail = idents.slice(4);
      const t1 = cue.startTime + dur * 0.25;
      const t2 = cue.startTime + dur * 0.56;
      const t3 = cue.startTime + dur * 0.86;

      pushLine(`if (${cond}) {`, 0, i, cue.startTime, t1, {
        autocompleteWord: undefined,
      });

      if (tail.length >= 2) {
        pushLine(`${mObj}.${mFn}(${mArg});`, 1, i, t1, t2);
        const propChain = tail.join('.');
        const focusWord = tail[tail.length - 1] || mFn;
        pushLine(`${propChain};`, 2, i, t2, t3, {
          hoverTip: {
            header: `(property) ${focusWord}`,
            body: raw.slice(0, 26),
            anchorChar: Math.max(0, propChain.length - focusWord.length),
          },
          pillAfter: {
            variant: 'star',
            icon: 'star',
            text: `${focusWord}: shown`,
            endIcon: 'heart',
          },
        });
      } else {
        const extra = tail.length === 1 ? `, ${tail[0]}` : '';
        pushLine(`${mObj}.${mFn}(${mArg}${extra});`, 1, i, t1, t3, {
          hoverTip: {
            header: `(method) ${mFn}`,
            body: raw.slice(0, 26),
            anchorChar: mObj.length + 1,
          },
          pillAfter: {
            variant: 'star',
            icon: 'star',
            text: `${mFn}: shown`,
            endIcon: 'heart',
          },
        });
      }

      pushLine(`}`, 0, i, t3, cue.endTime, {
        autocompleteWord: undefined,
        triggerHearts: true,
      });
      lines.push({
        lineNum: lineNo++,
        indent: 0,
        rawCode: '',
        spans: [],
        cueIndex: i,
        startTime: cue.endTime,
        endTime: cue.endTime,
        isBlank: true,
      });
      continue;
    }

    // Pattern 2: `const Name = {\n  key1: "val1",\n  key2: "val2",\n  key3: "val3",\n};` + mint green done pill!
    if (pattern === 2) {
      const objName = idents[0] || 'Im';
      const restWords = words.slice(1);
      const pairs: Array<{ k: string; v: string }> = [];
      if (restWords.length >= 6) {
        pairs.push({ k: sanitizeIdent(restWords[0]), v: escapeStr(restWords[1]) });
        pairs.push({ k: sanitizeIdent(restWords[2]), v: escapeStr(restWords[3]) });
        pairs.push({
          k: sanitizeIdent(restWords[4]),
          v: escapeStr(restWords.slice(5).join(' ')) || 'done',
        });
      } else if (restWords.length >= 4) {
        pairs.push({ k: sanitizeIdent(restWords[0]), v: escapeStr(restWords[1]) });
        pairs.push({
          k: sanitizeIdent(restWords[2]),
          v: escapeStr(restWords.slice(3).join(' ')) || 'done',
        });
      } else {
        pairs.push({
          k: sanitizeIdent(restWords[0] || 'feeling'),
          v: escapeStr(restWords.slice(1).join(' ') || 'back'),
        });
      }

      const openEnd = cue.startTime + dur * 0.2;
      const bodyDur = dur * 0.68;
      const closeStart = cue.startTime + dur * 0.88;

      pushLine(`const ${objName} = {`, 0, i, cue.startTime, openEnd, {
        autocompleteWord: undefined,
      });
      pairs.forEach((pair, idx) => {
        const sT = openEnd + (bodyDur * idx) / pairs.length;
        const eT = openEnd + (bodyDur * (idx + 1)) / pairs.length;
        const isLast = idx === pairs.length - 1;
        pushLine(`${pair.k}: "${pair.v}",`, 1, i, sT, eT, {
          pillAfter: isLast
            ? {
                variant: 'done',
                icon: 'check',
                text: `${pair.k}.${pair.v.split(/\s+/)[0] || 'done'}`,
                endIcon: 'check',
              }
            : undefined,
        });
      });
      pushLine(`};`, 0, i, closeStart, cue.endTime, {
        autocompleteWord: undefined,
      });
      lines.push({
        lineNum: lineNo++,
        indent: 0,
        rawCode: '',
        spans: [],
        cueIndex: i,
        startTime: cue.endTime,
        endTime: cue.endTime,
        isBlank: true,
      });
      continue;
    }

    // Pattern 3: `Obj.call(arg).in(\n  the.word\n);` + pink error pill + confetti burst!
    if (pattern === 3) {
      const o1 = idents[0] || 'Ill';
      const fn1 = idents[1] || 'keep';
      const arg1 = idents[2] || 'you';
      const tail = idents.slice(3);
      const t1 = cue.startTime + dur * 0.52;
      const t2 = cue.startTime + dur * 0.88;

      if (tail.length >= 1) {
        pushLine(`${o1}.${fn1}(${arg1}).in(`, 0, i, cue.startTime, t1);
        const chain = tail.join('.');
        pushLine(`${chain}`, 1, i, t1, t2, {
          triggerConfetti: true,
          hoverTip:
            tail.length >= 2
              ? {
                  header: `(property) ${tail[tail.length - 1]}`,
                  body: raw.slice(0, 26),
                  anchorChar: Math.max(0, chain.length - tail[tail.length - 1].length),
                }
              : undefined,
        });
        pushLine(`);`, 0, i, t2, cue.endTime, {
          autocompleteWord: undefined,
          pillAfter: {
            variant: 'err',
            icon: 'x',
            text: `${arg1}: undefined`,
            endIcon: 'dot',
          },
        });
      } else {
        pushLine(`${o1}.${fn1}(${arg1});`, 0, i, cue.startTime, cue.endTime, {
          triggerConfetti: true,
          pillAfter: {
            variant: 'err',
            icon: 'x',
            text: `${arg1}: undefined`,
            endIcon: 'dot',
          },
        });
      }
      lines.push({
        lineNum: lineNo++,
        indent: 0,
        rawCode: '',
        spans: [],
        cueIndex: i,
        startTime: cue.endTime,
        endTime: cue.endTime,
        isBlank: true,
      });
      continue;
    }

    // Pattern 4: `console.log(\n  "first half",\n  "second half"\n);` + 10/10 star pill + hearts & confetti!
    const mid = Math.max(1, Math.ceil(words.length * 0.5));
    const partA = escapeStr(words.slice(0, mid).join(' ')) || 'Looking back';
    const partB = escapeStr(words.slice(mid).join(' '));
    const t1 = cue.startTime + dur * 0.22;
    const t2 = cue.startTime + dur * (partB ? 0.58 : 0.85);
    const t3 = cue.startTime + dur * 0.88;

    pushLine(`console.log(`, 0, i, cue.startTime, t1, {
      autocompleteWord: undefined,
      triggerConfetti: true,
    });
    if (partB) {
      pushLine(`"${partA}",`, 1, i, t1, t2, { autocompleteWord: undefined });
      pushLine(`"${partB}"`, 1, i, t2, t3, {
        autocompleteWord: undefined,
        triggerHearts: true,
      });
    } else {
      pushLine(`"${partA}"`, 1, i, t1, t3, {
        autocompleteWord: undefined,
        triggerHearts: true,
      });
    }
    pushLine(`);`, 0, i, t3, cue.endTime, {
      autocompleteWord: undefined,
      pillAfter: {
        variant: 'star',
        icon: 'star',
        text: `${(idents[0] || 'lyric').toLowerCase()}: 10/10`,
        endIcon: 'star',
      },
    });
    lines.push({
      lineNum: lineNo++,
      indent: 0,
      rawCode: '',
      spans: [],
      cueIndex: i,
      startTime: cue.endTime,
      endTime: cue.endTime,
      isBlank: true,
    });
  }

  return lines;
}

/**
 * Style 7: Sakura Pastel JS Code Editor Renderer
 * Bright lilac-white light-mode macOS VS Code floating tilted card with sakura-pink active line bar,
 * hot-magenta selection box & caret, floating autocomplete dropdown, inline pastel status pills,
 * pink-bordered hover tooltips, drifting petals, foreground bokeh hearts, and confetti bursts.
 * 100% zero-WebGL, zero ctx.shadowBlur/ctx.filter — silky 60fps on Browser & Server Skia FFmpeg.
 */
export class SakuraJsRenderer {
  private cachedCueSig = '';
  private scriptLines: EditorLine[] = [];

  // Smooth spring camera state
  private camX = 0;
  private camY = 0;
  private camZoom = 1.28;
  private camTiltRad = 0.088; // ~5 degrees clockwise like reference
  private lastTimeSec = -1;

  // Particle pools
  private petals: PetalParticle[] = [];
  private hearts: HeartParticle[] = [];
  private confetti: ConfettiParticle[] = [];
  private triggeredLineBursts = new Set<number>();
  private lastBeatSpawnTime = -1;

  constructor() {
    this.initPetals();
  }

  public resetCamera(): void {
    this.camX = 0;
    this.camY = 0;
    this.camZoom = 1.32;
    this.camTiltRad = 0.092;
    this.lastTimeSec = -1;
    this.hearts = [];
    this.confetti = [];
    this.triggeredLineBursts.clear();
    this.lastBeatSpawnTime = -1;
    this.initPetals();
  }

  private initPetals(): void {
    this.petals = Array.from({ length: 28 }, (_, i) => ({
      x: hash01(i * 19 + 3) * VIRTUAL_W,
      y: hash01(i * 23 + 7) * VIRTUAL_H,
      vx: -14 + hash01(i * 29 + 11) * 28,
      vy: 28 + hash01(i * 31 + 13) * 44,
      rx: 4.5 + hash01(i * 37 + 17) * 5.0,
      ry: 2.0 + hash01(i * 41 + 19) * 2.5,
      rot: hash01(i * 43 + 23) * Math.PI * 2,
      vRot: (hash01(i * 47 + 29) - 0.5) * 2.6,
      color: PETAL_COLORS[i % PETAL_COLORS.length],
      alpha: 0.48 + hash01(i * 53 + 31) * 0.4,
    }));
  }

  private ensureScript(cues: LyricCue[]): void {
    const sig = cues.map((c) => `${c.id}:${c.startTime.toFixed(2)}:${c.rawText}`).join('|');
    if (sig === this.cachedCueSig) return;
    this.cachedCueSig = sig;
    this.scriptLines = compileCuesToSakuraScript(cues);
    this.triggeredLineBursts.clear();
  }

  private spawnHeartSwarm(count: number, seedBase: number, originX?: number, originY?: number): void {
    for (let i = 0; i < count; i++) {
      const s = seedBase * 37 + i * 13;
      const isBokeh = i % 3 === 0;
      this.hearts.push({
        x:
          originX !== undefined
            ? originX + (hash01(s + 1) - 0.5) * 260
            : 65 + hash01(s + 1) * (VIRTUAL_W - 130),
        y:
          originY !== undefined
            ? originY + (hash01(s + 2) - 0.5) * 140
            : VIRTUAL_H * (isBokeh ? 0.78 + hash01(s + 2) * 0.26 : 0.66 + hash01(s + 2) * 0.34),
        vx: (hash01(s + 3) - 0.5) * 46,
        vy: -(isBokeh ? 65 + hash01(s + 4) * 95 : 88 + hash01(s + 4) * 140),
        size: isBokeh ? 44 + hash01(s + 5) * 42 : 14 + hash01(s + 5) * 20,
        rot: (hash01(s + 6) - 0.5) * 0.55,
        vRot: (hash01(s + 7) - 0.5) * 1.1,
        life: 0,
        maxLife: 2.4 + hash01(s + 8) * 2.0,
        bokeh: isBokeh,
        color: hash01(s + 9) > 0.4 ? '#FF4F93' : '#FF75AC',
      });
    }
    if (this.hearts.length > 48) {
      this.hearts.splice(0, this.hearts.length - 48);
    }
  }

  private spawnConfettiBurst(originX: number, originY: number, seedBase: number): void {
    const count = 42;
    for (let i = 0; i < count; i++) {
      const s = seedBase * 53 + i * 17;
      const ang = hash01(s + 1) * Math.PI * 2;
      const spd = 120 + hash01(s + 2) * 340;
      this.confetti.push({
        x: originX + (hash01(s + 3) - 0.5) * 26,
        y: originY + (hash01(s + 4) - 0.5) * 20,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 90,
        w: 6 + hash01(s + 5) * 7,
        h: 4 + hash01(s + 6) * 5,
        rot: hash01(s + 7) * Math.PI * 2,
        vRot: (hash01(s + 8) - 0.5) * 12,
        life: 0,
        maxLife: 1.5 + hash01(s + 9) * 1.1,
        color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      });
    }
    if (this.confetti.length > 110) {
      this.confetti.splice(0, this.confetti.length - 110);
    }
  }

  private drawHeartShape(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    size: number,
    rot: number,
    color: string,
    alpha: number,
    bokeh: boolean
  ): void {
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);

    const trace = (s: number) => {
      ctx.beginPath();
      ctx.moveTo(0, s * 0.34);
      ctx.bezierCurveTo(-s * 0.58, -s * 0.14, -s * 0.58, -s * 0.68, 0, -s * 0.28);
      ctx.bezierCurveTo(s * 0.58, -s * 0.68, s * 0.58, -s * 0.14, 0, s * 0.34);
      ctx.closePath();
    };

    if (bokeh) {
      // Multi-shell soft optical DOF bokeh heart (zero ctx.filter!)
      const shells: Array<{ scale: number; a: number }> = [
        { scale: 1.48, a: 0.08 },
        { scale: 1.28, a: 0.14 },
        { scale: 1.12, a: 0.24 },
        { scale: 0.96, a: 0.36 },
        { scale: 0.78, a: 0.34 },
      ];
      ctx.fillStyle = color;
      for (const sh of shells) {
        ctx.globalAlpha = alpha * sh.a;
        trace(size * sh.scale);
        ctx.fill();
      }
    } else {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = color;
      trace(size);
      ctx.fill();

      // Subtle glossy highlight on top-left lobe
      ctx.globalAlpha = alpha * 0.32;
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.ellipse(-size * 0.18, -size * 0.22, size * 0.12, size * 0.07, -0.5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawSoftCardShadow(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
    tint = 'rgba(135, 110, 175, 0.06)'
  ): void {
    const layers = [
      { ox: 0, oy: 12, pad: 14, a: 0.4 },
      { ox: 0, oy: 7, pad: 8, a: 0.65 },
      { ox: 0, oy: 3, pad: 3, a: 0.9 },
    ];
    ctx.save();
    ctx.fillStyle = tint;
    for (const l of layers) {
      ctx.globalAlpha = l.a;
      roundRectPath(ctx, x - l.pad + l.ox, y - l.pad * 0.5 + l.oy, w + l.pad * 2, h + l.pad * 1.5, r + l.pad * 0.4);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSidebarIcons(ctx: CanvasRenderingContext2D, x: number, startY: number): void {
    ctx.save();
    ctx.strokeStyle = '#6D6880';
    ctx.lineWidth = 1.9;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const cx = x + 28;
    const gap = 52;

    // 1. Explorer document icon
    let iy = startY;
    ctx.strokeRect(cx - 8, iy - 10, 16, 20);
    ctx.beginPath();
    ctx.moveTo(cx + 2, iy - 10);
    ctx.lineTo(cx + 8, iy - 4);
    ctx.stroke();

    // 2. Search magnifying glass
    iy += gap;
    ctx.beginPath();
    ctx.arc(cx - 2, iy - 2, 7.5, 0, Math.PI * 2);
    ctx.moveTo(cx + 3.5, iy + 3.5);
    ctx.lineTo(cx + 9.5, iy + 9.5);
    ctx.stroke();

    // 3. Git branch icon
    iy += gap;
    ctx.beginPath();
    ctx.arc(cx - 5, iy - 6, 2.8, 0, Math.PI * 2);
    ctx.arc(cx - 5, iy + 7, 2.8, 0, Math.PI * 2);
    ctx.arc(cx + 5, iy - 2, 2.8, 0, Math.PI * 2);
    ctx.moveTo(cx - 5, iy - 3);
    ctx.lineTo(cx - 5, iy + 4);
    ctx.moveTo(cx + 5, iy + 1);
    ctx.quadraticCurveTo(cx + 4, iy + 6, cx - 2, iy + 6);
    ctx.stroke();

    // 4. Debug play triangle
    iy += gap;
    ctx.beginPath();
    ctx.moveTo(cx - 5, iy - 8);
    ctx.lineTo(cx + 8, iy);
    ctx.lineTo(cx - 5, iy + 8);
    ctx.closePath();
    ctx.stroke();

    // 5. Extensions 4-grid
    iy += gap;
    ctx.strokeRect(cx - 8, iy - 8, 7, 7);
    ctx.strokeRect(cx + 1, iy - 8, 7, 7);
    ctx.strokeRect(cx - 8, iy + 1, 7, 7);
    ctx.strokeRect(cx + 1, iy + 1, 7, 7);

    ctx.restore();
  }

  private drawInlineStatusPill(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    pill: PillBadgeInfo,
    progress: number
  ): void {
    const p = easeOutBack(clamp(progress, 0, 1));
    if (p <= 0.02) return;

    const palette =
      pill.variant === 'done'
        ? { bg: '#DDF7E8', fg: '#1B7D48' }
        : pill.variant === 'err'
          ? { bg: '#FCE2EE', fg: '#C2185B' }
          : { bg: '#FDF0CF', fg: '#A36200' };

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(0.88 + 0.12 * p, 0.88 + 0.12 * p);
    ctx.globalAlpha = clamp(progress * 1.4, 0, 1);

    ctx.font = `600 17px ${CODE_FONT}`;
    const textW = ctx.measureText(pill.text).width;
    const pillW = textW + 66;
    const pillH = 29;

    roundRectPath(ctx, 0, -pillH * 0.5, pillW, pillH, pillH * 0.5);
    ctx.fillStyle = palette.bg;
    ctx.fill();

    // Leading small arrow triangle `▸`
    ctx.fillStyle = palette.fg;
    ctx.beginPath();
    ctx.moveTo(13, -3.5);
    ctx.lineTo(18, 0);
    ctx.lineTo(13, 3.5);
    ctx.closePath();
    ctx.fill();

    // Lead glyph (warn triangle / star / check / x)
    const ix = 29;
    ctx.strokeStyle = palette.fg;
    ctx.fillStyle = palette.fg;
    ctx.lineWidth = 1.6;
    if (pill.icon === 'warn') {
      ctx.beginPath();
      ctx.moveTo(ix, -5.5);
      ctx.lineTo(ix + 5.5, 4.5);
      ctx.lineTo(ix - 5.5, 4.5);
      ctx.closePath();
      ctx.stroke();
    } else if (pill.icon === 'check') {
      ctx.beginPath();
      ctx.moveTo(ix - 4.5, 0.5);
      ctx.lineTo(ix - 1, 4);
      ctx.lineTo(ix + 5, -4);
      ctx.stroke();
    } else if (pill.icon === 'x') {
      ctx.beginPath();
      ctx.moveTo(ix - 4, -4);
      ctx.lineTo(ix + 4, 4);
      ctx.moveTo(ix + 4, -4);
      ctx.lineTo(ix - 4, 4);
      ctx.stroke();
    } else {
      // Crisp 5-point star glyph matching reference `▸ ★ heart: shown`
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const a1 = -Math.PI / 2 + (k * Math.PI * 2) / 5;
        const a2 = a1 + Math.PI / 5;
        const x1 = ix + Math.cos(a1) * 5.2;
        const y1 = Math.sin(a1) * 5.2;
        const x2 = ix + Math.cos(a2) * 2.3;
        const y2 = Math.sin(a2) * 2.3;
        if (k === 0) ctx.moveTo(x1, y1);
        else ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Main label text
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = palette.fg;
    ctx.fillText(pill.text, 41, 0.5);

    // Trailing crisp vector icon (heart / star / check / dark moon dot)
    const ex = pillW - 14;
    if (pill.endIcon === 'heart') {
      this.drawHeartShape(ctx, ex, 1, 13, 0, '#E91E63', 0.95, false);
    } else if (pill.endIcon === 'star') {
      ctx.fillStyle = '#F59E0B';
      ctx.beginPath();
      for (let k = 0; k < 5; k++) {
        const a1 = -Math.PI / 2 + (k * Math.PI * 2) / 5;
        const a2 = a1 + Math.PI / 5;
        const x1 = ex + Math.cos(a1) * 6.5;
        const y1 = Math.sin(a1) * 6.5;
        const x2 = ex + Math.cos(a2) * 3.0;
        const y2 = Math.sin(a2) * 3.0;
        if (k === 0) ctx.moveTo(x1, y1);
        else ctx.lineTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.closePath();
      ctx.fill();
    } else if (pill.endIcon === 'check') {
      ctx.strokeStyle = '#1B7D48';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(ex - 4, 0.5);
      ctx.lineTo(ex - 1, 3.8);
      ctx.lineTo(ex + 4.5, -3.8);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#2A333E';
      ctx.beginPath();
      ctx.arc(ex, 0, 6.2, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawAutocompleteCard(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    suggestions: Array<{ icon: 'f' | 'd'; label: string }>,
    progress: number
  ): void {
    const p = easeOutBack(clamp(progress, 0, 1));
    if (p <= 0.02) return;

    const cardW = 192;
    const rowH = 34;
    const padY = 6;
    const cardH = suggestions.length * rowH + padY * 2;

    ctx.save();
    ctx.translate(x, y + (1 - p) * 10);
    ctx.scale(0.92 + 0.08 * p, 0.92 + 0.08 * p);
    ctx.globalAlpha = clamp(progress * 1.5, 0, 1);

    this.drawSoftCardShadow(ctx, 0, 0, cardW, cardH, 11, 'rgba(120, 96, 162, 0.08)');

    roundRectPath(ctx, 0, 0, cardW, cardH, 11);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#EAE4F4';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // First row highlighted in soft sakura pink!
    roundRectPath(ctx, 4, padY, cardW - 8, rowH, 7);
    ctx.fillStyle = PAL.pinkSoftBg;
    ctx.fill();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let i = 0; i < suggestions.length; i++) {
      const item = suggestions[i];
      const ry = padY + i * rowH + rowH * 0.5;

      if (item.icon === 'd') {
        // Warm amber/violet diamond icon
        ctx.fillStyle = i === 0 ? '#E58A1A' : '#6E35E0';
        ctx.beginPath();
        ctx.moveTo(22, ry - 5);
        ctx.lineTo(27, ry);
        ctx.lineTo(22, ry + 5);
        ctx.lineTo(17, ry);
        ctx.closePath();
        ctx.fill();
      } else {
        // Italic `f` method icon
        ctx.font = `italic 700 18px ${UI_FONT}`;
        ctx.fillStyle = i === 0 ? '#D86B1A' : '#6E35E0';
        ctx.fillText('f', 18, ry + 0.5);
      }

      ctx.font = `${i === 0 ? 700 : 600} 18px ${CODE_FONT}`;
      ctx.fillStyle = i === 0 ? PAL.pinkAccent : '#2A2836';
      ctx.fillText(item.label.slice(0, 12), 38, ry + 0.5);
    }

    ctx.restore();
  }

  private drawHoverTooltipCard(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    tip: HoverTooltipInfo,
    progress: number
  ): void {
    const p = easeOutBack(clamp(progress, 0, 1));
    if (p <= 0.02) return;

    ctx.save();
    ctx.font = `700 16px ${CODE_FONT}`;
    const w1 = ctx.measureText(tip.header).width;
    ctx.font = `600 15.5px ${CODE_FONT}`;
    const w2 = ctx.measureText(tip.body).width + 24;
    const cardW = clamp(Math.max(w1, w2) + 34, 180, 310);
    const cardH = 62;

    // Keep tooltip nicely centered-right over the active code block (never clipped off right viewport!)
    const minVisibleX = -VIRTUAL_W * 0.22;
    const maxVisibleX = VIRTUAL_W * 0.44 - cardW;
    const clampedX = clamp(x - cardW * 0.35, minVisibleX, maxVisibleX);

    ctx.translate(clampedX, y - cardH - 10 + (1 - p) * 10);
    ctx.scale(0.92 + 0.08 * p, 0.92 + 0.08 * p);
    ctx.globalAlpha = clamp(progress * 1.4, 0, 1);

    this.drawSoftCardShadow(ctx, 0, 0, cardW, cardH, 10, 'rgba(224, 36, 117, 0.09)');

    roundRectPath(ctx, 0, 0, cardW, cardH, 10);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = PAL.pinkAccent;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `700 16px ${CODE_FONT}`;
    ctx.fillStyle = PAL.synProp;
    ctx.fillText(tip.header, 16, 21);

    // Pink heart + amber lyric subtitle
    this.drawHeartShape(ctx, 23, 44, 14, 0, '#E91E63', 0.95, false);
    ctx.font = `600 15px ${CODE_FONT}`;
    ctx.fillStyle = '#B86A00';
    ctx.fillText(tip.body, 38, 44);

    ctx.restore();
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
    durationSec: number
  ): void {
    this.ensureScript(cues);

    const cs = effects.customStyle ?? DEFAULT_CUSTOM_STYLE;
    const { beat: beatEnergy } = sampleBeatEnergy(analysis, timeSec, effects.beatSensitivity);
    const lowPower = outW <= 440;

    // Detect timeline seek backwards so bursts reset cleanly
    if (this.lastTimeSec >= 0 && timeSec < this.lastTimeSec - 0.18) {
      this.triggeredLineBursts.clear();
      this.hearts = [];
      this.confetti = [];
      this.lastBeatSpawnTime = -1;
    }
    const safeDt = this.lastTimeSec < 0 ? 0.016 : clamp(dt, 0.001, 0.08);
    this.lastTimeSec = timeSec;

    // 1. Determine active script line and typed character count
    const lines = this.scriptLines;
    let activeLineIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (!lines[i].isBlank && timeSec >= lines[i].startTime) {
        activeLineIdx = i;
      }
    }

    const activeLine = lines[activeLineIdx] || null;
    const typingSpeed = clamp(effects.typingSpeedFactor || 0.84, 0.45, 1.0);
    let typedChars = 0;
    let lineProgress = 0;

    if (activeLine && !activeLine.isBlank) {
      const lineDur = Math.max(0.22, activeLine.endTime - activeLine.startTime);
      const typingWindow = Math.max(0.18, lineDur * clamp(typingSpeed, 0.55, 0.92));
      lineProgress = clamp((timeSec - activeLine.startTime) / typingWindow, 0, 1);
      typedChars = Math.min(
        activeLine.rawCode.length,
        Math.max(1, Math.ceil(lineProgress * activeLine.rawCode.length))
      );

      // Fire one-shot heart / confetti celebrations on line completion
      if (lineProgress >= 0.85 && !this.triggeredLineBursts.has(activeLineIdx)) {
        this.triggeredLineBursts.add(activeLineIdx);
        if (activeLine.triggerHearts) {
          this.spawnHeartSwarm(lowPower ? 7 : 13, activeLineIdx + 7);
        }
        if (activeLine.triggerConfetti) {
          this.spawnConfettiBurst(VIRTUAL_W * 0.54, VIRTUAL_H * 0.62, activeLineIdx + 19);
        }
      }
    }

    // Gentle occasional ambient floating heart on strong beats
    if (beatEnergy > 0.72 && timeSec - this.lastBeatSpawnTime > 1.85) {
      this.lastBeatSpawnTime = timeSec;
      this.spawnHeartSwarm(lowPower ? 2 : 3, Math.floor(timeSec * 10));
    }

    // Step particles smoothly
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      p.x += (p.vx + Math.sin(timeSec * 1.6 + i) * 14) * safeDt;
      p.y += p.vy * safeDt;
      p.rot += p.vRot * safeDt;
      if (p.y > VIRTUAL_H + 30) {
        p.y = -24;
        p.x = hash01(i * 71 + Math.floor(timeSec * 3)) * VIRTUAL_W;
      }
      if (p.x < -30) p.x = VIRTUAL_W + 25;
      if (p.x > VIRTUAL_W + 30) p.x = -25;
    }

    for (let i = this.hearts.length - 1; i >= 0; i--) {
      const h = this.hearts[i];
      h.life += safeDt;
      if (h.life >= h.maxLife) {
        this.hearts.splice(i, 1);
        continue;
      }
      h.x += (h.vx + Math.sin(timeSec * 2.4 + i) * 22) * safeDt;
      h.y += h.vy * safeDt;
      h.rot += h.vRot * safeDt;
    }

    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const c = this.confetti[i];
      c.life += safeDt;
      if (c.life >= c.maxLife) {
        this.confetti.splice(i, 1);
        continue;
      }
      c.vx *= Math.pow(0.28, safeDt);
      c.vy += 310 * safeDt;
      c.x += c.vx * safeDt;
      c.y += c.vy * safeDt;
      c.rot += c.vRot * safeDt;
    }

    // Compute vertical Y coordinates of every line (accounting for inline status pills!)
    const HEADER_H = 148; // title bar + tab bar + breadcrumb bar
    const LINE_H = 60;
    const BLANK_H = 38;
    const PILL_GAP_H = 38;
    const lineYs: number[] = [];
    let cursorY = HEADER_H + 54;
    for (let i = 0; i < lines.length; i++) {
      lineYs.push(cursorY);
      cursorY += lines[i].isBlank ? BLANK_H : LINE_H;
      if (lines[i].pillAfter) {
        cursorY += PILL_GAP_H;
      }
    }

    const activeLineY = lineYs[activeLineIdx] ?? HEADER_H + 54;

    // 2. Smooth Spring Camera Rig (tracks typing cursor horizontally, scrolls down vertically, breathes tilt!)
    const CODE_FONT_SIZE = 34;
    const CHAR_ADVANCE = 20.5;
    const SIDEBAR_W = 56;
    const GUTTER_W = 84;
    const CODE_ORIGIN_X = SIDEBAR_W + GUTTER_W + 18;
    const INDENT_PX = 36;

    const activeIndentPx = (activeLine?.indent || 0) * INDENT_PX;
    const activeCaretLocalX = CODE_ORIGIN_X + activeIndentPx + typedChars * CHAR_ADVANCE;

    // Opening zoom-in pull-back just like reference (starts tight ~1.30x on line 1, eases to ~1.08x)
    const introPull = 1 - easeOutCubic(clamp(timeSec / 3.4, 0, 1));
    const baseZoom = (effects.cameraZoom || 1.06) * (1.03 + introPull * 0.22);
    const beatKick = effects.beatCameraKick ? beatEnergy * 0.022 : 0;
    const targetZoom = baseZoom + beatKick;

    // Keep editor card framed nicely while panning subtly right when long tokens type
    const targetCamX = clamp((activeCaretLocalX - 360) * 0.48, -28, 220);
    const targetCamY = Math.max(0, activeLineY - 620);
    const swayAmp = effects.beatTiltSway ? 0.022 * (effects.tiltIntensity ?? 1.0) : 0;
    const targetTilt = 0.088 + Math.sin(timeSec * 0.85) * swayAmp + Math.cos(timeSec * 1.45) * swayAmp * 0.45;

    const lerpRate = 1 - Math.exp(-safeDt * 7.2);
    this.camX += (targetCamX - this.camX) * lerpRate;
    this.camY += (targetCamY - this.camY) * lerpRate;
    this.camZoom += (targetZoom - this.camZoom) * lerpRate;
    this.camTiltRad += (targetTilt - this.camTiltRad) * lerpRate;

    // 3. Begin Virtual 720x1280 Frame
    const scaleX = outW / VIRTUAL_W;
    const scaleY = outH / VIRTUAL_H;

    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // Light Pastel Lilac-White Studio Backdrop
    const bgGrad = ctx.createRadialGradient(
      VIRTUAL_W * 0.5,
      VIRTUAL_H * 0.44,
      80,
      VIRTUAL_W * 0.5,
      VIRTUAL_H * 0.5,
      VIRTUAL_H * 0.72
    );
    bgGrad.addColorStop(0, PAL.bgCenter);
    bgGrad.addColorStop(0.65, '#F5F0FC');
    bgGrad.addColorStop(1, PAL.bgEdge);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, VIRTUAL_W, VIRTUAL_H);

    // Optional camera transition mod
    const transMod = computeVideoTransitionCameraMod(timeSec, durationSec, cs);

    // Apply Floating Tilted 2.5D Camera Transform
    ctx.save();
    ctx.translate(VIRTUAL_W * 0.5 + transMod.shakeX, VIRTUAL_H * 0.52);
    ctx.rotate(this.camTiltRad);
    ctx.scale(this.camZoom * transMod.zoomMult, this.camZoom * transMod.zoomMult);

    const cardW = 860;
    const cardH = Math.max(1650, cursorY + 460);
    const cardX = -VIRTUAL_W * 0.46 - this.camX;
    const cardY = -VIRTUAL_H * 0.14 - this.camY;

    // Floating Editor Card Soft Shadow & Snow-White Body
    this.drawSoftCardShadow(ctx, cardX, cardY, cardW, cardH, 16, 'rgba(145, 120, 188, 0.08)');
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 16);
    ctx.fillStyle = PAL.windowBg;
    ctx.fill();
    ctx.strokeStyle = '#ECE6F5';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Clip interior of floating macOS VS Code window
    ctx.save();
    roundRectPath(ctx, cardX, cardY, cardW, cardH, 16);
    ctx.clip();

    // --- A. macOS Title Bar ---
    const cleanFile = (fileName || 'Shape_Of_My_Heart.js').endsWith('.js')
      ? fileName || 'Shape_Of_My_Heart.js'
      : `${(fileName || 'Shape_Of_My_Heart').replace(/\.[^.]+$/, '')}.js`;
    const projectName = cleanFile.replace(/\.js$/i, '').replace(/[_-]+/g, '');

    ctx.fillStyle = PAL.titleBarBg;
    ctx.fillRect(cardX, cardY, cardW, 44);

    // macOS Traffic Light Dots
    const dotColors = ['#FF5F57', '#FEBC2E', '#28C840'];
    for (let d = 0; d < 3; d++) {
      ctx.fillStyle = dotColors[d];
      ctx.beginPath();
      ctx.arc(cardX + 26 + d * 22, cardY + 22, 6.8, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.font = `500 16px ${UI_FONT}`;
    ctx.fillStyle = PAL.textMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${cleanFile} — ${projectName}`, cardX + cardW * 0.48, cardY + 23);

    // --- B. Tab Bar ---
    const tabY = cardY + 44;
    ctx.fillStyle = '#F3EFFA';
    ctx.fillRect(cardX, tabY, cardW, 50);

    // Active JS Tab (White + Hot Pink Bottom Bar!)
    const activeTabX = cardX + SIDEBAR_W;
    ctx.font = `600 17px ${UI_FONT}`;
    const tabLabelW = ctx.measureText(cleanFile).width;
    const activeTabW = Math.max(210, tabLabelW + 78);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(activeTabX, tabY, activeTabW, 50);

    // Hot Magenta active bottom underline
    ctx.fillStyle = PAL.pinkAccent;
    ctx.fillRect(activeTabX, tabY + 47, activeTabW, 3);

    // Yellow JS Square Icon
    roundRectPath(ctx, activeTabX + 16, tabY + 15, 20, 20, 3);
    ctx.fillStyle = '#F7DF1E';
    ctx.fill();
    ctx.font = `800 11px ${UI_FONT}`;
    ctx.fillStyle = '#1E1E24';
    ctx.textAlign = 'center';
    ctx.fillText('JS', activeTabX + 26, tabY + 26);

    // Active tab filename + pink modified dot
    ctx.font = `600 16.5px ${UI_FONT}`;
    ctx.fillStyle = '#252330';
    ctx.textAlign = 'left';
    ctx.fillText(cleanFile, activeTabX + 44, tabY + 25.5);

    ctx.fillStyle = PAL.pinkAccent;
    ctx.beginPath();
    ctx.arc(activeTabX + activeTabW - 18, tabY + 25, 4.2, 0, Math.PI * 2);
    ctx.fill();

    // Inactive second tab (`# heart.css`)
    const tab2X = activeTabX + activeTabW + 10;
    ctx.fillStyle = PAL.tabInactiveBg;
    roundRectPath(ctx, tab2X, tabY + 8, 155, 36, 8);
    ctx.fill();
    ctx.font = `700 16px ${UI_FONT}`;
    ctx.fillStyle = '#3B82F6';
    ctx.fillText('#', tab2X + 16, tabY + 26);
    ctx.font = `500 16px ${UI_FONT}`;
    ctx.fillStyle = '#756E88';
    ctx.fillText('heart.css', tab2X + 34, tabY + 26);

    // --- C. Breadcrumb Bar ---
    const crumbY = tabY + 50;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cardX, crumbY, cardW, 40);
    ctx.font = `500 14.5px ${UI_FONT}`;
    ctx.fillStyle = '#928BA3';
    ctx.fillText(`${projectName}  ›  src  ›  ${cleanFile}  ›  I`, cardX + SIDEBAR_W + 14, crumbY + 20);

    // Subtle divider line under breadcrumb
    ctx.fillStyle = '#F0ECF7';
    ctx.fillRect(cardX, crumbY + 39, cardW, 1);

    // --- D. Left Activity Sidebar ---
    ctx.fillStyle = PAL.sidebarBg;
    ctx.fillRect(cardX, tabY, SIDEBAR_W, cardH - 44);
    this.drawSidebarIcons(ctx, cardX, crumbY + 72);

    // --- E. Code Lines, Git Gutter, Active Sakura Row, Selection Box & Inline Pills ---
    ctx.font = `700 ${CODE_FONT_SIZE}px ${CODE_FONT}`;
    ctx.textBaseline = 'middle';

    let autocompleteAnchor: { x: number; y: number; suggestions: Array<{ icon: 'f' | 'd'; label: string }>; prog: number } | null = null;
    let activeHoverTip: { x: number; y: number; tip: HoverTooltipInfo; prog: number } | null = null;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i > activeLineIdx) break; // Future lines not typed yet!

      const ly = cardY + lineYs[i];
      // Skip lines far off-screen for zero wasted work
      if (ly < cardY + this.camY - 260 || ly > cardY + this.camY + 1250) {
        continue;
      }

      const isActive = i === activeLineIdx;

      // Active Sakura Pink Highlight Strip
      if (isActive && !line.isBlank) {
        ctx.fillStyle = PAL.activeRowFill;
        ctx.fillRect(cardX, ly - LINE_H * 0.5, cardW, LINE_H);
      }

      // Git-diff mint green bar along left gutter
      if (!line.isBlank) {
        ctx.fillStyle = isActive ? PAL.gutterActive : PAL.gutterAdd;
        roundRectPath(
          ctx,
          cardX + SIDEBAR_W + 10,
          ly - LINE_H * 0.44,
          3.2,
          LINE_H * 0.88,
          1.5
        );
        ctx.fill();
      }

      // Line number
      ctx.font = `${isActive ? 700 : 600} 23px ${CODE_FONT}`;
      ctx.textAlign = 'right';
      ctx.fillStyle = isActive ? PAL.lineNumActive : PAL.lineNum;
      ctx.fillText(String(line.lineNum), cardX + SIDEBAR_W + GUTTER_W - 14, ly + 1);

      if (line.isBlank) continue;

      // Vertical indent guide hairlines
      if (line.indent > 0) {
        ctx.fillStyle = '#E7E2F0';
        for (let g = 0; g < line.indent; g++) {
          ctx.fillRect(
            cardX + CODE_ORIGIN_X + g * INDENT_PX + 2,
            ly - LINE_H * 0.5,
            1.4,
            LINE_H
          );
        }
      }

      // Render syntax-highlighted characters (clamped to typedChars on active line)
      const charsToDraw = isActive ? typedChars : line.rawCode.length;
      ctx.font = `700 ${CODE_FONT_SIZE}px ${CODE_FONT}`;
      ctx.textAlign = 'left';

      let drawX = cardX + CODE_ORIGIN_X + line.indent * INDENT_PX;
      let consumed = 0;
      let lastTokenBox: { x: number; w: number; text: string } | null = null;
      let prevTokenBox: { x: number; w: number } | null = null;

      for (const sp of line.spans) {
        if (consumed >= charsToDraw) break;
        const take = Math.min(sp.text.length, charsToDraw - consumed);
        const slice = sp.text.slice(0, take);
        const w = ctx.measureText(slice).width;

        if (sp.kind !== 'space' && sp.kind !== 'punct' && sp.kind !== 'bracket') {
          if (lastTokenBox) prevTokenBox = { x: lastTokenBox.x, w: lastTokenBox.w };
          lastTokenBox = { x: drawX, w, text: slice };
        }

        ctx.fillStyle = sp.color;
        ctx.fillText(slice, drawX, ly);
        drawX += w;
        consumed += take;
      }

      // Active line: Signature Hot-Pink Selection Outline Box around active token + Magenta Caret!
      if (isActive) {
        if (prevTokenBox && lineProgress < 0.85) {
          roundRectPath(ctx, prevTokenBox.x - 4, ly - 22, prevTokenBox.w + 8, 44, 7);
          ctx.strokeStyle = 'rgba(224, 36, 117, 0.34)';
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }

        if (lastTokenBox) {
          roundRectPath(ctx, lastTokenBox.x - 4, ly - 22, lastTokenBox.w + 8, 44, 7);
          ctx.fillStyle = 'rgba(224, 36, 117, 0.08)';
          ctx.fill();
          ctx.strokeStyle = PAL.pinkAccent;
          ctx.lineWidth = 2.0;
          ctx.stroke();
        }

        // Tall vibrant magenta vertical typing caret
        const caretBlink = 0.72 + 0.28 * Math.sin(timeSec * 9.5);
        ctx.save();
        ctx.globalAlpha = caretBlink;
        roundRectPath(ctx, drawX + 1.5, ly - 23, 3.6, 46, 2);
        ctx.fillStyle = PAL.pinkAccent;
        ctx.fill();
        ctx.restore();

        // Queue floating autocomplete dropdown while typing a property/method word (0.18..0.88)
        if (
          line.autocompleteSuggestions &&
          lastTokenBox &&
          lineProgress > 0.14 &&
          lineProgress < 0.92
        ) {
          const popP =
            lineProgress < 0.35
              ? (lineProgress - 0.14) / 0.21
              : lineProgress > 0.78
                ? (0.92 - lineProgress) / 0.14
                : 1;
          autocompleteAnchor = {
            x: lastTokenBox.x - 4,
            y: ly + 30,
            suggestions: line.autocompleteSuggestions,
            prog: clamp(popP, 0, 1),
          };
        }
      }

      // Hover Tooltip Card (`(property) ...` / `(method) ...`) right above completed or near-complete highlight line!
      if (line.hoverTip) {
        const tipAge = timeSec - (line.startTime + (line.endTime - line.startTime) * 0.45);
        if (tipAge > 0 && tipAge < 3.6) {
          const tipP = tipAge < 0.32 ? tipAge / 0.32 : tipAge > 3.1 ? (3.6 - tipAge) / 0.5 : 1;
          const anchorX =
            cardX + CODE_ORIGIN_X + line.indent * INDENT_PX + line.hoverTip.anchorChar * CHAR_ADVANCE;
          activeHoverTip = {
            x: anchorX,
            y: ly - 16,
            tip: line.hoverTip,
            prog: clamp(tipP, 0, 1),
          };
        }
      }

      // Inline Pastel Status Pill right below completed block!
      if (line.pillAfter && (!isActive || lineProgress > 0.78)) {
        const pillAge = isActive
          ? (lineProgress - 0.78) / 0.22
          : clamp((timeSec - line.endTime) / 0.28 + 1, 0, 1);
        this.drawInlineStatusPill(
          ctx,
          cardX + CODE_ORIGIN_X + 6,
          ly + LINE_H * 0.5 + PILL_GAP_H * 0.48,
          line.pillAfter,
          pillAge
        );
      }
    }

    // Draw floating popups on top of all code lines (inside tilted editor space!)
    if (activeHoverTip) {
      this.drawHoverTooltipCard(
        ctx,
        activeHoverTip.x,
        activeHoverTip.y,
        activeHoverTip.tip,
        activeHoverTip.prog
      );
    }
    if (autocompleteAnchor) {
      this.drawAutocompleteCard(
        ctx,
        autocompleteAnchor.x,
        autocompleteAnchor.y,
        autocompleteAnchor.suggestions,
        autocompleteAnchor.prog
      );
    }

    ctx.restore(); // end editor window clip
    ctx.restore(); // end 2.5D tilted camera transform

    // 4. Soft Pastel Top & Bottom Atmospheric Veil (keeps scrolled top lines dreamy like reference!)
    const topVeil = ctx.createLinearGradient(0, 0, 0, 155);
    topVeil.addColorStop(0, 'rgba(250, 246, 255, 0.85)');
    topVeil.addColorStop(0.55, 'rgba(250, 246, 255, 0.28)');
    topVeil.addColorStop(1, 'rgba(250, 246, 255, 0)');
    ctx.fillStyle = topVeil;
    ctx.fillRect(0, 0, VIRTUAL_W, 155);

    // 5. Drifting Pastel Petals / Confetti Flakes
    for (let i = 0; i < this.petals.length; i++) {
      const p = this.petals[i];
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.ellipse(0, 0, p.rx, p.ry, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6. Vibrant Multi-Color Confetti Bursts
    for (let i = 0; i < this.confetti.length; i++) {
      const c = this.confetti[i];
      const lifeP = c.life / c.maxLife;
      const alpha = lifeP > 0.72 ? (1 - lifeP) / 0.28 : 1;
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(c.rot);
      ctx.globalAlpha = alpha * 0.92;
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.w * 0.5, -c.h * 0.5, c.w, c.h);
      ctx.restore();
    }

    // 7. Crisp Midground Hearts + Dreamy Soft-Focus Foreground Bokeh Pink Hearts!
    for (let i = 0; i < this.hearts.length; i++) {
      const h = this.hearts[i];
      const lifeP = h.life / h.maxLife;
      const fadeIn = clamp(lifeP / 0.14, 0, 1);
      const fadeOut = lifeP > 0.68 ? clamp((1 - lifeP) / 0.32, 0, 1) : 1;
      const alpha = fadeIn * fadeOut * (h.bokeh ? 0.78 : 0.94);
      this.drawHeartShape(ctx, h.x, h.y, h.size, h.rot, h.color, alpha, h.bokeh);
    }

    // Optional intro/outro overlay when explicitly non-fade (light mode opens crisp bright!)
    if (
      (cs.videoIntroEffect && cs.videoIntroEffect !== 'none' && cs.videoIntroEffect !== 'fade') ||
      (cs.videoOutroEffect && cs.videoOutroEffect !== 'none' && cs.videoOutroEffect !== 'fade')
    ) {
      drawVideoIntroOutroOverlay(
        ctx,
        VIRTUAL_W,
        VIRTUAL_H,
        timeSec,
        durationSec,
        THEME_PALETTES.rose,
        cs
      );
    }

    ctx.restore();
  }
}
