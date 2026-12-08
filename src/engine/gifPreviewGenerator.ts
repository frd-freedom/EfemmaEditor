/**
 * Pure-TypeScript Animated GIF89a Preview Generator.
 *
 * Encodes crisp 116×68 looping animated `.gif` blobs lazily on demand and caches
 * them in memory. Because previews render as native `<img src="blob:..." />`,
 * mobile browsers animate every effect card at ZERO ongoing JS CPU cost!
 */

const GIF_W = 116;
const GIF_H = 68;
const FRAME_COUNT = 14;
const FRAME_DELAY_CS = 7; // 70ms per frame (~14.3fps silky loop)

// 64-color (6-bit) curated dark studio + neon palette
const PALETTE_RGB: [number, number, number][] = [
  // Dark obsidian / neutral steps (0-11)
  [2, 3, 6],
  [9, 7, 16],
  [14, 17, 26],
  [22, 27, 42],
  [35, 42, 62],
  [58, 68, 92],
  [96, 110, 138],
  [148, 163, 184],
  [203, 213, 225],
  [241, 245, 249],
  [255, 255, 255],
  [4, 12, 28],
  // Rose / Magenta / Crimson (12-21)
  [54, 10, 32],
  [102, 16, 56],
  [158, 22, 84],
  [225, 29, 108],
  [244, 63, 142],
  [244, 114, 182],
  [253, 164, 175],
  [239, 68, 68],
  [255, 66, 84],
  [95, 18, 30],
  // Cyan / Sky / Blue (22-31)
  [7, 25, 48],
  [12, 48, 86],
  [14, 102, 160],
  [14, 165, 233],
  [34, 211, 238],
  [56, 189, 248],
  [125, 211, 252],
  [186, 230, 253],
  [29, 78, 216],
  [99, 102, 241],
  // Gold / Amber / Orange (32-41)
  [52, 26, 8],
  [112, 54, 10],
  [180, 83, 9],
  [217, 119, 6],
  [245, 158, 11],
  [251, 146, 60],
  [251, 191, 36],
  [250, 204, 21],
  [253, 224, 71],
  [254, 240, 138],
  // Purple / Violet (42-49)
  [26, 11, 46],
  [59, 18, 96],
  [107, 33, 168],
  [147, 51, 234],
  [168, 85, 247],
  [192, 132, 252],
  [216, 180, 254],
  [88, 28, 135],
  // Emerald / Teal / Matrix Green (50-57)
  [4, 24, 18],
  [6, 52, 38],
  [5, 102, 72],
  [16, 185, 129],
  [52, 211, 153],
  [110, 231, 183],
  [20, 184, 166],
  [45, 212, 191],
  // Warm Sunset & Midtones (58-63)
  [89, 22, 60],
  [43, 13, 56],
  [131, 24, 67],
  [30, 41, 59],
  [15, 23, 42],
  [71, 85, 105],
];

// Fast 12-bit RGB444 -> 6-bit palette index lookup table (built ONCE)
let quantLut: Uint8Array | null = null;

function getQuantLut(): Uint8Array {
  if (quantLut) return quantLut;
  const lut = new Uint8Array(4096);
  for (let r4 = 0; r4 < 16; r4++) {
    const r = (r4 << 4) | r4;
    for (let g4 = 0; g4 < 16; g4++) {
      const g = (g4 << 4) | g4;
      for (let b4 = 0; b4 < 16; b4++) {
        const b = (b4 << 4) | b4;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < 64; i++) {
          const pr = PALETTE_RGB[i][0];
          const pg = PALETTE_RGB[i][1];
          const pb = PALETTE_RGB[i][2];
          const dr = r - pr;
          const dg = g - pg;
          const db = b - pb;
          const dist = dr * dr * 2 + dg * dg * 4 + db * db;
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        lut[(r4 << 8) | (g4 << 4) | b4] = bestIdx;
      }
    }
  }
  quantLut = lut;
  return lut;
}

/**
 * Clean, guaranteed-valid GIF89a LZW encoder for 6-bit indexed frames.
 */
function encodeLzw6Bit(pixels: Uint8Array): number[] {
  const minCodeSize = 6;
  const clearCode = 1 << minCodeSize; // 64
  const eoiCode = clearCode + 1; // 65

  const outBytes: number[] = [];
  let bitBuf = 0;
  let bitCount = 0;

  const emitCode = (code: number, width: number) => {
    bitBuf |= code << bitCount;
    bitCount += width;
    while (bitCount >= 8) {
      outBytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  let codeSize = minCodeSize + 1; // 7
  let nextCode = eoiCode + 1; // 66
  const dict = new Map<number, number>();

  emitCode(clearCode, codeSize);

  let prefix = pixels[0];
  for (let i = 1; i < pixels.length; i++) {
    const k = pixels[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
    } else {
      emitCode(prefix, codeSize);
      if (nextCode < 4095) {
        dict.set(key, nextCode);
        if (nextCode === 1 << codeSize && codeSize < 12) {
          codeSize++;
        }
        nextCode++;
      } else {
        emitCode(clearCode, codeSize);
        dict.clear();
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
      }
      prefix = k;
    }
  }

  emitCode(prefix, codeSize);
  emitCode(eoiCode, codeSize);
  if (bitCount > 0) {
    outBytes.push(bitBuf & 0xff);
  }
  return outBytes;
}

function buildGifBlobUrl(frames: Uint8Array[], w: number, h: number, delayCs: number): string {
  const bytes: number[] = [];
  const pushStr = (s: string) => {
    for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
  };
  const pushU16 = (v: number) => {
    bytes.push(v & 0xff, (v >>> 8) & 0xff);
  };

  // Header
  pushStr('GIF89a');
  // Logical Screen Descriptor (64-color global table -> packed = 0b11110101 = 0xF5)
  pushU16(w);
  pushU16(h);
  bytes.push(0xf5, 0x00, 0x00);

  // Global Color Table (64 × 3 bytes)
  for (let i = 0; i < 64; i++) {
    bytes.push(PALETTE_RGB[i][0], PALETTE_RGB[i][1], PALETTE_RGB[i][2]);
  }

  // Netscape 2.0 infinite looping extension
  bytes.push(0x21, 0xff, 0x0b);
  pushStr('NETSCAPE2.0');
  bytes.push(0x03, 0x01, 0x00, 0x00, 0x00);

  // Frames
  for (let f = 0; f < frames.length; f++) {
    // Graphic Control Extension
    bytes.push(0x21, 0xf9, 0x04, 0x04);
    pushU16(delayCs);
    bytes.push(0x00, 0x00);

    // Image Descriptor
    bytes.push(0x2c);
    pushU16(0);
    pushU16(0);
    pushU16(w);
    pushU16(h);
    bytes.push(0x00);

    // LZW Image Data
    bytes.push(0x06); // minCodeSize = 6
    const lzw = encodeLzw6Bit(frames[f]);
    for (let offset = 0; offset < lzw.length; offset += 255) {
      const chunkLen = Math.min(255, lzw.length - offset);
      bytes.push(chunkLen);
      for (let k = 0; k < chunkLen; k++) {
        bytes.push(lzw[offset + k]);
      }
    }
    bytes.push(0x00); // Block terminator
  }

  // GIF Trailer
  bytes.push(0x3b);

  const blob = new Blob([new Uint8Array(bytes)], { type: 'image/gif' });
  return URL.createObjectURL(blob);
}

const gifCache = new Map<string, string>();
let scratchCanvas: HTMLCanvasElement | null = null;
let scratchCtx: CanvasRenderingContext2D | null = null;

function ensureScratch(): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  if (!scratchCanvas) {
    scratchCanvas = document.createElement('canvas');
    scratchCanvas.width = GIF_W;
    scratchCanvas.height = GIF_H;
    scratchCtx = scratchCanvas.getContext('2d', { willReadFrequently: true });
  }
  if (!scratchCanvas || !scratchCtx) return null;
  return { canvas: scratchCanvas, ctx: scratchCtx };
}

function drawMiniHeart(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x, y + r * 0.8);
  ctx.bezierCurveTo(x - r * 1.15, y + r * 0.1, x - r * 1.1, y - r * 0.85, x, y - r * 0.2);
  ctx.bezierCurveTo(x + r * 1.1, y - r * 0.85, x + r * 1.15, y + r * 0.1, x, y + r * 0.8);
  ctx.fill();
}

function drawPreviewFrame(ctx: CanvasRenderingContext2D, key: string, phase: number) {
  const w = GIF_W;
  const h = GIF_H;
  const rad = phase * Math.PI * 2;
  const beat = Math.exp(-Math.pow((phase % 0.5) * 9.5, 2));

  // Default dark obsidian studio base
  ctx.fillStyle = '#090710';
  ctx.fillRect(0, 0, w, h);

  const [category, id] = key.split(':');

  // 1. SPARKLE TEKS PREVIEWS (clinging directly ONTO the lyric letters!)
  if (category === 'sparkle') {
    ctx.font = '700 14px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('you.miss()', w * 0.5, h * 0.52);

    if (id === 'none') {
      ctx.fillStyle = '#64748b';
      ctx.font = '500 9px monospace';
      ctx.fillText('clean text', w * 0.5, h * 0.80);
      return;
    }

    // Coordinates pinned tightly along the letters of "you.miss()"!
    const pts = [
      [21, 29],
      [34, 38],
      [48, 28],
      [62, 37],
      [76, 29],
      [90, 38],
      [96, 30],
    ];
    pts.forEach(([px, py], i) => {
      const tw = 0.22 + 0.78 * Math.pow(0.5 + 0.5 * Math.sin(rad * 2 + i * 1.2), 2);
      const sz = (3.0 + (i % 3) * 1.3) * tw;
      const y = py + Math.sin(rad + i) * 1.5;
      if (id === 'cross-stars') {
        ctx.fillStyle = i % 2 === 0 ? '#f472b6' : '#ffffff';
        ctx.beginPath();
        ctx.moveTo(px, y - sz * 1.15);
        ctx.quadraticCurveTo(px, y, px + sz * 1.15, y);
        ctx.quadraticCurveTo(px, y, px, y + sz * 1.15);
        ctx.quadraticCurveTo(px, y, px - sz * 1.15, y);
        ctx.quadraticCurveTo(px, y, px, y - sz * 1.15);
        ctx.closePath();
        ctx.fill();
      } else if (id === 'diamond-glint') {
        ctx.fillStyle = i % 2 === 0 ? '#facc15' : '#ffffff';
        ctx.beginPath();
        ctx.moveTo(px, y - sz * 1.3);
        ctx.lineTo(px + sz * 0.4, y);
        ctx.lineTo(px, y + sz * 1.3);
        ctx.lineTo(px - sz * 0.4, y);
        ctx.closePath();
        ctx.fill();
      } else if (id === 'neon-dust') {
        ctx.fillStyle = i % 2 === 0 ? '#38bdf8' : '#f472b6';
        ctx.beginPath();
        ctx.arc(px, y, Math.max(1.4, sz * 0.48), 0, Math.PI * 2);
        ctx.fill();
      } else if (id === 'heart-spark') {
        ctx.fillStyle = i % 2 === 0 ? '#f43f8e' : '#fda4af';
        drawMiniHeart(ctx, px, y, sz * 0.8);
      } else if (id === 'prism-burst') {
        const cols = ['#f43f8e', '#38bdf8', '#facc15', '#34d399', '#c084fc'];
        ctx.strokeStyle = cols[i % cols.length];
        ctx.lineWidth = 1.5;
        const c = Math.cos(rad + i) * sz;
        const s = Math.sin(rad + i) * sz;
        ctx.beginPath();
        ctx.moveTo(px - c, y - s);
        ctx.lineTo(px + c, y + s);
        ctx.moveTo(px + s, y - c);
        ctx.lineTo(px - s, y + c);
        ctx.stroke();
      }
    });
    return;
  }

  // 1b. TEXT SHATTER / PECAH TEKS PREVIEWS
  if (category === 'shatter') {
    const cx = w * 0.5;
    const cy = h * 0.52;
    ctx.font = '700 15px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('you', cx, cy);

    if (id === 'none') {
      ctx.fillStyle = '#64748b';
      ctx.font = '500 9px monospace';
      ctx.fillText('no shatter', cx, h * 0.8);
      return;
    }

    const p = phase;
    if (id === 'glass-shards') {
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const sx = cx + Math.cos(ang) * (8 + p * 26);
        const sy = cy + Math.sin(ang) * (6 + p * 20) + p * p * 8;
        ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#38bdf8';
        ctx.beginPath();
        ctx.moveTo(sx, sy - 4);
        ctx.lineTo(sx + 3.5, sy + 2.5);
        ctx.lineTo(sx - 3, sy + 2);
        ctx.closePath();
        ctx.fill();
      }
    } else if (id === 'pixel-dissolve') {
      for (let i = 0; i < 14; i++) {
        const ang = (i / 14) * Math.PI * 2 + 0.3;
        const px = cx + Math.cos(ang) * (6 + p * 28);
        const py = cy + Math.sin(ang) * (5 + p * 18) - p * 8;
        ctx.fillStyle = i % 3 === 0 ? '#ffffff' : i % 3 === 1 ? '#f43f8e' : '#38bdf8';
        ctx.fillRect(px, py, 3.2, 3.2);
      }
    } else if (id === 'spark-explode') {
      for (let i = 0; i < 10; i++) {
        const ang = (i / 10) * Math.PI * 2;
        const r0 = 8 + p * 18;
        const r1 = r0 + 10 * (1 - p * 0.5);
        ctx.strokeStyle = i % 2 === 0 ? '#facc15' : '#f43f8e';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.stroke();
      }
    } else if (id === 'glitch-shatter') {
      const sh = Math.sin(p * Math.PI) * 11;
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(34 - sh, 26, 48, 4);
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(34 + sh, 36, 48, 4);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('you', cx - sh * 0.5, cy);
      ctx.fillStyle = '#f43f8e';
      ctx.fillText('you', cx + sh * 0.5, cy);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('you', cx, cy);
    } else if (id === 'ember-ash') {
      for (let i = 0; i < 12; i++) {
        const px = 38 + (i / 11) * 40 + Math.sin(rad + i) * 5;
        const py = cy + 4 - p * (14 + (i % 4) * 7);
        ctx.fillStyle = i % 3 === 0 ? '#fde047' : i % 3 === 1 ? '#fb923c' : '#f43f8e';
        ctx.beginPath();
        ctx.arc(px, py, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    return;
  }

  // 1c. ENDING CLIMAX CARD BOX PREVIEWS
  if (category === 'card') {
    const pulse = 1 + beat * 0.04;
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.scale(pulse, pulse);
    ctx.translate(-w * 0.5, -h * 0.5);

    if (id === 'classic-neon') {
      ctx.fillStyle = '#0e0c18';
      ctx.fillRect(14, 14, 88, 42);
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(14, 14, 88, 42);
      ctx.font = '700 14px Georgia, serif';
      ctx.fillStyle = '#facc15';
      ctx.fillText('“', 10, 22);
      ctx.fillText('”', 96, 60);
      ctx.font = '700 9px monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('miss you', 24, 32);
      ctx.fillStyle = '#fde047';
      ctx.fillText('I.miss(you)', 24, 46);
    } else if (id === 'mac-window') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(12, 10, 92, 48);
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(12, 10, 92, 12);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(12, 10, 92, 48);
      ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(19, 16, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#facc15'; ctx.beginPath(); ctx.arc(26, 16, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#34d399'; ctx.beginPath(); ctx.arc(33, 16, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.font = '700 9px monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('miss you', 20, 36);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('come.here()', 20, 48);
    } else if (id === 'cyber-hud') {
      ctx.fillStyle = '#070f1d';
      ctx.fillRect(14, 13, 88, 42);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(14, 24); ctx.lineTo(14, 13); ctx.lineTo(28, 13);
      ctx.moveTo(88, 13); ctx.lineTo(102, 13); ctx.lineTo(102, 24);
      ctx.moveTo(14, 44); ctx.lineTo(14, 55); ctx.lineTo(28, 55);
      ctx.moveTo(88, 55); ctx.lineTo(102, 55); ctx.lineTo(102, 44);
      ctx.stroke();
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(14, 13 + ((phase * 40) % 40), 88, 1.5);
      ctx.font = '700 9px monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('SYNC // END', 26, 33);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('come.here()', 26, 45);
    } else if (id === 'glass-polaroid') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(16, 11, 84, 46);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(16, 11, 84, 2);
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1;
      ctx.strokeRect(16, 11, 84, 46);
      ctx.font = '700 10px monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('miss you', w * 0.5, 31);
      ctx.fillStyle = '#f472b6';
      ctx.fillRect(36, 38, 44, 1.2);
      ctx.font = '500 8px monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText('come.here()', w * 0.5, 48);
    } else if (id === 'music-player') {
      ctx.fillStyle = '#141724';
      ctx.fillRect(12, 10, 92, 48);
      ctx.strokeStyle = '#f43f8e';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(12, 10, 92, 48);
      ctx.font = '700 9px monospace';
      ctx.fillStyle = '#ffffff';
      ctx.fillText('I miss you', 18, 25);
      // Animated equalizer bars & progress bar
      for (let i = 0; i < 6; i++) {
        const bh = 3 + (0.5 + 0.5 * Math.sin(rad * 2 + i)) * 8;
        ctx.fillStyle = '#f43f8e';
        ctx.fillRect(74 + i * 4, 28 - bh, 2.5, bh);
      }
      ctx.fillStyle = '#334155';
      ctx.fillRect(18, 44, 80, 3);
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(18, 44, 20 + phase * 60, 3);
    } else if (id === 'minimal-code') {
      ctx.font = '600 10px monospace';
      ctx.fillStyle = '#64748b';
      ctx.fillText('8', 12, 36);
      ctx.fillStyle = '#facc15';
      ctx.fillText('I.miss(you);', 24, 36);
    }
    ctx.restore();
    return;
  }

  // 2. CIRCLE / WORD HIGHLIGHT PREVIEWS
  if (category === 'circle') {
    ctx.font = '700 15px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('sorry', w * 0.5, h * 0.52);

    const prog = Math.min(1, phase * 1.45);
    const cx = w * 0.5;
    const cy = h * 0.52;

    if (id === 'none') {
      ctx.fillStyle = '#64748b';
      ctx.font = '500 9px monospace';
      ctx.fillText('no mark', cx, h * 0.8);
    } else if (id === 'hand-oval') {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 32, 14, -0.08, -Math.PI * 0.6, -Math.PI * 0.6 + Math.PI * 2.1 * prog);
      ctx.stroke();
    } else if (id === 'double-neon') {
      ctx.strokeStyle = '#f43f8e';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 32, 14, -0.05, 0, Math.PI * 2 * prog);
      ctx.stroke();
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 36, 17, 0.08, 0.3, 0.3 + Math.PI * 1.85 * prog);
      ctx.stroke();
    } else if (id === 'box-frame') {
      const bx = 24;
      const by = 19;
      const bw = 68;
      const bh = 30;
      const cl = 10 * prog;
      ctx.fillStyle = 'rgba(244, 63, 142, 0.18)';
      ctx.fillRect(bx, by, bw * prog, bh);
      ctx.strokeStyle = '#f43f8e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx, by + cl); ctx.lineTo(bx, by); ctx.lineTo(bx + cl, by);
      ctx.moveTo(bx + bw - cl, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cl);
      ctx.moveTo(bx + bw, by + bh - cl); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw - cl, by + bh);
      ctx.moveTo(bx + cl, by + bh); ctx.lineTo(bx, by + bh); ctx.lineTo(bx, by + bh - cl);
      ctx.stroke();
    } else if (id === 'glow-underline') {
      const ex = 28 + 60 * prog;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(28, 46);
      ctx.quadraticCurveTo(58, 49, ex, 45);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(ex - 2, 43, 4, 4);
    } else if (id === 'sparkle-halo') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 32, 14, -0.05, 0, Math.PI * 2);
      ctx.stroke();
      for (let k = 0; k < 3; k++) {
        const a = rad + (k * Math.PI * 2) / 3;
        const sx = cx + Math.cos(a) * 34;
        const sy = cy + Math.sin(a) * 16;
        ctx.fillStyle = k === 0 ? '#ffffff' : '#facc15';
        ctx.beginPath();
        ctx.moveTo(sx, sy - 4); ctx.lineTo(sx + 2, sy); ctx.lineTo(sx, sy + 4); ctx.lineTo(sx - 2, sy);
        ctx.closePath();
        ctx.fill();
      }
    }
    return;
  }

  // 3. PULSE (DENYUT) PREVIEWS
  if (category === 'pulse') {
    let sc = 1;
    let dy = 0;
    let dx = 0;
    if (id === 'heartbeat') {
      const lub = Math.exp(-Math.pow((phase - 0.14) / 0.08, 2));
      const dub = Math.exp(-Math.pow((phase - 0.36) / 0.09, 2)) * 0.7;
      sc = 1 + (lub + dub) * 0.28;
    } else if (id === 'bass-punch') {
      sc = 1 + beat * 0.26;
      dy = -beat * 5;
    } else if (id === 'shockwave') {
      sc = 1 + beat * 0.14;
      const rp = (phase * 2) % 1;
      ctx.strokeStyle = rp < 0.5 ? '#f43f8e' : '#38bdf8';
      ctx.lineWidth = 2.2 * (1 - rp * 0.6);
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 8 + rp * 42, 0, Math.PI * 2);
      ctx.stroke();
    } else if (id === 'neon-breathe') {
      const sw = 0.5 + 0.5 * Math.sin(rad);
      sc = 0.94 + sw * 0.20;
      ctx.fillStyle = sw > 0.5 ? '#581c87' : '#1a0b2e';
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 16 + sw * 14, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'seismic') {
      sc = 1 + beat * 0.25;
      dx = Math.sin(phase * 48) * beat * 7;
      dy = -beat * 6;
      const rp = (phase * 2) % 1;
      ctx.strokeStyle = '#facc15';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(w * 0.5, h * 0.5, 10 + rp * 38, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.save();
    ctx.translate(w * 0.5 + dx, h * 0.5 + dy);
    ctx.scale(sc, sc);
    ctx.font = '700 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = id === 'none' ? '#94a3b8' : '#ffffff';
    ctx.fillText('beat.hit()', 0, 0);
    ctx.restore();
    return;
  }

  // 4. IN / OUT TRANSITION PREVIEWS
  if (category === 'inout') {
    ctx.font = '700 13px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const word = 'lyric.js';
    const inP = Math.min(1, phase / 0.45);
    const outP = phase > 0.72 ? (phase - 0.72) / 0.28 : 0;

    if (id === 'typewriter') {
      const chars = Math.max(1, Math.floor(Math.min(1, phase * 1.4) * word.length));
      const sub = word.slice(0, chars);
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(sub, w * 0.46, h * 0.52);
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(w * 0.46 + ctx.measureText(sub).width * 0.5 + 3, h * 0.52 - 7, 5, 14);
    } else if (id === 'slide-up') {
      const y = h * 0.52 + (1 - inP) * 24 - outP * 22;
      ctx.globalAlpha = Math.max(0.1, inP * (1 - outP));
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(word, w * 0.5, y);
    } else if (id === 'zoom-pop') {
      const sc = 0.45 + 0.65 * Math.sin(Math.min(1, inP) * Math.PI * 0.65) + outP * 0.35;
      ctx.save();
      ctx.globalAlpha = Math.max(0.1, 1 - outP);
      ctx.translate(w * 0.5, h * 0.52);
      ctx.scale(sc, sc);
      ctx.fillStyle = '#facc15';
      ctx.fillText(word, 0, 0);
      ctx.restore();
    } else if (id === 'glitch-cut') {
      const gx = phase < 0.28 || phase > 0.76 ? Math.sin(phase * 95) * 9 : 0;
      if (Math.abs(gx) > 1) {
        ctx.fillStyle = '#38bdf8';
        ctx.fillText(word, w * 0.5 - gx, h * 0.52);
        ctx.fillStyle = '#f43f8e';
        ctx.fillText(word, w * 0.5 + gx, h * 0.52);
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillText(word, w * 0.5, h * 0.52);
    } else if (id === 'shutter-blink') {
      const dark = phase > 0.72 || phase < 0.14;
      ctx.fillStyle = dark ? '#1e293b' : '#ffffff';
      ctx.fillText(word, w * 0.5, h * 0.52);
      if (phase > 0.14 && phase < 0.28) {
        ctx.fillStyle = 'rgba(244, 63, 142, 0.35)';
        ctx.fillRect(0, 0, w, h);
      }
    } else if (id === 'wave-rise') {
      ctx.textAlign = 'left';
      const startX = 24;
      for (let i = 0; i < word.length; i++) {
        const wy = Math.sin(rad * 2 - i * 0.75) * 6;
        ctx.fillStyle = i % 2 === 0 ? '#34d399' : '#f8fafc';
        ctx.fillText(word[i], startX + i * 8.5, h * 0.52 + wy);
      }
    }
    ctx.globalAlpha = 1;
    return;
  }

  // 4b. VIDEO INTRO & VIDEO OUTRO FULL-SCREEN TRANSITION PREVIEWS
  if (category === 'vintro' || category === 'voutro') {
    const isIntro = category === 'vintro';
    // Animate cover 1 -> 0 for intro (with hold), or 0 -> 1 for outro (with hold)
    const t = Math.min(1, Math.max(0, (phase - 0.12) / 0.72));
    const cover = isIntro ? 1 - t : t;
    const zoom =
      id === 'zoom-fade'
        ? isIntro
          ? 1 + cover * 0.25
          : 1 - cover * 0.18
        : 1;

    // Base mini preview scene
    ctx.fillStyle = '#090710';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#4c1033';
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, 28, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(w * 0.5, h * 0.52);
    ctx.scale(zoom, zoom);
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(isIntro ? 'intro()' : 'outro()', 0, 0);
    ctx.restore();

    if (id === 'fade' || id === 'zoom-fade') {
      ctx.fillStyle = `rgba(2, 3, 6, ${cover.toFixed(2)})`;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'flash-white') {
      ctx.fillStyle = `rgba(255, 255, 255, ${cover.toFixed(2)})`;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'cinema-bars') {
      const barH = (h * 0.52) * cover;
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, barH);
      ctx.fillRect(0, h - barH, w, barH);
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(0, barH - 1, w, 1.5);
      ctx.fillRect(0, h - barH, w, 1.5);
    } else if (id === 'glitch-in') {
      ctx.fillStyle = `rgba(2, 3, 6, ${(cover * 0.85).toFixed(2)})`;
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 6; i++) {
        const y = (i * 11 + Math.floor(phase * 18) * 7) % h;
        const bx = Math.sin(phase * 40 + i) * 18 * cover;
        ctx.fillStyle = i % 2 === 0 ? '#38bdf8' : '#f43f8e';
        ctx.fillRect(bx, y, w * Math.max(0.15, cover), 4);
      }
    } else if (id === 'iris-circle') {
      const maxR = Math.hypot(w * 0.5, h * 0.5) + 4;
      const r = Math.max(0, maxR * (1 - cover));
      ctx.fillStyle = '#020306';
      ctx.beginPath();
      ctx.rect(0, 0, w, h);
      if (r > 1) {
        ctx.moveTo(w * 0.5 + r, h * 0.5);
        ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2, true);
      }
      ctx.fill('evenodd');
      if (r > 2 && r < maxR - 2) {
        ctx.strokeStyle = '#f43f8e';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    return;
  }

  // 5. OTHER CAMERA & FX PREVIEWS
  if (category === 'other') {
    ctx.font = '700 12px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (id === 'tilt-lyric') {
      const step = phase < 0.33 ? 0 : phase < 0.66 ? -0.18 : 0.18;
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(step);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('left / right', 0, 0);
      ctx.restore();
    } else if (id === 'tilt-beat') {
      ctx.save();
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(Math.sin(rad * 2) * 0.16);
      ctx.fillStyle = '#f472b6';
      ctx.fillText('beat.sway()', 0, 0);
      ctx.restore();
    } else if (id === 'rgb-split') {
      const sp = 1 + beat * 4.5;
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('rgb.split()', w * 0.5 - sp, h * 0.5);
      ctx.fillStyle = '#f43f8e';
      ctx.fillText('rgb.split()', w * 0.5 + sp, h * 0.5);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('rgb.split()', w * 0.5, h * 0.5);
    } else if (id === 'blink-flash') {
      const flash = phase > 0.75;
      const dark = phase > 0.55 && phase <= 0.75;
      ctx.fillStyle = dark ? '#020306' : flash ? '#e11d6c' : '#090710';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = dark ? '#334155' : '#ffffff';
      ctx.fillText('blink()', w * 0.5, h * 0.5);
    } else if (id === 'crt-scan') {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('retro.crt()', w * 0.5, h * 0.5);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      for (let y = Math.floor(phase * 4); y < h; y += 4) {
        ctx.fillRect(0, y, w, 1.5);
      }
    } else if (id === 'soft-dof') {
      ctx.fillStyle = '#334155';
      ctx.fillText('// prev line', w * 0.5, 19);
      ctx.fillStyle = '#ffffff';
      ctx.fillText('active.line()', w * 0.5, 39);
      ctx.fillStyle = '#334155';
      ctx.fillText('// next', w * 0.5, 56);
    } else if (id === 'mirror-floor') {
      ctx.fillStyle = '#22d3ee';
      ctx.fillText('mirror.fx()', w * 0.5, 29);
      ctx.save();
      ctx.translate(w * 0.5, 43);
      ctx.scale(1, -0.55);
      ctx.fillStyle = '#0e66a0';
      ctx.fillText('mirror.fx()', 0, 0);
      ctx.restore();
    } else if (id === 'camera-drift') {
      const ox = Math.sin(rad) * 10;
      const oy = Math.cos(rad) * 6;
      ctx.fillStyle = '#fde047';
      ctx.fillText('drift.cam()', w * 0.5 + ox, h * 0.5 + oy);
    } else if (id === 'monitor-angle') {
      // Animated angled POV monitor trapezoid (left smaller/farther, right taller/closer) + warm red bezel rim
      const swayX = Math.sin(rad) * 2.2;
      const swayY = Math.cos(rad) * 1.8;
      ctx.save();
      ctx.translate(swayX, swayY);

      // Angled monitor bezel trapezoid
      ctx.beginPath();
      ctx.moveTo(14, 15);
      ctx.lineTo(w - 10, 6);
      ctx.lineTo(w - 10, h - 7);
      ctx.lineTo(14, h - 17);
      ctx.closePath();
      ctx.fillStyle = '#181a20';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // Warm crimson bottom monitor rim like reference video
      ctx.strokeStyle = '#d94848';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(14, h - 17);
      ctx.lineTo(w - 10, h - 7);
      ctx.stroke();

      // Slanted VS Code lines inside angled screen
      ctx.strokeStyle = '#569cd6';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(22, 23);
      ctx.lineTo(w - 28, 17);
      ctx.stroke();

      ctx.strokeStyle = '#ce9178';
      ctx.beginPath();
      ctx.moveTo(22, 31);
      ctx.lineTo(w - 20, 27);
      ctx.stroke();

      // Output divider + lyric typing line
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(17, 38);
      ctx.lineTo(w - 13, 36);
      ctx.stroke();

      const prog = 0.25 + 0.7 * ((phase * 1.4) % 1);
      ctx.strokeStyle = '#f8fafc';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(22, 46);
      ctx.lineTo(22 + (w - 38) * prog, 46 + 4 * prog);
      ctx.stroke();

      // Subtle diagonal LCD reflection sheen
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      ctx.beginPath();
      ctx.moveTo(14, 15);
      ctx.lineTo(54, 10);
      ctx.lineTo(36, h - 14);
      ctx.lineTo(14, h - 17);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    return;
  }

  // 6. GFX OVERLAY PREVIEWS
  if (category === 'gfx') {
    if (id === 'editor-tab') {
      ctx.fillStyle = '#161b2a';
      ctx.fillRect(14, 14, 72, 18);
      ctx.fillStyle = '#f43f8e';
      ctx.fillRect(14, 14, 72, 2);
      ctx.font = '600 9px monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('song.js  ×', 20, 26);
      ctx.fillStyle = '#475569';
      ctx.fillRect(14, 42, 64 + Math.sin(rad) * 14, 4);
      ctx.fillRect(14, 52, 48, 4);
    } else if (id === 'autocomplete') {
      ctx.font = '600 10px monospace';
      ctx.fillStyle = '#38bdf8';
      ctx.fillText('you.mi|', 14, 18);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(18, 25, 76, 34);
      ctx.strokeStyle = '#f43f8e';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(18, 25, 76, 34);
      ctx.fillStyle = phase < 0.5 ? '#9e1654' : '#0e66a0';
      ctx.fillRect(20, phase < 0.5 ? 27 : 42, 72, 14);
      ctx.fillStyle = '#ffffff';
      ctx.font = '500 9px monospace';
      ctx.fillText('missYou()', 24, 37);
      ctx.fillText('midnight', 24, 52);
    } else if (id === 'terminal-bar') {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(12, 18, 52, 4);
      ctx.fillRect(12, 28, 76, 4);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(8, 44, w - 16, 17);
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(8, 44, w - 16, 17);
      ctx.font = '600 8px monospace';
      ctx.fillStyle = '#fbbf24';
      const dots = '.'.repeat(1 + (Math.floor(phase * 4) % 3));
      ctx.fillText(`> await sync${dots}`, 13, 55);
    } else if (id === 'red-squiggles') {
      ctx.font = '700 13px monospace';
      ctx.fillStyle = '#ff4254';
      ctx.fillText('"sorry"', 28, 34);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      const end = 30 + 56 * Math.min(1, phase * 1.4);
      let up = true;
      ctx.moveTo(28, 42);
      for (let x = 32; x <= end; x += 4) {
        ctx.lineTo(x, 42 + (up ? -2.5 : 2.5));
        up = !up;
      }
      ctx.stroke();
    } else if (id === 'audio-bars') {
      const bars = 12;
      for (let i = 0; i < bars; i++) {
        const bh = 8 + (0.5 + 0.5 * Math.sin(rad * 2 + i * 0.7)) * 38;
        ctx.fillStyle = i % 3 === 0 ? '#ffffff' : '#f43f8e';
        ctx.fillRect(12 + i * 8, 56 - bh, 5, bh);
      }
    } else if (id === 'cyber-grid') {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1;
      for (let i = 0; i < 6; i++) {
        const p = ((i + phase * 2) % 6) / 6;
        const y = 30 + p * p * 38;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }
      for (let j = -4; j <= 4; j++) {
        ctx.beginPath();
        ctx.moveTo(w * 0.5 + j * 8, 30);
        ctx.lineTo(w * 0.5 + j * 34, h);
        ctx.stroke();
      }
    } else if (id === 'matrix-rain') {
      ctx.font = '600 9px monospace';
      const g = '01{}()';
      for (let c = 0; c < 10; c++) {
        const y = ((phase * 78 + c * 23) % (h + 18)) - 8;
        ctx.fillStyle = '#34d399';
        ctx.fillText(g[(c + Math.floor(phase * 6)) % g.length], 8 + c * 11, y);
        ctx.fillStyle = '#056648';
        ctx.fillText(g[(c + 2) % g.length], 8 + c * 11, y - 12);
      }
    } else if (id === 'rec-hud') {
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(10, 20); ctx.lineTo(10, 10); ctx.lineTo(20, 10);
      ctx.moveTo(w - 20, 10); ctx.lineTo(w - 10, 10); ctx.lineTo(w - 10, 20);
      ctx.moveTo(10, h - 20); ctx.lineTo(10, h - 10); ctx.lineTo(20, h - 10);
      ctx.moveTo(w - 20, h - 10); ctx.lineTo(w - 10, h - 10); ctx.lineTo(w - 10, h - 20);
      ctx.stroke();
      if (phase < 0.55) {
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(22, 21, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.font = '700 9px monospace';
      ctx.fillStyle = '#f8fafc';
      ctx.fillText('REC', 29, 24);
      ctx.fillText('00:14', 70, 24);
    } else if (id === 'bokeh-orbs') {
      const orbs = [
        [28, 38, 12, '#f43f8e'],
        [68, 26, 15, '#38bdf8'],
        [88, 50, 10, '#facc15'],
        [48, 52, 9, '#a855f7'],
      ] as const;
      orbs.forEach(([ox, oy, r, col], idx) => {
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(
          ox + Math.sin(rad + idx) * 6,
          ((oy - phase * 18 + h) % h),
          r * (0.85 + beat * 0.2),
          0,
          Math.PI * 2
        );
        ctx.fill();
      });
    } else if (id === 'light-beams') {
      for (let i = 0; i < 3; i++) {
        const sway = Math.sin(rad + i * 2) * 18;
        ctx.fillStyle = i === 1 ? '#0e66a0' : '#9e1654';
        ctx.beginPath();
        ctx.moveTo(24 + i * 34, 0);
        ctx.lineTo(32 + i * 34, 0);
        ctx.lineTo(48 + i * 34 + sway, h);
        ctx.lineTo(8 + i * 34 + sway, h);
        ctx.closePath();
        ctx.fill();
      }
    }
    return;
  }

  // 7. BACKGROUND PRESET & PARTICLE LAYER PREVIEWS
  if (category === 'bg' || category === 'bgparticle') {
    const effId = id.replace(/-black$/, '');
    if (id === 'obsidian') {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0.0, '#090710');
      g.addColorStop(0.48, '#360a20');
      g.addColorStop(1.0, beat > 0.5 ? '#9e1654' : '#661038');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'pure-black' || id === 'none') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#334155';
      ctx.fillRect(28, 33, 60, 2);
    } else if (effId === 'snow') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 18; i++) {
        const sx = (i * 19 + Math.sin(rad + i) * 7 + phase * 10) % w;
        const sy = (i * 17 + phase * (28 + (i % 3) * 18)) % h;
        const r = 1.1 + (i % 3) * 0.85;
        ctx.fillStyle = i % 3 === 0 ? '#bae6fd' : '#ffffff';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (effId === 'sakura') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 12; i++) {
        const sx = (i * 23 + Math.sin(rad + i) * 9 + phase * 14) % w;
        const sy = (i * 19 + phase * 34) % h;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(rad + i);
        ctx.fillStyle = i % 2 === 0 ? '#f472b6' : '#fda4af';
        ctx.beginPath();
        ctx.ellipse(0, 0, 3.6, 1.8, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (effId === 'rain') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 14; i++) {
        const rx = ((i * 17 - phase * 16) % w + w) % w;
        const ry = (i * 13 + phase * 68) % h;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx - 3, ry + 11);
        ctx.stroke();
      }
    } else if (effId === 'embers') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 16; i++) {
        const ex = (i * 19 + Math.sin(rad * 2 + i) * 6) % w;
        const ey = h - ((i * 13 + phase * 42) % h);
        ctx.fillStyle = i % 3 === 0 ? '#fde047' : i % 3 === 1 ? '#fb923c' : '#f43f8e';
        ctx.beginPath();
        ctx.arc(ex, ey, 1.6 + (i % 2) * 0.8, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (effId === 'sparkle' || effId === 'sparkle-bg') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 12; i++) {
        const px = 10 + (i * 29) % (w - 20);
        const py = ((10 + i * 19 - phase * 14) % h + h) % h;
        const sz = 2.6 + 2.6 * Math.pow(0.5 + 0.5 * Math.sin(rad * 2 + i), 2);
        ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#f472b6';
        ctx.beginPath();
        ctx.moveTo(px, py - sz);
        ctx.quadraticCurveTo(px, py, px + sz, py);
        ctx.quadraticCurveTo(px, py, px, py + sz);
        ctx.quadraticCurveTo(px, py, px - sz, py);
        ctx.quadraticCurveTo(px, py, px, py - sz);
        ctx.closePath();
        ctx.fill();
      }
    } else if (effId === 'meteor') {
      ctx.fillStyle = '#020306';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 3; i++) {
        const t = (phase + i * 0.33) % 1;
        const hx = 96 - t * 72 + i * 8;
        const hy = 8 + t * 52 + i * 5;
        ctx.strokeStyle = i === 0 ? '#ffffff' : '#7dd3fc';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + 18, hy - 14);
        ctx.stroke();
      }
    } else if (id === 'aurora') {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0.0, '#040c1c');
      g.addColorStop(0.45, '#056648');
      g.addColorStop(0.75, '#0e66a0');
      g.addColorStop(1.0, beat > 0.5 ? '#9333ea' : '#6b21a8');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'synth-sunset') {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0.0, '#1a0b2e');
      g.addColorStop(0.48, '#59163c');
      g.addColorStop(0.82, '#e11d6c');
      g.addColorStop(1.0, beat > 0.5 ? '#fb923c' : '#d97706');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'midnight-blue') {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#040c1c');
      g.addColorStop(0.55, '#0c3056');
      g.addColorStop(1, '#020306');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'emerald-cyber') {
      const g = ctx.createLinearGradient(0, 0, 0, h);
      g.addColorStop(0, '#041812');
      g.addColorStop(0.5, '#063426');
      g.addColorStop(1, '#020306');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'custom-gradient') {
      const g = ctx.createLinearGradient(0, 0, w, h);
      g.addColorStop(0, '#9333ea');
      g.addColorStop(0.5, '#e11d6c');
      g.addColorStop(1, '#0ea5e9');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (id === 'custom-image') {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.moveTo(14, 54); ctx.lineTo(44, 24); ctx.lineTo(72, 46); ctx.lineTo(90, 32); ctx.lineTo(106, 54);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(82, 18, 6 + beat * 1.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.font = '600 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText('code()', w * 0.5, h * 0.52);
  }
}

/**
 * Generates (once) and returns an animated `image/gif` Blob URL for any effect preview key.
 */
export function getEffectPreviewGifUrl(key: string): string {
  const existing = gifCache.get(key);
  if (existing) return existing;

  const scratch = ensureScratch();
  if (!scratch) return '';

  const { ctx } = scratch;
  const lut = getQuantLut();
  const frames: Uint8Array[] = [];

  for (let f = 0; f < FRAME_COUNT; f++) {
    const phase = f / FRAME_COUNT;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    drawPreviewFrame(ctx, key, phase);
    ctx.restore();

    const imgData = ctx.getImageData(0, 0, GIF_W, GIF_H).data;
    const indexed = new Uint8Array(GIF_W * GIF_H);
    for (let p = 0, j = 0; p < indexed.length; p++, j += 4) {
      const r4 = imgData[j] >>> 4;
      const g4 = imgData[j + 1] >>> 4;
      const b4 = imgData[j + 2] >>> 4;
      indexed[p] = lut[(r4 << 8) | (g4 << 4) | b4];
    }
    frames.push(indexed);
  }

  const url = buildGifBlobUrl(frames, GIF_W, GIF_H, FRAME_DELAY_CS);
  gifCache.set(key, url);
  return url;
}
