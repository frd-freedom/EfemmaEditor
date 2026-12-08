export type ThemePhaseId = 'rose' | 'amber' | 'cyan' | 'gold' | 'emerald';

export type CueDisplayStyle = 'comment' | 'code' | 'card';

export type ConversionMode = 'reference' | 'all-code';

export type PerformancePreset = 'ultra-light' | 'mobile-eco' | 'balanced-hd' | 'smooth-hd' | 'full-hd';

export type MotionSyncMode = 'beat-sync' | 'lyric-sync';

export type VideoStyleId =
  | 'neon-studio'
  | 'macro-3d'
  | 'vscode-waifu'
  | 'ts-emoji-blur'
  | 'cinema-3d-code'
  | 'hibiscus-rain'
  | 'sakura-js';

export type WaifuModelId = 'reze' | 'seed-san' | 'vroid-girl' | 'custom';

export type WaifuPoseId = 'sitting' | 'standing';

export type KeyframeEasing = 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out';

export interface CueKeyframe {
  id: string;
  time: number; // 0..1 normalized position over the cue duration
  blurIntensity: number; // 0..1 GPU-safe optical soft-focus blur
  glowScale: number; // 0.2..2.4 ambient & text glow scale multiplier
  zoomScale: number; // 0.85..1.35 per-cue zoom scale multiplier
  rgbSplit: number; // 0..2.0 extra chromatic split intensity
  textOpacity: number; // 0.2..1.0 lyric line opacity
  easing: KeyframeEasing;
}

export type SparkleStyleId =
  | 'none'
  | 'cross-stars'
  | 'diamond-glint'
  | 'neon-dust'
  | 'heart-spark'
  | 'prism-burst';

export type CircleStyleId =
  | 'none'
  | 'hand-oval'
  | 'double-neon'
  | 'box-frame'
  | 'glow-underline'
  | 'sparkle-halo';

export type PulseEffectId =
  | 'none'
  | 'heartbeat'
  | 'bass-punch'
  | 'shockwave'
  | 'neon-breathe'
  | 'seismic';

export type InOutEffectId =
  | 'typewriter'
  | 'slide-up'
  | 'zoom-pop'
  | 'glitch-cut'
  | 'shutter-blink'
  | 'wave-rise';

export type VideoTransitionId =
  | 'none'
  | 'fade'
  | 'zoom-fade'
  | 'flash-white'
  | 'cinema-bars'
  | 'glitch-in'
  | 'iris-circle';

export type BackgroundPresetId =
  | 'obsidian'
  | 'pure-black'
  | 'snow-black'
  | 'sakura-black'
  | 'rain-black'
  | 'embers-black'
  | 'sparkle-black'
  | 'meteor-black'
  | 'aurora'
  | 'synth-sunset'
  | 'midnight-blue'
  | 'emerald-cyber'
  | 'custom-gradient'
  | 'custom-image';

export type BgParticleId =
  | 'none'
  | 'snow'
  | 'sakura'
  | 'rain'
  | 'embers'
  | 'sparkle-bg'
  | 'meteor';

export type CardBoxStyleId =
  | 'classic-neon'
  | 'mac-window'
  | 'cyber-hud'
  | 'glass-polaroid'
  | 'music-player'
  | 'minimal-code';

export type TextShatterStyleId =
  | 'none'
  | 'glass-shards'
  | 'pixel-dissolve'
  | 'spark-explode'
  | 'glitch-shatter'
  | 'ember-ash';

export type TextShatterScope = 'words' | 'ending' | 'both';

export type GfxOverlayId =
  | 'editor-tab'
  | 'autocomplete'
  | 'terminal-bar'
  | 'red-squiggles'
  | 'audio-bars'
  | 'cyber-grid'
  | 'matrix-rain'
  | 'rec-hud'
  | 'bokeh-orbs'
  | 'light-beams';

export interface CustomStyleConfig {
  // Sparkle yang menempel langsung di teks lirik
  sparkleStyle: SparkleStyleId;
  sparkleColor: string; // 'auto' or hex color
  sparkleIntensity: number; // 0.3 - 2.0
  textSparkles: boolean; // localized glints clinging strictly to lyric letters

  // Lingkaran / highlight kata yang ditentukan
  circleStyle: CircleStyleId;
  circleColor: string; // 'auto' or hex color
  customCircleWords: string[]; // specific words chosen by user to highlight across lyrics

  // Efek pecah teks (shatter/burst pada kata tertentu atau akhiran baris)
  shatterStyle: TextShatterStyleId;
  shatterScope: TextShatterScope;
  shatterWords: string[];
  shatterIntensity: number; // 0.4 - 2.0

  // Style Card Box akhir lagu (Neon Climax Card)
  cardBoxStyle: CardBoxStyleId;
  cardBoxColor: string; // 'auto' or hex color

  // Effect denyut (beat pulse)
  pulseEffect: PulseEffectId;
  pulseStrength: number; // 0.4 - 2.0

  // Effect In / Out per baris lirik
  inOutEffect: InOutEffectId;

  // Transisi Masuk Awal Video (Intro) & Keluar Akhir Video (Outro)
  videoIntroEffect: VideoTransitionId;
  videoOutroEffect: VideoTransitionId;
  videoTransitionDur: number; // 0.5 - 2.5 seconds

  // Effect lainnya tambahan
  cameraDrift: boolean;
  cameraMonitorAngle: boolean;
  mirrorReflection: boolean;

  // 3D Desktop Companion (Style 3 Waifu)
  waifuModel: WaifuModelId;
  waifuPose: WaifuPoseId;
  waifuCustomUrl: string | null;

  // GFX overlays tambahan (stackable)
  gfxEditorTab: boolean;
  gfxAudioBars: boolean;
  gfxCyberGrid: boolean;
  gfxMatrixRain: boolean;
  gfxRecHud: boolean;
  gfxBokehOrbs: boolean;
  gfxLightBeams: boolean;

  // Custom latar belakang & partikel latar (salju, sakura, hujan, bara, sparkle latar, meteor)
  bgPreset: BackgroundPresetId;
  bgParticle: BgParticleId;
  bgColor1: string;
  bgColor2: string;
  bgAngle: number; // degrees 0-360
  bgImageUrl: string | null;
  bgDimmer: number; // 0.0 - 0.85 darkness scrim over background
}

export interface ThemePalette {
  id: ThemePhaseId;
  label: string;
  accent: string;
  accentSoft: string;
  glowRgb: [number, number, number];
  stringColor: string;
  methodColor: string;
  keywordColor: string;
  commentHighlight: string;
  cursorColor: string;
  borderColor: string;
}

export interface LyricCue {
  id: string;
  index: number;
  startTime: number;
  endTime: number;
  rawText: string;
  jsCode: string;
  displayStyle: CueDisplayStyle;
  theme: ThemePhaseId;
  circleWord: string;
  highlightWord: string;
  squiggleWord: string;
  autocomplete: [string, string] | null;
  autocompleteTrigger: string;
  terminalText: string;
  cardHeader: string;
  cardSubline: string;
  keyframes?: CueKeyframe[];
}

export interface EffectSettings {
  videoStyle: VideoStyleId;
  motionMode: MotionSyncMode;
  beatCameraKick: boolean;
  beatTiltSway: boolean;
  beatFlicker: boolean;
  cameraFollow: boolean;
  ambientGlow: boolean;
  starfield: boolean;
  softFocusOldLines: boolean;
  scanlinesVignette: boolean;
  beatRgbSplit: boolean;
  wordCircles: boolean;
  redSquiggles: boolean;
  autocompletePopup: boolean;
  terminalBar: boolean;
  beatSensitivity: number; // 0.5 - 2.0
  tiltIntensity: number; // 0.0 - 2.0
  cameraZoom: number; // 0.85 - 1.35
  typingSpeedFactor: number; // 0.65 - 1.0 (fraction of cue duration spent typing)
  customStyle: CustomStyleConfig;
}

export interface AudioAnalysis {
  duration: number;
  bpm: number;
  sampleRate: number;
  envelopeRate: number; // samples per second (e.g. 60)
  beatEnvelope: Float32Array; // 0..1 bass/onset beat energy
  rmsEnvelope: Float32Array; // 0..1 overall loudness
  waveformPeaks: Float32Array; // ~240 peaks for UI waveform
  beatTimes: number[]; // detected beat timestamps in seconds
  isDemo: boolean;
  fileName: string;
}

export type RenderEngineMode = 'server-ffmpeg' | 'browser-local';

export type FfmpegPostFxPreset = 'clean' | 'deep-glow-cinema' | 'silky-motion-blur';

export interface ExportConfig {
  format: 'mp4' | 'webm';
  width: number;
  height: number;
  fps: 30 | 60;
  bitrateMbps: number;
  engine?: RenderEngineMode;
  ffmpegPostFx?: FfmpegPostFxPreset;
}

export interface ExportProgress {
  phase: 'idle' | 'preparing' | 'rendering' | 'muxing' | 'done' | 'error' | 'cancelled';
  percent: number;
  currentFrame: number;
  totalFrames: number;
  message: string;
  outputUrl?: string;
  outputFilename?: string;
  outputSizeMb?: number;
}

export const THEME_PALETTES: Record<ThemePhaseId, ThemePalette> = {
  rose: {
    id: 'rose',
    label: 'Magenta Rose',
    accent: '#f43f8e',
    accentSoft: 'rgba(244, 63, 142, 0.22)',
    glowRgb: [236, 36, 118],
    stringColor: '#f472b6',
    methodColor: '#fda4af',
    keywordColor: '#c084fc',
    commentHighlight: '#f43f8e',
    cursorColor: '#ec4899',
    borderColor: '#e11d6c',
  },
  amber: {
    id: 'amber',
    label: 'Warm Amber',
    accent: '#f59e0b',
    accentSoft: 'rgba(245, 158, 11, 0.20)',
    glowRgb: [234, 128, 12],
    stringColor: '#fbbf24',
    methodColor: '#fdba74',
    keywordColor: '#fb923c',
    commentHighlight: '#f59e0b',
    cursorColor: '#f59e0b',
    borderColor: '#d97706',
  },
  cyan: {
    id: 'cyan',
    label: 'Electric Cyan',
    accent: '#38bdf8',
    accentSoft: 'rgba(56, 189, 248, 0.20)',
    glowRgb: [14, 165, 233],
    stringColor: '#7dd3fc',
    methodColor: '#38bdf8',
    keywordColor: '#818cf8',
    commentHighlight: '#38bdf8',
    cursorColor: '#38bdf8',
    borderColor: '#0ea5e9',
  },
  gold: {
    id: 'gold',
    label: 'Climax Gold',
    accent: '#facc15',
    accentSoft: 'rgba(250, 204, 21, 0.19)',
    glowRgb: [217, 152, 12],
    stringColor: '#fde047',
    methodColor: '#fcd34d',
    keywordColor: '#fbbf24',
    commentHighlight: '#facc15',
    cursorColor: '#facc15',
    borderColor: '#eab308',
  },
  emerald: {
    id: 'emerald',
    label: 'Mint Emerald',
    accent: '#34d399',
    accentSoft: 'rgba(52, 211, 153, 0.20)',
    glowRgb: [16, 185, 129],
    stringColor: '#6ee7b7',
    methodColor: '#34d399',
    keywordColor: '#2dd4bf',
    commentHighlight: '#34d399',
    cursorColor: '#10b981',
    borderColor: '#059669',
  },
};

export const DEFAULT_CUSTOM_STYLE: CustomStyleConfig = {
  sparkleStyle: 'cross-stars',
  sparkleColor: 'auto',
  sparkleIntensity: 1.0,
  textSparkles: true,
  circleStyle: 'hand-oval',
  circleColor: '#ffffff',
  customCircleWords: ['you', 'sorry', 'miss'],
  shatterStyle: 'none',
  shatterScope: 'words',
  shatterWords: ['you', 'sorry', 'miss'],
  shatterIntensity: 1.0,
  cardBoxStyle: 'classic-neon',
  cardBoxColor: 'auto',
  pulseEffect: 'bass-punch',
  pulseStrength: 1.0,
  inOutEffect: 'typewriter',
  videoIntroEffect: 'fade',
  videoOutroEffect: 'fade',
  videoTransitionDur: 1.2,
  cameraDrift: false,
  cameraMonitorAngle: false,
  mirrorReflection: false,
  waifuModel: 'reze',
  waifuPose: 'sitting',
  waifuCustomUrl: null,
  gfxEditorTab: true,
  gfxAudioBars: false,
  gfxCyberGrid: false,
  gfxMatrixRain: false,
  gfxRecHud: false,
  gfxBokehOrbs: false,
  gfxLightBeams: false,
  bgPreset: 'obsidian',
  bgParticle: 'sparkle-bg',
  bgColor1: '#1a0b2e',
  bgColor2: '#071726',
  bgAngle: 145,
  bgImageUrl: null,
  bgDimmer: 0.35,
};

export const DEFAULT_EFFECTS: EffectSettings = {
  videoStyle: 'sakura-js',
  motionMode: 'lyric-sync',
  beatCameraKick: true,
  beatTiltSway: true,
  beatFlicker: true,
  cameraFollow: true,
  ambientGlow: true,
  starfield: true,
  softFocusOldLines: true,
  scanlinesVignette: true,
  beatRgbSplit: true,
  wordCircles: true,
  redSquiggles: true,
  autocompletePopup: true,
  terminalBar: true,
  beatSensitivity: 1.2,
  tiltIntensity: 1.0,
  cameraZoom: 1.08,
  typingSpeedFactor: 0.84,
  customStyle: DEFAULT_CUSTOM_STYLE,
};

export const PERFORMANCE_PRESETS: Record<
  PerformancePreset,
  {
    label: string;
    detail: string;
    previewWidth: number;
    previewHeight: number;
    exportWidth: number;
    exportHeight: number;
    fps: 30 | 60;
    starCount: number;
    bitrateMbps: number;
  }
> = {
  'ultra-light': {
    label: 'Anti-Lag HP',
    detail: '360p preview / 540p export (Ringan)',
    previewWidth: 360,
    previewHeight: 640,
    exportWidth: 540,
    exportHeight: 960,
    fps: 30,
    starCount: 22,
    bitrateMbps: 2.8,
  },
  'mobile-eco': {
    label: 'Mobile Safe',
    detail: '540p / 30fps (Lowest RAM)',
    previewWidth: 432,
    previewHeight: 768,
    exportWidth: 540,
    exportHeight: 960,
    fps: 30,
    starCount: 34,
    bitrateMbps: 3.5,
  },
  'balanced-hd': {
    label: 'Balanced HD',
    detail: '720p / 30fps (Recommended)',
    previewWidth: 540,
    previewHeight: 960,
    exportWidth: 720,
    exportHeight: 1280,
    fps: 30,
    starCount: 54,
    bitrateMbps: 5.5,
  },
  'smooth-hd': {
    label: 'Smooth 60',
    detail: '720p / 60fps (Fluid Motion)',
    previewWidth: 540,
    previewHeight: 960,
    exportWidth: 720,
    exportHeight: 1280,
    fps: 60,
    starCount: 64,
    bitrateMbps: 7.5,
  },
  'full-hd': {
    label: 'Full HD 1080p',
    detail: '1080p / 60fps (Desktop Export)',
    previewWidth: 648,
    previewHeight: 1152,
    exportWidth: 1080,
    exportHeight: 1920,
    fps: 60,
    starCount: 72,
    bitrateMbps: 11,
  },
};
