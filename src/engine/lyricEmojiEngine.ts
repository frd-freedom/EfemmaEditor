export interface LyricEmojiMeta {
  /** Poetic TypeScript function/verb prefix (e.g. "go", "night", "pulse", "love", "return") */
  tsVerb: string;
  /** True on the final climax statement (`return "..."`) */
  isReturnLine: boolean;
  /** Primary inline emojis rendered right after the typed lyric (e.g. ["🌹", "💗"]) */
  inlineEmojis: string[];
  /** Single companion emoji softly trailing beside the typing cursor while typing */
  cursorEmoji: string;
  /** Floating reaction emojis that burst upward when the line finishes (empty if subtle line) */
  floatingEmojis: string[];
  /** Phrase or word inside the lyric string to highlight with glow or box */
  highlightPhrase: string;
  /** Whether the highlight phrase renders with a translucent pill box (like `internet`, `Versailles`) or glowing colored text */
  highlightStyle: 'glow-text' | 'box';
  /** Accent hex color for the function verb, highlight, cursor & line band */
  accentHex: string;
  /** RGB tuple for soft ambient bloom & line highlight band */
  accentRgb: [number, number, number];
  /** Secondary highlight hex color for the highlighted word inside the string */
  highlightHex: string;
  /** Whether this line deserves vertical ghost-echo trails (e.g., emotional climax / pulse / alive) */
  hasGhostEcho: boolean;
}

interface SemanticRule {
  id: string;
  keywords: RegExp;
  tsVerb: string;
  inlineEmojis: string[];
  cursorEmoji: string;
  floatingEmojis: string[];
  accentHex: string;
  accentRgb: [number, number, number];
  highlightHex: string;
  highlightStyle: 'glow-text' | 'box';
  priority: number;
  ghostCandidate?: boolean;
}

const SEMANTIC_RULES: SemanticRule[] = [
  // 1. Kiss / Deep Romance / Forever Love
  {
    id: 'kiss-love',
    keywords: /\b(kiss|cium|cinta|mencintai|love|loved|loving|selamanya|forever|sayang|darling|sweetheart|kekasih|asmara|jatuh cinta)\b/i,
    tsVerb: 'love',
    inlineEmojis: ['🌹', '💗', '🥰'],
    cursorEmoji: '💗',
    floatingEmojis: ['💗', '💕', '💖', '❤️'],
    accentHex: '#f43f8e',
    accentRgb: [244, 63, 142],
    highlightHex: '#fb7185',
    highlightStyle: 'glow-text',
    priority: 10,
    ghostCandidate: true,
  },
  // 2. Crown / Palace / Royal / Luxury / Versailles / Queen / King
  {
    id: 'royal-crown',
    keywords: /\b(versailles|palace|crown|queen|king|royal|throne|istana|raja|ratu|mahkota|princess|prince|gold|emas|walls)\b/i,
    tsVerb: 'palace',
    inlineEmojis: ['👑', '🌹', '🥰'],
    cursorEmoji: '👑',
    floatingEmojis: ['💛', '💛', '✨', '💛'],
    accentHex: '#facc15',
    accentRgb: [250, 204, 21],
    highlightHex: '#fde047',
    highlightStyle: 'box',
    priority: 10,
  },
  // 3. Alive / Pulse / Heartbeat / Heart / Hati
  {
    id: 'pulse-alive',
    keywords: /\b(alive|pulse|heartbeat|heart|hati|jantung|hidup|breathe|nafas|berdetak|feel|feelin|feeling|rasa|merasa)\b/i,
    tsVerb: 'pulse',
    inlineEmojis: ['💗', '💎'],
    cursorEmoji: '💗',
    floatingEmojis: ['💗', '✨', '💕'],
    accentHex: '#fb7185',
    accentRgb: [244, 63, 94],
    highlightHex: '#ff4d6d',
    highlightStyle: 'glow-text',
    priority: 9,
    ghostCandidate: true,
  },
  // 4. Angel / Wing / Heaven / Sky / Fly
  {
    id: 'angel-wing',
    keywords: /\b(angel|wings?|heaven|fly|flying|sky|malaikat|surga|sayap|terbang|langit|awan|clouds?|halo|divine)\b/i,
    tsVerb: 'muse',
    inlineEmojis: ['🪽'],
    cursorEmoji: '🪽',
    floatingEmojis: ['✨', '🪽', '🤍'],
    accentHex: '#fde047',
    accentRgb: [250, 204, 21],
    highlightHex: '#facc15',
    highlightStyle: 'glow-text',
    priority: 9,
  },
  // 5. Diamond / Internet / Shine / Star / Crystal / Digital
  {
    id: 'diamond-shine',
    keywords: /\b(diamond|internet|stalk|stalked|online|screen|shine|shining|sparkle|crystal|gem|berlian|kilau|bersinar|star|stars|bintang|glow|precious|rare|everywhere)\b/i,
    tsVerb: 'search',
    inlineEmojis: ['💎'],
    cursorEmoji: '💎',
    floatingEmojis: ['💎', '✨'],
    accentHex: '#38bdf8',
    accentRgb: [56, 189, 248],
    highlightHex: '#7dd3fc',
    highlightStyle: 'box',
    priority: 9,
  },
  // 6. Lightning / Energy / Go / Fast / Electric / Thunder / Strong
  {
    id: 'lightning-energy',
    keywords: /\b(lightning|thunder|electric|shock|spark|energy|power|petir|kilat|listrik|kuat|strong|fast|cepat|go out|let's go|lets go|steady|run|running|rush|defeat|games begin)\b/i,
    tsVerb: 'go',
    inlineEmojis: ['⚡'],
    cursorEmoji: '⚡',
    floatingEmojis: ['⚡', '✨'],
    accentHex: '#f59e0b',
    accentRgb: [245, 158, 11],
    highlightHex: '#fbbf24',
    highlightStyle: 'glow-text',
    priority: 8,
  },
  // 7. Fire / Burn / Hot / World / Shout / Heat / Flame
  {
    id: 'fire-heat',
    keywords: /\b(fire|flame|burn|burning|hot|heat|damn|world|shout|scream|api|panas|bakar|terbakar|membara|dunia|teriak|bara|wild|crazy)\b/i,
    tsVerb: 'shout',
    inlineEmojis: ['🔥'],
    cursorEmoji: '🔥',
    floatingEmojis: ['🔥', '✨'],
    accentHex: '#f97316',
    accentRgb: [249, 115, 22],
    highlightHex: '#facc15',
    highlightStyle: 'glow-text',
    priority: 8,
  },
  // 8. Moon / Night / Bed / Midnight / Sleep / Dark / Malam
  {
    id: 'moon-night',
    keywords: /\b(night|tonight|midnight|moon|bed|sleep|asleep|bored|dark|malam|bulan|tidur|gelap|larut|sunyi|sepi|stars)\b/i,
    tsVerb: 'night',
    inlineEmojis: ['🌙'],
    cursorEmoji: '🌙',
    floatingEmojis: ['✨', '🌙'],
    accentHex: '#a78bfa',
    accentRgb: [139, 92, 246],
    highlightHex: '#fb7185',
    highlightStyle: 'glow-text',
    priority: 8,
  },
  // 9. Feminine / Intuition / Rose / Pretty / Beauty / Cute / Manis
  {
    id: 'rose-intuition',
    keywords: /\b(feminine|intuition|rose|flower|bloom|beautiful|pretty|cute|gorgeous|manis|cantik|indah|bunga|mawar|pesona|sense)\b/i,
    tsVerb: 'sense',
    inlineEmojis: ['🌹', '💗'],
    cursorEmoji: '💗',
    floatingEmojis: ['💗', '💕', '💖', '💗'],
    accentHex: '#f43f8e',
    accentRgb: [244, 63, 142],
    highlightHex: '#ff4d6d',
    highlightStyle: 'glow-text',
    priority: 9,
  },
  // 10. Butterfly / Close / Pressed / Crush / Shy / Nervous / Bathroom
  {
    id: 'butterfly-crush',
    keywords: /\b(butterfly|butterflies|bathroom|pressed|close|blush|shy|nervous|malu|kupu|deg|grogi|dekat|berdebar|line|crush)\b/i,
    tsVerb: 'close',
    inlineEmojis: ['🦋'],
    cursorEmoji: '🦋',
    floatingEmojis: ['🦋', '✨'],
    accentHex: '#818cf8',
    accentRgb: [129, 140, 248],
    highlightHex: '#f472b6',
    highlightStyle: 'glow-text',
    priority: 8,
  },
  // 11. Dream / Vision / Eyes / Look / See / Mata / Mimpi
  {
    id: 'dream-vision',
    keywords: /\b(dream|dreaming|vision|eyes|look|lookin|looking|see|watch|mimpi|mata|lihat|melihat|tatap|bayang|khayal|wish|berharap)\b/i,
    tsVerb: 'dream',
    inlineEmojis: ['✨', '💫'],
    cursorEmoji: '✨',
    floatingEmojis: ['✨', '💫'],
    accentHex: '#c084fc',
    accentRgb: [192, 132, 252],
    highlightHex: '#fde047',
    highlightStyle: 'glow-text',
    priority: 7,
  },
  // 12. Miss / Hold / Tight / Come Here / Hug / Us / Together / Rindu / Peluk
  {
    id: 'miss-hold',
    keywords: /\b(miss|missing|hold|holding|tight|hug|together|come here|right here|stay|standing|us|kita|rindu|kangen|peluk|genggam|bersama|sini|disini)\b/i,
    tsVerb: 'us',
    inlineEmojis: ['💗'],
    cursorEmoji: '💗',
    floatingEmojis: ['💗', '💕', '🤍'],
    accentHex: '#f472b6',
    accentRgb: [236, 72, 153],
    highlightHex: '#fb7185',
    highlightStyle: 'glow-text',
    priority: 7,
    ghostCandidate: true,
  },
  // 13. Sorry / Broken / Sad / Cry / Tears / Hurt / Leave / Alone / Sink / Pain
  {
    id: 'sorry-heartbreak',
    keywords: /\b(sorry|cry|crying|tears|sad|hurt|pain|broken|leave|leaving|gone|alone|sink|sinking|lost|maaf|sedih|tangis|menangis|sakit|luka|pergi|hilang|sendiri|hancur|pilu|lelah)\b/i,
    tsVerb: 'sorry',
    inlineEmojis: ['🥀', '💔'],
    cursorEmoji: '🥀',
    floatingEmojis: ['🥀', '🫧'],
    accentHex: '#fb7185',
    accentRgb: [225, 29, 72],
    highlightHex: '#ff4d6d',
    highlightStyle: 'glow-text',
    priority: 8,
    ghostCandidate: true,
  },
  // 14. Morning / Sun / Wake / Alright / Smile / Light / Pagi / Cahaya
  {
    id: 'morning-sun',
    keywords: /\b(morning|sun|sunrise|sunshine|wake|waking|alright|smile|light|bright|pagi|matahari|mentari|bangun|senyum|cahaya|terang|hangat|cerah)\b/i,
    tsVerb: 'wake',
    inlineEmojis: ['☀️', '✨'],
    cursorEmoji: '☀️',
    floatingEmojis: ['✨', '💛'],
    accentHex: '#fbbf24',
    accentRgb: [245, 158, 11],
    highlightHex: '#fde047',
    highlightStyle: 'glow-text',
    priority: 7,
  },
  // 15. Mind / Worry / Think / Thought / Head / Pikiran / Bingung
  {
    id: 'mind-think',
    keywords: /\b(mind|worry|think|thinking|thought|head|confused|overthink|pikiran|pikir|bingung|khawatir|resah|gelisah|ragu)\b/i,
    tsVerb: 'mind',
    inlineEmojis: ['🌀', '⚡'],
    cursorEmoji: '🌀',
    floatingEmojis: ['✨', '⚡'],
    accentHex: '#38bdf8',
    accentRgb: [56, 189, 248],
    highlightHex: '#7dd3fc',
    highlightStyle: 'glow-text',
    priority: 6,
  },
  // 16. Story / Time / End / Memory / Cerita / Waktu / Kenangan
  {
    id: 'story-time',
    keywords: /\b(story|time|end|memory|memories|remember|past|cerita|kisah|waktu|akhir|kenangan|ingat|dulu)\b/i,
    tsVerb: 'story',
    inlineEmojis: ['⏳', '✨'],
    cursorEmoji: '✨',
    floatingEmojis: ['✨', '💫'],
    accentHex: '#fb923c',
    accentRgb: [251, 146, 60],
    highlightHex: '#fdba74',
    highlightStyle: 'glow-text',
    priority: 6,
  },
  // 17. Music / Dance / Song / Beat / Rhythm / Lagu / Nada
  {
    id: 'music-dance',
    keywords: /\b(music|song|dance|dancing|beat|rhythm|melody|sing|lagu|musik|nada|irama|menari|nyanyi)\b/i,
    tsVerb: 'play',
    inlineEmojis: ['🎵', '✨'],
    cursorEmoji: '🎵',
    floatingEmojis: ['🎵', '✨'],
    accentHex: '#34d399',
    accentRgb: [52, 211, 153],
    highlightHex: '#6ee7b7',
    highlightStyle: 'glow-text',
    priority: 6,
  },
  // 18. Rain / Water / Ocean / Wave / Hujan / Laut / Ombak
  {
    id: 'rain-ocean',
    keywords: /\b(rain|raining|storm|ocean|sea|wave|water|hujan|badai|laut|ombak|air|gerimis|basah)\b/i,
    tsVerb: 'rain',
    inlineEmojis: ['🌧️', '💎'],
    cursorEmoji: '💧',
    floatingEmojis: ['💧', '✨'],
    accentHex: '#38bdf8',
    accentRgb: [14, 165, 233],
    highlightHex: '#7dd3fc',
    highlightStyle: 'box',
    priority: 7,
  },
];

const FALLBACK_CYCLE: Omit<SemanticRule, 'id' | 'keywords' | 'priority'>[] = [
  {
    tsVerb: 'feel',
    inlineEmojis: ['⚡'],
    cursorEmoji: '⚡',
    floatingEmojis: [],
    accentHex: '#f59e0b',
    accentRgb: [245, 158, 11],
    highlightHex: '#fbbf24',
    highlightStyle: 'glow-text',
  },
  {
    tsVerb: 'echo',
    inlineEmojis: ['✨'],
    cursorEmoji: '✨',
    floatingEmojis: ['✨'],
    accentHex: '#f43f8e',
    accentRgb: [244, 63, 142],
    highlightHex: '#fb7185',
    highlightStyle: 'glow-text',
  },
  {
    tsVerb: 'sync',
    inlineEmojis: ['💎'],
    cursorEmoji: '💎',
    floatingEmojis: ['💎', '✨'],
    accentHex: '#38bdf8',
    accentRgb: [56, 189, 248],
    highlightHex: '#7dd3fc',
    highlightStyle: 'box',
  },
  {
    tsVerb: 'drift',
    inlineEmojis: ['🌙'],
    cursorEmoji: '🌙',
    floatingEmojis: [],
    accentHex: '#a78bfa',
    accentRgb: [167, 139, 250],
    highlightHex: '#c4b5fd',
    highlightStyle: 'glow-text',
  },
  {
    tsVerb: 'glow',
    inlineEmojis: ['💗'],
    cursorEmoji: '💗',
    floatingEmojis: ['💗', '💕'],
    accentHex: '#fb7185',
    accentRgb: [244, 63, 142],
    highlightHex: '#fda4af',
    highlightStyle: 'glow-text',
  },
];

const HIGHLIGHT_STOP_WORDS = new Set([
  'the', 'a', 'an', 'to', 'of', 'in', 'on', 'at', 'for', 'and', 'or', 'is', 'are',
  'was', 'were', 'be', 'that', 'this', 'it', 'its', 'oh', 'yeah', 'ooh', 'uh', 'but',
  'when', 'with', 'from', 'just', 'like', 'how', 'all', 'out', 'up', 'my', 'your',
  'you', 'me', 'we', 'i', 'im', 'am', 'so', 'no', 'not', 'dont', 'cant', 'wont',
  'yang', 'di', 'ke', 'dari', 'dan', 'ini', 'itu', 'aku', 'kamu', 'kau', 'akan',
  'bisa', 'untuk', 'dengan', 'dalam', 'pada', 'maka', 'pasti',
]);

/**
 * Picks a memorable 1–3 word emotional phrase inside `rawText` to illuminate,
 * matching the reference video's highlighted phrases (e.g. "whole damn world",
 * "bored in bed", "internet", "feminine intuition", "vision", "angel", "Versailles").
 */
function pickHighlightPhrase(
  rawText: string,
  matchedKeyword: string | null,
  isBoxStyle: boolean
): string {
  const clean = rawText.trim();
  if (!clean) return '';

  // If we matched a strong semantic keyword, build a natural highlight around it
  if (matchedKeyword) {
    if (isBoxStyle) {
      // Box highlight looks cleanest on a single crisp standout word (e.g. `internet`, `Versailles`)
      return matchedKeyword;
    }
    const escaped = matchedKeyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Optionally capture an adjacent vivid adjective/noun pair (e.g. "feminine intuition", "whole damn world")
    const pairRe = new RegExp(`(\\b[a-zA-Z'’]{3,}\\s+)?\\b${escaped}\\b(\\s+[a-zA-Z'’]{2,})?`, 'i');
    const pairMatch = clean.match(pairRe);
    if (pairMatch) {
      const candidate = pairMatch[0].trim();
      if (candidate.length <= 24) {
        // Strip leading stopword if present
        const words = candidate.split(/\s+/);
        if (words.length >= 2 && HIGHLIGHT_STOP_WORDS.has(words[0].toLowerCase().replace(/['’]/g, ''))) {
          return words.slice(1).join(' ');
        }
        return candidate;
      }
    }
    return matchedKeyword;
  }

  // Fallback: pick the most expressive word near the latter half of the line
  const words = clean.match(/[a-zA-Z'’]+/g) || [];
  const candidates = words.filter(
    (w) => w.length >= 4 && !HIGHLIGHT_STOP_WORDS.has(w.toLowerCase().replace(/['’]/g, ''))
  );
  if (candidates.length === 0) {
    return words[words.length - 1] || '';
  }
  return candidates[candidates.length - 1];
}

/**
 * Derives a clean camelCase function name from the editor filename
 * (e.g. `sorry_tonight.js` -> `sorryTonight`, `drop_dead.ts` -> `dropDead`).
 */
export function fileNameToTsInfo(fileName: string): {
  tsFileName: string;
  folderName: string;
  funcName: string;
} {
  const base = (fileName || 'lyric_sync.ts')
    .trim()
    .replace(/\.(js|jsx|ts|tsx|py|txt|lrc)$/i, '')
    .replace(/[^a-zA-Z0-9_\- ]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^_+|_+$/g, '') || 'lyric_sync';

  const parts = base.split(/[_\-]+/).filter(Boolean);
  const funcName =
    parts.length === 0
      ? 'lyricSync'
      : parts
          .map((p, idx) =>
            idx === 0
              ? p.toLowerCase()
              : p.charAt(0).toUpperCase() + p.slice(1).toLowerCase()
          )
          .join('');

  const folderName = parts[0]?.toLowerCase() || 'lyrics';
  return {
    tsFileName: `${base.toLowerCase()}.ts`,
    folderName,
    funcName,
  };
}

/**
 * Automatically analyzes a lyric line (English or Indonesian) and generates:
 * - Semantic TypeScript verb prefix (or `return` on the final line)
 * - Context-matched inline emojis (❤️/🌹💗, ⚡, 🔥, 💎, 🌙, 🦋, 🪽, 👑, 🥀💔, ☀️, etc.)
 * - Live typing-cursor companion emoji
 * - Floating particle burst emojis for emotional/climax lines
 * - Highlight phrase & accent mood color
 */
export function analyzeLyricForTsEmoji(
  rawText: string,
  cueIndex: number,
  totalCues: number
): LyricEmojiMeta {
  const text = rawText.trim();
  const isLastLine = totalCues >= 4 && cueIndex === totalCues - 1;
  const isPenultimateClimax = totalCues >= 5 && cueIndex === totalCues - 2;

  let bestRule: SemanticRule | null = null;
  let matchedWord: string | null = null;

  for (const rule of SEMANTIC_RULES) {
    const m = text.match(rule.keywords);
    if (m) {
      if (!bestRule || rule.priority > bestRule.priority) {
        bestRule = rule;
        matchedWord = m[0];
      }
    }
  }

  if (bestRule) {
    const highlightPhrase = pickHighlightPhrase(
      text,
      matchedWord,
      bestRule.highlightStyle === 'box'
    );
    // Boost floating emojis on the final return line or penultimate climax line
    let inlineEmojis = [...bestRule.inlineEmojis];
    let floatingEmojis = [...bestRule.floatingEmojis];

    if (isLastLine && floatingEmojis.length === 0) {
      floatingEmojis = [bestRule.cursorEmoji, '💗', '✨'];
    }
    if (isLastLine && inlineEmojis.length === 1) {
      inlineEmojis = [...inlineEmojis, '💗'];
    }

    return {
      tsVerb: isLastLine ? 'return' : bestRule.tsVerb,
      isReturnLine: isLastLine,
      inlineEmojis,
      cursorEmoji: bestRule.cursorEmoji,
      floatingEmojis,
      highlightPhrase,
      highlightStyle: bestRule.highlightStyle,
      accentHex: bestRule.accentHex,
      accentRgb: bestRule.accentRgb,
      highlightHex: bestRule.highlightHex,
      hasGhostEcho: Boolean(isPenultimateClimax || (bestRule.ghostCandidate && cueIndex >= Math.floor(totalCues * 0.65))),
    };
  }

  const fallback = FALLBACK_CYCLE[cueIndex % FALLBACK_CYCLE.length];
  const highlightPhrase = pickHighlightPhrase(
    text,
    null,
    fallback.highlightStyle === 'box'
  );

  return {
    tsVerb: isLastLine ? 'return' : fallback.tsVerb,
    isReturnLine: isLastLine,
    inlineEmojis: isLastLine ? ['🌹', '💗', '🥰'] : [...fallback.inlineEmojis],
    cursorEmoji: isLastLine ? '💗' : fallback.cursorEmoji,
    floatingEmojis: isLastLine ? ['💗', '💕', '💖', '❤️'] : [...fallback.floatingEmojis],
    highlightPhrase,
    highlightStyle: fallback.highlightStyle,
    accentHex: isLastLine ? '#f43f8e' : fallback.accentHex,
    accentRgb: isLastLine ? [244, 63, 142] : fallback.accentRgb,
    highlightHex: isLastLine ? '#fb7185' : fallback.highlightHex,
    hasGhostEcho: isPenultimateClimax,
  };
}
