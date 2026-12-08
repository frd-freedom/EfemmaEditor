import React, { useEffect, useRef, useState } from 'react';
import { Box, Droplets, Film, Heart, Loader2, Monitor, RefreshCw, Smile, Sparkles, X } from 'lucide-react';
import { VideoStyleId } from '../types/studio';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ReferenceModalProps {
  open: boolean;
  onClose: () => void;
  activeStyle: VideoStyleId;
  onSelectStyle: (style: VideoStyleId) => void;
}

const STYLE_VIDEOS: Record<VideoStyleId, { title: string; subtitle: string; src: string }> = {
  'neon-studio': {
    title: 'Style 1 Neon Code',
    subtitle: 'Starfield glow, circles, autocomplete & terminal bar',
    src: '/assets/aistudio/motion_graphic_referensi_JavaScript_song_32270fe7.mp4',
  },
  'macro-3d': {
    title: 'Style 2 3D Macro IDE',
    subtitle: '3D perspective tilt, macro zoom in/out, glass reflection & cursor trail',
    src: '/assets/aistudio/download_4788e968.mp4',
  },
  'vscode-waifu': {
    title: 'Style 3 VS Code Waifu',
    subtitle: 'POV monitor miring, VS Code Python Output & karakter anime duduk di bezel',
    src: '/assets/aistudio/ssstik.io_1796051664471_80e8098b.mp4',
  },
  'ts-emoji-blur': {
    title: 'Style 4 TS Emoji Blur',
    subtitle: 'Editor TS miring, blur lirik atas & rack-focus, ketikan ikut lagu & emoji otomatis',
    src: '/assets/aistudio/ssstik.io_1796051873183_6f9d3e05.mp4',
  },
  'cinema-3d-code': {
    title: 'Style 5 3D Cinema',
    subtitle: 'Kamera 3D orbit pitch/yaw/roll, DOF macro bokeh, highlight kaca & pull-back terminal',
    src: '/assets/aistudio/Monocrom__Tulus___monocrom__tulus__motiongrafik_a5739ee0.mp4',
  },
  'hibiscus-rain': {
    title: 'Style 6 Hibiscus Rain',
    subtitle: 'Bunga kembang sepatu ungu HD bergelombang halus, efek air hujan kaca & lirik glow atmosferik',
    src: '/assets/aistudio/91681fb5846e460081fd278cf75e2f7f_39105d8d.mp4',
  },
  'sakura-js': {
    title: 'Style 7 Sakura JS',
    subtitle: 'VS Code light-mode pastel sakura miring, kotak seleksi pink, autocomplete, pill status, hati bokeh & konfeti',
    src: '/assets/aistudio/ssstik.io_1796334521647_383a6aaa.mp4',
  },
};

export const ReferenceModal: React.FC<ReferenceModalProps> = ({
  open,
  onClose,
  activeStyle,
  onSelectStyle,
}) => {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [videoLoading, setVideoLoading] = useState(true);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  useDialogA11y(open, dialogRef, onClose);

  const info = STYLE_VIDEOS[activeStyle];

  useEffect(() => {
    if (!open) return;
    setVideoLoading(true);
    setVideoError(null);
  }, [open, info.src, reloadNonce]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reference-modal-title"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-500 bg-[#11141C] p-5 shadow-2xl space-y-4"
      >
        <div className="flex items-center justify-between gap-4 border-b border-[#1E2332] pb-3">
          <div className="min-w-0">
            <h2 id="reference-modal-title" className="text-sm font-semibold text-white">
              {info.title}
            </h2>
            <p className="truncate text-xs text-slate-400">{info.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reference video"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-slate-500 text-slate-300 transition-colors hover:bg-[#1C2130] hover:text-white"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-500 bg-[#0D1017] p-1">
          <button
            type="button"
            aria-pressed={activeStyle === 'neon-studio'}
            onClick={() => onSelectStyle('neon-studio')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'neon-studio'
                ? 'bg-[#252B3D] text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Sparkles aria-hidden="true" className="h-3.5 w-3.5" />
            Style 1 Neon
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'macro-3d'}
            onClick={() => onSelectStyle('macro-3d')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'macro-3d'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Box aria-hidden="true" className="h-3.5 w-3.5" />
            Style 2 3D
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'vscode-waifu'}
            onClick={() => onSelectStyle('vscode-waifu')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'vscode-waifu'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Monitor aria-hidden="true" className="h-3.5 w-3.5" />
            Style 3 Waifu
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'ts-emoji-blur'}
            onClick={() => onSelectStyle('ts-emoji-blur')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'ts-emoji-blur'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Smile aria-hidden="true" className="h-3.5 w-3.5" />
            Style 4 TS Emoji
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'cinema-3d-code'}
            onClick={() => onSelectStyle('cinema-3d-code')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'cinema-3d-code'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Film aria-hidden="true" className="h-3.5 w-3.5" />
            Style 5 3D Cinema
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'hibiscus-rain'}
            onClick={() => onSelectStyle('hibiscus-rain')}
            className={`inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'hibiscus-rain'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Droplets aria-hidden="true" className="h-3.5 w-3.5" />
            Style 6 Hibiscus
          </button>
          <button
            type="button"
            aria-pressed={activeStyle === 'sakura-js'}
            onClick={() => onSelectStyle('sakura-js')}
            className={`col-span-2 inline-flex min-h-11 items-center justify-center gap-1.5 rounded-md px-2.5 py-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeStyle === 'sakura-js'
                ? 'bg-rose-600 text-white'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Heart aria-hidden="true" className="h-3.5 w-3.5" />
            Style 7 Sakura JS
          </button>
        </div>

        <div className="relative overflow-hidden rounded-xl border border-slate-500 bg-black">
          {videoLoading && !videoError && (
            <div
              role="status"
              className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/75 text-xs text-slate-300"
            >
              <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin text-rose-400" />
              <span>Memuat video referensi...</span>
            </div>
          )}

          {videoError ? (
            <div
              role="alert"
              className="flex aspect-[9/16] max-h-[60dvh] w-full flex-col items-center justify-center gap-3 p-6 text-center"
            >
              <p className="text-xs font-medium text-rose-300">{videoError}</p>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-slate-500 bg-[#11141C] px-4 py-2 text-xs font-semibold text-white hover:border-rose-400"
              >
                <RefreshCw aria-hidden="true" className="h-3.5 w-3.5" />
                Muat Ulang Video
              </button>
            </div>
          ) : (
            <video
              key={`${info.src}-${reloadNonce}`}
              src={info.src}
              width={540}
              height={960}
              controls
              playsInline
              onLoadedData={() => setVideoLoading(false)}
              onCanPlay={() => setVideoLoading(false)}
              onError={() => {
                setVideoLoading(false);
                setVideoError('Video referensi gagal dimuat. Periksa koneksi lalu coba muat ulang.');
              }}
              className="mx-auto aspect-[9/16] max-h-[60dvh] w-full object-contain"
            />
          )}
        </div>
      </div>
    </div>
  );
};
