import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Youtube,
} from 'lucide-react';
import {
  extractQuickWaveformPeaks,
  sliceAudioBuffer,
} from '../engine/audioAnalyzer';
import { formatTimestamp } from '../engine/lyricToJs';

const MAX_CLIP_SECONDS = 120; // Maximum 2 minutes
const MIN_CLIP_SECONDS = 5;

interface YtSearchResult {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  durationText: string;
  viewsText: string;
  thumbnail: string;
  trackType?: 'audio' | 'lyrics' | 'mv' | 'live' | 'other';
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

interface ParsedLrcLine {
  rawTime: number; // original LRCLIB timestamp before offset
  time: number; // adjusted song timestamp in seconds (rawTime + lyricOffsetSec)
  text: string;
}

export interface AppliedYouTubeClip {
  audioBuffer: AudioBuffer;
  lrcText: string;
  trackLabel: string;
  editorFileName: string;
  clipStartSec: number;
  clipEndSec: number;
}

interface YouTubeSongPickerProps {
  onApplyClip: (clip: AppliedYouTubeClip) => void;
  onPauseStudio?: () => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function formatMmSs(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatExactInput(seconds: number): string {
  const totalCs = Math.round(Math.max(0, seconds) * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  const base = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return cs === 0 ? base : `${base}.${String(cs).padStart(2, '0')}`;
}

function parseMmSsInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    return round2(Number.parseFloat(trimmed));
  }
  const m = trimmed.match(/^(\d{1,2})[:.](\d{1,2})(?:\.(\d{1,3}))?$/);
  if (!m) return null;
  const mins = Number.parseInt(m[1], 10);
  const secs = Number.parseInt(m[2], 10);
  const frac = m[3] ? Number.parseInt(m[3], 10) / Math.pow(10, m[3].length) : 0;
  if (secs >= 60) return null;
  return round2(mins * 60 + secs + frac);
}

function parseSyncedLrc(syncedLyrics: string | null): { rawTime: number; text: string }[] {
  if (!syncedLyrics) return [];
  const lines: { rawTime: number; text: string }[] = [];
  const rawLines = syncedLyrics.split(/\r?\n/);
  const tagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;

  for (const rawLine of rawLines) {
    const timestamps: number[] = [];
    let lastEnd = 0;
    let match: RegExpExecArray | null;
    tagRegex.lastIndex = 0;
    while ((match = tagRegex.exec(rawLine)) !== null) {
      const mins = Number.parseInt(match[1], 10);
      const secs = Number.parseInt(match[2], 10);
      const fracRaw = match[3] || '0';
      const frac = Number.parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length);
      timestamps.push(round2(mins * 60 + secs + frac));
      lastEnd = match.index + match[0].length;
    }
    const text = rawLine.slice(lastEnd).trim();
    if (!text) continue;
    for (const t of timestamps) {
      lines.push({ rawTime: t, text });
    }
  }

  lines.sort((a, b) => a.rawTime - b.rawTime);
  return lines;
}

function suggestJsFilename(title: string): string {
  const cleaned = title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/^[^-]+-\s*/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 22);
  return `${cleaned || 'youtube_song'}.js`;
}



export const YouTubeSongPicker: React.FC<YouTubeSongPickerProps> = ({
  onApplyClip,
  onPauseStudio,
}) => {
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [results, setResults] = useState<YtSearchResult[]>([]);

  const [selectedVideo, setSelectedVideo] = useState<YtSearchResult | null>(null);
  const [audioLoading, setAudioLoading] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [fullAudioBuffer, setFullAudioBuffer] = useState<AudioBuffer | null>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [songDuration, setSongDuration] = useState<number>(0);

  // Sample-exact Web Audio full-song & clip playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playClipOnly, setPlayClipOnly] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);

  // Clip range state (0.01s sub-second precision, max 120 seconds / 2 minutes)
  const [clipStartSec, setClipStartSec] = useState(0);
  const [clipEndSec, setClipEndSec] = useState(40);
  const [startTextInput, setStartTextInput] = useState('00:00');
  const [endTextInput, setEndTextInput] = useState('00:40');

  // LRCLIB state
  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [lyricsError, setLyricsError] = useState<string | null>(null);
  const [lyricTracks, setLyricTracks] = useState<LrcLibTrack[]>([]);
  const [selectedLyricId, setSelectedLyricId] = useState<number | null>(null);
  const [manualLyricsQuery, setManualLyricsQuery] = useState('');
  const [lyricOffsetSec, setLyricOffsetSec] = useState(0);
  const [appliedFlash, setAppliedFlash] = useState(false);

  // Web Audio playback refs (identical PCM buffer & clock to Studio playback — 0.000s seek drift!)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0);
  const playStopAtSecRef = useRef<number | null>(null);
  const playheadRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const playTokenRef = useRef<number>(0);
  const fullAudioBufferRef = useRef<AudioBuffer | null>(null);
  fullAudioBufferRef.current = fullAudioBuffer;

  const trackBarRef = useRef<HTMLDivElement | null>(null);
  const dragModeRef = useRef<'none' | 'start' | 'end' | 'window'>('none');
  const dragOriginRef = useRef<{ clientX: number; start: number; end: number }>({
    clientX: 0,
    start: 0,
    end: 40,
  });
  const loadTokenRef = useRef(0);

  // Keep MM:SS(.xx) inputs synced with clipStartSec / clipEndSec
  useEffect(() => {
    setStartTextInput(formatExactInput(clipStartSec));
  }, [clipStartSec]);

  useEffect(() => {
    setEndTextInput(formatExactInput(clipEndSec));
  }, [clipEndSec]);

  const stopWebAudioNode = useCallback(() => {
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.onended = null;
        sourceNodeRef.current.stop();
        sourceNodeRef.current.disconnect();
      } catch {
        // already stopped
      }
      sourceNodeRef.current = null;
    }
  }, []);

  const stopPlayback = useCallback(() => {
    playTokenRef.current++;
    stopWebAudioNode();
    isPlayingRef.current = false;
    playStopAtSecRef.current = null;
    setIsPlaying(false);
    setPlayClipOnly(false);
  }, [stopWebAudioNode]);

  // Cleanup Web Audio context on unmount
  useEffect(() => {
    return () => {
      stopWebAudioNode();
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [stopWebAudioNode]);

  // Sample-exact Web Audio playback starter (uses exact same fullAudioBuffer that sliceAudioBuffer cuts)
  const startWebAudioFrom = useCallback(
    async (offsetSec: number, stopAtSec: number | null) => {
      const buf = fullAudioBufferRef.current;
      if (!buf) return;

      const token = ++playTokenRef.current;
      stopWebAudioNode();
      onPauseStudio?.();

      const clampedStart = clamp(offsetSec, 0, Math.max(0, buf.duration - 0.05));
      const clampedStop =
        stopAtSec !== null
          ? clamp(stopAtSec, clampedStart + 0.1, buf.duration)
          : null;

      if (!audioCtxRef.current) {
        audioCtxRef.current = new AudioContext();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (token !== playTokenRef.current) return;

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);

      const playDur = clampedStop !== null ? clampedStop - clampedStart : undefined;
      if (playDur !== undefined) {
        src.start(0, clampedStart, playDur);
      } else {
        src.start(0, clampedStart);
      }

      sourceNodeRef.current = src;
      playStartCtxTimeRef.current = ctx.currentTime;
      playStartOffsetRef.current = clampedStart;
      playStopAtSecRef.current = clampedStop;
      playheadRef.current = clampedStart;
      setPlayheadSec(clampedStart);
      isPlayingRef.current = true;
      setIsPlaying(true);
      setPlayClipOnly(clampedStop !== null);

      src.onended = () => {
        if (token !== playTokenRef.current) return;
        sourceNodeRef.current = null;
        isPlayingRef.current = false;
        setIsPlaying(false);
        setPlayClipOnly(false);
        if (clampedStop !== null) {
          playheadRef.current = clampedStart;
          setPlayheadSec(clampedStart);
        }
      };
    },
    [onPauseStudio, stopWebAudioNode]
  );

  // Smooth RAF playhead clock synchronized directly to AudioContext.currentTime
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;

    const tick = () => {
      if (!isPlayingRef.current || !audioCtxRef.current || !sourceNodeRef.current) return;
      const buf = fullAudioBufferRef.current;
      const maxDur = buf ? buf.duration : songDuration;
      const cur =
        playStartOffsetRef.current +
        (audioCtxRef.current.currentTime - playStartCtxTimeRef.current);

      const limit = playStopAtSecRef.current ?? maxDur;
      if (cur >= limit) {
        const resetTo = playStopAtSecRef.current !== null ? playStartOffsetRef.current : limit;
        playheadRef.current = resetTo;
        setPlayheadSec(resetTo);
        stopPlayback();
        return;
      }

      playheadRef.current = cur;
      setPlayheadSec(cur);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, songDuration, stopPlayback]);

  const selectedLyricTrack = useMemo(
    () => lyricTracks.find((t) => t.id === selectedLyricId) || lyricTracks[0] || null,
    [lyricTracks, selectedLyricId]
  );

  // Parsed synced lyrics with optional user offset applied
  const parsedLyrics = useMemo<ParsedLrcLine[]>(() => {
    if (!selectedLyricTrack) return [];
    const base = parseSyncedLrc(selectedLyricTrack.syncedLyrics);
    if (base.length > 0) {
      return base
        .map((line) => ({
          rawTime: line.rawTime,
          time: round2(Math.max(0, line.rawTime + lyricOffsetSec)),
          text: line.text,
        }))
        .sort((a, b) => a.time - b.time);
    }
    return [];
  }, [selectedLyricTrack, lyricOffsetSec]);

  /**
   * Computes the exact clip plan:
   * - Includes lyrics starting within [safeStart, safeEnd]
   * - Auto-extends audio end smoothly (within song & 120s limit) if the FINAL included lyric
   *   is still being sung past `safeEnd` (prevents mid-word cutoffs like "Akuuu..." -> silent "tertunduk"!)
   * - Uses the EXACT SAME `safeStart` for both PCM audio slicing and LRC rebasing (0.000s drift!)
   */
  const clipPlan = useMemo(() => {
    const maxAudioDur = fullAudioBuffer?.duration || songDuration || selectedVideo?.durationSec || 180;
    const safeStart = round2(clamp(clipStartSec, 0, Math.max(0, maxAudioDur - 1)));
    const rawSafeEnd = round2(
      clamp(
        clipEndSec,
        safeStart + MIN_CLIP_SECONDS,
        Math.min(maxAudioDur, safeStart + MAX_CLIP_SECONDS)
      )
    );

    // Find all lyric indices whose start time falls inside [safeStart, rawSafeEnd]
    const matchedIndices: number[] = [];
    for (let i = 0; i < parsedLyrics.length; i++) {
      const t = parsedLyrics[i].time;
      if (t >= safeStart - 0.08 && t < rawSafeEnd - 0.15) {
        matchedIndices.push(i);
      }
    }

    let effectiveEnd = rawSafeEnd;
    let extendedBySec = 0;
    let finalIndices = matchedIndices;

    if (matchedIndices.length > 0) {
      const lastIdx = matchedIndices[matchedIndices.length - 1];
      const lastLine = parsedLyrics[lastIdx];
      const nextLine = lastIdx + 1 < parsedLyrics.length ? parsedLyrics[lastIdx + 1] : null;

      // Estimate when the singer finishes the final included line
      const naturalLineEnd = nextLine
        ? Math.min(nextLine.time - 0.08, lastLine.time + 6.5)
        : Math.min(maxAudioDur, lastLine.time + 5.0);

      const hardMaxEnd = Math.min(maxAudioDur, safeStart + MAX_CLIP_SECONDS);

      if (naturalLineEnd > rawSafeEnd + 0.15 && hardMaxEnd > rawSafeEnd + 0.15) {
        const paddedEnd = round2(Math.min(hardMaxEnd, naturalLineEnd, rawSafeEnd + 7.0));
        if (paddedEnd > rawSafeEnd + 0.15) {
          effectiveEnd = paddedEnd;
          extendedBySec = round2(effectiveEnd - rawSafeEnd);
        }
      }

      // If hard limit prevents extending and the final line has < 0.9s of audio left, drop that truncated trailing cue
      if (finalIndices.length > 1 && effectiveEnd - lastLine.time < 0.9) {
        finalIndices = finalIndices.slice(0, -1);
      }
    }

    const lines = finalIndices.map((idx) => {
      const line = parsedLyrics[idx];
      return {
        index: idx,
        originalTime: line.time,
        relativeTime: round2(Math.max(0, line.time - safeStart)),
        text: line.text,
      };
    });

    const includedIndexSet = new Set(finalIndices);

    return {
      safeStart,
      rawSafeEnd,
      effectiveEnd,
      extendedBySec,
      lines,
      includedIndexSet,
    };
  }, [parsedLyrics, clipStartSec, clipEndSec, fullAudioBuffer, songDuration, selectedVideo]);



  // Currently singing line index for highlighting in the full-song lyrics list
  const activeLyricIndex = useMemo(() => {
    let idx = -1;
    for (let i = 0; i < parsedLyrics.length; i++) {
      if (playheadSec >= parsedLyrics[i].time) idx = i;
      else break;
    }
    return idx;
  }, [parsedLyrics, playheadSec]);

  const setClipRangeSafely = useCallback(
    (nextStart: number, nextEnd: number, anchor: 'start' | 'end' = 'start') => {
      const total = Math.max(MIN_CLIP_SECONDS, songDuration || selectedVideo?.durationSec || 180);
      let s = round2(clamp(nextStart, 0, Math.max(0, total - MIN_CLIP_SECONDS)));
      let e = round2(clamp(nextEnd, s + MIN_CLIP_SECONDS, total));

      if (e - s > MAX_CLIP_SECONDS) {
        if (anchor === 'start') {
          e = round2(Math.min(total, s + MAX_CLIP_SECONDS));
        } else {
          s = round2(Math.max(0, e - MAX_CLIP_SECONDS));
        }
      }
      if (e - s < MIN_CLIP_SECONDS) {
        if (anchor === 'start') {
          e = round2(Math.min(total, s + MIN_CLIP_SECONDS));
          s = round2(Math.max(0, e - MIN_CLIP_SECONDS));
        } else {
          s = round2(Math.max(0, e - MIN_CLIP_SECONDS));
          e = round2(Math.min(total, s + MIN_CLIP_SECONDS));
        }
      }

      setClipStartSec(s);
      setClipEndSec(e);
    },
    [songDuration, selectedVideo]
  );

  const handleSearchYouTube = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = query.trim();
    if (!q) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/youtube/search?q=${encodeURIComponent(q)}`);
      const data = (await res.json()) as { results?: YtSearchResult[]; error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Gagal mencari lagu di YouTube.');
      }
      setResults(data.results || []);
      if (!data.results || data.results.length === 0) {
        setSearchError('Lagu tidak ditemukan. Coba tambah nama penyanyi.');
      }
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Gagal mencari lagu.');
    } finally {
      setSearching(false);
    }
  };

  const fetchLyricsFromLrcLib = useCallback(
    async (searchText: string, durationHint: number, token?: number) => {
      setLyricsLoading(true);
      setLyricsError(null);
      try {
        const params = new URLSearchParams();
        params.set('q', searchText);
        if (durationHint > 0) params.set('duration', String(Math.round(durationHint)));
        const res = await fetch(`/api/lyrics/search?${params.toString()}`);
        const data = (await res.json()) as {
          tracks?: LrcLibTrack[];
          queryUsed?: string;
          error?: string;
        };
        if (token !== undefined && token !== loadTokenRef.current) return;
        if (!res.ok) {
          throw new Error(data.error || 'Gagal mencari lirik di LRCLIB.');
        }
        const list = data.tracks || [];
        setLyricTracks(list);
        if (list.length > 0) {
          const firstSynced = list.find((t) => Boolean(t.syncedLyrics)) || list[0];
          setSelectedLyricId(firstSynced.id);
        } else {
          setSelectedLyricId(null);
          setLyricsError('Lirik tidak ditemukan di LRCLIB. Coba ubah kata kunci pencarian lirik di bawah.');
        }
      } catch (err) {
        if (token !== undefined && token !== loadTokenRef.current) return;
        setLyricsError(err instanceof Error ? err.message : 'Gagal mengambil lirik LRCLIB.');
      } finally {
        if (token === undefined || token === loadTokenRef.current) {
          setLyricsLoading(false);
        }
      }
    },
    []
  );

  const handleSelectVideo = async (video: YtSearchResult) => {
    const token = ++loadTokenRef.current;
    onPauseStudio?.();
    stopPlayback();

    playheadRef.current = 0;
    setPlayheadSec(0);
    setSelectedVideo(video);
    setAudioError(null);
    setFullAudioBuffer(null);
    setWaveformPeaks([]);
    setLyricOffsetSec(0);
    setAppliedFlash(false);

    const estDur = Math.max(30, video.durationSec || 180);
    setSongDuration(estDur);
    setClipStartSec(0);
    setClipEndSec(Math.min(estDur, 40));

    const cleanHint = video.title
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    setManualLyricsQuery(cleanHint);

    // 1. Fetch LRCLIB synced lyrics immediately in parallel
    fetchLyricsFromLrcLib(video.title, estDur, token);

    // 2. Fetch full-song YouTube MP3 and decode into PCM AudioBuffer
    setAudioLoading(true);
    try {
      const resp = await fetch(`/api/youtube/audio?videoId=${encodeURIComponent(video.videoId)}`);
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || 'Gagal mengunduh MP3 penuh dari YouTube.');
      }
      const contentType = (resp.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html') || contentType.includes('application/json')) {
        throw new Error('Server audio tidak mengembalikan file MP3 yang valid. Klik Coba Lagi.');
      }
      const arrayBuf = await resp.arrayBuffer();
      if (token !== loadTokenRef.current) return;

      const decodeCtx = new AudioContext();
      let decoded: AudioBuffer;
      try {
        decoded = await decodeCtx.decodeAudioData(arrayBuf.slice(0));
      } finally {
        await decodeCtx.close().catch(() => {});
      }

      if (token !== loadTokenRef.current) return;

      fullAudioBufferRef.current = decoded;
      setFullAudioBuffer(decoded);
      setSongDuration(decoded.duration);
      setWaveformPeaks(extractQuickWaveformPeaks(decoded, 140));
      setClipEndSec((prev) =>
        round2(clamp(prev, MIN_CLIP_SECONDS, Math.min(decoded.duration, MAX_CLIP_SECONDS)))
      );
    } catch (err) {
      if (token !== loadTokenRef.current) return;
      setAudioError(
        err instanceof Error
          ? err.message
          : 'Gagal memuat MP3 YouTube. Coba pilih hasil video lain.'
      );
    } finally {
      if (token === loadTokenRef.current) {
        setAudioLoading(false);
      }
    }
  };

  const togglePlayFull = async () => {
    if (!fullAudioBuffer) return;
    if (isPlayingRef.current && !playClipOnly) {
      stopPlayback();
      return;
    }
    const startAt = playheadRef.current >= songDuration - 0.15 ? 0 : playheadRef.current;
    await startWebAudioFrom(startAt, null);
  };

  const handlePlaySelectedClip = async () => {
    if (!fullAudioBuffer) return;
    if (isPlayingRef.current && playClipOnly) {
      stopPlayback();
      return;
    }
    await startWebAudioFrom(clipPlan.safeStart, clipPlan.effectiveEnd);
  };

  const seekAudioTo = async (sec: number, autoPlay = false) => {
    const clamped = round2(clamp(sec, 0, Math.max(0.5, songDuration)));
    playheadRef.current = clamped;
    setPlayheadSec(clamped);
    if (!fullAudioBuffer) return;
    if (autoPlay || isPlayingRef.current) {
      await startWebAudioFrom(clamped, null);
    }
  };



  // Interactive pointer dragging on the full-song range bar
  const handleTrackPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    mode: 'start' | 'end' | 'window' | 'seek'
  ) => {
    e.stopPropagation();
    const bar = trackBarRef.current;
    if (!bar || songDuration <= 0) return;

    if (mode === 'seek') {
      const rect = bar.getBoundingClientRect();
      const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      seekAudioTo(ratio * songDuration, false);
      return;
    }

    bar.setPointerCapture(e.pointerId);
    dragModeRef.current = mode;
    dragOriginRef.current = {
      clientX: e.clientX,
      start: clipStartSec,
      end: clipEndSec,
    };
  };

  const handleTrackPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const mode = dragModeRef.current;
    const bar = trackBarRef.current;
    if (mode === 'none' || !bar || songDuration <= 0) return;

    const rect = bar.getBoundingClientRect();
    const dxSec = ((e.clientX - dragOriginRef.current.clientX) / rect.width) * songDuration;

    if (mode === 'start') {
      const targetStart = Math.round((dragOriginRef.current.start + dxSec) * 10) / 10;
      setClipRangeSafely(targetStart, dragOriginRef.current.end, 'start');
    } else if (mode === 'end') {
      const targetEnd = Math.round((dragOriginRef.current.end + dxSec) * 10) / 10;
      setClipRangeSafely(dragOriginRef.current.start, targetEnd, 'end');
    } else if (mode === 'window') {
      const span = dragOriginRef.current.end - dragOriginRef.current.start;
      const rawNewStart = clamp(
        dragOriginRef.current.start + dxSec,
        0,
        Math.max(0, songDuration - span)
      );
      const snapped = Math.round(rawNewStart * 10) / 10;
      setClipStartSec(round2(snapped));
      setClipEndSec(round2(snapped + span));
    }
  };

  const handleTrackPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (dragModeRef.current !== 'none') {
      dragModeRef.current = 'none';
      try {
        trackBarRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
    }
  };

  const handleApplyToStudio = () => {
    if (!fullAudioBuffer || !selectedVideo) return;
    stopPlayback();

    const { safeStart, effectiveEnd, lines } = clipPlan;
    const clipDur = Math.max(1, effectiveEnd - safeStart);

    // 1. Sample-accurately slice the exact decoded full-song AudioBuffer to [safeStart, effectiveEnd]
    const slicedBuffer = sliceAudioBuffer(fullAudioBuffer, safeStart, effectiveEnd, MAX_CLIP_SECONDS);

    // 2. Rebase LRCLIB synced timestamps relative to the EXACT SAME safeStart (0.00s drift!)
    let rebasedLrc = '';
    if (lines.length > 0) {
      rebasedLrc = lines
        .map((line) => `[${formatTimestamp(line.relativeTime)}]${line.text}`)
        .join('\n');
    } else if (selectedLyricTrack?.plainLyrics) {
      const plainLines = selectedLyricTrack.plainLyrics
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, Math.max(4, Math.floor(clipDur / 3.5)));
      const step = clipDur / Math.max(1, plainLines.length);
      rebasedLrc = plainLines
        .map((text, idx) => `[${formatTimestamp(0.5 + idx * step)}]${text}`)
        .join('\n');
    } else {
      rebasedLrc = `[00:00.50]${selectedVideo.title}`;
    }

    const trackLabel = `${selectedVideo.title} (${formatExactInput(safeStart)}–${formatExactInput(effectiveEnd)})`;
    onApplyClip({
      audioBuffer: slicedBuffer,
      lrcText: rebasedLrc,
      trackLabel,
      editorFileName: suggestJsFilename(selectedVideo.title),
      clipStartSec: safeStart,
      clipEndSec: effectiveEnd,
    });

    setAppliedFlash(true);
    window.setTimeout(() => setAppliedFlash(false), 2600);
  };

  const clipDuration = Math.max(0, clipPlan.effectiveEnd - clipPlan.safeStart);
  const startPct = songDuration > 0 ? clamp((clipPlan.safeStart / songDuration) * 100, 0, 100) : 0;
  const endPct = songDuration > 0 ? clamp((clipPlan.effectiveEnd / songDuration) * 100, 0, 100) : 0;
  const playheadPct = songDuration > 0 ? clamp((playheadSec / songDuration) * 100, 0, 100) : 0;

  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[#222736] bg-[#11141C] p-3.5 sm:p-5 space-y-4">
      {/* Header */}
      <div className="min-w-0">
        <h2 className="flex min-w-0 items-center gap-2 text-sm font-semibold text-white">
          <Youtube aria-hidden="true" className="h-4 w-4 shrink-0 text-rose-500" />
          <span className="truncate">YouTube Audio &amp; Lirik</span>
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Cari lagu YouTube, pilih potongan durasi (maks. 2 menit), dan sinkronkan lirik otomatis.
        </p>
      </div>

      {/* Search Form */}
      <form onSubmit={handleSearchYouTube} className="flex w-full min-w-0 items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <label htmlFor="yt-song-search-input" className="sr-only">
            Cari judul lagu dan artis di YouTube
          </label>
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
          />
          <input
            id="yt-song-search-input"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Judul lagu & artis..."
            className="h-11 w-full min-w-0 rounded-lg border border-slate-500 bg-[#0D1017] pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
          />
        </div>
        <button
          type="submit"
          disabled={searching || !query.trim()}
          className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3.5 sm:px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-50 whitespace-nowrap"
        >
          {searching ? (
            <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Search aria-hidden="true" className="h-3.5 w-3.5" />
          )}
          <span>{searching ? 'Mencari' : 'Cari'}</span>
        </button>
      </form>

      {searchError && (
        <p role="alert" className="text-xs text-rose-400">
          {searchError}
        </p>
      )}

      {/* Search Results List */}
      {results.length > 0 && (
        <div className="max-h-60 space-y-1.5 overflow-x-hidden overflow-y-auto rounded-xl border border-[#1E2332] bg-[#0B0E15] p-2">
          {results.map((item) => {
            const active = selectedVideo?.videoId === item.videoId;
            return (
              <button
                key={item.videoId}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectVideo(item)}
                className={`flex min-h-11 w-full min-w-0 items-center gap-2.5 sm:gap-3 rounded-lg border p-2 text-left transition-colors ${
                  active
                    ? 'border-rose-500 bg-rose-500/15 text-white'
                    : 'border-slate-500/60 bg-[#111520] text-slate-200 hover:border-slate-300 hover:bg-[#151A28]'
                }`}
              >
                <img
                  src={item.thumbnail}
                  alt={item.title}
                  width={64}
                  height={44}
                  referrerPolicy="no-referrer"
                  className="h-10 w-14 sm:h-11 sm:w-16 shrink-0 rounded-md bg-black object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold">{item.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">
                    {item.channel}
                    {item.viewsText ? ` · ${item.viewsText}` : ''}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-300">
                  {item.durationText}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Selected Full-Song Player + Clip Trimmer + Synced Lyrics */}
      {selectedVideo && (
        <div className="min-w-0 max-w-full space-y-4 overflow-hidden rounded-xl border border-[#242B3D] bg-[#0B0E15] p-3 sm:p-4">
          {/* Track Header & Play Controls */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <img
                src={selectedVideo.thumbnail}
                alt={selectedVideo.title}
                width={44}
                height={44}
                referrerPolicy="no-referrer"
                className="h-11 w-11 shrink-0 rounded-lg border border-slate-500 object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-white">
                  {selectedVideo.title}
                </p>
                <p className="mt-0.5 truncate font-mono text-[11px] tabular-nums text-slate-400">
                  {audioLoading
                    ? 'Memuat audio...'
                    : fullAudioBuffer
                      ? `${formatMmSs(songDuration)} · ${formatTimestamp(playheadSec)}`
                      : audioError || 'Menunggu audio...'}
                </p>
              </div>
            </div>

            <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:shrink-0">
              <button
                type="button"
                disabled={!fullAudioBuffer || audioLoading}
                onClick={togglePlayFull}
                className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-slate-500 bg-[#1A2030] px-3 text-xs font-semibold text-white transition-colors hover:border-rose-500 disabled:opacity-45 whitespace-nowrap"
              >
                {audioLoading ? (
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 shrink-0 animate-spin text-rose-400" />
                ) : isPlaying && !playClipOnly ? (
                  <Pause aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                ) : (
                  <Play aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
                <span className="truncate">{isPlaying && !playClipOnly ? 'Pause' : 'Play Full'}</span>
              </button>

              <button
                type="button"
                disabled={!fullAudioBuffer || audioLoading}
                onClick={handlePlaySelectedClip}
                className="inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-500/25 disabled:opacity-45 whitespace-nowrap"
              >
                {isPlaying && playClipOnly ? (
                  <Pause aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                ) : (
                  <Scissors aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                )}
                <span className="truncate">{isPlaying && playClipOnly ? 'Stop' : 'Tes Klip'}</span>
              </button>
            </div>
          </div>

          {audioError && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/60 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              <span className="min-w-0 flex-1 break-words">{audioError}</span>
              <button
                type="button"
                onClick={() => handleSelectVideo(selectedVideo)}
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md border border-rose-400/70 px-3 py-2 text-[11px] font-medium text-white hover:bg-rose-500/20"
              >
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                Coba Lagi
              </button>
            </div>
          )}

          {/* Interactive Draggable Full-Song Range Selector */}
          <div className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className="font-medium text-slate-300">Potongan</span>
              <span className="font-mono tabular-nums text-rose-300">
                {formatExactInput(clipPlan.safeStart)} – {formatExactInput(clipPlan.effectiveEnd)} · {formatExactInput(clipDuration)}
              </span>
            </div>

            {/* Waveform + Dual-Handle Draggable Range Bar */}
            <div
              ref={trackBarRef}
              onPointerDown={(e) => handleTrackPointerDown(e, 'seek')}
              onPointerMove={handleTrackPointerMove}
              onPointerUp={handleTrackPointerUp}
              onPointerCancel={handleTrackPointerUp}
              className="relative h-16 w-full select-none touch-none overflow-hidden rounded-xl border border-slate-500 bg-[#07090F] cursor-pointer"
            >
              {/* Full-Song Waveform Bars */}
              <div className="pointer-events-none absolute inset-0 flex items-center gap-[1px] px-1.5">
                {(waveformPeaks.length > 0
                  ? waveformPeaks
                  : Array.from({ length: 100 }, (_, i) => 0.18 + Math.abs(Math.sin(i * 0.45)) * 0.45)
                ).map((peak, idx, arr) => {
                  const pct = (idx / arr.length) * 100;
                  const inside = pct >= startPct && pct <= endPct;
                  return (
                    <div
                      key={idx}
                      className={`flex-1 rounded-full transition-colors ${
                        inside ? 'bg-rose-400/85' : 'bg-slate-600/35'
                      }`}
                      style={{ height: `${Math.round(clamp(peak, 0.12, 1) * 76)}%` }}
                    />
                  );
                })}
              </div>

              {/* Dimmed outside regions */}
              <div
                className="pointer-events-none absolute inset-y-0 left-0 bg-black/55"
                style={{ width: `${startPct}%` }}
              />
              <div
                className="pointer-events-none absolute inset-y-0 right-0 bg-black/55"
                style={{ width: `${Math.max(0, 100 - endPct)}%` }}
              />

              {/* Selected Clip Window */}
              <div
                onPointerDown={(e) => handleTrackPointerDown(e, 'window')}
                style={{
                  left: `${startPct}%`,
                  width: `${Math.max(2, endPct - startPct)}%`,
                }}
                className="absolute inset-y-0 border-y-2 border-rose-500 bg-rose-500/15 cursor-grab active:cursor-grabbing"
              >
                {/* Left Start Handle */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Geser detik mulai potongan"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(Math.max(0, clipEndSec - 1))}
                  aria-valuenow={Math.round(clipStartSec)}
                  aria-valuetext={formatExactInput(clipStartSec)}
                  onKeyDown={(e) => {
                    const step = e.shiftKey ? 5 : 1;
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      setClipRangeSafely(clipStartSec - step, clipEndSec, 'start');
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      setClipRangeSafely(clipStartSec + step, clipEndSec, 'start');
                    }
                  }}
                  onPointerDown={(e) => handleTrackPointerDown(e, 'start')}
                  title="Geser detik mulai"
                  className="absolute -left-2 inset-y-0 z-10 flex w-5 cursor-ew-resize items-center justify-center rounded-l-md bg-rose-500 text-white shadow-md"
                >
                  <span className="h-5 w-0.5 rounded-full bg-white/90" />
                </div>

                {/* Right End Handle */}
                <div
                  role="slider"
                  tabIndex={0}
                  aria-label="Geser detik selesai potongan"
                  aria-valuemin={Math.round(clipStartSec + 1)}
                  aria-valuemax={Math.round(songDuration)}
                  aria-valuenow={Math.round(clipEndSec)}
                  aria-valuetext={formatExactInput(clipEndSec)}
                  onKeyDown={(e) => {
                    const step = e.shiftKey ? 5 : 1;
                    if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      setClipRangeSafely(clipStartSec, clipEndSec - step, 'end');
                    } else if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      setClipRangeSafely(clipStartSec, clipEndSec + step, 'end');
                    }
                  }}
                  onPointerDown={(e) => handleTrackPointerDown(e, 'end')}
                  title="Geser detik selesai"
                  className="absolute -right-2 inset-y-0 z-10 flex w-5 cursor-ew-resize items-center justify-center rounded-r-md bg-rose-500 text-white shadow-md"
                >
                  <span className="h-5 w-0.5 rounded-full bg-white/90" />
                </div>
              </div>

              {/* Live Playhead Needle */}
              <div
                className="pointer-events-none absolute inset-y-0 z-20 w-0.5 bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
                style={{ left: `${playheadPct}%` }}
              />
            </div>

            {/* Precise Start/End Time Controls */}
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {/* Start Time Control */}
              <div className="min-w-0 rounded-lg border border-[#1E2332] bg-[#111520] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <label htmlFor="yt-clip-start-input" className="font-medium text-slate-300">
                    Mulai
                  </label>
                  <button
                    type="button"
                    aria-label="Set waktu mulai ke posisi playhead"
                    onClick={() => setClipRangeSafely(playheadSec, clipEndSec, 'start')}
                    className="inline-flex min-h-9 items-center rounded px-2 font-mono text-[11px] font-medium text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300 whitespace-nowrap"
                  >
                    Playhead
                  </button>
                </div>
                <div className="grid grid-cols-[minmax(36px,auto)_minmax(36px,auto)_minmax(64px,1fr)_minmax(36px,auto)_minmax(36px,auto)] items-center gap-1">
                  <button
                    type="button"
                    aria-label="Kurangi waktu mulai 5 detik"
                    onClick={() => setClipRangeSafely(clipStartSec - 5, clipEndSec, 'start')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    -5d
                  </button>
                  <button
                    type="button"
                    aria-label="Kurangi waktu mulai 1 detik"
                    onClick={() => setClipRangeSafely(clipStartSec - 1, clipEndSec, 'start')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    -1d
                  </button>
                  <input
                    id="yt-clip-start-input"
                    type="text"
                    value={startTextInput}
                    onChange={(e) => setStartTextInput(e.target.value)}
                    onBlur={() => {
                      const parsed = parseMmSsInput(startTextInput);
                      if (parsed !== null) {
                        setClipRangeSafely(parsed, clipEndSec, 'start');
                      } else {
                        setStartTextInput(formatExactInput(clipStartSec));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const parsed = parseMmSsInput(startTextInput);
                        if (parsed !== null) setClipRangeSafely(parsed, clipEndSec, 'start');
                      }
                    }}
                    className="h-10 sm:h-11 min-w-0 w-full rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 text-center font-mono text-xs tabular-nums text-white focus:border-rose-500"
                  />
                  <button
                    type="button"
                    aria-label="Tambah waktu mulai 1 detik"
                    onClick={() => setClipRangeSafely(clipStartSec + 1, clipEndSec, 'start')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    +1d
                  </button>
                  <button
                    type="button"
                    aria-label="Tambah waktu mulai 5 detik"
                    onClick={() => setClipRangeSafely(clipStartSec + 5, clipEndSec, 'start')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    +5d
                  </button>
                </div>
              </div>

              {/* End Time Control */}
              <div className="min-w-0 rounded-lg border border-[#1E2332] bg-[#111520] p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                  <label htmlFor="yt-clip-end-input" className="font-medium text-slate-300">
                    Selesai
                  </label>
                  <button
                    type="button"
                    aria-label="Set waktu selesai ke posisi playhead"
                    onClick={() => setClipRangeSafely(clipStartSec, playheadSec, 'end')}
                    className="inline-flex min-h-9 items-center rounded px-2 font-mono text-[11px] font-medium text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300 whitespace-nowrap"
                  >
                    Playhead
                  </button>
                </div>
                <div className="grid grid-cols-[minmax(36px,auto)_minmax(36px,auto)_minmax(64px,1fr)_minmax(36px,auto)_minmax(36px,auto)] items-center gap-1">
                  <button
                    type="button"
                    aria-label="Kurangi waktu selesai 5 detik"
                    onClick={() => setClipRangeSafely(clipStartSec, clipEndSec - 5, 'end')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    -5d
                  </button>
                  <button
                    type="button"
                    aria-label="Kurangi waktu selesai 1 detik"
                    onClick={() => setClipRangeSafely(clipStartSec, clipEndSec - 1, 'end')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    -1d
                  </button>
                  <input
                    id="yt-clip-end-input"
                    type="text"
                    value={endTextInput}
                    onChange={(e) => setEndTextInput(e.target.value)}
                    onBlur={() => {
                      const parsed = parseMmSsInput(endTextInput);
                      if (parsed !== null) {
                        setClipRangeSafely(clipStartSec, parsed, 'end');
                      } else {
                        setEndTextInput(formatExactInput(clipEndSec));
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const parsed = parseMmSsInput(endTextInput);
                        if (parsed !== null) setClipRangeSafely(clipStartSec, parsed, 'end');
                      }
                    }}
                    className="h-10 sm:h-11 min-w-0 w-full rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 text-center font-mono text-xs tabular-nums text-white focus:border-rose-500"
                  />
                  <button
                    type="button"
                    aria-label="Tambah waktu selesai 1 detik"
                    onClick={() => setClipRangeSafely(clipStartSec, clipEndSec + 1, 'end')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    +1d
                  </button>
                  <button
                    type="button"
                    aria-label="Tambah waktu selesai 5 detik"
                    onClick={() => setClipRangeSafely(clipStartSec, clipEndSec + 5, 'end')}
                    className="h-10 sm:h-11 rounded-md border border-slate-500 bg-[#0B0E15] px-1.5 font-mono text-[11px] text-slate-200 hover:border-slate-300"
                  >
                    +5d
                  </button>
                </div>
              </div>
            </div>

            {/* Quick Clip Duration Presets */}
            <div className="grid grid-cols-5 gap-1.5 sm:flex sm:flex-wrap sm:items-center">
              {[
                { label: '30d', sec: 30 },
                { label: '40d', sec: 40 },
                { label: '1m', sec: 60 },
                { label: '1:30', sec: 90 },
                { label: '2m', sec: 120 },
              ].map((opt) => (
                <button
                  key={opt.sec}
                  type="button"
                  onClick={() => setClipRangeSafely(clipStartSec, clipStartSec + opt.sec, 'start')}
                  className={`min-h-10 sm:min-h-11 rounded-md border px-2 sm:px-3 py-1.5 font-mono text-[11px] transition-colors text-center whitespace-nowrap ${
                    Math.abs(clipEndSec - clipStartSec - opt.sec) <= 1
                      ? 'border-rose-500 bg-rose-500/20 text-white'
                      : 'border-slate-500 bg-[#111520] text-slate-200 hover:border-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Synced Lyrics Box */}
          <div className="min-w-0 space-y-3 border-t border-[#1E2332] pt-3.5">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-2">
                <Music aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span className="text-xs font-semibold text-white">Lirik</span>
                <span className="font-mono text-[11px] tabular-nums text-slate-400">
                  {clipPlan.lines.length} baris
                </span>
              </div>

              {lyricTracks.length > 1 && (
                <div className="min-w-0 w-full sm:w-auto">
                  <label htmlFor="lrclib-track-select" className="sr-only">
                    Pilih versi lirik
                  </label>
                  <select
                    id="lrclib-track-select"
                    value={selectedLyricTrack?.id ?? ''}
                    onChange={(e) => {
                      setSelectedLyricId(Number(e.target.value));
                      setLyricOffsetSec(0);
                    }}
                    className="h-11 w-full max-w-full rounded-md border border-slate-500 bg-[#111520] px-2.5 text-[11px] text-slate-100 focus:border-rose-500 sm:w-auto sm:max-w-[240px]"
                  >
                    {lyricTracks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.artistName} - {t.trackName} ({formatMmSs(t.duration)}){t.syncedLyrics ? ' · LRC' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* Manual Lyrics Re-search & Fine Sync Offset */}
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="flex w-full min-w-0 flex-1 items-center gap-2">
                <label htmlFor="lrclib-manual-query" className="sr-only">
                  Cari lirik
                </label>
                <input
                  id="lrclib-manual-query"
                  type="text"
                  value={manualLyricsQuery}
                  onChange={(e) => setManualLyricsQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      fetchLyricsFromLrcLib(manualLyricsQuery, songDuration);
                    }
                  }}
                  placeholder="Cari judul lirik..."
                  className="h-11 min-w-0 flex-1 rounded-md border border-slate-500 bg-[#111520] px-3 text-[11px] text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                />
                <button
                  type="button"
                  disabled={lyricsLoading || !manualLyricsQuery.trim()}
                  onClick={() => fetchLyricsFromLrcLib(manualLyricsQuery, songDuration)}
                  className="inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-md border border-slate-500 bg-[#161C2A] px-3 text-[11px] font-medium text-slate-100 hover:border-rose-500 disabled:opacity-50 whitespace-nowrap"
                >
                  {lyricsLoading ? (
                    <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Search aria-hidden="true" className="h-3.5 w-3.5" />
                  )}
                  <span>Cari</span>
                </button>
              </div>

              <div className="flex w-full min-w-0 items-center justify-between gap-0.5 rounded-md border border-slate-500 bg-[#111520] px-1 py-1 text-[11px] text-slate-200 sm:w-auto sm:justify-start">
                <Clock aria-hidden="true" className="mx-1 hidden h-3.5 w-3.5 shrink-0 text-slate-400 sm:block" />
                <button
                  type="button"
                  onClick={() => setLyricOffsetSec((v) => round2(v - 1))}
                  aria-label="Majukan lirik 1 detik"
                  className="min-h-10 flex-1 rounded px-1.5 font-mono hover:bg-[#1E2434] sm:flex-none sm:px-2"
                >
                  -1s
                </button>
                <button
                  type="button"
                  onClick={() => setLyricOffsetSec((v) => round2(v - 0.1))}
                  aria-label="Majukan lirik 0.1 detik"
                  className="min-h-10 flex-1 rounded px-1.5 font-mono hover:bg-[#1E2434] sm:flex-none sm:px-2"
                >
                  -0.1s
                </button>
                <span className="shrink-0 px-1 text-center font-mono tabular-nums text-white">
                  {lyricOffsetSec >= 0 ? `+${lyricOffsetSec.toFixed(2)}` : lyricOffsetSec.toFixed(2)}s
                </span>
                <button
                  type="button"
                  onClick={() => setLyricOffsetSec((v) => round2(v + 0.1))}
                  aria-label="Mundurkan lirik 0.1 detik"
                  className="min-h-10 flex-1 rounded px-1.5 font-mono hover:bg-[#1E2434] sm:flex-none sm:px-2"
                >
                  +0.1s
                </button>
                <button
                  type="button"
                  onClick={() => setLyricOffsetSec((v) => round2(v + 1))}
                  aria-label="Mundurkan lirik 1 detik"
                  className="min-h-10 flex-1 rounded px-1.5 font-mono hover:bg-[#1E2434] sm:flex-none sm:px-2"
                >
                  +1s
                </button>
                {lyricOffsetSec !== 0 && (
                  <button
                    type="button"
                    onClick={() => setLyricOffsetSec(0)}
                    aria-label="Reset offset lirik"
                    className="inline-flex h-10 w-9 shrink-0 items-center justify-center rounded text-slate-300 hover:bg-[#1E2434] hover:text-white"
                  >
                    <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            {lyricsError && (
              <p role="alert" className="text-[11px] text-amber-400">
                {lyricsError}
              </p>
            )}

            {/* Live Timestamped Lyrics List */}
            {parsedLyrics.length > 0 ? (
              <div className="max-h-60 space-y-1 overflow-x-hidden overflow-y-auto rounded-lg border border-[#1E2332] bg-[#07090F] p-1.5 sm:p-2">
                {parsedLyrics.map((line, idx) => {
                  const inClip = clipPlan.includedIndexSet.has(idx);
                  const isSinging = idx === activeLyricIndex;
                  const relTime = round2(Math.max(0, line.time - clipPlan.safeStart));

                  return (
                    <div
                      key={`${idx}-${line.rawTime}`}
                      className={`flex w-full min-w-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors ${
                        isSinging
                          ? 'border-rose-500 bg-rose-500/20 text-white'
                          : inClip
                            ? 'border-rose-500/40 bg-rose-500/10 text-slate-100 hover:bg-rose-500/15'
                            : 'border-transparent text-slate-400 hover:bg-[#121622] hover:text-slate-200'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => seekAudioTo(line.time, true)}
                        className="flex min-h-10 min-w-0 flex-1 items-center gap-2 rounded px-1 text-left"
                      >
                        <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
                          {formatTimestamp(line.time)}
                        </span>
                        {inClip && (
                          <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-rose-400">
                            → {formatTimestamp(relTime)}
                          </span>
                        )}
                        <span className="min-w-0 flex-1 truncate">{line.text}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const snappedStart = round2(Math.max(0, line.time - 0.5));
                          const targetSpan = Math.min(
                            MAX_CLIP_SECONDS,
                            Math.max(20, clipEndSec - clipStartSec)
                          );
                          const targetEnd = round2(
                            Math.min(
                              songDuration || snappedStart + targetSpan,
                              snappedStart + targetSpan
                            )
                          );
                          setClipRangeSafely(snappedStart, snappedStart + targetSpan, 'start');
                          if (fullAudioBuffer) {
                            startWebAudioFrom(snappedStart, targetEnd);
                          }
                        }}
                        aria-label={`Mulai potongan dari ${formatTimestamp(line.time)}`}
                        title="Mulai potongan dari baris ini"
                        className="inline-flex h-9 w-9 shrink-0 items-center justify-center gap-1 rounded-md border border-slate-500/80 bg-[#111520] text-[11px] font-medium text-slate-200 transition-colors hover:border-rose-400 hover:bg-rose-500/15 hover:text-white sm:w-auto sm:px-2.5"
                      >
                        <Play aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span className="hidden sm:inline">Play</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : !lyricsLoading && selectedLyricTrack?.plainLyrics ? (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                Lirik tanpa timestamp
              </div>
            ) : null}
          </div>

          {/* Primary Apply Action */}
          <div className="flex justify-end border-t border-[#1E2332] pt-3">
            <button
              type="button"
              disabled={!fullAudioBuffer || audioLoading}
              onClick={handleApplyToStudio}
              className="inline-flex min-h-11 w-full max-w-full items-center justify-center gap-2 rounded-lg bg-rose-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:opacity-45 sm:w-auto"
            >
              {appliedFlash ? (
                <>
                  <Check aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span className="truncate">Diterapkan ke Video</span>
                </>
              ) : (
                <>
                  <Scissors aria-hidden="true" className="h-4 w-4 shrink-0" />
                  <span className="truncate">Terapkan ke Video</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
