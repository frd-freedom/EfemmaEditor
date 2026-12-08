# DESIGN.md: CodeLyric Studio

## Design Read

Reading this as: Vertical 9:16 music lyric motion studio web application for video creators and developers, in a focused dark-room creative editor style, dial `ENERGY 2 / RHYTHM 2 / MOTION 1`.

Dial: ENERGY 2 / RHYTHM 2 / MOTION 1

- **ENERGY 2 (Balanced):** The 9:16 live lyric canvas is the single dominant visual focal point; the surrounding editor chrome stays restrained so exported video colors and motion read accurately.
- **RHYTHM 2 (Consistent with purposeful breaks):** Workspace splits into a sticky 9:16 preview stage paired with structured task panels (song picker, LRC editor, cue keyframes, style effects) and a full-viewport split preview modal for focused editing.
- **MOTION 1 (Functional states in chrome):** UI controls use crisp hover/focus transitions only and halt non-essential motion under `prefers-reduced-motion: reduce`; expressive choreography lives strictly inside the 9:16 video canvas.

## Visual Identity & Theme Rationale

- **Dark-only studio surfaces (`R-21`):** Creative video and motion-graphics editors rely on low-luminance neutral surfaces so canvas neon glow, blur depth, and syntax colors are judged accurately without bright-chrome glare.
- **Primary language:** Indonesian for studio editing workflows (`StyleEditorPanel`, `PreviewSplitModal`, `YouTubeSongPicker`, `ReferenceModal`), with explicit `lang="en"` markers on English-labeled technical sub-views (`CueEditorList`, `ExportModal`) until copy unification is approved.

## Verified Color System (WCAG AA Checked)

All foreground/background and UI control border ratios are verified via `.agents/skills/antislop-human/contrast-check.py`:

| Role | Token / Hex | Background | Verified Ratio | WCAG AA Status |
|---|---|---|---|---|
| App Canvas | `#0B0D12` | Base | N/A | Surface |
| Panel Surface | `#11141C` | Base | N/A | Surface |
| Inset Control Surface | `#0D1017` | Base | N/A | Surface |
| Primary Text | `#F8FAFC` (`slate-50`) | `#11141C` | > 15:1 | PASS |
| Secondary / Muted Text | `#94A3B8` (`slate-400`) | `#11141C` / `#171B26` | 7.18:1 / 6.71:1 | PASS (4.5:1) |
| Interactive Control Border | `#64748B` (`slate-500`) | `#11141C` / `#171B26` | 3.87:1 / 3.61:1 | PASS (3.0:1 non-text) |
| Decorative Divider | `#1E2332` / `#222736` | `#11141C` | Structural only | Non-interactive |
| Primary Accent CTA | `#E11D48` (`rose-600`) | `#FFFFFF` text | 4.70:1 | PASS (4.5:1) |
| Focus Indicator Ring | `#F43F5E` (`rose-500`) | `#0D1017` / `#11141C` | 5.18:1 / 5.01:1 | PASS (3.0:1 non-text) |
| Success Download CTA | `#047857` (`emerald-700`) | `#FFFFFF` text | 5.48:1 | PASS (4.5:1) |

## Typography & Hierarchy

- **UI Sans:** `Plus Jakarta Sans` (clean geometric legibility for dense timeline controls).
- **Timecodes & Code:** `JetBrains Mono` with `tabular-nums` (strictly for timestamps, BPM, and transpiled JS/TS code).
- **Heading Order:** Exactly one `<h1>` per document, followed by `<h2>` panel headings and `<h3>` sub-sections with zero skipped heading levels.

## Accessibility & Responsive Contracts

- **Touch targets (`R-03`):** Every interactive button, tab, stepper, and handle meets a minimum 44x44px hit area (`min-h-11 min-w-11` or equivalent padding).
- **Viewport height (`R-03`):** Full-screen and modal height caps use dynamic viewport units (`dvh`), never static `vh`.
- **Keyboard & Focus (`R-32`):** Global visible `:focus-visible` ring (`2px solid #f43f5e`, `2px` offset) on every focusable control; all modals support `Escape` to close, focus trapping, and focus restoration; waveform scrubbers, range trimmers, and canvas playback are keyboard operable.
- **Affordances & Reduced Motion (`R-39`):** Base CSS sets `cursor: pointer` on enabled interactive elements and `cursor: not-allowed` on disabled controls; `@media (prefers-reduced-motion: reduce)` pauses non-essential motion, and animated GIF effect previews provide an explicit pause toggle.
- **Media Stability (`R-40`):** Every `<img>` and `<video>` declares explicit HTML `width` and `height` attributes.
- **UI States (`R-27`):** Every data-driven or media-loading panel exposes empty, loading, and error states with recovery actions.
