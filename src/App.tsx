import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Box,
  Clock,
  Droplets,
  FileText,
  Film,
  Gauge,
  Heart,
  ListMusic,
  Maximize2,
  Monitor,
  Music,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Smile,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import {
  AudioAnalysis,
  ConversionMode,
  DEFAULT_EFFECTS,
  EffectSettings,
  LyricCue,
  PERFORMANCE_PRESETS,
  PerformancePreset,
} from './types/studio';
import {
  parseLrcToCues,
  REFERENCE_SAMPLE_LRC,
  shiftLrcTimestamps,
  USER_SAMPLE_LRC,
} from './engine/lyricToJs';
import {
  analyzeAudioBuffer,
  createDemoAudioBuffer,
} from './engine/audioAnalyzer';
import { CodeLyricRenderer } from './engine/canvasRenderer';
import { WaveformTimeline } from './components/WaveformTimeline';
import { CueEditorList } from './components/CueEditorList';
import { StyleEditorPanel } from './components/StyleEditorPanel';
import { ExportModal } from './components/ExportModal';
import { ReferenceModal } from './components/ReferenceModal';
import {
  PreviewSheetTab,
  PreviewSplitModal,
} from './components/PreviewSplitModal';
import {
  AppliedYouTubeClip,
  YouTubeSongPicker,
} from './components/YouTubeSongPicker';

type WorkspaceTab = 'lrc' | 'style' | 'cues';

function getInitialPreset(): PerformancePreset {
  if (typeof window === 'undefined') return 'balanced-hd';
  const isNarrow = window.innerWidth < 768;
  const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const deviceMem =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 4
      : 4;

  // Auto-select ultra-light Anti-Lag preset on budget / low-RAM mobile devices
  if (isNarrow && (cores <= 4 || deviceMem <= 3)) {
    return 'ultra-light';
  }
  if (isNarrow || cores <= 2 || deviceMem <= 2) {
    return 'mobile-eco';
  }
  return 'balanced-hd';
}

export default function App() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('lrc');
  const [lrcText, setLrcText] = useState<string>(USER_SAMPLE_LRC);
  const [conversionMode, setConversionMode] = useState<ConversionMode>('reference');
  const [editorFileName, setEditorFileName] = useState<string>('sorry_tonight.js');
  const [cues, setCues] = useState<LyricCue[]>(() =>
    parseLrcToCues(USER_SAMPLE_LRC, 'reference', 36.5)
  );

  const [effects, setEffects] = useState<EffectSettings>(DEFAULT_EFFECTS);
  const [preset, setPreset] = useState<PerformancePreset>(getInitialPreset);

  const [audioBuffer, setAudioBuffer] = useState<AudioBuffer | null>(null);
  const [analysis, setAnalysis] = useState<AudioAnalysis | null>(null);
  const [audioLoading, setAudioLoading] = useState<boolean>(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<number>(0.45);

  const [exportOpen, setExportOpen] = useState<boolean>(false);
  const [referenceOpen, setReferenceOpen] = useState<boolean>(false);
  const [previewModalOpen, setPreviewModalOpen] = useState<boolean>(false);
  const [previewModalSheet, setPreviewModalSheet] = useState<PreviewSheetTab>('dock');

  // Refs for zero-GC 60fps canvas animation without React re-renders
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<CodeLyricRenderer | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<AudioBufferSourceNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const playStartCtxTimeRef = useRef<number>(0);
  const playStartOffsetRef = useRef<number>(0.45);
  const timeRef = useRef<number>(0.45);
  const isPlayingRef = useRef<boolean>(false);
  const playTokenRef = useRef<number>(0);
  const autoPlayTimerRef = useRef<number | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const lrcInputRef = useRef<HTMLInputElement | null>(null);
  // Adaptive low-end anti-lag resolution scaler (1.0 -> 0.72 automatically if device frame time spikes)
  const adaptiveScaleRef = useRef<number>(1.0);
  const emaFrameMsRef = useRef<number>(10);
  const lowPerfStreakRef = useRef<number>(0);

  // Keep latest reactive state in refs for RAF loop
  const cuesRef = useRef(cues);
  cuesRef.current = cues;
  const analysisRef = useRef(analysis);
  analysisRef.current = analysis;
  const audioBufferRef = useRef(audioBuffer);
  audioBufferRef.current = audioBuffer;
  const effectsRef = useRef(effects);
  effectsRef.current = effects;
  const fileNameRef = useRef(editorFileName);
  fileNameRef.current = editorFileName;
  const presetRef = useRef(preset);
  presetRef.current = preset;

  // Total project duration: lock strictly to audio duration when real audio is loaded
  // so exported video & preview NEVER keep playing silently after the song ends!
  const duration = useMemo(() => {
    const lastCueEnd =
      cues.length > 0 ? cues[cues.length - 1].endTime : 36.0;
    if (analysis && !analysis.isDemo) {
      return Math.max(1, analysis.duration);
    }
    return Math.max(lastCueEnd, analysis?.duration ?? 36.5);
  }, [cues, analysis]);

  const durationRef = useRef(duration);
  durationRef.current = duration;

  // Determine currently active cue index for UI highlighting
  const activeCueIndex = useMemo(() => {
    let idx = 0;
    for (let i = 0; i < cues.length; i++) {
      if (currentTime >= cues[i].startTime) idx = i;
      else break;
    }
    return idx;
  }, [cues, currentTime]);

  // Initialize built-in demo beat track on mount so audio + beat kicks work immediately
  useEffect(() => {
    const demoBuf = createDemoAudioBuffer(36.5, 112);
    const demoAnalysis = analyzeAudioBuffer(demoBuf, 'Built-in Synth Beat (Demo)', true);
    setAudioBuffer(demoBuf);
    setAnalysis(demoAnalysis);

    // Ensure JetBrains Mono font is loaded before first crisp frame
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        drawStaticFrame(timeRef.current);
      });
    }
  }, []);

  const ensureRenderer = useCallback(() => {
    if (!rendererRef.current) {
      rendererRef.current = new CodeLyricRenderer(
        PERFORMANCE_PRESETS[presetRef.current].starCount
      );
    }
    rendererRef.current.setStarCount(
      PERFORMANCE_PRESETS[presetRef.current].starCount
    );
    return rendererRef.current;
  }, []);

  const drawStaticFrame = useCallback(
    (timeSec: number, dt = 1.0) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const spec = PERFORMANCE_PRESETS[presetRef.current];
      const scale = adaptiveScaleRef.current;
      const isWidescreen = effectsRef.current.videoStyle === 'hibiscus-rain';
      const baseW = isWidescreen ? spec.previewHeight : spec.previewWidth;
      const baseH = isWidescreen ? spec.previewWidth : spec.previewHeight;
      const targetW = Math.max(270, Math.round((baseW * scale) / 2) * 2);
      const targetH = Math.max(270, Math.round((baseH * scale) / 2) * 2);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true }) ||
        canvas.getContext('2d', { alpha: false });
      if (!ctx) return;

      const renderer = ensureRenderer();
      renderer.renderFrame(
        ctx,
        canvas.width,
        canvas.height,
        timeSec,
        dt,
        cuesRef.current,
        analysisRef.current,
        effectsRef.current,
        fileNameRef.current,
        durationRef.current
      );
    },
    [ensureRenderer]
  );

  // Redraw immediately when paused and user edits cues/effects/preset or toggles split preview modal
  useEffect(() => {
    if (!isPlaying) {
      drawStaticFrame(timeRef.current, 1.0);
    }
  }, [cues, effects, editorFileName, preset, analysis, isPlaying, previewModalOpen, drawStaticFrame]);

  // Ensure newly mounted canvas inside/outside PreviewSplitModal paints immediately even while playing
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      drawStaticFrame(timeRef.current, 0.016);
    });
    return () => cancelAnimationFrame(id);
  }, [previewModalOpen, drawStaticFrame]);

  // Stop Web Audio playback cleanly
  const stopAudioNode = useCallback(() => {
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

  // Start Web Audio playback from `offsetSec` (guarded by playTokenRef to prevent double audio on rapid clicks)
  const startPlayback = useCallback(
    async (offsetSec: number) => {
      const token = ++playTokenRef.current;
      stopAudioNode();
      const clamped = Math.max(0, Math.min(offsetSec, durationRef.current - 0.05));
      timeRef.current = clamped;
      playStartOffsetRef.current = clamped;

      const activeBuffer = audioBufferRef.current;
      if (activeBuffer) {
        if (!audioCtxRef.current) {
          audioCtxRef.current = new AudioContext();
        }
        const ctx = audioCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        if (token !== playTokenRef.current) return;

        const gain = ctx.createGain();
        gain.gain.value = isMuted ? 0 : 1;
        gain.connect(ctx.destination);
        gainNodeRef.current = gain;

        const src = ctx.createBufferSource();
        src.buffer = activeBuffer;
        src.connect(gain);

        const audioOffset = Math.min(clamped, Math.max(0, activeBuffer.duration - 0.05));
        src.start(0, audioOffset);
        sourceNodeRef.current = src;
        playStartCtxTimeRef.current = ctx.currentTime;
      } else {
        playStartCtxTimeRef.current = performance.now() / 1000;
      }

      isPlayingRef.current = true;
      setIsPlaying(true);
    },
    [isMuted, stopAudioNode]
  );

  const pausePlayback = useCallback(() => {
    playTokenRef.current++;
    stopAudioNode();
    isPlayingRef.current = false;
    setIsPlaying(false);
    setCurrentTime(timeRef.current);
  }, [stopAudioNode]);

  const togglePlay = useCallback(() => {
    if (isPlayingRef.current) {
      pausePlayback();
    } else {
      const startAt =
        timeRef.current >= durationRef.current - 0.15 ? 0 : timeRef.current;
      startPlayback(startAt);
    }
  }, [pausePlayback, startPlayback]);

  const cancelPendingAutoPlay = useCallback(() => {
    if (autoPlayTimerRef.current !== null) {
      window.clearTimeout(autoPlayTimerRef.current);
      autoPlayTimerRef.current = null;
    }
  }, []);

  const playFromStartNow = useCallback(() => {
    cancelPendingAutoPlay();
    rendererRef.current?.resetCamera();
    timeRef.current = 0;
    setCurrentTime(0);
    startPlayback(0);
  }, [cancelPendingAutoPlay, startPlayback]);

  const scheduleAutoPlayFromStart = useCallback(
    (delayMs = 0) => {
      cancelPendingAutoPlay();
      if (delayMs <= 0) {
        playFromStartNow();
      } else {
        autoPlayTimerRef.current = window.setTimeout(() => {
          autoPlayTimerRef.current = null;
          playFromStartNow();
        }, delayMs);
      }
    },
    [cancelPendingAutoPlay, playFromStartNow]
  );

  const openPreviewModal = useCallback((sheet: PreviewSheetTab = 'dock') => {
    setPreviewModalSheet(sheet);
    setPreviewModalOpen(true);
  }, []);

  const handleResetCamera = useCallback(() => {
    rendererRef.current?.resetCamera();
  }, []);

  const handleRestart = useCallback(() => {
    playFromStartNow();
  }, [playFromStartNow]);

  const handleSeek = useCallback(
    (targetTime: number) => {
      cancelPendingAutoPlay();
      const clamped = Math.max(0, Math.min(targetTime, durationRef.current));
      timeRef.current = clamped;
      setCurrentTime(clamped);
      if (isPlayingRef.current) {
        startPlayback(clamped);
      } else {
        drawStaticFrame(clamped, 1.0);
      }
    },
    [cancelPendingAutoPlay, drawStaticFrame, startPlayback]
  );

  const handlePlayFrom = useCallback(
    (targetTime: number) => {
      cancelPendingAutoPlay();
      rendererRef.current?.resetCamera();
      const clamped = Math.max(0, Math.min(targetTime, durationRef.current));
      timeRef.current = clamped;
      setCurrentTime(clamped);
      startPlayback(clamped);
    },
    [cancelPendingAutoPlay, startPlayback]
  );

  // Sync mute state on live GainNode
  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        isMuted ? 0 : 1,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [isMuted]);

  // Main drift-free RAF loop with Adaptive Low-End Anti-Lag resolution guard
  useEffect(() => {
    if (!isPlaying) return;

    let rafId = 0;
    let lastRenderPerf = performance.now();
    let lastUiSyncPerf = performance.now();
    let prevTimeSec = timeRef.current;

    const loop = (now: number) => {
      if (!isPlayingRef.current) return;

      const activePreset = presetRef.current;
      const targetFps = PERFORMANCE_PRESETS[activePreset].fps;
      const minFrameMs = 1000 / targetFps;
      const elapsedMs = now - lastRenderPerf;

      if (elapsedMs >= minFrameMs - 1.5) {
        // Drift-free frame pacing prevents micro-stutter at both 30fps and 60fps
        lastRenderPerf =
          elapsedMs > minFrameMs * 2 ? now : now - (elapsedMs % minFrameMs);

        let t: number;
        if (audioCtxRef.current && sourceNodeRef.current) {
          t =
            playStartOffsetRef.current +
            (audioCtxRef.current.currentTime - playStartCtxTimeRef.current);
        } else {
          t =
            playStartOffsetRef.current +
            (now / 1000 - playStartCtxTimeRef.current);
        }

        if (t >= durationRef.current) {
          timeRef.current = durationRef.current;
          drawStaticFrame(durationRef.current, 0.033);
          pausePlayback();
          return;
        }

        const dt = Math.max(0.001, Math.min(0.08, t - prevTimeSec));
        prevTimeSec = t;
        timeRef.current = t;

        const renderStart = performance.now();
        drawStaticFrame(t, dt);
        const frameCost = performance.now() - renderStart;

        // Smoothly adapt preview buffer down on struggling low-end devices so FPS stays silky!
        emaFrameMsRef.current = emaFrameMsRef.current * 0.85 + frameCost * 0.15;
        const budgetMs = targetFps >= 60 ? 12.5 : 22.0;
        if (emaFrameMsRef.current > budgetMs) {
          lowPerfStreakRef.current++;
          if (lowPerfStreakRef.current >= 8 && adaptiveScaleRef.current > 0.7) {
            adaptiveScaleRef.current = Math.max(0.68, adaptiveScaleRef.current - 0.1);
            lowPerfStreakRef.current = 0;
          }
        } else if (emaFrameMsRef.current < budgetMs * 0.55) {
          lowPerfStreakRef.current = 0;
          if (adaptiveScaleRef.current < 1.0) {
            adaptiveScaleRef.current = Math.min(1.0, adaptiveScaleRef.current + 0.04);
          }
        }

        // Keep React idle on low-end/mobile devices (~9Hz UI sync vs 15Hz desktop)
        const uiSyncInterval =
          activePreset === 'ultra-light' || activePreset === 'mobile-eco' ? 110 : 68;
        if (now - lastUiSyncPerf >= uiSyncInterval) {
          lastUiSyncPerf = now;
          setCurrentTime(t);
        }
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, drawStaticFrame, pausePlayback]);

  // Cleanup audio & timers on unmount
  useEffect(() => {
    return () => {
      cancelPendingAutoPlay();
      stopAudioNode();
      audioCtxRef.current?.close().catch(() => {});
    };
  }, [cancelPendingAutoPlay, stopAudioNode]);

  // Spacebar play/pause shortcut (outside inputs/textareas)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || exportOpen || referenceOpen) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, exportOpen, referenceOpen]);

  // Auto-play video from 00:00 whenever user clicks an effect/style or makes editing changes
  const handleChangeEffects = useCallback(
    (patch: Partial<EffectSettings>) => {
      const prev = effectsRef.current;
      const topKeys = Object.keys(patch);
      let isContinuousDrag = topKeys.some((k) =>
        ['beatSensitivity', 'tiltIntensity', 'cameraZoom', 'typingSpeedFactor'].includes(k)
      );
      if (!isContinuousDrag && patch.customStyle) {
        const prevCs = prev.customStyle;
        const nextCs = patch.customStyle;
        const continuousKeys: (keyof typeof prevCs)[] = [
          'sparkleIntensity',
          'shatterIntensity',
          'pulseStrength',
          'videoTransitionDur',
          'bgAngle',
          'bgDimmer',
          'bgColor1',
          'bgColor2',
        ];
        if (continuousKeys.some((k) => prevCs[k] !== nextCs[k])) {
          isContinuousDrag = true;
        }
      }
      const next: EffectSettings = { ...prev, ...patch };
      effectsRef.current = next;
      setEffects(next);
      scheduleAutoPlayFromStart(isContinuousDrag ? 220 : 0);
    },
    [scheduleAutoPlayFromStart]
  );

  const handleChangePreset = useCallback(
    (nextPreset: PerformancePreset) => {
      presetRef.current = nextPreset;
      adaptiveScaleRef.current = 1.0;
      lowPerfStreakRef.current = 0;
      setPreset(nextPreset);
      scheduleAutoPlayFromStart(0);
    },
    [scheduleAutoPlayFromStart]
  );

  const handleFileNameChange = useCallback(
    (nextName: string) => {
      fileNameRef.current = nextName;
      setEditorFileName(nextName);
      scheduleAutoPlayFromStart(320);
    },
    [scheduleAutoPlayFromStart]
  );

  // Parse LRC whenever user edits LRC text or switches conversion mode
  const handleLrcChange = (nextText: string, nextMode = conversionMode, delayMs = 350) => {
    setLrcText(nextText);
    const parsed = parseLrcToCues(nextText, nextMode, analysis?.duration);
    cuesRef.current = parsed;
    setCues(parsed);
    scheduleAutoPlayFromStart(delayMs);
  };

  const handleModeChange = (nextMode: ConversionMode) => {
    setConversionMode(nextMode);
    const parsed = parseLrcToCues(lrcText, nextMode, analysis?.duration);
    cuesRef.current = parsed;
    setCues(parsed);
    scheduleAutoPlayFromStart(0);
  };

  const handleUpdateCue = (id: string, patch: Partial<LyricCue>) => {
    setCues((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, ...patch } : c));
      cuesRef.current = next;
      return next;
    });
    scheduleAutoPlayFromStart(280);
  };

  // Load user-uploaded audio (MP3, WAV, M4A, OGG, or MP4 audio track)
  const handleAudioUpload = async (file: File) => {
    setAudioError(null);
    setAudioLoading(true);
    pausePlayback();

    try {
      const arrayBuf = await file.arrayBuffer();
      const tempCtx = new AudioContext();
      const decoded = await tempCtx.decodeAudioData(arrayBuf.slice(0));
      await tempCtx.close();

      const analyzed = analyzeAudioBuffer(decoded, file.name, false);
      setAudioBuffer(decoded);
      setAnalysis(analyzed);

      // Refresh final cue endTime cleanly within the uploaded audio duration
      setCues((prev) => {
        if (prev.length === 0) return prev;
        const last = prev[prev.length - 1];
        const nextEnd =
          decoded.duration > last.startTime + 0.35
            ? decoded.duration
            : Math.max(last.startTime + 0.5, decoded.duration);
        return prev.map((c, idx) =>
          idx === prev.length - 1 ? { ...c, endTime: nextEnd } : c
        );
      });

      // Suggest clean JS filename from uploaded audio name
      const base = file.name
        .replace(/\.[^.]+$/, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 22);
      if (base) setEditorFileName(`${base}.js`);

      rendererRef.current?.resetCamera();
      timeRef.current = 0;
      setCurrentTime(0);
    } catch {
      setAudioError(
        'Could not decode audio file. Please upload a valid MP3, WAV, M4A, OGG, or MP4 file.'
      );
    } finally {
      setAudioLoading(false);
    }
  };

  const handleLrcFileUpload = async (file: File) => {
    const text = await file.text();
    handleLrcChange(text, conversionMode, 0);
  };

  const handleApplyYouTubeClip = useCallback(
    (clip: AppliedYouTubeClip) => {
      pausePlayback();
      const analyzed = analyzeAudioBuffer(clip.audioBuffer, clip.trackLabel, false);
      audioBufferRef.current = clip.audioBuffer;
      analysisRef.current = analyzed;
      setAudioBuffer(clip.audioBuffer);
      setAnalysis(analyzed);
      setAudioError(null);

      fileNameRef.current = clip.editorFileName;
      setEditorFileName(clip.editorFileName);

      setLrcText(clip.lrcText);
      const parsed = parseLrcToCues(clip.lrcText, conversionMode, clip.audioBuffer.duration);
      cuesRef.current = parsed;
      setCues(parsed);

      // Lock video duration strictly to the sliced audio buffer so audio & lyrics end together
      durationRef.current = Math.max(1, clip.audioBuffer.duration);

      scheduleAutoPlayFromStart(0);
    },
    [conversionMode, pausePlayback, scheduleAutoPlayFromStart]
  );

  const handleShiftAllLrc = useCallback(
    (deltaSec: number) => {
      const shifted = shiftLrcTimestamps(lrcText, deltaSec);
      setLrcText(shifted);
      const parsed = parseLrcToCues(shifted, conversionMode, analysis?.duration);
      cuesRef.current = parsed;
      setCues(parsed);
      scheduleAutoPlayFromStart(0);
    },
    [lrcText, conversionMode, analysis, scheduleAutoPlayFromStart]
  );

  const loadPresetLrc = (which: 'user' | 'reference') => {
    if (which === 'user') {
      setEditorFileName('sorry_tonight.js');
      handleLrcChange(USER_SAMPLE_LRC, conversionMode, 0);
    } else {
      setEditorFileName('malu_malu.js');
      handleLrcChange(REFERENCE_SAMPLE_LRC, conversionMode, 0);
    }
  };

  return (
    <div className="min-h-dvh overflow-x-hidden bg-[#0B0D12] text-[#F8FAFC]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-[#1D2230] bg-[#0B0D12]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 sm:gap-8 px-3 sm:px-6 lg:px-8">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('lrc')}
            className="inline-flex min-h-11 items-center rounded-md px-1 text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            CodeLyric Studio
          </button>

          {/* Zone 2: Clean single-line text navigation */}
          <nav
            aria-label="Workspace sections"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400"
          >
            <button
              type="button"
              aria-current={activeTab === 'lrc' ? 'page' : undefined}
              onClick={() => setActiveTab('lrc')}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'lrc'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent hover:text-slate-200'
              }`}
            >
              LRC &amp; Audio
            </button>
            <button
              type="button"
              aria-current={activeTab === 'style' ? 'page' : undefined}
              onClick={() => {
                setActiveTab('style');
                openPreviewModal('background');
              }}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'style'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent hover:text-slate-200'
              }`}
            >
              Edit Style
            </button>
            <button
              type="button"
              aria-current={activeTab === 'cues' ? 'page' : undefined}
              onClick={() => setActiveTab('cues')}
              className={`border-b-2 py-5 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'cues'
                  ? 'border-rose-500 text-white'
                  : 'border-transparent hover:text-slate-200'
              }`}
            >
              Cue Editor
            </button>
            <button
              type="button"
              onClick={() => openPreviewModal('dock')}
              className="border-b-2 border-transparent py-5 text-slate-400 transition-colors hover:text-slate-200 whitespace-nowrap shrink-0"
            >
              Preview Belah
            </button>
            <button
              type="button"
              onClick={() => setReferenceOpen(true)}
              className="border-b-2 border-transparent py-5 text-slate-400 transition-colors hover:text-slate-200 whitespace-nowrap shrink-0"
            >
              Reference
            </button>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => {
                pausePlayback();
                setExportOpen(true);
              }}
              className="inline-flex min-h-11 items-center rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
            >
              Export Video
            </button>
          </div>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main
        id="top"
        className="mx-auto grid max-w-[1440px] grid-cols-1 gap-6 px-3 py-5 sm:gap-8 sm:px-6 sm:py-6 lg:grid-cols-12 lg:px-8 lg:py-8"
      >
        {/* Right Preview Stage first on mobile so user immediately sees the video */}
        <section className="min-w-0 order-1 lg:order-2 lg:col-span-5">
          <div className="lg:sticky lg:top-24 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-semibold text-slate-100">
                  Live Preview
                </h1>
                <button
                  type="button"
                  onClick={() => openPreviewModal('dock')}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-rose-500/25 whitespace-nowrap shrink-0"
                >
                  <Maximize2 aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Mode Preview Belah
                </button>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-slate-400 font-mono tabular-nums">
                <span className="hidden sm:inline-flex items-center gap-1">
                  <Gauge aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  {PERFORMANCE_PRESETS[preset].label}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Film aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  {PERFORMANCE_PRESETS[preset].fps} fps
                </span>
                <span className="inline-flex items-center gap-1">
                  <Smartphone aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                  {effects.videoStyle === 'hibiscus-rain' ? '16:9' : '9:16'}
                </span>
              </div>
            </div>

            {/* Live Canvas Viewport (16:9 for Hibiscus Rain, 9:16 for vertical code styles) */}
            <div
              className={`relative mx-auto w-full overflow-hidden rounded-2xl border border-[#242A3B] bg-[#09080f] shadow-2xl ${
                effects.videoStyle === 'hibiscus-rain'
                  ? 'max-w-[540px] aspect-[16/9]'
                  : 'max-w-[360px] aspect-[9/16]'
              }`}
            >
              {!previewModalOpen ? (
                <canvas
                  ref={canvasRef}
                  role="button"
                  tabIndex={0}
                  aria-label={isPlaying ? 'Pause video preview' : 'Play video preview'}
                  onClick={togglePlay}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      togglePlay();
                    }
                  }}
                  className="block h-full w-full cursor-pointer object-contain"
                />
              ) : (
                <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#09080f] p-4 text-center text-xs text-slate-400">
                  <Maximize2 aria-hidden="true" className="h-5 w-5 text-rose-400" />
                  <span>Preview aktif di Popup Belah</span>
                </div>
              )}
              {!previewModalOpen && (
                <button
                  type="button"
                  onClick={() => openPreviewModal('dock')}
                  title="Buka Mode Preview Belah (Popup)"
                  className="absolute right-2.5 bottom-2.5 inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-400/70 bg-black/75 px-3 text-[11px] font-semibold text-white backdrop-blur-sm transition-colors hover:border-rose-500 hover:bg-black/90"
                >
                  <Maximize2 aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Popup
                </button>
              )}
            </div>

            {/* Transport & Waveform Scrubber */}
            <div className="mx-auto w-full max-w-[440px] overflow-hidden rounded-xl border border-[#222736] bg-[#11141C] p-3.5 sm:p-4 space-y-4">
              <WaveformTimeline
                analysis={analysis}
                cues={cues}
                currentTime={currentTime}
                duration={duration}
                onSeek={handleSeek}
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="inline-flex h-11 items-center gap-2 rounded-lg bg-rose-600 px-3.5 sm:px-4 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                  >
                    {isPlaying ? (
                      <>
                        <Pause aria-hidden="true" className="h-3.5 w-3.5" />
                        Pause
                      </>
                    ) : (
                      <>
                        <Play aria-hidden="true" className="h-3.5 w-3.5" />
                        Play
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleRestart}
                    aria-label="Restart from 00:00"
                    title="Restart from 00:00"
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-500 bg-[#0D1017] text-slate-200 transition-colors hover:border-slate-300 hover:text-white shrink-0"
                  >
                    <RotateCcw aria-hidden="true" className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsMuted((m) => !m)}
                    aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
                    aria-pressed={isMuted}
                    title={isMuted ? 'Unmute audio' : 'Mute audio'}
                    className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-500 bg-[#0D1017] text-slate-200 transition-colors hover:border-slate-300 hover:text-white shrink-0"
                  >
                    {isMuted ? (
                      <VolumeX aria-hidden="true" className="h-4 w-4 text-rose-400" />
                    ) : (
                      <Volume2 aria-hidden="true" className="h-4 w-4" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('style');
                      openPreviewModal('background');
                    }}
                    className={`h-11 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      activeTab === 'style'
                        ? 'border-rose-500 bg-rose-500/15 text-white'
                        : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300 hover:text-white'
                    }`}
                  >
                    Edit Style
                  </button>
                </div>
              </div>

              {/* Quick Video Style & Motion Mode Switchers */}
              <div className="space-y-2.5 border-t border-[#1E2332] pt-3">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap shrink-0">
                    <Box aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                    Video Style
                  </span>
                  <div
                    role="group"
                    aria-label="Video style"
                    className="grid w-full grid-cols-2 gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1 sm:flex sm:w-auto sm:flex-wrap"
                  >
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'neon-studio'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'neon-studio' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'neon-studio'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Sparkles aria-hidden="true" className="h-3 w-3 shrink-0" />
                      Neon
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'macro-3d'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'macro-3d' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'macro-3d'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Box aria-hidden="true" className="h-3 w-3 shrink-0" />
                      3D IDE
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'vscode-waifu'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'vscode-waifu' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'vscode-waifu'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Monitor aria-hidden="true" className="h-3 w-3 shrink-0" />
                      Waifu
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'ts-emoji-blur'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'ts-emoji-blur' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'ts-emoji-blur'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Smile aria-hidden="true" className="h-3 w-3 shrink-0" />
                      TS Emoji
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'cinema-3d-code'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'cinema-3d-code' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'cinema-3d-code'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Film aria-hidden="true" className="h-3 w-3 shrink-0" />
                      3D Cinema
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'hibiscus-rain'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'hibiscus-rain' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'hibiscus-rain'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Droplets aria-hidden="true" className="h-3 w-3 shrink-0" />
                      Hibiscus
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.videoStyle === 'sakura-js'}
                      onClick={() => {
                        rendererRef.current?.resetCamera();
                        handleChangeEffects({ videoStyle: 'sakura-js' });
                      }}
                      className={`inline-flex min-h-10 sm:min-h-11 items-center justify-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                        effects.videoStyle === 'sakura-js'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      <Heart aria-hidden="true" className="h-3 w-3 shrink-0" />
                      Sakura JS
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-300 whitespace-nowrap shrink-0">
                    <Activity aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                    Tilt &amp; Blink
                  </span>
                  <div
                    role="group"
                    aria-label="Tilt and blink motion mode"
                    className="flex items-center gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1"
                  >
                    <button
                      type="button"
                      aria-pressed={effects.motionMode === 'beat-sync'}
                      onClick={() =>
                        handleChangeEffects({ motionMode: 'beat-sync' })
                      }
                      className={`min-h-11 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        effects.motionMode === 'beat-sync'
                          ? 'bg-[#252B3D] text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      Beat
                    </button>
                    <button
                      type="button"
                      aria-pressed={effects.motionMode === 'lyric-sync'}
                      onClick={() =>
                        handleChangeEffects({ motionMode: 'lyric-sync' })
                      }
                      className={`min-h-11 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        effects.motionMode === 'lyric-sync'
                          ? 'bg-rose-600 text-white'
                          : 'text-slate-300 hover:text-white'
                      }`}
                    >
                      Lyric
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Left Editor Workspace */}
        <section className="min-w-0 order-2 lg:order-1 lg:col-span-7 space-y-5 sm:space-y-6">
          {/* Mobile Section Switcher (includes Reference for full mobile parity) */}
          <nav
            aria-label="Mobile workspace sections"
            className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-500 bg-[#11141C] p-1.5 md:hidden"
          >
            {(
              [
                { id: 'lrc', label: 'LRC & Audio', icon: <Music aria-hidden="true" className="h-3.5 w-3.5" /> },
                { id: 'style', label: 'Edit Style', icon: <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5" /> },
                { id: 'cues', label: `Cues (${cues.length})`, icon: <ListMusic aria-hidden="true" className="h-3.5 w-3.5" /> },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                aria-current={activeTab === t.id ? 'page' : undefined}
                onClick={() => {
                  setActiveTab(t.id);
                  if (t.id === 'style') {
                    openPreviewModal('background');
                  }
                }}
                className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
                  activeTab === t.id
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setReferenceOpen(true)}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-2.5 py-2 text-xs font-medium text-slate-200 whitespace-nowrap transition-colors hover:border-slate-300 hover:text-white"
            >
              <Film aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
              Reference
            </button>
          </nav>

          {activeTab === 'lrc' && (
            <div className="space-y-6">
              {/* YouTube Full-Song MP3 Search + Trimmer (Max 2 Min) + Auto LRCLIB Lyrics */}
              <YouTubeSongPicker
                onApplyClip={handleApplyYouTubeClip}
                onPauseStudio={pausePlayback}
              />

              {/* Audio Upload Card */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[#222736] bg-[#11141C] p-3.5 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-white">
                    Audio Track
                  </h2>
                  <button
                    type="button"
                    onClick={() => audioInputRef.current?.click()}
                    disabled={audioLoading}
                    className="inline-flex h-11 items-center justify-center gap-2 rounded-lg border border-slate-500 bg-[#171C28] px-3.5 sm:px-4 text-xs font-semibold text-white transition-colors hover:border-rose-400 hover:bg-[#1E2434] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Upload aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                    {audioLoading ? 'Memuat...' : 'Upload Audio'}
                  </button>
                  <input
                    ref={audioInputRef}
                    type="file"
                    accept="audio/*,video/mp4,video/webm"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleAudioUpload(f);
                      e.target.value = '';
                    }}
                  />
                </div>

                {/* Current Audio Summary (Clean unboxed metadata) */}
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#1E2332] pt-4 text-xs">
                  <div className="flex items-center gap-2 text-slate-300 min-w-0">
                    <Music aria-hidden="true" className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="truncate font-medium">
                      {analysis ? analysis.fileName : 'Loading beat track...'}
                    </span>
                  </div>
                  {analysis && (
                    <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Activity aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                        {analysis.bpm} BPM
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Zap aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                        {analysis.beatTimes.length} beats
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                        {analysis.duration.toFixed(1)}s
                      </span>
                    </div>
                  )}
                </div>

                {audioError && (
                  <p role="alert" className="mt-3 text-xs text-rose-400">
                    {audioError}
                  </p>
                )}
              </div>

              {/* LRC Editor & Direct JavaScript Transpiler Controls */}
              <div className="min-w-0 max-w-full overflow-hidden rounded-xl border border-[#222736] bg-[#11141C] p-3.5 sm:p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-white">
                    LRC Lyrics
                  </h2>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => lrcInputRef.current?.click()}
                      className="inline-flex h-11 items-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-3.5 text-xs font-medium text-slate-200 transition-colors hover:border-slate-300 hover:text-white whitespace-nowrap shrink-0"
                    >
                      <FileText aria-hidden="true" className="h-3.5 w-3.5" />
                      Import .lrc
                    </button>
                    <input
                      ref={lrcInputRef}
                      type="file"
                      accept=".lrc,.txt"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleLrcFileUpload(f);
                        e.target.value = '';
                      }}
                    />
                  </div>
                </div>

                {/* Style Mode + Editor Tab Filename */}
                <div className="grid grid-cols-1 gap-4 border-y border-[#1E2332] py-4 sm:grid-cols-2">
                  <div className="min-w-0">
                    <span
                      id="code-style-rhythm-label"
                      className="mb-1.5 block text-xs font-medium text-slate-300"
                    >
                      Code Style
                    </span>
                    <div
                      role="group"
                      aria-labelledby="code-style-rhythm-label"
                      className="grid grid-cols-2 gap-1 rounded-lg bg-[#0D1017] p-1 border border-slate-500"
                    >
                      <button
                        type="button"
                        aria-pressed={conversionMode === 'reference'}
                        onClick={() => handleModeChange('reference')}
                        className={`min-h-11 min-w-0 truncate rounded-md px-2 py-2 text-xs font-medium transition-colors ${
                          conversionMode === 'reference'
                            ? 'bg-[#252B3D] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        Reference Mix
                      </button>
                      <button
                        type="button"
                        aria-pressed={conversionMode === 'all-code'}
                        onClick={() => handleModeChange('all-code')}
                        className={`min-h-11 min-w-0 truncate rounded-md px-2 py-2 text-xs font-medium transition-colors ${
                          conversionMode === 'all-code'
                            ? 'bg-[#252B3D] text-white'
                            : 'text-slate-300 hover:text-white'
                        }`}
                      >
                        100% JS Code
                      </button>
                    </div>
                  </div>

                  <div className="min-w-0">
                    <label
                      htmlFor="editor-filename"
                      className="mb-1.5 block text-xs font-medium text-slate-300"
                    >
                      Editor Tab Name
                    </label>
                    <input
                      id="editor-filename"
                      type="text"
                      value={editorFileName}
                      onChange={(e) => handleFileNameChange(e.target.value)}
                      placeholder="sorry_tonight.js"
                      className="h-11 w-full min-w-0 rounded-lg border border-slate-500 bg-[#0D1017] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                    />
                  </div>
                </div>

                {/* LRC Textarea */}
                <div className="min-w-0">
                  <div className="mb-2 flex flex-col gap-2 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-400">
                        <ListMusic aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                        {cues.length} cues
                      </span>
                      <div
                        role="group"
                        aria-label="Sync offset"
                        className="grid w-full grid-cols-4 items-center gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1 text-[11px] text-slate-300 sm:inline-flex sm:w-auto"
                      >
                        {[
                          { label: '-0.5s', delta: -0.5 },
                          { label: '-0.1s', delta: -0.1 },
                          { label: '+0.1s', delta: 0.1 },
                          { label: '+0.5s', delta: 0.5 },
                        ].map((btn) => (
                          <button
                            key={btn.label}
                            type="button"
                            onClick={() => handleShiftAllLrc(btn.delta)}
                            className="inline-flex min-h-10 items-center justify-center rounded px-2 font-mono text-xs text-slate-200 hover:bg-rose-600/25 hover:text-white transition-colors"
                          >
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-slate-300 sm:flex sm:items-center">
                      <button
                        type="button"
                        onClick={() => loadPresetLrc('user')}
                        className="inline-flex min-h-10 sm:min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-2.5 text-xs transition-colors hover:border-slate-300 hover:text-white"
                      >
                        <Music aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span className="truncate">Sorry Tonight</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => loadPresetLrc('reference')}
                        className="inline-flex min-h-10 sm:min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-2.5 text-xs transition-colors hover:border-slate-300 hover:text-white"
                      >
                        <Music aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                        <span className="truncate">Malu-Malu</span>
                      </button>
                    </div>
                  </div>

                  <label htmlFor="lrc-lyrics-textarea" className="sr-only">
                    LRC Lyrics Input
                  </label>
                  <textarea
                    id="lrc-lyrics-textarea"
                    value={lrcText}
                    onChange={(e) => handleLrcChange(e.target.value)}
                    rows={8}
                    spellCheck={false}
                    placeholder="[00:00.00]Paste LRC lyrics here..."
                    className="w-full resize-y rounded-xl border border-slate-500 bg-[#0D1017] p-3.5 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                  />
                </div>

                {/* Instant Generated JavaScript Output Preview */}
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-300">
                      Auto-Transpiled JavaScript Output
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('cues')}
                      className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-rose-400 transition-colors hover:text-rose-300"
                    >
                      Edit per line
                      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="max-h-56 overflow-y-auto rounded-xl border border-[#202636] bg-[#0B0E14] p-2.5 font-mono text-xs leading-6">
                    {cues.map((cue, idx) => (
                      <button
                        key={cue.id}
                        type="button"
                        onClick={() => handleSeek(cue.startTime + 0.05)}
                        className={`flex min-h-11 w-full items-center gap-3 rounded px-2.5 py-1.5 text-left transition-colors ${
                          idx === activeCueIndex
                            ? 'bg-rose-500/15 text-white'
                            : 'text-slate-300 hover:bg-[#151A26]'
                        }`}
                      >
                        <span className="w-5 shrink-0 text-right text-[11px] tabular-nums text-slate-400">
                          {cue.index}
                        </span>
                        <span className="truncate">
                          {cue.displayStyle === 'comment'
                            ? `// ${cue.rawText}`
                            : cue.jsCode}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'cues' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-sm font-semibold text-white">
                  Cue Inspector
                </h2>
                <span className="font-mono text-xs tabular-nums text-slate-400 shrink-0">
                  {cues.length} lines
                </span>
              </div>

              <CueEditorList
                cues={cues}
                activeCueIndex={activeCueIndex}
                currentTime={currentTime}
                onUpdateCue={handleUpdateCue}
                onSeekToCue={handleSeek}
              />
            </div>
          )}

          {activeTab === 'style' && (
            <StyleEditorPanel
              effects={effects}
              preset={preset}
              cues={cues}
              duration={duration}
              onChangeEffects={handleChangeEffects}
              onChangePreset={handleChangePreset}
              onResetCamera={handleResetCamera}
              onSeek={handleSeek}
              onPlayFrom={handlePlayFrom}
            />
          )}
        </section>
      </main>

      <footer className="border-t border-[#1D2230] bg-[#0B0D12]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-4 text-xs text-slate-400 sm:px-6 lg:px-8">
          <span>CodeLyric Studio</span>
          <span className="font-mono tabular-nums">9:16 LRC to JavaScript Lyric Video Engine</span>
        </div>
      </footer>

      {/* Split Preview Popup Modal (Mobile Top/Bottom Split + Desktop Side-by-Side Split) */}
      <PreviewSplitModal
        open={previewModalOpen}
        initialSheet={previewModalSheet}
        onClose={() => setPreviewModalOpen(false)}
        onOpenExport={() => {
          pausePlayback();
          setPreviewModalOpen(false);
          setExportOpen(true);
        }}
        canvasSlot={
          previewModalOpen ? (
            <canvas
              ref={canvasRef}
              role="button"
              tabIndex={0}
              aria-label={isPlaying ? 'Pause video preview' : 'Play video preview'}
              onClick={togglePlay}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  e.stopPropagation();
                  togglePlay();
                }
              }}
              className="block h-full w-full cursor-pointer object-contain"
            />
          ) : null
        }
        effects={effects}
        preset={preset}
        cues={cues}
        activeCueIndex={activeCueIndex}
        analysis={analysis}
        currentTime={currentTime}
        duration={duration}
        isPlaying={isPlaying}
        isMuted={isMuted}
        lrcText={lrcText}
        conversionMode={conversionMode}
        editorFileName={editorFileName}
        onTogglePlay={togglePlay}
        onRestart={handleRestart}
        onSeek={handleSeek}
        onPlayFrom={handlePlayFrom}
        onToggleMute={() => setIsMuted((m) => !m)}
        onChangeEffects={handleChangeEffects}
        onChangePreset={handleChangePreset}
        onResetCamera={handleResetCamera}
        onUpdateCue={handleUpdateCue}
        onLrcChange={(text) => handleLrcChange(text)}
        onModeChange={handleModeChange}
        onFileNameChange={handleFileNameChange}
      />

      {/* Modals */}
      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        cues={cues}
        audioBuffer={audioBuffer}
        analysis={analysis}
        effects={effects}
        fileName={editorFileName}
        durationSec={duration}
        defaultPreset={preset}
      />

      <ReferenceModal
        open={referenceOpen}
        onClose={() => setReferenceOpen(false)}
        activeStyle={effects.videoStyle}
        onSelectStyle={(style) => {
          rendererRef.current?.resetCamera();
          handleChangeEffects({ videoStyle: style });
        }}
      />
    </div>
  );
}
