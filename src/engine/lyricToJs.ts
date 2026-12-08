import {
  ConversionMode,
  CueDisplayStyle,
  LyricCue,
  ThemePhaseId,
} from '../types/studio';

export const USER_SAMPLE_LRC = `[00:00.00]You gotta say that you're sorry at the end of the night
[00:05.16]Wake up in the morning, everything's alright
[00:09.36]At the end of the story, you're holding me tight
[00:14.08]I don't need to worry, am I out of my mind?
[00:18.26]And oh, it's hard to see you, but I wish you were right here
[00:22.12]Oh, it's hard to leave you when I get you everywhere
[00:26.14]All this time I'm thinking I'm strong enough to sink in
[00:31.08]Oh no, I don't need you, but I miss you, come here`;

export const REFERENCE_SAMPLE_LRC = `[00:00.00]I see you lookin', got that little cute thing
[00:02.60]Cause in my heart, let the games begin
[00:05.10]Lihat mata kamu, I'm feelin' the heat
[00:07.30]You're a nerd, but I can't defeat
[00:09.20]Cause I chose you first, baby
[00:11.20]Gonna love you back, baby
[00:13.40]Asalkan bisa jaga hati
[00:15.40]Kamu katakan cinta padaku dulu, maka aku pasti akan mencintaimu selamanya`;

const PHASE_CYCLE: ThemePhaseId[] = ['rose', 'amber', 'cyan', 'gold', 'emerald'];

const CIRCLE_CANDIDATES = new Set([
  'you',
  'your',
  'kamu',
  'kau',
  'mu',
  'me',
  'aku',
  'heart',
  'hati',
  'love',
  'cinta',
  'baby',
  'us',
  'kita',
]);

const EMOTIONAL_WORDS = new Set([
  'sorry',
  'alright',
  'tight',
  'mind',
  'worry',
  'here',
  'everywhere',
  'strong',
  'sink',
  'miss',
  'cute',
  'heat',
  'nerd',
  'defeat',
  'first',
  'baby',
  'heart',
  'hati',
  'cinta',
  'rindu',
  'malam',
  'night',
  'morning',
  'story',
  'forever',
  'selamanya',
  'stay',
  'gone',
  'alone',
  'dream',
  'fire',
  'light',
  'eyes',
  'mata',
  'sayang',
  'pergi',
  'pulang',
]);

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'in',
  'on',
  'at',
  'for',
  'and',
  'or',
  'is',
  'are',
  'was',
  'were',
  'be',
  'that',
  'this',
  'it',
  'oh',
  'yeah',
  'ooh',
  'uh',
  'yang',
  'di',
  'ke',
  'dari',
  'dan',
]);

const CONJUNCTION_WORDS = new Set([
  'but',
  'when',
  'while',
  'because',
  'cause',
  'cuz',
  'if',
  'until',
  'before',
  'after',
  'tapi',
  'namun',
  'saat',
  'ketika',
  'karena',
  'kalau',
  'asalkan',
  'walaupun',
  'meski',
]);

const PREP_CHAIN_WORDS = new Set([
  'at',
  'in',
  'on',
  'to',
  'for',
  'with',
  'from',
  'into',
  'over',
  'under',
  'out',
  'of',
  'di',
  'ke',
  'dari',
  'untuk',
  'dengan',
  'saat',
  'setiap',
]);

const AUTOCOMPLETE_VARIANTS: Record<string, string> = {
  alright: 'all right',
  'the games begin': 'the game begins',
  baby: 'babe',
  'my mind': 'control',
  everywhere: 'anywhere',
  'right here': 'with me',
  'sink in': 'let go',
  sorry: 'goodbye',
  tight: 'close',
  defeat: 'escape',
  heat: 'spark',
  worry: 'hurry',
  forever: 'always',
  'come here': 'stay here',
  'in the morning': 'at sunrise',
  'strong enough': 'brave enough',
};

function toIdent(word: string): string {
  const cleaned = word
    .replace(/['’]/g, '')
    .replace(/[^a-zA-Z0-9_]/g, '');
  if (!cleaned) return 'it';
  if (/^\d/.test(cleaned)) return `_${cleaned}`;
  if (cleaned === 'i' || cleaned === 'I') return 'I';
  return cleaned.toLowerCase();
}

function cleanPhrase(text: string): string {
  return text.replace(/^[,\s!?.-]+|[,\s!?.-]+$/g, '').trim();
}

function expandLeadingContractions(clause: string): string {
  return clause
    .replace(/\bI'm\b/gi, 'I am')
    .replace(/\byou're\b/gi, 'you are')
    .replace(/\bwe're\b/gi, 'we are')
    .replace(/\bthey're\b/gi, 'they are')
    .replace(/\bhe's\b/gi, 'he is')
    .replace(/\bshe's\b/gi, 'she is')
    .replace(/\bit's\b/gi, 'its')
    .replace(/\beverything's\b/gi, 'everything is')
    .replace(/\bnothing's\b/gi, 'nothing is')
    .replace(/\bthere's\b/gi, 'there is')
    .replace(/\bdon't\b/gi, 'dont')
    .replace(/\bcan't\b/gi, 'cant')
    .replace(/\bwon't\b/gi, 'wont')
    .replace(/\bain't\b/gi, 'aint')
    .replace(/\bdidn't\b/gi, 'didnt')
    .replace(/\bdoesn't\b/gi, 'doesnt')
    .replace(/\bshouldn't\b/gi, 'shouldnt')
    .replace(/\bwouldn't\b/gi, 'wouldnt')
    .replace(/\bcouldn't\b/gi, 'couldnt')
    .replace(/\bI'll\b/gi, 'I will')
    .replace(/\byou'll\b/gi, 'you will')
    .replace(/\bI've\b/gi, 'I have')
    .replace(/\byou've\b/gi, 'you have')
    .replace(/\bgonna\b/gi, 'gonna')
    .replace(/\bwanna\b/gi, 'wanna')
    .replace(/\bgotta\b/gi, 'gotta');
}

function stripFillers(clause: string): string {
  return clause
    .replace(/^(and\s+)?(oh\s+no|oh|ooh|yeah|hey|uh|ah|well)[,\s]+/i, '')
    .trim();
}

/**
 * Converts a single natural-language lyric clause into an idiomatic chained JS expression.
 * Example: "you are a nerd" -> you.are("a nerd")
 * Example: "I cant defeat" -> I.cant("defeat")
 * Example: "wake up in the morning" -> wake.up("in the morning")
 * Example: "asalkan bisa jaga hati" -> asalkan.bisa(jaga.hati)
 */
function clauseToJsExpr(rawClause: string): string {
  const cleaned = cleanPhrase(rawClause);
  if (!cleaned) return 'feel(this)';

  const expanded = expandLeadingContractions(cleaned);
  const words = expanded.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'feel(this)';
  if (words.length === 1) return `${toIdent(words[0])}()`;

  // Pattern: Leading conjunction wrapping inner clause -> but(I.cant("defeat"))
  const firstLower = words[0].toLowerCase().replace(/[^a-z]/g, '');
  if (
    CONJUNCTION_WORDS.has(firstLower) &&
    words.length >= 3 &&
    firstLower !== 'cause' &&
    firstLower !== 'asalkan'
  ) {
    const inner = clauseToJsExpr(words.slice(1).join(' '));
    return `${toIdent(firstLower)}(${inner})`;
  }

  // Pattern: "cause in my heart" -> cause.in(my.heart)
  if (
    (firstLower === 'cause' || firstLower === 'cuz') &&
    words.length >= 4 &&
    PREP_CHAIN_WORDS.has(words[1].toLowerCase())
  ) {
    const head = `${toIdent(words[0])}.${toIdent(words[1])}`;
    const argWords = words.slice(2);
    if (argWords.length <= 2) {
      return `${head}(${argWords.map(toIdent).join('.')})`;
    }
    return `${head}(${argWords.slice(0, 2).map(toIdent).join('.')}).let("${argWords.slice(2).join(' ')}")`;
  }

  // Pattern: "at the end of the night/story" -> at(end.of("night"))
  if (/^at\s+the\s+end\s+of\s+/i.test(expanded)) {
    const tail = expanded.replace(/^at\s+the\s+end\s+of\s+(the\s+)?/i, '');
    return `at(end.of("${tail.toLowerCase()}"))`;
  }

  // Pattern: "am I out of my mind" -> am.I(out.of("my mind"))
  if (/^am\s+i\s+/i.test(expanded)) {
    const rest = words.slice(2);
    if (rest.length >= 3 && PREP_CHAIN_WORDS.has(rest[1].toLowerCase())) {
      return `am.I(${toIdent(rest[0])}.${toIdent(rest[1])}("${rest.slice(2).join(' ')}"))`;
    }
    return `am.I("${rest.join(' ')}")`;
  }

  // Pattern: "I dont need to worry" or "I dont need you"
  if (/^i\s+dont\s+/i.test(expanded) && words.length >= 3) {
    const rest = words.slice(2);
    if (rest.length >= 3 && rest[1].toLowerCase() === 'to') {
      return `I.dont(${toIdent(rest[0])}.to("${rest.slice(2).join(' ')}"))`;
    }
    if (rest.length === 2 && CIRCLE_CANDIDATES.has(rest[1].toLowerCase())) {
      return `I.dont(${toIdent(rest[0])}(${toIdent(rest[1])}))`;
    }
    return `I.dont(${toIdent(rest[0])}("${rest.slice(1).join(' ')}"))`;
  }

  // Pattern: "its hard to see you" / "its hard to leave you"
  if (/^its\s+\w+\s+to\s+/i.test(expanded) && words.length >= 4) {
    const adj = toIdent(words[1]);
    const verb = toIdent(words[3]);
    const rest = words.slice(4);
    if (rest.length === 1 && CIRCLE_CANDIDATES.has(rest[0].toLowerCase())) {
      return `its.${adj}(to.${verb}(${toIdent(rest[0])}))`;
    }
    if (rest.length > 0) {
      return `its.${adj}(to.${verb}("${rest.join(' ')}"))`;
    }
    return `its.${adj}(to.${verb}())`;
  }

  // Pattern: "I wish you were right here" -> I.wish(you, "right here")
  if (/^i\s+wish\s+you\s+/i.test(expanded) && words.length >= 4) {
    const tail = words.slice(3).filter((w) => w.toLowerCase() !== 'were');
    return `I.wish(you, "${tail.join(' ')}")`;
  }

  // Pattern: "I get you everywhere" -> I.get(you, "everywhere")
  if (/^i\s+\w+\s+you\s+/i.test(expanded) && words.length >= 4) {
    const verb = toIdent(words[1]);
    const tail = words.slice(3).join(' ');
    return `I.${verb}(you, "${tail}")`;
  }

  // Pattern: "gonna love you back" -> gonna.love(you).back()
  if (/^(gonna|wanna|gotta)\s+\w+\s+you/i.test(expanded) && words.length >= 3) {
    const mod = toIdent(words[0]);
    const verb = toIdent(words[1]);
    const rest = words.slice(3);
    if (rest.length === 0) return `${mod}.${verb}(you)`;
    if (rest.length === 1) return `${mod}.${verb}(you).${toIdent(rest[0])}()`;
    return `${mod}.${verb}(you).${toIdent(rest[0])}("${rest.slice(1).join(' ')}")`;
  }

  // Pattern: "you gotta say that you are sorry at the end of the night"
  const atIdx = words.findIndex(
    (w, idx) => idx >= 3 && PREP_CHAIN_WORDS.has(w.toLowerCase()) && w.toLowerCase() !== 'of'
  );
  if (atIdx >= 3 && words.length >= 6) {
    const leftPart = clauseToJsExpr(words.slice(0, atIdx).join(' '));
    const prep = toIdent(words[atIdx]);
    const rightWords = words.slice(atIdx + 1).filter((w) => w.toLowerCase() !== 'the');
    if (rightWords.length >= 3 && rightWords[1].toLowerCase() === 'of') {
      return `${leftPart}.${prep}(${toIdent(rightWords[0])}.of("${rightWords.slice(2).join(' ')}"))`;
    }
    if (rightWords.length <= 2 && rightWords.length > 0) {
      return `${leftPart}.${prep}(${rightWords.map(toIdent).join('.')})`;
    }
    return `${leftPart}.${prep}("${rightWords.join(' ')}")`;
  }

  // Pattern: 2 words -> a.b()
  if (words.length === 2) {
    const w0 = toIdent(words[0]);
    const w1 = toIdent(words[1]);
    if (CIRCLE_CANDIDATES.has(w1)) {
      return `${w0}(${w1})`;
    }
    return `${w0}.${w1}()`;
  }

  // Pattern: 3 words -> a.b("c") or a.b(c)
  if (words.length === 3) {
    const w0 = toIdent(words[0]);
    const w1 = toIdent(words[1]);
    const w2Lower = words[2].toLowerCase();
    if (CIRCLE_CANDIDATES.has(w2Lower)) {
      return `${w0}.${w1}(${toIdent(words[2])})`;
    }
    return `${w0}.${w1}("${words[2]}")`;
  }

  // Pattern: 4 words -> if last two are simple identifiers (e.g. "asalkan bisa jaga hati")
  if (words.length === 4) {
    const w0 = toIdent(words[0]);
    const w1 = toIdent(words[1]);
    const w2 = words[2];
    const w3 = words[3];
    if (CIRCLE_CANDIDATES.has(w2.toLowerCase())) {
      return `${w0}.${w1}(${toIdent(w2)}, "${w3}")`;
    }
    if (
      w2.length <= 7 &&
      w3.length <= 7 &&
      !STOP_WORDS.has(w2.toLowerCase()) &&
      !STOP_WORDS.has(w3.toLowerCase())
    ) {
      return `${w0}.${w1}(${toIdent(w2)}.${toIdent(w3)})`;
    }
    return `${w0}.${w1}("${w2} ${w3}")`;
  }

  // General 5+ words: chain subject.verb(arg).tail("phrase")
  const w0 = toIdent(words[0]);
  const w1 = toIdent(words[1]);
  // Check if word 2 is a second verb (e.g. "you gotta say ...")
  if (['gotta', 'wanna', 'gonna', 'are', 'am', 'is', 'will', 'can', 'cant', 'dont'].includes(w1) && words.length >= 5) {
    const w2 = toIdent(words[2]);
    const rest = words.slice(3).filter((w, i) => !(i === 0 && w.toLowerCase() === 'that'));
    if (rest.length >= 2 && CIRCLE_CANDIDATES.has(rest[0].toLowerCase())) {
      return `${w0}.${w1}.${w2}(${toIdent(rest[0])}, "${rest.slice(1).join(' ')}")`;
    }
    return `${w0}.${w1}.${w2}("${rest.join(' ')}")`;
  }

  // Check for "you"/"me" pivot in middle
  const pivotIdx = words.findIndex(
    (w, i) => i >= 2 && i <= 3 && CIRCLE_CANDIDATES.has(w.toLowerCase())
  );
  if (pivotIdx !== -1) {
    const head = words.slice(0, pivotIdx).map(toIdent).join('.');
    const pivot = toIdent(words[pivotIdx]);
    const tail = words.slice(pivotIdx + 1).join(' ');
    return tail ? `${head}(${pivot}, "${tail}")` : `${head}(${pivot})`;
  }

  const head = `${w0}.${w1}`;
  const rest = words.slice(2);
  if (rest.length >= 4) {
    const mid = toIdent(rest[0]);
    const tail = rest.slice(1).join(' ');
    return `${head}(${mid}).to("${tail}")`;
  }
  return `${head}("${rest.join(' ')}")`;
}

/**
 * Splits a full lyric line into logical clauses and compiles it directly into a JS statement.
 */
export function compileLyricToJs(rawLine: string): string {
  const stripped = stripFillers(rawLine.trim());
  if (!stripped) return 'silence.hold();';

  // Split by comma or explicit conjunction breakpoints
  const commaParts = stripped
    .split(/\s*,\s*/)
    .map((p) => cleanPhrase(p))
    .filter(Boolean);

  let clauses: string[] = [];
  for (const part of commaParts) {
    // Check for mid-sentence "but", "when", "while", "because"
    const conjMatch = part.match(
      /^(.{6,}?)\s+\b(but|when|while|because|tapi|saat|ketika|karena)\b\s+(.{4,})$/i
    );
    if (conjMatch) {
      clauses.push(conjMatch[1].trim());
      clauses.push(`${conjMatch[2].trim()} ${conjMatch[3].trim()}`);
    } else {
      clauses.push(part);
    }
  }

  // Merge tiny trailing interjections like "baby" into previous clause as .back("baby") or ("baby")
  if (clauses.length >= 2) {
    const last = clauses[clauses.length - 1];
    if (last.split(/\s+/).length === 1 && last.length <= 8) {
      const prev = clauses[clauses.length - 2];
      clauses = clauses.slice(0, -2);
      const prevJs = clauseToJsExpr(prev);
      const lastWord = cleanPhrase(last).toLowerCase();
      if (prevJs.endsWith('()')) {
        clauses.push(`${prevJs.slice(0, -2)}("${lastWord}")`);
      } else {
        clauses.push(`${prevJs}("${lastWord}")`);
      }
      return `${clauses
        .map((c) => (c.includes('(') ? c : clauseToJsExpr(c)))
        .join(', ')};`;
    }
  }

  // Limit to max 3 chained clauses to keep horizontal camera glide crisp
  const compiled = clauses.slice(0, 3).map((c, idx) => {
    const expr = clauseToJsExpr(c);
    // If second clause starts with "when(...)" attach with dot chain!
    if (idx > 0 && expr.startsWith('when(')) {
      return `.${expr}`;
    }
    return idx > 0 ? `, ${expr}` : expr;
  });

  return `${compiled.join('')};`;
}

function pickCircleWord(text: string): string {
  const words = text.match(/[a-zA-Z'’]+/g) || [];
  for (const w of words) {
    const base = w.toLowerCase().replace(/['’].*$/, '');
    if (base === 'you' || base === 'kamu' || base === 'kau') return base;
  }
  for (const w of words) {
    const base = w.toLowerCase().replace(/['’].*$/, '');
    if (CIRCLE_CANDIDATES.has(base)) return base;
  }
  return '';
}

function pickHighlightWord(text: string, circleWord: string): string {
  const words = text.match(/[a-zA-Z'’]+/g) || [];
  for (const w of words) {
    const lower = w.toLowerCase();
    if (lower !== circleWord && EMOTIONAL_WORDS.has(lower)) {
      return w;
    }
  }
  // Pick longest non-stopword near the second half
  const candidates = words.filter(
    (w) =>
      w.length >= 4 &&
      w.toLowerCase() !== circleWord &&
      !STOP_WORDS.has(w.toLowerCase())
  );
  return candidates.length > 0 ? candidates[candidates.length - 1] : '';
}

function extractQuotedStrings(jsCode: string): string[] {
  const matches: string[] = [];
  const regex = /"([^"]+)"/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(jsCode)) !== null) {
    matches.push(m[1]);
  }
  return matches;
}

function buildAutocomplete(
  jsCode: string,
  index: number
): { options: [string, string] | null; trigger: string } {
  const strings = extractQuotedStrings(jsCode);
  if (strings.length === 0) return { options: null, trigger: '' };
  // Show autocomplete on select code lines (like frames 00:04 & 00:12) so it feels intentional, not spammy
  if (index % 2 === 1 || index === 5) {
    const target = strings[strings.length - 1];
    const lower = target.toLowerCase();
    const alt =
      AUTOCOMPLETE_VARIANTS[lower] ||
      (target.endsWith('s')
        ? target.slice(0, -1)
        : target.includes(' ')
          ? target.split(' ').slice(-1)[0]
          : `${target}s`);
    return {
      options: [`"${target}"`, `"${alt}"`],
      trigger: `"${target}"`,
    };
  }
  return { options: null, trigger: '' };
}

function buildTerminalStatus(
  rawText: string,
  jsCode: string,
  circleWord: string,
  highlightWord: string,
  displayStyle: CueDisplayStyle
): string {
  const strings = extractQuotedStrings(jsCode);
  const keyStr = strings[strings.length - 1] || highlightWord || 'pulse';
  const focus = circleWord || 'heart';

  if (displayStyle === 'card') {
    const clean = stripFillers(rawText);
    const parts = clean.split(/,\s*/);
    const tail = parts[parts.length - 1] || keyStr;
    return `await ${toIdent(focus)}.emit("${keyStr}") -> ${toIdent(tail.split(' ')[0])}()`;
  }

  if (displayStyle === 'comment') {
    const shortTail = stripFillers(rawText).split(/\s+/).slice(-4).join(' ');
    return `status: "${keyStr}" // ${shortTail.toLowerCase()}`;
  }

  const firstMethod = jsCode.match(/^([a-zA-Z0-9_]+(?:\.[a-zA-Z0-9_]+)?)/)?.[1] || 'sync';
  return `${firstMethod}(${focus}) // detected "${keyStr}"`;
}

function buildCardDetails(rawText: string, jsCode: string): { header: string; subline: string } {
  const strings = extractQuotedStrings(jsCode);
  const items = strings.length >= 2
    ? strings.slice(0, 2).map((s) => toIdent(s.split(' ')[0]))
    : ['beat', 'heart', 'echo'];
  const clean = stripFillers(rawText);
  const parts = clean.split(/\s*,\s*/);
  const subline = parts.length > 1
    ? `(${parts.slice(1).join(', ')})`
    : `(${jsCode.replace(/;$/, '')})`;

  return {
    header: `Promise.all([ ${items.join(', ')} ]) // sync`,
    subline,
  };
}

/**
 * Parses LRC text — supports both multi-line LRC and single-line concatenated
 * LRC (e.g. "[00:00.00]Line 1[00:05.16]Line 2...").
 */
export function parseLrcToCues(
  lrcInput: string,
  mode: ConversionMode = 'reference',
  totalDurationHint?: number
): LyricCue[] {
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const rawEntries: { time: number; text: string }[] = [];

  const matches: { index: number; endIndex: number; time: number }[] = [];
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(lrcInput)) !== null) {
    const minutes = parseInt(match[1], 10);
    const seconds = parseInt(match[2], 10);
    const fracRaw = match[3] || '0';
    const frac =
      fracRaw.length === 1
        ? parseInt(fracRaw, 10) / 10
        : fracRaw.length === 2
          ? parseInt(fracRaw, 10) / 100
          : parseInt(fracRaw, 10) / 1000;

    matches.push({
      index: match.index,
      endIndex: match.index + match[0].length,
      time: minutes * 60 + seconds + frac,
    });
  }

  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].endIndex;
    const end = i + 1 < matches.length ? matches[i + 1].index : lrcInput.length;
    const text = lrcInput
      .slice(start, end)
      .replace(/[\r\n]+/g, ' ')
      .trim();
    if (text) {
      rawEntries.push({ time: matches[i].time, text });
    }
  }

  // Fallback if user pasted plain lines without timestamps
  if (rawEntries.length === 0) {
    const plainLines = lrcInput
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    plainLines.forEach((text, i) => {
      rawEntries.push({ time: i * 4.0, text });
    });
  }

  rawEntries.sort((a, b) => a.time - b.time);

  const count = rawEntries.length;
  return rawEntries.map((entry, idx) => {
    const isLast = idx + 1 >= count;
    const hasAudioDuration =
      typeof totalDurationHint === 'number' &&
      Number.isFinite(totalDurationHint) &&
      totalDurationHint > entry.time + 0.35;

    const nextStart = !isLast
      ? rawEntries[idx + 1].time
      : hasAudioDuration
        ? totalDurationHint
        : entry.time + 4.8;

    const endTime = !isLast
      ? Math.max(entry.time + 0.45, nextStart)
      : hasAudioDuration
        ? totalDurationHint
        : Math.max(entry.time + 1.2, nextStart);
    const jsCode = compileLyricToJs(entry.text);

    // Phase shifts every 2 lines (matching reference video: 1-2 Rose, 3-4 Amber, 5-7 Cyan, last Gold)
    let theme: ThemePhaseId;
    if (idx === count - 1 && count >= 4) {
      theme = 'gold';
    } else {
      const phaseIdx = Math.floor(idx / 2) % (PHASE_CYCLE.length - 1);
      theme = PHASE_CYCLE[phaseIdx];
    }

    // Style rhythm matching reference video:
    // Line 1 comment, Line 2 code, Line 3 comment, Line 4 code, Line 5 comment, Line 6 code, Line 7 code, Line 8 card
    let displayStyle: CueDisplayStyle = 'code';
    if (mode === 'reference') {
      if (idx === count - 1 && count >= 5) {
        displayStyle = 'card';
      } else if (idx % 2 === 0 && idx < count - 2) {
        displayStyle = 'comment';
      } else {
        displayStyle = 'code';
      }
    } else {
      displayStyle = 'code';
    }

    const circleWord = pickCircleWord(entry.text);
    const highlightWord = pickHighlightWord(entry.text, circleWord);
    const quoted = extractQuotedStrings(jsCode);
    const squiggleWord =
      displayStyle === 'code' && quoted.length > 0 && (idx % 2 === 1 || idx === 6)
        ? `"${quoted[quoted.length - 1]}"`
        : '';

    const ac =
      displayStyle === 'code'
        ? buildAutocomplete(jsCode, idx)
        : { options: null, trigger: '' };

    const terminalText = buildTerminalStatus(
      entry.text,
      jsCode,
      circleWord,
      highlightWord,
      displayStyle
    );
    const card = buildCardDetails(entry.text, jsCode);

    return {
      id: `cue-${idx}-${Math.round(entry.time * 100)}`,
      index: idx + 1,
      startTime: entry.time,
      endTime,
      rawText: entry.text,
      jsCode,
      displayStyle,
      theme,
      circleWord,
      highlightWord,
      squiggleWord,
      autocomplete: ac.options,
      autocompleteTrigger: ac.trigger,
      terminalText,
      cardHeader: card.header,
      cardSubline: card.subline,
    };
  });
}

export function formatTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const totalCs = Math.round(safe * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

/**
 * Shifts every [mm:ss.xx] timestamp in an LRC string by `deltaSec` seconds
 * (clamped >= 0) while preserving exact centisecond precision and text formatting.
 */
export function shiftLrcTimestamps(lrcInput: string, deltaSec: number): string {
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  return lrcInput.replace(tagRegex, (_full, mStr: string, sStr: string, fracRaw?: string) => {
    const mins = Number.parseInt(mStr, 10);
    const secs = Number.parseInt(sStr, 10);
    const frac = fracRaw
      ? Number.parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length)
      : 0;
    const nextSec = Math.max(0, mins * 60 + secs + frac + deltaSec);
    return `[${formatTimestamp(nextSec)}]`;
  });
}
