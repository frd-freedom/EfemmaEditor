import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeftRight,
  Box,
  Cpu,
  Droplets,
  Eye,
  Gauge,
  Heart,
  HeartPulse,
  Image as ImageIcon,
  Layers,
  Loader2,
  Monitor,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Smile,
  Sparkles,
  SquareStack,
  Sun,
  Target,
  Trash2,
  Upload,
  Video,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  BackgroundPresetId,
  BgParticleId,
  CardBoxStyleId,
  CircleStyleId,
  CustomStyleConfig,
  DEFAULT_CUSTOM_STYLE,
  EffectSettings,
  InOutEffectId,
  LyricCue,
  PERFORMANCE_PRESETS,
  PerformancePreset,
  PulseEffectId,
  SparkleStyleId,
  TextShatterScope,
  TextShatterStyleId,
  VideoTransitionId,
  WaifuModelId,
} from '../types/studio';
import { preloadCustomBgImage } from '../engine/customFxLayer';
import { preloadWaifu3DModel, WAIFU_MODELS } from '../engine/webglMonitorEngine';
import { GifEffectCard } from './GifEffectCard';

export type StyleToolId =
  | 'sparkle-circle'
  | 'background'
  | 'inout'
  | 'pulse'
  | 'shatter'
  | 'camera'
  | 'gfx'
  | 'card'
  | 'performance';

interface StyleEditorPanelProps {
  effects: EffectSettings;
  preset: PerformancePreset;
  cues: LyricCue[];
  duration?: number;
  onChangeEffects: (patch: Partial<EffectSettings>) => void;
  onChangePreset: (preset: PerformancePreset) => void;
  onResetCamera?: () => void;
  onSeek?: (timeSec: number) => void;
  onPlayFrom?: (timeSec: number) => void;
  controlledTool?: StyleToolId;
  onSelectTool?: (tool: StyleToolId) => void;
  hideTopDock?: boolean;
  compactGrid?: boolean;
}

const SPARKLE_CARDS: { id: SparkleStyleId; label: string; subtitle: string }[] = [
  { id: 'cross-stars', label: 'Bintang 4-Titik', subtitle: 'Nempel langsung di huruf' },
  { id: 'diamond-glint', label: 'Kilau Berlian', subtitle: 'Diamond di tepi teks' },
  { id: 'neon-dust', label: 'Debu Neon', subtitle: 'Titik cahaya tipis di teks' },
  { id: 'heart-spark', label: 'Sparkle Hati', subtitle: 'Kilau hati di huruf' },
  { id: 'prism-burst', label: 'Kilau Prisma', subtitle: 'Warna-warni di huruf' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Teks tanpa sparkle' },
];

const CIRCLE_CARDS: { id: CircleStyleId; label: string; subtitle: string }[] = [
  { id: 'hand-oval', label: 'Spidol Oval', subtitle: 'Coretan oval organik' },
  { id: 'double-neon', label: 'Neon Ganda', subtitle: 'Dua cincin cahaya neon' },
  { id: 'box-frame', label: 'Bingkai HUD', subtitle: 'Sudut kotak animasi' },
  { id: 'glow-underline', label: 'Garis Kilau', subtitle: 'Garis kuas + bintang' },
  { id: 'sparkle-halo', label: 'Halo Orbit', subtitle: 'Lingkaran bintang orbit' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Matikan lingkaran kata' },
];

const SHATTER_CARDS: { id: TextShatterStyleId; label: string; subtitle: string }[] = [
  { id: 'glass-shards', label: 'Pecahan Kaca', subtitle: 'Serpihan tajam melesat' },
  { id: 'pixel-dissolve', label: 'Pecah Piksel', subtitle: 'Blok piksel terurai' },
  { id: 'spark-explode', label: 'Ledakan Neon', subtitle: 'Percikan menyembur keluar' },
  { id: 'glitch-shatter', label: 'Pecah Glitch', subtitle: 'Irisan RGB terbelah' },
  { id: 'ember-ash', label: 'Abu Bara Api', subtitle: 'Terurai jadi bara naik' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Teks utuh tanpa pecah' },
];

const CARD_BOX_CARDS: { id: CardBoxStyleId; label: string; subtitle: string }[] = [
  { id: 'classic-neon', label: 'Neon Kutipan', subtitle: 'Kotak neon klasik' },
  { id: 'mac-window', label: 'Window IDE', subtitle: 'Jendela editor macOS' },
  { id: 'cyber-hud', label: 'Cyber HUD', subtitle: 'Bingkai futuristik' },
  { id: 'glass-polaroid', label: 'Kartu Kaca', subtitle: 'Panel kaca modern' },
  { id: 'music-player', label: 'Pemutar Lagu', subtitle: 'Kartu pemutar musik' },
  { id: 'minimal-code', label: 'Tanpa Box', subtitle: 'Baris kode biasa' },
];

const PULSE_CARDS: { id: PulseEffectId; label: string; subtitle: string }[] = [
  { id: 'bass-punch', label: 'Hentakan Bass', subtitle: 'Zoom punch ikut bass' },
  { id: 'heartbeat', label: 'Denyut Jantung', subtitle: 'Zoom ganda lub-dub' },
  { id: 'shockwave', label: 'Cincin Beat', subtitle: 'Ring meluas per ketukan' },
  { id: 'neon-breathe', label: 'Napas Neon', subtitle: 'Zoom & glow lembut' },
  { id: 'seismic', label: 'Getar Kuat', subtitle: 'Getar bass + ring' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Kamera stabil' },
];

const INOUT_CARDS: { id: InOutEffectId; label: string; subtitle: string }[] = [
  { id: 'typewriter', label: 'Ketik Kode', subtitle: 'Ketikan kursor IDE' },
  { id: 'slide-up', label: 'Geser Naik', subtitle: 'Masuk naik, keluar pudar' },
  { id: 'zoom-pop', label: 'Zoom Pop', subtitle: 'Muncul membal cepat' },
  { id: 'glitch-cut', label: 'Glitch Potong', subtitle: 'Transisi glitch RGB' },
  { id: 'shutter-blink', label: 'Kedip Shutter', subtitle: 'Kedip gelap sinema' },
  { id: 'wave-rise', label: 'Gelombang', subtitle: 'Huruf bergelombang' },
];

const VIDEO_INTRO_CARDS: { id: VideoTransitionId; label: string; subtitle: string }[] = [
  { id: 'fade', label: 'Fade In', subtitle: 'Muncul dari gelap' },
  { id: 'zoom-fade', label: 'Zoom Fade In', subtitle: 'Zoom masuk halus' },
  { id: 'flash-white', label: 'Kilat Putih', subtitle: 'Flash putih ke lirik' },
  { id: 'cinema-bars', label: 'Tirai Sinema', subtitle: 'Buka vertikal sinema' },
  { id: 'glitch-in', label: 'Glitch Masuk', subtitle: 'Potongan RGB pembuka' },
  { id: 'iris-circle', label: 'Iris Bulat', subtitle: 'Lingkaran meluas penuh' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Langsung mulai' },
];

const VIDEO_OUTRO_CARDS: { id: VideoTransitionId; label: string; subtitle: string }[] = [
  { id: 'fade', label: 'Fade Out', subtitle: 'Pudar gelap di akhir' },
  { id: 'zoom-fade', label: 'Zoom Fade Out', subtitle: 'Mundur menuju gelap' },
  { id: 'flash-white', label: 'Kilat Putih', subtitle: 'Cahaya putih penutup' },
  { id: 'cinema-bars', label: 'Tutup Sinema', subtitle: 'Tirai menutup tengah' },
  { id: 'glitch-in', label: 'Glitch Keluar', subtitle: 'Potongan RGB penutup' },
  { id: 'iris-circle', label: 'Iris Tutup', subtitle: 'Lingkaran mengecil' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Berhenti langsung' },
];

const BG_CARDS: {
  id: BackgroundPresetId;
  label: string;
  subtitle: string;
  linkedParticle?: BgParticleId;
}[] = [
  { id: 'sparkle-black', label: 'Sparkle + Hitam', subtitle: 'Bintang besar ikut beat', linkedParticle: 'sparkle-bg' },
  { id: 'snow-black', label: 'Salju + Hitam', subtitle: 'Salju besar di latar hitam', linkedParticle: 'snow' },
  { id: 'sakura-black', label: 'Sakura + Hitam', subtitle: 'Kelopak pink jatuh penuh', linkedParticle: 'sakura' },
  { id: 'rain-black', label: 'Hujan + Hitam', subtitle: 'Hujan neon ikut ketukan', linkedParticle: 'rain' },
  { id: 'embers-black', label: 'Bara + Hitam', subtitle: 'Bara api naik terang', linkedParticle: 'embers' },
  { id: 'meteor-black', label: 'Meteor + Hitam', subtitle: 'Bintang jatuh terang', linkedParticle: 'meteor' },
  { id: 'obsidian', label: 'Obsidian Neon', subtitle: 'Gelap + cahaya tema', linkedParticle: 'sparkle-bg' },
  { id: 'pure-black', label: 'Hitam Pekat', subtitle: 'Pure OLED black', linkedParticle: 'none' },
  { id: 'aurora', label: 'Aurora Neon', subtitle: 'Cahaya aurora lembut' },
  { id: 'synth-sunset', label: 'Synthwave', subtitle: 'Langit magenta-oranye' },
  { id: 'midnight-blue', label: 'Biru Malam', subtitle: 'Safir & cyan tenang' },
  { id: 'emerald-cyber', label: 'Matrix Hijau', subtitle: 'Emerald futuristik' },
  { id: 'custom-gradient', label: 'Gradien', subtitle: 'Pilih 2 warna sendiri' },
  { id: 'custom-image', label: 'Foto Sendiri', subtitle: 'Upload dari HP / PC' },
];

const BG_PARTICLE_CARDS: { id: BgParticleId; label: string; subtitle: string }[] = [
  { id: 'sparkle-bg', label: 'Sparkle Besar', subtitle: 'Bintang besar denyut beat' },
  { id: 'snow', label: 'Salju Turun', subtitle: 'Salju besar berkilau' },
  { id: 'sakura', label: 'Kelopak Sakura', subtitle: 'Kelopak melayang miring' },
  { id: 'rain', label: 'Hujan Neon', subtitle: 'Garis hujan terang' },
  { id: 'embers', label: 'Bara Api', subtitle: 'Percikan api naik' },
  { id: 'meteor', label: 'Bintang Jatuh', subtitle: 'Meteor terang melintas' },
  { id: 'none', label: 'Nonaktif', subtitle: 'Latar bersih' },
];

const SWATCH_COLORS = [
  { id: 'auto', label: 'Auto', hex: '#f43f8e' },
  { id: '#ffffff', label: 'Putih', hex: '#ffffff' },
  { id: '#f43f8e', label: 'Rose', hex: '#f43f8e' },
  { id: '#facc15', label: 'Gold', hex: '#facc15' },
  { id: '#38bdf8', label: 'Cyan', hex: '#38bdf8' },
  { id: '#34d399', label: 'Mint', hex: '#34d399' },
  { id: '#c084fc', label: 'Ungu', hex: '#c084fc' },
];

const PRESET_LIST: {
  key: PerformancePreset;
  resLabel: string;
  tierLabel: string;
  icon: 'phone' | 'hd' | 'smooth' | 'desktop';
}[] = [
  { key: 'ultra-light', resLabel: '360p', tierLabel: 'Super Ringan', icon: 'phone' },
  { key: 'mobile-eco', resLabel: '540p', tierLabel: 'Hemat RAM', icon: 'phone' },
  { key: 'balanced-hd', resLabel: '720p', tierLabel: 'Rekomendasi', icon: 'hd' },
  { key: 'smooth-hd', resLabel: '720p', tierLabel: 'Gerak Halus', icon: 'smooth' },
  { key: 'full-hd', resLabel: '1080p', tierLabel: 'Full HD', icon: 'desktop' },
];

const STOPWORDS = new Set([
  'the',
  'and',
  'but',
  'for',
  'with',
  'that',
  'this',
  'from',
  'are',
  'was',
  'were',
  'have',
  'has',
  'had',
  'yang',
  'dan',
  'ini',
  'itu',
  'dari',
  'untuk',
]);

export const StyleEditorPanel: React.FC<StyleEditorPanelProps> = React.memo(({
  effects,
  preset,
  cues,
  duration = 36.5,
  onChangeEffects,
  onChangePreset,
  onResetCamera,
  onSeek,
  onPlayFrom,
  controlledTool,
  onSelectTool,
  hideTopDock = false,
  compactGrid = false,
}) => {
  const [internalTool, setInternalTool] = useState<StyleToolId>('background');
  const activeTool = controlledTool ?? internalTool;
  const setActiveTool = (next: StyleToolId) => {
    setInternalTool(next);
    onSelectTool?.(next);
  };
  const [wordInput, setWordInput] = useState('');
  const [shatterWordInput, setShatterWordInput] = useState('');
  const [gifPreviewsPaused, setGifPreviewsPaused] = useState(false);
  const [bgUploadStatus, setBgUploadStatus] = useState<{
    loading: boolean;
    error: string | null;
  }>({ loading: false, error: null });
  const [waifuUploadStatus, setWaifuUploadStatus] = useState<{
    loading: boolean;
    error: string | null;
  }>({ loading: false, error: null });
  const bgFileInputRef = useRef<HTMLInputElement | null>(null);
  const waifuFileInputRef = useRef<HTMLInputElement | null>(null);

  const isNeonOnly = effects.videoStyle === 'neon-studio';
  const is3D = effects.videoStyle === 'macro-3d';
  const isWaifu = effects.videoStyle === 'vscode-waifu';
  const isTsEmoji = effects.videoStyle === 'ts-emoji-blur';
  const isCinema3d = effects.videoStyle === 'cinema-3d-code';
  const isHibiscus = effects.videoStyle === 'hibiscus-rain';
  const isSakuraJs = effects.videoStyle === 'sakura-js';
  const showCardTool = isNeonOnly;
  const cs = effects.customStyle || DEFAULT_CUSTOM_STYLE;
  const cardGridClass = compactGrid
    ? 'grid grid-cols-2 gap-2 sm:grid-cols-4'
    : 'grid grid-cols-2 gap-2.5 sm:grid-cols-3';

  const SectionHeading: React.FC<{ className?: string; children: React.ReactNode }> = ({
    className,
    children,
  }) => (hideTopDock ? <h3 className={className}>{children}</h3> : <h2 className={className}>{children}</h2>);

  // Automatically leave Style 1-only tabs (e.g. Card Akhir) when user switches to Style 2 3D
  useEffect(() => {
    if (!showCardTool && activeTool === 'card') {
      setActiveTool('background');
    }
  }, [showCardTool, activeTool]);

  const updateCustom = (
    patch: Partial<CustomStyleConfig>,
    topPatch?: Partial<EffectSettings>
  ) => {
    onChangeEffects({
      ...(topPatch || {}),
      customStyle: {
        ...cs,
        ...patch,
      },
    });
  };

  // Extract clickable lyric words directly from current LRC cues
  const lyricWords = useMemo(() => {
    const counts = new Map<string, number>();
    for (const cue of cues) {
      const tokens = `${cue.rawText} ${cue.jsCode}`
        .toLowerCase()
        .replace(/[^a-z0-9'\s]/g, ' ')
        .split(/\s+/)
        .map((w) => w.replace(/^'+|'+$/g, ''));
      for (const t of tokens) {
        if (t.length >= 2 && !STOPWORDS.has(t)) {
          counts.set(t, (counts.get(t) || 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 22)
      .map(([w]) => w);
  }, [cues]);

  const toggleCircleWord = (word: string) => {
    const clean = word.trim().toLowerCase();
    if (!clean) return;
    const exists = cs.customCircleWords.includes(clean);
    const nextWords = exists
      ? cs.customCircleWords.filter((w) => w !== clean)
      : [...cs.customCircleWords, clean];
    updateCustom(
      {
        customCircleWords: nextWords,
        circleStyle: cs.circleStyle === 'none' ? 'hand-oval' : cs.circleStyle,
      },
      { wordCircles: true }
    );
  };

  const handleAddCustomWords = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = wordInput
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    if (parts.length === 0) return;
    const merged = Array.from(new Set([...cs.customCircleWords, ...parts]));
    updateCustom(
      {
        customCircleWords: merged,
        circleStyle: cs.circleStyle === 'none' ? 'hand-oval' : cs.circleStyle,
      },
      { wordCircles: true }
    );
    setWordInput('');
  };

  const toggleShatterWord = (word: string) => {
    const clean = word.trim().toLowerCase();
    if (!clean) return;
    const exists = cs.shatterWords.includes(clean);
    const nextWords = exists
      ? cs.shatterWords.filter((w) => w !== clean)
      : [...cs.shatterWords, clean];
    updateCustom({
      shatterWords: nextWords,
      shatterStyle: cs.shatterStyle === 'none' ? 'glass-shards' : cs.shatterStyle,
    });
  };

  const handleAddShatterWords = (e: React.FormEvent) => {
    e.preventDefault();
    const parts = shatterWordInput
      .split(/[,\s]+/)
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    if (parts.length === 0) return;
    const merged = Array.from(new Set([...cs.shatterWords, ...parts]));
    updateCustom({
      shatterWords: merged,
      shatterStyle: cs.shatterStyle === 'none' ? 'glass-shards' : cs.shatterStyle,
    });
    setShatterWordInput('');
  };

  const handlePreviewEndingCard = () => {
    if (effects.videoStyle !== 'neon-studio') {
      onResetCamera?.();
      onChangeEffects({ videoStyle: 'neon-studio' });
    }
    const cardCue =
      [...cues].reverse().find((c) => c.displayStyle === 'card') ||
      cues[cues.length - 1];
    if (cardCue && onSeek) {
      const targetTime =
        cardCue.startTime +
        Math.min(1.6, Math.max(0.4, (cardCue.endTime - cardCue.startTime) * 0.45));
      onSeek(targetTime);
    }
  };

  const handleBgImageUpload = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setBgUploadStatus({
        loading: false,
        error: 'Format file tidak didukung. Pilih gambar PNG, JPG, atau WebP.',
      });
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setBgUploadStatus({
        loading: false,
        error: 'Ukuran gambar terlalu besar (maksimal 15 MB).',
      });
      return;
    }
    setBgUploadStatus({ loading: true, error: null });
    const reader = new FileReader();
    reader.onerror = () => {
      setBgUploadStatus({
        loading: false,
        error: 'Gagal membaca file gambar. Coba pilih ulang.',
      });
    };
    reader.onload = async () => {
      try {
        const dataUrl = typeof reader.result === 'string' ? reader.result : null;
        if (!dataUrl) throw new Error('Data gambar kosong');
        await preloadCustomBgImage(dataUrl);
        updateCustom({
          bgPreset: 'custom-image',
          bgImageUrl: dataUrl,
        });
        setBgUploadStatus({ loading: false, error: null });
      } catch {
        setBgUploadStatus({
          loading: false,
          error: 'Gambar tidak dapat dimuat. Pastikan file gambar valid.',
        });
      }
    };
    reader.readAsDataURL(file);
  };

  const handleWaifuModelUpload = async (file: File) => {
    const ext = file.name.toLowerCase();
    if (!ext.endsWith('.glb') && !ext.endsWith('.vrm') && !ext.endsWith('.gltf')) {
      setWaifuUploadStatus({
        loading: false,
        error: 'Format model tidak didukung. Gunakan file .GLB, .VRM, atau .GLTF.',
      });
      return;
    }
    setWaifuUploadStatus({ loading: true, error: null });
    try {
      const objUrl = URL.createObjectURL(file);
      await preloadWaifu3DModel('custom', objUrl);
      updateCustom({
        waifuModel: 'custom',
        waifuCustomUrl: objUrl,
      });
      setWaifuUploadStatus({ loading: false, error: null });
    } catch {
      setWaifuUploadStatus({
        loading: false,
        error: 'Model 3D gagal dimuat. Pastikan file .GLB / .VRM tidak rusak.',
      });
    }
  };

  // Count active visual effects for clean icon counter
  const activeCount = useMemo(() => {
    let n = 0;
    if (cs.textSparkles && cs.sparkleStyle !== 'none') n++;
    if (effects.wordCircles && cs.circleStyle !== 'none') n++;
    if (cs.shatterStyle !== 'none') n++;
    if (cs.bgParticle !== 'none') n++;
    if (effects.beatCameraKick && cs.pulseEffect !== 'none') n++;
    if (cs.inOutEffect !== 'typewriter') n++;
    if (cs.videoIntroEffect !== 'none') n++;
    if (cs.videoOutroEffect !== 'none') n++;
    if (effects.beatTiltSway) n++;
    if (effects.beatRgbSplit) n++;
    if (effects.beatFlicker) n++;
    if (isNeonOnly && effects.scanlinesVignette) n++;
    if (effects.softFocusOldLines) n++;
    if (isNeonOnly && cs.mirrorReflection) n++;
    if (cs.cameraDrift) n++;
    if (cs.cameraMonitorAngle) n++;
    if (cs.gfxEditorTab) n++;
    if (effects.autocompletePopup) n++;
    if (effects.terminalBar) n++;
    if (effects.redSquiggles) n++;
    if (cs.gfxAudioBars) n++;
    if (isNeonOnly && cs.gfxCyberGrid) n++;
    if (cs.gfxMatrixRain) n++;
    if (cs.gfxRecHud) n++;
    if (cs.gfxBokehOrbs) n++;
    if (cs.gfxLightBeams) n++;
    return n;
  }, [effects, cs, isNeonOnly]);

  const toolDock = useMemo(() => {
    const base: { id: StyleToolId; label: string; icon: React.ReactNode }[] = [
      { id: 'background', label: 'Latar', icon: <ImageIcon aria-hidden="true" className="h-4 w-4" /> },
      { id: 'sparkle-circle', label: 'Sparkle', icon: <Sparkles aria-hidden="true" className="h-4 w-4" /> },
      { id: 'inout', label: 'In / Out', icon: <ArrowLeftRight aria-hidden="true" className="h-4 w-4" /> },
      { id: 'pulse', label: 'Denyut', icon: <HeartPulse aria-hidden="true" className="h-4 w-4" /> },
      { id: 'shatter', label: 'Pecah', icon: <Zap aria-hidden="true" className="h-4 w-4" /> },
      { id: 'camera', label: 'Kamera', icon: <Video aria-hidden="true" className="h-4 w-4" /> },
      { id: 'gfx', label: 'GFX', icon: <Layers aria-hidden="true" className="h-4 w-4" /> },
    ];
    if (showCardTool) {
      base.push({
        id: 'card',
        label: 'Card Akhir',
        icon: <SquareStack aria-hidden="true" className="h-4 w-4" />,
      });
    }
    base.push({
      id: 'performance',
      label: 'Performa',
      icon: <Gauge aria-hidden="true" className="h-4 w-4" />,
    });
    return base;
  }, [showCardTool]);

  const shatterScopes: { id: TextShatterScope; label: string }[] = [
    { id: 'words', label: 'Kata Tertentu' },
    { id: 'ending', label: 'Akhiran Baris' },
    { id: 'both', label: 'Keduanya' },
  ];

  const gifPauseButton = (
    <button
      type="button"
      aria-pressed={gifPreviewsPaused}
      onClick={() => setGifPreviewsPaused((v) => !v)}
      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-slate-500 bg-[#0D1017] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-300 hover:text-white whitespace-nowrap shrink-0"
    >
      {gifPreviewsPaused ? (
        <Play aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
      ) : (
        <Pause aria-hidden="true" className="h-3.5 w-3.5 text-slate-300" />
      )}
      {gifPreviewsPaused ? 'Putar GIF' : 'Jeda GIF'}
    </button>
  );

  return (
    <div className={compactGrid ? 'space-y-3' : 'space-y-4'}>
      {hideTopDock && (
        <div className="flex items-center justify-end">
          {gifPauseButton}
        </div>
      )}

      {!hideTopDock && (
      <section className="overflow-hidden rounded-xl border border-[#222736] bg-[#11141C]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2332] px-4 py-3">
          <div
            role="group"
            aria-label="Pilih style video"
            className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-500 bg-[#0B0E14] p-1"
          >
            <button
              type="button"
              aria-pressed={isNeonOnly}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'neon-studio' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isNeonOnly
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
              Style 1 Neon
            </button>
            <button
              type="button"
              aria-pressed={is3D}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'macro-3d' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                is3D
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Box aria-hidden="true" className="h-3.5 w-3.5" />
              Style 2 3D
            </button>
            <button
              type="button"
              aria-pressed={isWaifu}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'vscode-waifu' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isWaifu
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor aria-hidden="true" className="h-3.5 w-3.5" />
              Style 3 Waifu
            </button>
            <button
              type="button"
              aria-pressed={isTsEmoji}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'ts-emoji-blur' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isTsEmoji
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Smile aria-hidden="true" className="h-3.5 w-3.5" />
              Style 4 TS Emoji
            </button>
            <button
              type="button"
              aria-pressed={isCinema3d}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'cinema-3d-code' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isCinema3d
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Video aria-hidden="true" className="h-3.5 w-3.5" />
              Style 5 3D Cinema
            </button>
            <button
              type="button"
              aria-pressed={isHibiscus}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'hibiscus-rain' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isHibiscus
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Droplets aria-hidden="true" className="h-3.5 w-3.5" />
              Style 6 Hibiscus
            </button>
            <button
              type="button"
              aria-pressed={isSakuraJs}
              onClick={() => {
                onResetCamera?.();
                onChangeEffects({ videoStyle: 'sakura-js' });
              }}
              className={`inline-flex min-h-11 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                isSakuraJs
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Heart aria-hidden="true" className="h-3.5 w-3.5" />
              Style 7 Sakura JS
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-slate-400">
              <Wand2 aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
              {activeCount} aktif
            </span>
            {gifPauseButton}
            <button
              type="button"
              onClick={() =>
                onChangeEffects({
                  customStyle: DEFAULT_CUSTOM_STYLE,
                  starfield: true,
                  wordCircles: true,
                  beatCameraKick: true,
                  beatTiltSway: true,
                  beatFlicker: true,
                  beatRgbSplit: true,
                  redSquiggles: true,
                  autocompletePopup: true,
                  terminalBar: true,
                  scanlinesVignette: true,
                  softFocusOldLines: true,
                  cameraFollow: true,
                  ambientGlow: true,
                  beatSensitivity: 1.2,
                  tiltIntensity: 1.0,
                  cameraZoom: 1.08,
                  typingSpeedFactor: 0.84,
                })
              }
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-slate-500 bg-[#0D1017] px-3 text-slate-200 transition-colors hover:border-slate-300 hover:text-white whitespace-nowrap shrink-0"
            >
              <RotateCcw aria-hidden="true" className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        <div className="flex items-stretch gap-1 overflow-x-auto bg-[#0D1017] px-2 py-2">
          {toolDock.map((tool) => {
            const active = activeTool === tool.id;
            return (
              <button
                key={tool.id}
                type="button"
                aria-pressed={active}
                onClick={() => setActiveTool(tool.id)}
                className={`relative flex min-h-12 min-w-[72px] flex-1 flex-col items-center justify-center gap-1 rounded-lg px-2.5 py-2 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'bg-[#191F2E] text-white'
                    : 'text-slate-300 hover:bg-[#141824] hover:text-white'
                }`}
              >
                <span className={active ? 'text-rose-400' : 'text-slate-300'}>
                  {tool.icon}
                </span>
                <span>{tool.label}</span>
                {active && (
                  <span className="absolute bottom-0.5 left-3 right-3 h-0.5 rounded-full bg-rose-500" />
                )}
              </button>
            );
          })}
        </div>
      </section>
      )}

      {isWaifu && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Monitor aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-xs font-semibold text-white">
                Model 3D Desktop Companion
              </SectionHeading>
            </div>

            <div
              role="group"
              aria-label="Pose karakter 3D"
              className="flex items-center gap-1 rounded-lg border border-slate-500 bg-[#0B0E14] p-1"
            >
              <button
                type="button"
                aria-pressed={cs.waifuPose === 'sitting'}
                onClick={() => updateCustom({ waifuPose: 'sitting' })}
                className={`min-h-11 rounded-md px-3 py-2 text-[11px] font-medium transition-colors ${
                  cs.waifuPose === 'sitting'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Duduk Bezel
              </button>
              <button
                type="button"
                aria-pressed={cs.waifuPose === 'standing'}
                onClick={() => updateCustom({ waifuPose: 'standing' })}
                className={`min-h-11 rounded-md px-3 py-2 text-[11px] font-medium transition-colors ${
                  cs.waifuPose === 'standing'
                    ? 'bg-rose-600 text-white'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                Berdiri
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {WAIFU_MODELS.map((m) => {
              const active = cs.waifuModel === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    preloadWaifu3DModel(m.id as WaifuModelId, null);
                    updateCustom({ waifuModel: m.id as WaifuModelId });
                  }}
                  className={`flex min-h-11 flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                    active
                      ? 'border-rose-500 bg-rose-500/15 text-white'
                      : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                  }`}
                >
                  <span className="text-xs font-semibold">{m.name}</span>
                  <span className="text-[10px] text-slate-400">{m.subtitle}</span>
                </button>
              );
            })}

            <button
              type="button"
              disabled={waifuUploadStatus.loading}
              onClick={() => waifuFileInputRef.current?.click()}
              className={`flex min-h-11 flex-col items-start justify-center rounded-lg border px-2.5 py-2 text-left transition-colors disabled:opacity-50 ${
                cs.waifuModel === 'custom' && cs.waifuCustomUrl
                  ? 'border-rose-500 bg-rose-500/15 text-white'
                  : 'border-dashed border-slate-500 bg-[#0D1017] text-slate-200 hover:border-rose-400'
              }`}
            >
              <span className="inline-flex items-center gap-1 text-xs font-semibold">
                {waifuUploadStatus.loading ? (
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-rose-400" />
                ) : (
                  <Upload aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                )}
                {waifuUploadStatus.loading ? 'Memuat...' : 'Upload 3D'}
              </span>
              <span className="text-[10px] text-slate-400">.GLB / .VRM</span>
            </button>
            <input
              ref={waifuFileInputRef}
              type="file"
              accept=".glb,.vrm,.gltf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleWaifuModelUpload(f);
                e.target.value = '';
              }}
            />
          </div>

          {waifuUploadStatus.error && (
            <p role="alert" className="text-xs text-rose-400">
              {waifuUploadStatus.error}
            </p>
          )}
        </section>
      )}

      {/* TOOL 1: LATAR BELAKANG & PARTIKEL BEAT */}
      {activeTool === 'background' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon aria-hidden="true" className="h-4 w-4 text-rose-400" />
                <SectionHeading className="text-sm font-semibold text-white">
                  Latar Belakang
                </SectionHeading>
              </div>
              <button
                type="button"
                disabled={bgUploadStatus.loading}
                onClick={() => bgFileInputRef.current?.click()}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-3 text-xs font-medium text-slate-200 transition-colors hover:border-rose-400 hover:text-white disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {bgUploadStatus.loading ? (
                  <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-rose-400" />
                ) : (
                  <Plus aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                )}
                {bgUploadStatus.loading ? 'Memuat...' : 'Foto Sendiri'}
              </button>
              <input
                ref={bgFileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleBgImageUpload(f);
                  e.target.value = '';
                }}
              />
            </div>

            {bgUploadStatus.error && (
              <p role="alert" className="text-xs text-rose-400">
                {bgUploadStatus.error}
              </p>
            )}

            <div className={cardGridClass}>
              {BG_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`bg:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={cs.bgPreset === card.id}
                  paused={gifPreviewsPaused}
                  onClick={() => {
                    if (card.id === 'custom-image' && !cs.bgImageUrl) {
                      bgFileInputRef.current?.click();
                    } else if (card.linkedParticle !== undefined) {
                      updateCustom(
                        {
                          bgPreset: card.id,
                          bgParticle: card.linkedParticle,
                        },
                        { starfield: card.linkedParticle !== 'none' }
                      );
                    } else {
                      updateCustom({ bgPreset: card.id });
                    }
                  }}
                />
              ))}
            </div>

            {cs.bgPreset === 'custom-gradient' && (
              <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#1E2332] bg-[#0D1017] p-3.5 sm:grid-cols-3">
                <label className="flex min-h-11 items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Warna 1</span>
                  <input
                    type="color"
                    value={cs.bgColor1}
                    onChange={(e) => updateCustom({ bgColor1: e.target.value })}
                    className="h-11 w-14 cursor-pointer rounded border border-slate-500 bg-transparent p-0.5"
                  />
                </label>
                <label className="flex min-h-11 items-center justify-between gap-2 text-xs text-slate-300">
                  <span>Warna 2</span>
                  <input
                    type="color"
                    value={cs.bgColor2}
                    onChange={(e) => updateCustom({ bgColor2: e.target.value })}
                    className="h-11 w-14 cursor-pointer rounded border border-slate-500 bg-transparent p-0.5"
                  />
                </label>
                <div>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label htmlFor="bg-angle-range" className="text-slate-300">
                      Sudut
                    </label>
                    <span className="font-mono tabular-nums text-slate-400">
                      {cs.bgAngle}°
                    </span>
                  </div>
                  <input
                    id="bg-angle-range"
                    type="range"
                    min={0}
                    max={360}
                    step={5}
                    value={cs.bgAngle}
                    onChange={(e) =>
                      updateCustom({ bgAngle: parseInt(e.target.value, 10) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>
              </div>
            )}

            {cs.bgImageUrl && (
              <div className="flex items-center gap-3 rounded-xl border border-[#1E2332] bg-[#0D1017] p-3">
                <img
                  src={cs.bgImageUrl}
                  alt="Latar belakang custom"
                  width={40}
                  height={56}
                  referrerPolicy="no-referrer"
                  className="h-14 w-10 rounded-md border border-slate-500 object-cover"
                />
                <div className="flex-1">
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <label htmlFor="bg-dimmer-range" className="text-slate-300">
                      Gelapkan Foto
                    </label>
                    <span className="font-mono tabular-nums text-slate-400">
                      {Math.round(cs.bgDimmer * 100)}%
                    </span>
                  </div>
                  <input
                    id="bg-dimmer-range"
                    type="range"
                    min={0}
                    max={0.85}
                    step={0.05}
                    value={cs.bgDimmer}
                    onChange={(e) =>
                      updateCustom({ bgDimmer: parseFloat(e.target.value) })
                    }
                    className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    updateCustom({ bgImageUrl: null, bgPreset: 'obsidian' })
                  }
                  aria-label="Hapus foto latar belakang"
                  title="Hapus foto"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-slate-500 bg-[#11141C] text-slate-200 hover:border-rose-400 hover:text-rose-400"
                >
                  <Trash2 aria-hidden="true" className="h-4 w-4" />
                </button>
              </div>
            )}
          </section>

          {/* Partikel Latar Belakang */}
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-3.5">
            <div className="flex items-center gap-2">
              <Sparkles aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-sm font-semibold text-white">
                Partikel Latar (Ikut Beat)
              </SectionHeading>
            </div>
            <div className={cardGridClass}>
              {BG_PARTICLE_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`bgparticle:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={
                    card.id === 'none'
                      ? !effects.starfield || cs.bgParticle === 'none'
                      : effects.starfield && cs.bgParticle === card.id
                  }
                  paused={gifPreviewsPaused}
                  onClick={() =>
                    updateCustom(
                      { bgParticle: card.id },
                      { starfield: card.id !== 'none' }
                    )
                  }
                />
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TOOL 2: SPARKLE TEKS & LINGKARAN KATA */}
      {activeTool === 'sparkle-circle' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Sparkles aria-hidden="true" className="h-4 w-4 text-rose-400" />
                <SectionHeading className="text-sm font-semibold text-white">
                  Sparkle Nempel Teks
                </SectionHeading>
              </div>
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-2 text-xs text-slate-200 whitespace-nowrap shrink-0">
                <input
                  type="checkbox"
                  checked={cs.textSparkles}
                  onChange={(e) => updateCustom({ textSparkles: e.target.checked })}
                  className="h-5 w-5 rounded border-slate-500 bg-[#0D1017] accent-rose-500"
                />
                Aktif
              </label>
            </div>

            <div className={cardGridClass}>
              {SPARKLE_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`sparkle:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={
                    card.id === 'none'
                      ? !cs.textSparkles || cs.sparkleStyle === 'none'
                      : cs.textSparkles && cs.sparkleStyle === card.id
                  }
                  paused={gifPreviewsPaused}
                  onClick={() =>
                    updateCustom({
                      sparkleStyle: card.id,
                      textSparkles: card.id !== 'none',
                    })
                  }
                />
              ))}
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-[#1E2332] pt-3.5 sm:grid-cols-2">
              <div>
                <span className="mb-2 block text-xs font-medium text-slate-300">
                  Warna Sparkle
                </span>
                <div
                  role="group"
                  aria-label="Warna sparkle"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {SWATCH_COLORS.map((sw) => {
                    const selected = cs.sparkleColor === sw.id;
                    return (
                      <button
                        key={sw.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => updateCustom({ sparkleColor: sw.id })}
                        className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? 'border-rose-500 bg-rose-500/15 text-white'
                            : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className="h-2.5 w-2.5 rounded-full border border-white/25"
                          style={{ backgroundColor: sw.hex }}
                        />
                        {sw.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label htmlFor="sparkle-intensity-range" className="font-medium text-slate-300">
                    Kepadatan
                  </label>
                  <span className="font-mono tabular-nums text-slate-400">
                    {Math.round(cs.sparkleIntensity * 100)}%
                  </span>
                </div>
                <input
                  id="sparkle-intensity-range"
                  type="range"
                  min={0.3}
                  max={2.0}
                  step={0.1}
                  value={cs.sparkleIntensity}
                  onChange={(e) =>
                    updateCustom({ sparkleIntensity: parseFloat(e.target.value) })
                  }
                  className="mt-2 h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                />
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Target aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-sm font-semibold text-white">
                Lingkaran Kata Target
              </SectionHeading>
            </div>

            <div className="space-y-3 rounded-xl border border-[#1E2332] bg-[#0D1017] p-3">
              <form onSubmit={handleAddCustomWords} className="flex items-center gap-2">
                <label htmlFor="circle-word-input" className="sr-only">
                  Tambah kata target lingkaran
                </label>
                <input
                  id="circle-word-input"
                  type="text"
                  value={wordInput}
                  onChange={(e) => setWordInput(e.target.value)}
                  placeholder="Ketik kata (misal: sorry, miss, you)..."
                  className="h-11 flex-1 rounded-lg border border-slate-500 bg-[#11141C] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                />
                <button
                  type="submit"
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  Tambah
                </button>
              </form>

              {cs.customCircleWords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {cs.customCircleWords.map((w) => (
                    <button
                      key={w}
                      type="button"
                      aria-label={`Hapus kata target ${w}`}
                      onClick={() => toggleCircleWord(w)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-rose-500/70 bg-rose-500/15 px-3 py-1.5 font-mono text-xs text-white transition-colors hover:bg-rose-500/25"
                    >
                      <span>{w}</span>
                      <X aria-hidden="true" className="h-3.5 w-3.5 text-rose-300" />
                    </button>
                  ))}
                </div>
              )}

              {lyricWords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-[#1C2130] pt-2.5">
                  {lyricWords.map((word) => {
                    const active = cs.customCircleWords.includes(word);
                    return (
                      <button
                        key={word}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleCircleWord(word)}
                        className={`min-h-11 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors ${
                          active
                            ? 'border-rose-500 bg-rose-500/20 text-white'
                            : 'border-slate-500 bg-[#11141C] text-slate-200 hover:border-slate-300 hover:text-white'
                        }`}
                      >
                        {word}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className={cardGridClass}>
              {CIRCLE_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`circle:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={
                    card.id === 'none'
                      ? !effects.wordCircles || cs.circleStyle === 'none'
                      : effects.wordCircles && cs.circleStyle === card.id
                  }
                  paused={gifPreviewsPaused}
                  onClick={() =>
                    updateCustom(
                      { circleStyle: card.id },
                      { wordCircles: card.id !== 'none' }
                    )
                  }
                />
              ))}
            </div>

            <div className="border-t border-[#1E2332] pt-3.5">
              <span className="mb-2 block text-xs font-medium text-slate-300">
                Warna Lingkaran
              </span>
              <div
                role="group"
                aria-label="Warna lingkaran"
                className="flex flex-wrap items-center gap-1.5"
              >
                {SWATCH_COLORS.map((sw) => {
                  const selected = cs.circleColor === sw.id;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => updateCustom({ circleColor: sw.id })}
                      className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        selected
                          ? 'border-rose-500 bg-rose-500/15 text-white'
                          : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className="h-2.5 w-2.5 rounded-full border border-white/25"
                        style={{ backgroundColor: sw.hex }}
                      />
                      {sw.label}
                    </button>
                  );
                })}
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-3 text-[11px] text-slate-200 hover:border-slate-300">
                  <input
                    type="color"
                    value={cs.circleColor === 'auto' ? '#ffffff' : cs.circleColor}
                    onChange={(e) => updateCustom({ circleColor: e.target.value })}
                    className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  Custom
                </label>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TOOL 3: TRANSISI IN / OUT */}
      {activeTool === 'inout' && (
        <div className="space-y-4">
          {/* Intro Video */}
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArrowLeftRight aria-hidden="true" className="h-4 w-4 text-rose-400" />
                <SectionHeading className="text-sm font-semibold text-white">
                  Intro Awal Video
                </SectionHeading>
              </div>
              {onPlayFrom && (
                <button
                  type="button"
                  onClick={() => onPlayFrom(0)}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-500/25 whitespace-nowrap shrink-0"
                >
                  <Play aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Putar Intro
                </button>
              )}
            </div>
            <div className={cardGridClass}>
              {VIDEO_INTRO_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`vintro:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={cs.videoIntroEffect === card.id}
                  paused={gifPreviewsPaused}
                  onClick={() => updateCustom({ videoIntroEffect: card.id })}
                />
              ))}
            </div>
          </section>

          {/* Outro Video */}
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ArrowLeftRight aria-hidden="true" className="h-4 w-4 text-rose-400" />
                <SectionHeading className="text-sm font-semibold text-white">
                  Outro Akhir Video
                </SectionHeading>
              </div>
              {onPlayFrom && (
                <button
                  type="button"
                  onClick={() =>
                    onPlayFrom(Math.max(0, duration - Math.max(2.2, cs.videoTransitionDur + 0.9)))
                  }
                  className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-500/25 whitespace-nowrap shrink-0"
                >
                  <Play aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Putar Outro
                </button>
              )}
            </div>
            <div className={cardGridClass}>
              {VIDEO_OUTRO_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`voutro:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={cs.videoOutroEffect === card.id}
                  paused={gifPreviewsPaused}
                  onClick={() => updateCustom({ videoOutroEffect: card.id })}
                />
              ))}
            </div>

            <div className="border-t border-[#1E2332] pt-3.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="video-transition-dur-range" className="font-medium text-slate-300">
                  Durasi Intro &amp; Outro
                </label>
                <span className="font-mono tabular-nums text-slate-400">
                  {cs.videoTransitionDur.toFixed(1)} dtk
                </span>
              </div>
              <input
                id="video-transition-dur-range"
                type="range"
                min={0.5}
                max={2.5}
                step={0.1}
                value={cs.videoTransitionDur}
                onChange={(e) =>
                  updateCustom({ videoTransitionDur: parseFloat(e.target.value) })
                }
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
              />
            </div>
          </section>

          {/* Per-Line In/Out */}
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-3.5">
            <SectionHeading className="text-sm font-semibold text-white">
              Animasi Masuk Baris Lirik
            </SectionHeading>
            <div className={cardGridClass}>
              {INOUT_CARDS.map((card) => (
                <GifEffectCard
                  key={card.id}
                  gifKey={`inout:${card.id}`}
                  label={card.label}
                  subtitle={card.subtitle}
                  active={cs.inOutEffect === card.id}
                  paused={gifPreviewsPaused}
                  onClick={() => updateCustom({ inOutEffect: card.id })}
                />
              ))}
            </div>

            <div className="border-t border-[#1E2332] pt-3.5">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="typing-speed-factor-range" className="font-medium text-slate-300">
                  Durasi Ketikan Lirik
                </label>
                <span className="font-mono tabular-nums text-slate-400">
                  {Math.round(effects.typingSpeedFactor * 100)}%
                </span>
              </div>
              <input
                id="typing-speed-factor-range"
                type="range"
                min={0.55}
                max={0.96}
                step={0.02}
                value={effects.typingSpeedFactor}
                onChange={(e) =>
                  onChangeEffects({ typingSpeedFactor: parseFloat(e.target.value) })
                }
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
              />
            </div>
          </section>
        </div>
      )}

      {/* TOOL 4: EFEK DENYUT */}
      {activeTool === 'pulse' && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
          <div className="flex items-center gap-2">
            <HeartPulse aria-hidden="true" className="h-4 w-4 text-rose-400" />
            <SectionHeading className="text-sm font-semibold text-white">
              Efek Denyut Beat
            </SectionHeading>
          </div>

          <div className={cardGridClass}>
            {PULSE_CARDS.map((card) => (
              <GifEffectCard
                key={card.id}
                gifKey={`pulse:${card.id}`}
                label={card.label}
                subtitle={card.subtitle}
                active={
                  card.id === 'none'
                    ? !effects.beatCameraKick || cs.pulseEffect === 'none'
                    : effects.beatCameraKick && cs.pulseEffect === card.id
                }
                paused={gifPreviewsPaused}
                onClick={() =>
                  updateCustom(
                    { pulseEffect: card.id },
                    { beatCameraKick: card.id !== 'none' }
                  )
                }
              />
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 border-t border-[#1E2332] pt-3.5 sm:grid-cols-2">
            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="pulse-strength-range" className="font-medium text-slate-300">
                  Kekuatan Denyut
                </label>
                <span className="font-mono tabular-nums text-slate-400">
                  {Math.round(cs.pulseStrength * 100)}%
                </span>
              </div>
              <input
                id="pulse-strength-range"
                type="range"
                min={0.4}
                max={2.0}
                step={0.05}
                value={cs.pulseStrength}
                onChange={(e) =>
                  updateCustom({ pulseStrength: parseFloat(e.target.value) })
                }
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
              />
            </div>

            <div>
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <label htmlFor="beat-sensitivity-range" className="font-medium text-slate-300">
                  Sensitivitas Beat
                </label>
                <span className="font-mono tabular-nums text-slate-400">
                  {effects.beatSensitivity.toFixed(2)}×
                </span>
              </div>
              <input
                id="beat-sensitivity-range"
                type="range"
                min={0.5}
                max={2.0}
                step={0.05}
                value={effects.beatSensitivity}
                onChange={(e) =>
                  onChangeEffects({ beatSensitivity: parseFloat(e.target.value) })
                }
                className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
              />
            </div>
          </div>
        </section>
      )}

      {/* TOOL 5: EFEK PECAH TEKS */}
      {activeTool === 'shatter' && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-sm font-semibold text-white">
                Efek Pecah Teks
              </SectionHeading>
            </div>
            <div
              role="group"
              aria-label="Cakupan efek pecah"
              className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-500 bg-[#0D1017] p-1"
            >
              {shatterScopes.map((sc) => (
                <button
                  key={sc.id}
                  type="button"
                  aria-pressed={cs.shatterScope === sc.id}
                  onClick={() =>
                    updateCustom({
                      shatterScope: sc.id,
                      shatterStyle:
                        cs.shatterStyle === 'none' ? 'glass-shards' : cs.shatterStyle,
                    })
                  }
                  className={`min-h-11 rounded-md px-3 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    cs.shatterScope === sc.id
                      ? 'bg-rose-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  {sc.label}
                </button>
              ))}
            </div>
          </div>

          {(cs.shatterScope === 'words' || cs.shatterScope === 'both') && (
            <div className="space-y-3 rounded-xl border border-[#1E2332] bg-[#0D1017] p-3">
              <form onSubmit={handleAddShatterWords} className="flex items-center gap-2">
                <label htmlFor="shatter-word-input" className="sr-only">
                  Tambah kata target efek pecah
                </label>
                <input
                  id="shatter-word-input"
                  type="text"
                  value={shatterWordInput}
                  onChange={(e) => setShatterWordInput(e.target.value)}
                  placeholder="Ketik kata target (misal: you, sorry, night)..."
                  className="h-11 flex-1 rounded-lg border border-slate-500 bg-[#11141C] px-3 font-mono text-xs text-slate-100 placeholder:text-slate-400 focus:border-rose-500"
                />
                <button
                  type="submit"
                  className="inline-flex h-11 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  <Plus aria-hidden="true" className="h-3.5 w-3.5" />
                  Tambah
                </button>
              </form>

              {cs.shatterWords.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {cs.shatterWords.map((w) => (
                    <button
                      key={w}
                      type="button"
                      aria-label={`Hapus kata target ${w}`}
                      onClick={() => toggleShatterWord(w)}
                      className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-rose-500/70 bg-rose-500/15 px-3 py-1.5 font-mono text-xs text-white transition-colors hover:bg-rose-500/25"
                    >
                      <span>{w}</span>
                      <X aria-hidden="true" className="h-3.5 w-3.5 text-rose-300" />
                    </button>
                  ))}
                </div>
              )}

              {lyricWords.length > 0 && (
                <div className="flex flex-wrap gap-1.5 border-t border-[#1C2130] pt-2.5">
                  {lyricWords.map((word) => {
                    const active = cs.shatterWords.includes(word);
                    return (
                      <button
                        key={word}
                        type="button"
                        aria-pressed={active}
                        onClick={() => toggleShatterWord(word)}
                        className={`min-h-11 rounded-md border px-3 py-1.5 font-mono text-xs transition-colors ${
                          active
                            ? 'border-rose-500 bg-rose-500/20 text-white'
                            : 'border-slate-500 bg-[#11141C] text-slate-200 hover:border-slate-300 hover:text-white'
                        }`}
                      >
                        {word}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className={cardGridClass}>
            {SHATTER_CARDS.map((card) => (
              <GifEffectCard
                key={card.id}
                gifKey={`shatter:${card.id}`}
                label={card.label}
                subtitle={card.subtitle}
                active={cs.shatterStyle === card.id}
                paused={gifPreviewsPaused}
                onClick={() => updateCustom({ shatterStyle: card.id })}
              />
            ))}
          </div>

          <div className="border-t border-[#1E2332] pt-3.5">
            <div className="mb-1.5 flex items-center justify-between text-xs">
              <label htmlFor="shatter-intensity-range" className="font-medium text-slate-300">
                Kekuatan Serpihan
              </label>
              <span className="font-mono tabular-nums text-slate-400">
                {Math.round(cs.shatterIntensity * 100)}%
              </span>
            </div>
            <input
              id="shatter-intensity-range"
              type="range"
              min={0.4}
              max={2.0}
              step={0.1}
              value={cs.shatterIntensity}
              onChange={(e) =>
                updateCustom({ shatterIntensity: parseFloat(e.target.value) })
              }
              className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
            />
          </div>
        </section>
      )}

      {/* TOOL 6: KAMERA & EFEK VISUAL (MERGED FROM EFFECTS PANEL) */}
      {activeTool === 'camera' && (
        <div className="space-y-4">
          <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
            <div className="flex items-center gap-2">
              <Video aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-sm font-semibold text-white">
                Gerakan &amp; Efek Kamera
              </SectionHeading>
            </div>

            <div className={cardGridClass}>
              <GifEffectCard
                gifKey="other:tilt-lyric"
                label="Miring Lirik"
                subtitle="Lurus lalu kiri-kanan"
                active={effects.beatTiltSway && effects.motionMode === 'lyric-sync'}
                paused={gifPreviewsPaused}
                onClick={() => {
                  if (effects.beatTiltSway && effects.motionMode === 'lyric-sync') {
                    onChangeEffects({ beatTiltSway: false });
                  } else {
                    onChangeEffects({ beatTiltSway: true, motionMode: 'lyric-sync' });
                  }
                }}
              />
              <GifEffectCard
                gifKey="other:tilt-beat"
                label="Miring Beat"
                subtitle="Miring kiri-kanan tiap beat"
                active={effects.beatTiltSway && effects.motionMode === 'beat-sync'}
                paused={gifPreviewsPaused}
                onClick={() => {
                  if (effects.beatTiltSway && effects.motionMode === 'beat-sync') {
                    onChangeEffects({ beatTiltSway: false });
                  } else {
                    onChangeEffects({ beatTiltSway: true, motionMode: 'beat-sync' });
                  }
                }}
              />
              <GifEffectCard
                gifKey="other:rgb-split"
                label="RGB Glitch"
                subtitle="Pisah warna di beat"
                active={effects.beatRgbSplit}
                paused={gifPreviewsPaused}
                onClick={() => onChangeEffects({ beatRgbSplit: !effects.beatRgbSplit })}
              />
              <GifEffectCard
                gifKey="other:blink-flash"
                label="Kedip Transisi"
                subtitle="Kedipan di pergantian lirik"
                active={effects.beatFlicker}
                paused={gifPreviewsPaused}
                onClick={() => onChangeEffects({ beatFlicker: !effects.beatFlicker })}
              />
              {isNeonOnly && (
                <GifEffectCard
                  gifKey="other:crt-scan"
                  label="CRT Scanlines"
                  subtitle="Garis monitor & vignette"
                  active={effects.scanlinesVignette}
                  paused={gifPreviewsPaused}
                  onClick={() =>
                    onChangeEffects({ scanlinesVignette: !effects.scanlinesVignette })
                  }
                />
              )}
              <GifEffectCard
                gifKey="other:soft-dof"
                label="Fokus DOF"
                subtitle="Lembutkan baris lama"
                active={effects.softFocusOldLines}
                paused={gifPreviewsPaused}
                onClick={() =>
                  onChangeEffects({ softFocusOldLines: !effects.softFocusOldLines })
                }
              />
              {isNeonOnly && (
                <GifEffectCard
                  gifKey="other:mirror-floor"
                  label="Pantulan Kaca"
                  subtitle="Refleksi bawah teks"
                  active={cs.mirrorReflection}
                  paused={gifPreviewsPaused}
                  onClick={() => updateCustom({ mirrorReflection: !cs.mirrorReflection })}
                />
              )}
              <GifEffectCard
                gifKey="other:camera-drift"
                label="Handheld Drift"
                subtitle="Gerak kamera melayang"
                active={cs.cameraDrift}
                paused={gifPreviewsPaused}
                onClick={() => updateCustom({ cameraDrift: !cs.cameraDrift })}
              />
              <GifEffectCard
                gifKey="other:monitor-angle"
                label="Sudut Monitor"
                subtitle="Angle kamera POV layar miring"
                active={cs.cameraMonitorAngle}
                paused={gifPreviewsPaused}
                onClick={() =>
                  updateCustom({ cameraMonitorAngle: !cs.cameraMonitorAngle })
                }
              />
            </div>

            {/* Extra Camera Toggles merged from EffectsPanel */}
            <div className="grid grid-cols-1 gap-2.5 border-t border-[#1E2332] pt-3.5 sm:grid-cols-2">
              <button
                type="button"
                aria-pressed={effects.cameraFollow}
                onClick={() => onChangeEffects({ cameraFollow: !effects.cameraFollow })}
                className={`flex min-h-11 items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  effects.cameraFollow
                    ? 'border-rose-500/80 bg-rose-500/10 text-white'
                    : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                }`}
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium">
                  <Target aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Kamera Ikuti Kursor
                </span>
                <span className="font-mono text-[11px] uppercase">
                  {effects.cameraFollow ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={effects.ambientGlow}
                onClick={() => onChangeEffects({ ambientGlow: !effects.ambientGlow })}
                className={`flex min-h-11 items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  effects.ambientGlow
                    ? 'border-rose-500/80 bg-rose-500/10 text-white'
                    : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                }`}
              >
                <span className="inline-flex items-center gap-2 text-xs font-medium">
                  <Sun aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                  Cahaya Neon Latar
                </span>
                <span className="font-mono text-[11px] uppercase">
                  {effects.ambientGlow ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>

            {/* Camera Tuning Sliders merged from EffectsPanel */}
            <div className="grid grid-cols-1 gap-4 border-t border-[#1E2332] pt-3.5 sm:grid-cols-2">
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label
                    htmlFor="tilt-intensity-range"
                    className="inline-flex items-center gap-1.5 font-medium text-slate-300"
                  >
                    <SlidersHorizontal aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                    Sudut Miring
                  </label>
                  <span className="font-mono tabular-nums text-slate-400">
                    {Math.round(effects.tiltIntensity * 100)}%
                  </span>
                </div>
                <input
                  id="tilt-intensity-range"
                  type="range"
                  min={0.2}
                  max={2.0}
                  step={0.05}
                  value={effects.tiltIntensity}
                  onChange={(e) =>
                    onChangeEffects({ tiltIntensity: parseFloat(e.target.value) })
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <label
                    htmlFor="camera-zoom-range"
                    className="inline-flex items-center gap-1.5 font-medium text-slate-300"
                  >
                    <Activity aria-hidden="true" className="h-3.5 w-3.5 text-slate-400" />
                    Zoom Kamera
                  </label>
                  <span className="font-mono tabular-nums text-slate-400">
                    {effects.cameraZoom.toFixed(2)}×
                  </span>
                </div>
                <input
                  id="camera-zoom-range"
                  type="range"
                  min={0.92}
                  max={1.25}
                  step={0.01}
                  value={effects.cameraZoom}
                  onChange={(e) =>
                    onChangeEffects({ cameraZoom: parseFloat(e.target.value) })
                  }
                  className="h-2 w-full cursor-pointer appearance-none rounded-lg bg-[#23293A] accent-rose-500"
                />
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TOOL 7: GFX OVERLAYS */}
      {activeTool === 'gfx' && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Layers aria-hidden="true" className="h-4 w-4 text-rose-400" />
            <SectionHeading className="text-sm font-semibold text-white">
              GFX Overlay
            </SectionHeading>
          </div>

          <div className={cardGridClass}>
            <GifEffectCard
              gifKey="gfx:editor-tab"
              label="Tab Editor .js"
              subtitle="Header file di atas"
              active={cs.gfxEditorTab}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxEditorTab: !cs.gfxEditorTab })}
            />
            <GifEffectCard
              gifKey="gfx:autocomplete"
              label="Autocomplete"
              subtitle="Menu saran kode IDE"
              active={effects.autocompletePopup}
              paused={gifPreviewsPaused}
              onClick={() =>
                onChangeEffects({ autocompletePopup: !effects.autocompletePopup })
              }
            />
            <GifEffectCard
              gifKey="gfx:terminal-bar"
              label="Bar Terminal"
              subtitle="Status bawah sinkron"
              active={effects.terminalBar}
              paused={gifPreviewsPaused}
              onClick={() => onChangeEffects({ terminalBar: !effects.terminalBar })}
            />
            <GifEffectCard
              gifKey="gfx:red-squiggles"
              label="Garis Merah"
              subtitle="Garis gelombang IDE"
              active={effects.redSquiggles}
              paused={gifPreviewsPaused}
              onClick={() => onChangeEffects({ redSquiggles: !effects.redSquiggles })}
            />
            <GifEffectCard
              gifKey="gfx:audio-bars"
              label="Equalizer"
              subtitle="Spektrum ikut beat"
              active={cs.gfxAudioBars}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxAudioBars: !cs.gfxAudioBars })}
            />
            {isNeonOnly && (
              <GifEffectCard
                gifKey="gfx:cyber-grid"
                label="Grid 3D Cyber"
                subtitle="Lantai perspektif neon"
                active={cs.gfxCyberGrid}
                paused={gifPreviewsPaused}
                onClick={() => updateCustom({ gfxCyberGrid: !cs.gfxCyberGrid })}
              />
            )}
            <GifEffectCard
              gifKey="gfx:matrix-rain"
              label="Hujan Matrix"
              subtitle="Simbol kode jatuh"
              active={cs.gfxMatrixRain}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxMatrixRain: !cs.gfxMatrixRain })}
            />
            <GifEffectCard
              gifKey="gfx:rec-hud"
              label="HUD REC"
              subtitle="Viewfinder & timecode"
              active={cs.gfxRecHud}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxRecHud: !cs.gfxRecHud })}
            />
            <GifEffectCard
              gifKey="gfx:bokeh-orbs"
              label="Bola Bokeh"
              subtitle="Cahaya melayang lembut"
              active={cs.gfxBokehOrbs}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxBokehOrbs: !cs.gfxBokehOrbs })}
            />
            <GifEffectCard
              gifKey="gfx:light-beams"
              label="Sinar Panggung"
              subtitle="Sorot lampu diagonal"
              active={cs.gfxLightBeams}
              paused={gifPreviewsPaused}
              onClick={() => updateCustom({ gfxLightBeams: !cs.gfxLightBeams })}
            />
          </div>
        </section>
      )}

      {/* TOOL 8: CARD BOX AKHIR LAGU (2D STYLE 1 NEON ONLY — HIDDEN IN 3D & STYLE 2) */}
      {activeTool === 'card' && showCardTool && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <SquareStack aria-hidden="true" className="h-4 w-4 text-rose-400" />
              <SectionHeading className="text-sm font-semibold text-white">
                Card Box Akhir Lagu
              </SectionHeading>
            </div>
            {onSeek && (
              <button
                type="button"
                onClick={handlePreviewEndingCard}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-lg border border-rose-500/70 bg-rose-500/15 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-500/25 whitespace-nowrap shrink-0"
              >
                <Eye aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                Lihat Card
              </button>
            )}
          </div>

          <div className={cardGridClass}>
            {CARD_BOX_CARDS.map((card) => (
              <GifEffectCard
                key={card.id}
                gifKey={`card:${card.id}`}
                label={card.label}
                subtitle={card.subtitle}
                active={cs.cardBoxStyle === card.id}
                paused={gifPreviewsPaused}
                onClick={() => updateCustom({ cardBoxStyle: card.id })}
              />
            ))}
          </div>

          <div className="border-t border-[#1E2332] pt-3.5">
            <span className="mb-2 block text-xs font-medium text-slate-300">
              Warna Aksen Card
            </span>
            <div
              role="group"
              aria-label="Warna aksen card"
              className="flex flex-wrap items-center gap-1.5"
            >
              {SWATCH_COLORS.map((sw) => {
                const selected = cs.cardBoxColor === sw.id;
                return (
                  <button
                    key={sw.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => updateCustom({ cardBoxColor: sw.id })}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-lg border px-3 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      selected
                        ? 'border-rose-500 bg-rose-500/15 text-white'
                        : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-2.5 w-2.5 rounded-full border border-white/25"
                      style={{ backgroundColor: sw.hex }}
                    />
                    {sw.label}
                  </button>
                );
              })}
              <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] px-3 text-[11px] text-slate-200 hover:border-slate-300">
                <input
                  type="color"
                  value={cs.cardBoxColor === 'auto' ? '#facc15' : cs.cardBoxColor}
                  onChange={(e) => updateCustom({ cardBoxColor: e.target.value })}
                  className="h-5 w-5 cursor-pointer border-0 bg-transparent p-0"
                />
                Custom
              </label>
            </div>
          </div>
        </section>
      )}

      {/* TOOL 9: PERFORMA ANTI-LAG (MERGED FROM EFFECTS PANEL) */}
      {activeTool === 'performance' && (
        <section className="rounded-xl border border-[#222736] bg-[#11141C] p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Gauge aria-hidden="true" className="h-4 w-4 text-rose-400" />
            <SectionHeading className="text-sm font-semibold text-white">
              Kualitas &amp; Anti-Lag
            </SectionHeading>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {PRESET_LIST.map((item) => {
              const info = PERFORMANCE_PRESETS[item.key];
              const active = preset === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onChangePreset(item.key)}
                  className={`min-h-11 rounded-xl border p-3.5 text-left transition-colors ${
                    active
                      ? 'border-rose-500 bg-rose-500/10 text-white'
                      : 'border-slate-500 bg-[#0D1017] text-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 text-xs font-semibold">
                      {item.icon === 'phone' ? (
                        <Smartphone aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                      ) : item.icon === 'desktop' ? (
                        <Monitor aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                      ) : item.icon === 'smooth' ? (
                        <Zap aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Cpu aria-hidden="true" className="h-3.5 w-3.5 text-rose-400" />
                      )}
                      {info.label}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-slate-400">
                      {info.fps} fps
                    </span>
                  </div>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-slate-400">
                    <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                      <Monitor aria-hidden="true" className="h-3 w-3 text-slate-400" />
                      {item.resLabel}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Gauge aria-hidden="true" className="h-3 w-3 text-slate-400" />
                      {item.tierLabel}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
});
