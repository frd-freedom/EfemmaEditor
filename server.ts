import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  attachAudioToRenderJob,
  cancelRenderJob,
  createServerRenderJob,
  getCompletedRenderFile,
  getRenderJobStatus,
  getServerRenderCapabilities,
  isValidJobId,
  MAX_AUDIO_UPLOAD_BYTES,
  startServerRenderJob,
} from './server/ffmpegRenderPipeline';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const VIDEO_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;
const NOTUBE_CDN_HOST_REGEX = /^s\d{1,3}\.notube\.net$/;
const MAX_MP3_BYTES = 28 * 1024 * 1024; // 28 MB safety cap per track
const MAX_CACHED_TRACKS = 5;

interface CachedTrack {
  buffer: Buffer;
  contentType: string;
  cachedAt: number;
}

interface YtSearchResultItem {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  durationText: string;
  viewsText: string;
  thumbnail: string;
  trackType: 'audio' | 'lyrics' | 'mv' | 'live' | 'other';
}

interface LrcLibTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  duration: number;
  instrumental: boolean;
  syncedLyrics: string | null;
  plainLyrics: string | null;
}

const audioCache = new Map<string, CachedTrack>();
const inflightDownloads = new Map<string, Promise<CachedTrack>>();
let cachedNotubeCdnHost = 's60.notube.net';
let cachedNotubeHostAt = 0;

function parseDurationTextToSeconds(text: string): number {
  const parts = text
    .trim()
    .split(':')
    .map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function extractBalancedJson(source: string, marker: string): string | null {
  const startIdx = source.indexOf(marker);
  if (startIdx === -1) return null;
  const braceStart = source.indexOf('{', startIdx + marker.length);
  if (braceStart === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = braceStart; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return source.slice(braceStart, i + 1);
      }
    }
  }
  return null;
}

function collectVideoRenderers(node: unknown, out: Record<string, unknown>[], max = 20) {
  if (!node || typeof node !== 'object' || out.length >= max) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      if (out.length >= max) break;
      collectVideoRenderers(item, out, max);
    }
    return;
  }
  const obj = node as Record<string, unknown>;
  if (obj.videoRenderer && typeof obj.videoRenderer === 'object') {
    out.push(obj.videoRenderer as Record<string, unknown>);
    return;
  }
  for (const val of Object.values(obj)) {
    if (out.length >= max) break;
    if (val && typeof val === 'object') {
      collectVideoRenderers(val, out, max);
    }
  }
}

function readYtText(field: unknown): string {
  if (!field || typeof field !== 'object') return '';
  const obj = field as Record<string, unknown>;
  if (typeof obj.simpleText === 'string') return obj.simpleText;
  if (Array.isArray(obj.runs)) {
    return obj.runs
      .map((r) => (r && typeof r === 'object' && typeof (r as Record<string, unknown>).text === 'string'
        ? ((r as Record<string, unknown>).text as string)
        : ''))
      .join('');
  }
  return '';
}

async function searchYouTubeSongs(query: string): Promise<YtSearchResultItem[]> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`;
  const resp = await fetch(url, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Accept-Language': 'en-US,en;q=0.9',
    },
    signal: AbortSignal.timeout(10000),
  });
  if (!resp.ok) {
    throw new Error(`YouTube search returned HTTP ${resp.status}`);
  }
  const html = await resp.text();
  const jsonStr =
    extractBalancedJson(html, 'var ytInitialData =') ||
    extractBalancedJson(html, 'window["ytInitialData"] =');
  if (!jsonStr) {
    throw new Error('Could not parse YouTube search results.');
  }

  const parsed: unknown = JSON.parse(jsonStr);
  const renderers: Record<string, unknown>[] = [];
  collectVideoRenderers(parsed, renderers, 24);

  const seen = new Set<string>();
  const results: YtSearchResultItem[] = [];

  for (const vr of renderers) {
    const videoId = typeof vr.videoId === 'string' ? vr.videoId : '';
    if (!VIDEO_ID_REGEX.test(videoId) || seen.has(videoId)) continue;

    const title = readYtText(vr.title).trim();
    const channel =
      readYtText(vr.ownerText).trim() ||
      readYtText(vr.longBylineText).trim() ||
      'YouTube';
    const durationText = readYtText(vr.lengthText).trim();
    const durationSec = parseDurationTextToSeconds(durationText);
    const viewsText = readYtText(vr.shortViewCountText).trim();

    // Skip livestreams or invalid 0s items, and skip ultra-long (>20 min) compilations
    if (!title || durationSec < 25 || durationSec > 1200) continue;

    const classifyTrackType = (t: string, ch: string): YtSearchResultItem['trackType'] => {
      if (/\b(live|concert|karaoke|cover|acoustic|remix|sped\s*up|slowed|reverb|instrumental|8d|nightcore|mashup|version)\b/i.test(t)) {
        return 'live';
      }
      if (/\b(official\s+(music\s+)?video|music\s+video|m\/v|\bmv\b)\b/i.test(t)) {
        return 'mv';
      }
      if (/\b(lyric|lyrics|lirik)\b/i.test(t)) {
        return 'lyrics';
      }
      if (/\b(official\s+audio|audio)\b/i.test(t) || /\s-\sTopic$/i.test(ch)) {
        return 'audio';
      }
      // Clean track title without video/MV tag on artist channel (often YouTube Art Track / Studio Audio)
      if (!/[(\[]/.test(t) && !t.includes(' - ')) {
        return 'audio';
      }
      return 'other';
    };

    seen.add(videoId);
    results.push({
      videoId,
      title,
      channel,
      durationSec,
      durationText,
      viewsText,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      trackType: classifyTrackType(title, channel),
    });

    if (results.length >= 12) break;
  }

  return results;
}

async function discoverNotubeCdnHost(): Promise<string> {
  const now = Date.now();
  if (now - cachedNotubeHostAt < 20 * 60 * 1000 && NOTUBE_CDN_HOST_REGEX.test(cachedNotubeCdnHost)) {
    return cachedNotubeCdnHost;
  }
  try {
    const res = await fetch('https://notube.net/en/youtube-app-470', {
      headers: { 'User-Agent': BROWSER_UA },
      signal: AbortSignal.timeout(6000),
    });
    if (res.ok) {
      const html = await res.text();
      const match = html.match(/https:\/\/(s\d{1,3}\.notube\.net)\/recover_weight\.php/);
      if (match && NOTUBE_CDN_HOST_REGEX.test(match[1])) {
        cachedNotubeCdnHost = match[1];
        cachedNotubeHostAt = now;
        return cachedNotubeCdnHost;
      }
    }
  } catch {
    // Keep fallback s60.notube.net
  }
  cachedNotubeHostAt = now;
  return cachedNotubeCdnHost;
}

function cachePut(videoId: string, track: CachedTrack) {
  if (audioCache.has(videoId)) {
    audioCache.delete(videoId);
  }
  audioCache.set(videoId, track);
  while (audioCache.size > MAX_CACHED_TRACKS) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey) audioCache.delete(oldestKey);
    else break;
  }
}

function isSafePublicHttpsUrl(rawUrl: string): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'https:') {
    throw new Error('Rejected non-HTTPS audio URL.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
    host.includes(':')
  ) {
    throw new Error('Rejected unsafe audio host.');
  }
  return parsed;
}

function isValidAudioBuffer(buf: Buffer): boolean {
  if (buf.byteLength < 16 * 1024) return false;
  // Reject HTML / JSON error pages immediately
  const headText = buf.subarray(0, 64).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<script') ||
    headText.startsWith('<div') ||
    headText.startsWith('{')
  ) {
    return false;
  }

  // MP3 with ID3v2 header
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  // MP4 / M4A container ('ftyp' at byte 4)
  if (buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) return true;
  // Ogg container ('OggS')
  if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) return true;
  // WebM / Matroska EBML header
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return true;
  // WAV RIFF header
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) return true;

  // Raw MP3 MPEG audio frame sync (scan first 4KB for leading padding)
  const scanLimit = Math.min(buf.byteLength - 2, 4096);
  for (let i = 0; i < scanLimit; i++) {
    if (buf[i] === 0xff && (buf[i + 1] & 0xe0) === 0xe0) {
      return true;
    }
  }
  return false;
}

async function downloadBoundedAudio(url: string, referer: string): Promise<{ buffer: Buffer; contentType: string }> {
  const safeUrl = isSafePublicHttpsUrl(url);
  const res = await fetch(safeUrl.toString(), {
    headers: {
      'User-Agent': BROWSER_UA,
      Referer: referer,
    },
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok || !res.body) {
    throw new Error(`Audio download failed (HTTP ${res.status}).`);
  }

  const ct = (res.headers.get('content-type') || 'audio/mpeg').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/json')) {
    throw new Error('Audio CDN returned non-audio page.');
  }

  const declaredLen = Number(res.headers.get('content-length') || '0');
  if (declaredLen > MAX_MP3_BYTES) {
    throw new Error('Audio track exceeds maximum allowed size (28 MB).');
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  const reader = res.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    totalBytes += value.byteLength;
    if (totalBytes > MAX_MP3_BYTES) {
      await reader.cancel();
      throw new Error('Audio track exceeds maximum allowed size (28 MB).');
    }
    chunks.push(value);
  }

  if (totalBytes < 16 * 1024) {
    throw new Error('Downloaded audio file was empty or incomplete.');
  }

  const buffer = Buffer.concat(chunks, totalBytes);
  if (!isValidAudioBuffer(buffer)) {
    throw new Error('Downloaded audio stream is corrupted or invalid.');
  }

  const contentType = ct.startsWith('audio/') ? ct.split(';')[0] : 'audio/mpeg';
  return { buffer, contentType };
}

async function fetchViaFlvto(videoId: string): Promise<CachedTrack> {
  const maxAttempts = 8;
  let downloadLink = '';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch('https://es.flvto.top/converter', {
      method: 'POST',
      headers: {
        'User-Agent': BROWSER_UA,
        'Content-Type': 'application/json',
        Origin: 'https://es.flvto.top',
        Referer: 'https://es.flvto.top/',
      },
      body: JSON.stringify({ id: videoId, fileType: 'mp3' }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      throw new Error(`Converter returned HTTP ${res.status}.`);
    }

    const rawText = await res.text();
    let data: {
      link?: string;
      status?: string;
      msg?: string;
      progress?: number;
      error?: unknown;
    };
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error('Converter returned non-JSON response.');
    }

    if (typeof data.link === 'string' && data.link.startsWith('https://')) {
      downloadLink = data.link;
      break;
    }

    if (data.status === 'fail' || data.error) {
      throw new Error(typeof data.msg === 'string' && data.msg ? data.msg : 'Audio conversion failed.');
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 1200));
    }
  }

  if (!downloadLink) {
    throw new Error('Timed out waiting for MP3 conversion link.');
  }

  const { buffer, contentType } = await downloadBoundedAudio(downloadLink, 'https://es.flvto.top/');
  return {
    buffer,
    contentType,
    cachedAt: Date.now(),
  };
}

async function fetchViaNotube(videoId: string): Promise<CachedTrack> {
  const ytUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const cdnHost = await discoverNotubeCdnHost();
  const formHeaders = {
    'User-Agent': BROWSER_UA,
    'Content-Type': 'application/x-www-form-urlencoded',
    Origin: 'https://notube.net',
    Referer: 'https://notube.net/',
  };

  const r1 = await fetch(`https://${cdnHost}/recover_weight.php`, {
    method: 'POST',
    headers: formHeaders,
    body: `url=${encodeURIComponent(ytUrl)}&format=mp3&lang=en`,
    signal: AbortSignal.timeout(15000),
  });
  if (!r1.ok) {
    throw new Error(`Fallback converter init failed (HTTP ${r1.status}).`);
  }
  const t1 = await r1.text();
  let j1: { token?: string; name_mp4?: string };
  try {
    j1 = JSON.parse(t1);
  } catch {
    throw new Error('Fallback converter init returned invalid payload.');
  }
  const token = typeof j1.token === 'string' ? j1.token.trim() : '';
  if (!token || !/^[a-zA-Z0-9_-]{8,128}$/.test(token)) {
    throw new Error('Could not obtain fallback conversion token.');
  }

  const nameMp4 = typeof j1.name_mp4 === 'string' ? j1.name_mp4 : `${videoId}.mp4`;
  const r2 = await fetch(`https://${cdnHost}/recover_file.php?lang=en`, {
    method: 'POST',
    headers: formHeaders,
    body: `url=${encodeURIComponent(ytUrl)}&format=mp3&name_mp4=${encodeURIComponent(nameMp4)}&lang=en&token=${encodeURIComponent(token)}&subscribed=false&playlist=false&adblock=false`,
    signal: AbortSignal.timeout(35000),
  });
  if (!r2.ok) {
    throw new Error(`Fallback conversion failed (HTTP ${r2.status}).`);
  }
  const t2 = await r2.text();
  let j2: { retour?: string; token?: string };
  try {
    j2 = JSON.parse(t2);
  } catch {
    throw new Error('Fallback converter blocked by challenge.');
  }
  if (j2.retour !== 'OK') {
    throw new Error('Fallback conversion was not accepted.');
  }

  const r3 = await fetch(`https://notube.net/en/download?token=${encodeURIComponent(j2.token || token)}`, {
    headers: {
      'User-Agent': BROWSER_UA,
      Referer: 'https://notube.net/',
    },
    signal: AbortSignal.timeout(15000),
  });
  if (!r3.ok) {
    throw new Error(`Could not resolve fallback download page (HTTP ${r3.status}).`);
  }
  const dlHtml = await r3.text();
  const linkMatch = dlHtml.match(
    /https:\/\/s\d{1,3}\.notube\.net\/download\.php\?token=[a-zA-Z0-9_-]+&(?:amp;)?key=[a-zA-Z0-9_-]+/
  );
  if (!linkMatch) {
    throw new Error('Fallback MP3 download link was not ready.');
  }

  const rawDlUrl = linkMatch[0].replace(/&amp;/g, '&');
  const parsedUrl = new URL(rawDlUrl);
  if (parsedUrl.protocol !== 'https:' || !NOTUBE_CDN_HOST_REGEX.test(parsedUrl.hostname)) {
    throw new Error('Rejected unexpected audio host.');
  }

  const { buffer, contentType } = await downloadBoundedAudio(parsedUrl.toString(), 'https://notube.net/');
  return {
    buffer,
    contentType,
    cachedAt: Date.now(),
  };
}

async function fetchFullYouTubeMp3(videoId: string): Promise<CachedTrack> {
  const existing = audioCache.get(videoId);
  if (existing) {
    cachePut(videoId, existing);
    return existing;
  }

  const inflight = inflightDownloads.get(videoId);
  if (inflight) return inflight;

  const job = (async (): Promise<CachedTrack> => {
    let lastError: Error | null = null;

    try {
      const track = await fetchViaFlvto(videoId);
      cachePut(videoId, track);
      return track;
    } catch (err) {
      lastError = err instanceof Error ? err : new Error('Primary MP3 converter failed.');
    }

    try {
      const track = await fetchViaNotube(videoId);
      cachePut(videoId, track);
      return track;
    } catch {
      throw lastError;
    }
  })();

  inflightDownloads.set(videoId, job);
  try {
    return await job;
  } finally {
    inflightDownloads.delete(videoId);
  }
}

function cleanSongTitleForLyrics(rawTitle: string): {
  cleanedFull: string;
  artistHint: string;
  trackHint: string;
} {
  let s = rawTitle
    .replace(/\([^)]*(official|video|audio|lyric|lyrics|mv|hd|4k|visualizer|live|clip|music|feat\.?|ft\.?)[^)]*\)/gi, ' ')
    .replace(/\[[^\]]*(official|video|audio|lyric|lyrics|mv|hd|4k|visualizer|live|clip|music|feat\.?|ft\.?)[^\]]*\]/gi, ' ')
    .replace(/\b(official music video|official video|official audio|lyric video|lyrics|music video|full audio|lirik|terjemahan)\b/gi, ' ')
    .replace(/[|•·]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Split "Artist - Track" if present
  const dashParts = s.split(/\s+[-–—]\s+/);
  if (dashParts.length >= 2) {
    const artistHint = dashParts[0].trim();
    const trackHint = dashParts.slice(1).join(' ').replace(/\s+(feat\.?|ft\.?|x)\s+.+$/i, '').trim();
    return {
      cleanedFull: `${artistHint} ${trackHint}`.trim(),
      artistHint,
      trackHint,
    };
  }

  return { cleanedFull: s, artistHint: '', trackHint: s };
}

async function queryLrcLib(params: URLSearchParams): Promise<LrcLibTrack[]> {
  const url = `https://lrclib.net/api/search?${params.toString()}`;
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'CodeLyricStudio/1.0 (https://github.com/codelyric-studio)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(9000),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as unknown;
  if (!Array.isArray(data)) return [];
  return data
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      id: typeof item.id === 'number' ? item.id : 0,
      trackName: typeof item.trackName === 'string' ? item.trackName : '',
      artistName: typeof item.artistName === 'string' ? item.artistName : '',
      albumName: typeof item.albumName === 'string' ? item.albumName : '',
      duration: typeof item.duration === 'number' ? item.duration : 0,
      instrumental: Boolean(item.instrumental),
      syncedLyrics: typeof item.syncedLyrics === 'string' && item.syncedLyrics.trim() ? item.syncedLyrics : null,
      plainLyrics: typeof item.plainLyrics === 'string' && item.plainLyrics.trim() ? item.plainLyrics : null,
    }));
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // 1. Search YouTube Songs
  app.get('/api/youtube/search', async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!rawQ || rawQ.length > 120) {
      res.status(400).json({ error: 'Masukkan kata kunci lagu (1–120 karakter).' });
      return;
    }

    try {
      const results = await searchYouTubeSongs(rawQ);
      res.json({ results });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mencari lagu di YouTube.';
      res.status(502).json({ error: msg });
    }
  });

  // 2. Stream / Download Full-Song YouTube MP3 (supports Range headers for full-song scrubbing!)
  app.get('/api/youtube/audio', async (req: Request, res: Response) => {
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId.trim() : '';
    if (!VIDEO_ID_REGEX.test(videoId)) {
      res.status(400).json({ error: 'Invalid YouTube videoId.' });
      return;
    }

    try {
      const track = await fetchFullYouTubeMp3(videoId);
      const total = track.buffer.byteLength;
      const rangeHeader = req.headers.range;

      res.setHeader('Content-Type', track.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=1800');

      if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
        const start = startStr ? Number.parseInt(startStr, 10) : 0;
        const end = endStr ? Number.parseInt(endStr, 10) : total - 1;

        if (
          Number.isNaN(start) ||
          Number.isNaN(end) ||
          start < 0 ||
          end >= total ||
          start > end
        ) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }

        const slice = track.buffer.subarray(start, end + 1);
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(slice.byteLength));
        res.end(slice);
        return;
      }

      res.status(200);
      res.setHeader('Content-Length', String(total));
      res.end(track.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal memuat audio MP3 dari YouTube.';
      res.status(502).json({ error: msg });
    }
  });

  // 3. Free Synced Lyrics Lookup via LRCLIB (automatically cleans YouTube titles & ranks by syncedLyrics + duration match)
  app.get('/api/lyrics/search', async (req: Request, res: Response) => {
    const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const rawTrack = typeof req.query.track === 'string' ? req.query.track.trim() : '';
    const rawArtist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';
    const durationHint = Number(req.query.duration || '0') || 0;

    if ((!rawQ && !rawTrack) || rawQ.length > 160 || rawTrack.length > 120) {
      res.status(400).json({ error: 'Judul lagu untuk pencarian lirik tidak valid.' });
      return;
    }

    try {
      const parsed = cleanSongTitleForLyrics(rawTrack || rawQ);
      const merged = new Map<number, LrcLibTrack>();

      const addAll = (items: LrcLibTrack[]) => {
        for (const item of items) {
          if (!merged.has(item.id)) {
            merged.set(item.id, item);
          }
        }
      };

      // Primary query: structured track + artist if available
      if (parsed.trackHint && (rawArtist || parsed.artistHint)) {
        const p1 = new URLSearchParams();
        p1.set('track_name', parsed.trackHint);
        p1.set('artist_name', rawArtist || parsed.artistHint);
        addAll(await queryLrcLib(p1));
      }

      // Secondary query: cleaned full search string
      if (merged.size < 3 && parsed.cleanedFull) {
        const p2 = new URLSearchParams();
        p2.set('q', parsed.cleanedFull);
        addAll(await queryLrcLib(p2));
      }

      // Tertiary query: track name only (handles YouTube channels like "7clouds" or "Unique Sound")
      if (merged.size < 2 && parsed.trackHint && parsed.trackHint !== parsed.cleanedFull) {
        const p3 = new URLSearchParams();
        p3.set('q', parsed.trackHint);
        addAll(await queryLrcLib(p3));
      }

      const sorted = Array.from(merged.values()).sort((a, b) => {
        const aSynced = a.syncedLyrics ? 1 : 0;
        const bSynced = b.syncedLyrics ? 1 : 0;
        if (aSynced !== bSynced) return bSynced - aSynced;

        const aInst = a.instrumental ? 1 : 0;
        const bInst = b.instrumental ? 1 : 0;
        if (aInst !== bInst) return aInst - bInst;

        if (durationHint > 0) {
          const da = Math.abs((a.duration || 0) - durationHint);
          const db = Math.abs((b.duration || 0) - durationHint);
          return da - db;
        }
        return 0;
      });

      res.json({
        queryUsed: parsed.cleanedFull || rawQ,
        tracks: sorted.slice(0, 10),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal mengambil lirik dari LRCLIB.';
      res.status(502).json({ error: msg });
    }
  });

  // 4. Server-Side Skia + FFmpeg Video Render Pipeline
  app.get('/api/render/capabilities', (_req: Request, res: Response) => {
    res.json(getServerRenderCapabilities());
  });

  app.post('/api/render/ffmpeg', express.json({ limit: '2mb' }), (req: Request, res: Response) => {
    const result = createServerRenderJob(req.body);
    if (result.error || !result.jobId) {
      res.status(result.httpStatus || 400).json({ error: result.error || 'Gagal membuat render job.' });
      return;
    }
    res.status(201).json({ jobId: result.jobId });
  });

  app.post(
    '/api/render/jobs/:jobId/audio',
    express.raw({
      type: ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'application/octet-stream'],
      limit: MAX_AUDIO_UPLOAD_BYTES,
    }),
    (req: Request, res: Response) => {
      const jobId = String(req.params.jobId || '');
      if (!isValidJobId(jobId)) {
        res.status(400).json({ error: 'Invalid job ID.' });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Audio body must be raw binary.' });
        return;
      }
      const result = attachAudioToRenderJob(jobId, req.body);
      if (!result.ok) {
        res.status(result.httpStatus || 400).json({ error: result.error || 'Gagal mengunggah audio.' });
        return;
      }
      res.json({ ok: true });
    }
  );

  app.post('/api/render/jobs/:jobId/start', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const result = startServerRenderJob(jobId);
    if (!result.ok) {
      res.status(result.httpStatus || 400).json({ error: result.error || 'Gagal memulai render.' });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/render/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const status = getRenderJobStatus(jobId);
    if (!status) {
      res.status(404).json({ error: 'Render job tidak ditemukan.' });
      return;
    }
    res.json(status);
  });

  app.get('/api/render/jobs/:jobId/download', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const file = getCompletedRenderFile(jobId);
    if (!file) {
      res.status(404).json({ error: 'Video hasil render belum siap atau sudah kedaluwarsa.' });
      return;
    }
    const stat = fs.statSync(file.filePath);
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    const stream = fs.createReadStream(file.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(500).end();
      } else {
        res.end();
      }
    });
    stream.pipe(res);
  });

  app.delete('/api/render/jobs/:jobId', (req: Request, res: Response) => {
    const jobId = String(req.params.jobId || '');
    const cancelled = cancelRenderJob(jobId);
    res.json({ ok: cancelled });
  });

  // Frontend mounting: Vite middleware in development, static dist/ in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output missing.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CodeLyric Studio server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
