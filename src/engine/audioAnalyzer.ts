import { AudioAnalysis } from '../types/studio';

const ENVELOPE_RATE = 60; // 60 samples/sec — lightweight and deterministic

/**
 * Analyzes an AudioBuffer once upon load to extract:
 * - Bass/kick beat energy envelope (0..1)
 * - Overall RMS energy envelope (0..1)
 * - Beat peak timestamps & estimated BPM
 * - Compact waveform peaks for timeline visualization
 *
 * Uses a fast single-pole low-pass filter on PCM directly (no heavy FFT per frame)
 * so even 5-minute tracks analyze in <150ms on mobile devices.
 */
export function analyzeAudioBuffer(
  buffer: AudioBuffer,
  fileName: string,
  isDemo = false
): AudioAnalysis {
  const sampleRate = buffer.sampleRate;
  const duration = buffer.duration;
  const length = buffer.length;
  const ch0 = buffer.getChannelData(0);
  const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;

  const totalFrames = Math.max(1, Math.ceil(duration * ENVELOPE_RATE));
  const samplesPerFrame = Math.max(1, Math.floor(sampleRate / ENVELOPE_RATE));

  const bassEnergy = new Float32Array(totalFrames);
  const rmsEnergy = new Float32Array(totalFrames);

  // Single-pole low-pass filter around ~140Hz to isolate kick & bass transients
  const cutoffHz = 140;
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / sampleRate;
  const alpha = dt / (rc + dt);

  let lpState = 0;
  let maxBass = 1e-6;
  let maxRms = 1e-6;

  // Stride by 2 samples on high sample rates to double speed with negligible accuracy loss
  const stride = sampleRate >= 44100 ? 2 : 1;
  const alphaStrided = Math.min(1, alpha * stride);

  for (let f = 0; f < totalFrames; f++) {
    const start = f * samplesPerFrame;
    const end = Math.min(length, start + samplesPerFrame);
    let bassSumSq = 0;
    let totalSumSq = 0;
    let count = 0;

    for (let i = start; i < end; i += stride) {
      const mono = ch1 ? (ch0[i] + ch1[i]) * 0.5 : ch0[i];
      lpState += alphaStrided * (mono - lpState);
      bassSumSq += lpState * lpState;
      totalSumSq += mono * mono;
      count++;
    }

    const bRms = count > 0 ? Math.sqrt(bassSumSq / count) : 0;
    const tRms = count > 0 ? Math.sqrt(totalSumSq / count) : 0;
    bassEnergy[f] = bRms;
    rmsEnergy[f] = tRms;
    if (bRms > maxBass) maxBass = bRms;
    if (tRms > maxRms) maxRms = tRms;
  }

  // Compute onset flux (positive derivative of bass energy) blended with bass level
  const beatEnvelope = new Float32Array(totalFrames);
  const rmsEnvelope = new Float32Array(totalFrames);

  // Moving average window (~0.5s) for adaptive local threshold
  const winRadius = 15;
  let runningMean = 0;
  for (let i = 0; i < Math.min(totalFrames, winRadius); i++) {
    runningMean += bassEnergy[i];
  }

  const beatTimes: number[] = [];
  let lastBeatFrame = -20;
  let smoothPulse = 0;

  for (let f = 0; f < totalFrames; f++) {
    const normBass = bassEnergy[f] / maxBass;
    const normRms = rmsEnergy[f] / maxRms;
    rmsEnvelope[f] = normRms;

    // Local average
    let localSum = 0;
    let localCount = 0;
    const lo = Math.max(0, f - winRadius);
    const hi = Math.min(totalFrames - 1, f + winRadius);
    for (let k = lo; k <= hi; k++) {
      localSum += bassEnergy[k];
      localCount++;
    }
    const localAvg = localCount > 0 ? localSum / localCount : 0;
    const prevBass = f > 0 ? bassEnergy[f - 1] : bassEnergy[f];
    const flux = Math.max(0, bassEnergy[f] - prevBass * 0.92);

    const isPeak =
      bassEnergy[f] > localAvg * 1.28 &&
      bassEnergy[f] > maxBass * 0.22 &&
      flux > maxBass * 0.04 &&
      f - lastBeatFrame >= 16; // max ~225 BPM

    let impulse = Math.min(1, (flux / maxBass) * 3.8 + normBass * 0.45);
    if (isPeak) {
      lastBeatFrame = f;
      beatTimes.push(f / ENVELOPE_RATE);
      impulse = Math.max(impulse, Math.min(1, 0.72 + normBass * 0.35));
    }

    // Fast attack, smooth musical decay
    if (impulse > smoothPulse) {
      smoothPulse = impulse;
    } else {
      smoothPulse = smoothPulse * 0.84 + impulse * 0.16;
    }
    beatEnvelope[f] = Math.min(1, Math.max(0, smoothPulse));
  }

  // Estimate BPM from median inter-beat interval
  let bpm = 112;
  if (beatTimes.length >= 4) {
    const intervals: number[] = [];
    for (let i = 1; i < beatTimes.length; i++) {
      const diff = beatTimes[i] - beatTimes[i - 1];
      if (diff >= 0.28 && diff <= 1.2) {
        intervals.push(diff);
      }
    }
    if (intervals.length >= 3) {
      intervals.sort((a, b) => a - b);
      const median = intervals[Math.floor(intervals.length / 2)];
      let est = Math.round(60 / median);
      while (est < 75) est *= 2;
      while (est > 170) est = Math.round(est / 2);
      bpm = est;
    }
  }

  // Downsample peaks for waveform UI (~240 bars)
  const peakCount = 240;
  const waveformPeaks = new Float32Array(peakCount);
  const blockSize = Math.max(1, Math.floor(length / peakCount));
  let peakMax = 1e-6;
  for (let p = 0; p < peakCount; p++) {
    const start = p * blockSize;
    const end = Math.min(length, start + blockSize);
    let maxVal = 0;
    const step = Math.max(1, Math.floor((end - start) / 64));
    for (let i = start; i < end; i += step) {
      const v = Math.abs(ch0[i]);
      if (v > maxVal) maxVal = v;
    }
    waveformPeaks[p] = maxVal;
    if (maxVal > peakMax) peakMax = maxVal;
  }
  for (let p = 0; p < peakCount; p++) {
    waveformPeaks[p] = waveformPeaks[p] / peakMax;
  }

  return {
    duration,
    bpm,
    sampleRate,
    envelopeRate: ENVELOPE_RATE,
    beatEnvelope,
    rmsEnvelope,
    waveformPeaks,
    beatTimes,
    isDemo,
    fileName,
  };
}

/**
 * Samples the precomputed beat energy at any timestamp t (linear interpolation).
 */
export function sampleBeatEnergy(
  analysis: AudioAnalysis | null,
  timeSec: number,
  sensitivity = 1.0
): { beat: number; rms: number } {
  if (!analysis || analysis.beatEnvelope.length === 0) {
    // Fallback synthetic 112 BPM pulse if no analysis exists yet
    const beatPhase = (timeSec * (112 / 60)) % 1;
    const synthetic = Math.pow(Math.max(0, 1 - beatPhase * 3.5), 2);
    return { beat: Math.min(1, synthetic * sensitivity), rms: 0.45 };
  }

  const pos = Math.max(0, timeSec) * analysis.envelopeRate;
  const idx = Math.floor(pos);
  const frac = pos - idx;
  const maxIdx = analysis.beatEnvelope.length - 1;

  if (idx >= maxIdx) {
    return { beat: 0, rms: 0 };
  }

  const b0 = analysis.beatEnvelope[idx];
  const b1 = analysis.beatEnvelope[Math.min(maxIdx, idx + 1)];
  const r0 = analysis.rmsEnvelope[idx];
  const r1 = analysis.rmsEnvelope[Math.min(maxIdx, idx + 1)];

  const rawBeat = b0 + (b1 - b0) * frac;
  const rawRms = r0 + (r1 - r0) * frac;

  return {
    beat: Math.min(1, Math.max(0, rawBeat * sensitivity)),
    rms: Math.min(1, Math.max(0, rawRms)),
  };
}

/**
 * Generates a clean melodic electronic demo backing track as a real AudioBuffer
 * so the user immediately hears beat-synced drums, bass, and chords before uploading their own MP3.
 */
export function createDemoAudioBuffer(
  durationSec = 36.5,
  bpm = 112
): AudioBuffer {
  const sampleRate = 44100;
  const totalSamples = Math.floor(durationSec * sampleRate);
  const ctx = new OfflineAudioContext(2, totalSamples, sampleRate);
  const buffer = ctx.createBuffer(2, totalSamples, sampleRate);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const beatDur = 60 / bpm;
  // Warm minor-9th pop progression (Am7 - Fmaj7 - Cmaj7 - G6)
  const chords = [
    [220.0, 261.63, 329.63, 392.0],
    [174.61, 220.0, 261.63, 329.63],
    [261.63, 329.63, 392.0, 493.88],
    [196.0, 246.94, 293.66, 329.63],
  ];
  const bassNotes = [110.0, 87.31, 130.81, 98.0];

  // Deterministic pseudo-random for crisp hi-hat & snare noise
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed / 2147483647) * 2 - 1;
  };

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const beatFloat = t / beatDur;
    const beatIdx = Math.floor(beatFloat);
    const beatPhase = beatFloat - beatIdx;
    const barIdx = Math.floor(beatIdx / 4);
    const beatInBar = beatIdx % 4;
    const chordIdx = barIdx % chords.length;

    // 1. Punchy 4-on-the-floor / syncopated pop kick
    let kick = 0;
    const kickTime = beatPhase * beatDur;
    if (kickTime < 0.22) {
      const freq = 52 + 115 * Math.exp(-kickTime * 28);
      const env = Math.exp(-kickTime * 16);
      kick = Math.sin(2 * Math.PI * freq * kickTime) * env * 0.56;
    }

    // 2. Crisp clap/snare on beats 2 & 4
    let snare = 0;
    if ((beatInBar === 1 || beatInBar === 3) && kickTime < 0.16) {
      const env = Math.exp(-kickTime * 26);
      snare = (nextRand() * 0.65 + Math.sin(2 * Math.PI * 190 * kickTime) * 0.35) * env * 0.24;
    }

    // 3. Soft off-beat hi-hat
    let hat = 0;
    const halfBeatPhase = (beatFloat * 2) % 1;
    const hatTime = halfBeatPhase * (beatDur * 0.5);
    if (hatTime < 0.045) {
      hat = nextRand() * Math.exp(-hatTime * 90) * 0.075;
    }

    // 4. Sidechained sub-bass
    const sidechain = Math.min(1, kickTime / 0.11);
    const bassFreq = bassNotes[chordIdx];
    const bass =
      (Math.sin(2 * Math.PI * bassFreq * t) * 0.7 +
        Math.sin(2 * Math.PI * bassFreq * 2 * t) * 0.2) *
      sidechain *
      0.24;

    // 5. Lush stereo synth pad chord
    const notes = chords[chordIdx];
    let padL = 0;
    let padR = 0;
    const barPhase = (beatFloat % 4) / 4;
    const padEnv = Math.min(1, barPhase * 10) * (0.78 + 0.22 * sidechain);
    for (let n = 0; n < notes.length; n++) {
      const f = notes[n];
      padL += Math.sin(2 * Math.PI * (f - 0.35) * t) * 0.048;
      padR += Math.sin(2 * Math.PI * (f + 0.35) * t) * 0.048;
    }
    padL *= padEnv;
    padR *= padEnv;

    // Fade out cleanly in final 1.2 seconds
    const fadeOut =
      t > durationSec - 1.2 ? Math.max(0, (durationSec - t) / 1.2) : 1;

    const sampleL = Math.tanh((kick + snare + hat + bass + padL) * 0.95) * fadeOut;
    const sampleR = Math.tanh((kick + snare - hat * 0.7 + bass + padR) * 0.95) * fadeOut;

    left[i] = sampleL;
    right[i] = sampleR;
  }

  return buffer;
}

/**
 * Slices a decoded full-song AudioBuffer cleanly from `startSec` to `endSec`
 * (clamped to max 120 seconds) with a gentle 15ms de-click edge fade so
 * beat analysis, playback, and MP4 export stay 100% locked to the chosen clip.
 */
export function sliceAudioBuffer(
  source: AudioBuffer,
  startSec: number,
  endSec: number,
  maxDurationSec = 120
): AudioBuffer {
  const sampleRate = source.sampleRate;
  const safeStart = Math.max(0, Math.min(startSec, Math.max(0, source.duration - 1)));
  const clampedEnd = Math.min(source.duration, Math.max(safeStart + 1, endSec));
  const safeEnd = Math.min(clampedEnd, safeStart + maxDurationSec);

  const startSample = Math.max(0, Math.min(source.length - 1, Math.round(safeStart * sampleRate)));
  const endSample = Math.min(source.length, Math.max(startSample + 1, Math.round(safeEnd * sampleRate)));
  const frameCount = Math.max(sampleRate, endSample - startSample);
  const numChannels = source.numberOfChannels;

  const offCtx = new OfflineAudioContext(numChannels, frameCount, sampleRate);
  const sliced = offCtx.createBuffer(numChannels, frameCount, sampleRate);
  const fadeInSamples = Math.min(Math.floor(sampleRate * 0.015), Math.floor(frameCount * 0.08));
  const fadeOutSamples = Math.min(Math.floor(sampleRate * 0.08), Math.floor(frameCount * 0.12));

  for (let ch = 0; ch < numChannels; ch++) {
    const srcData = source.getChannelData(ch);
    const dstData = sliced.getChannelData(ch);
    const copyLen = Math.min(frameCount, source.length - startSample);
    for (let i = 0; i < copyLen; i++) {
      let val = srcData[startSample + i];
      if (i < fadeInSamples) {
        val *= i / Math.max(1, fadeInSamples);
      } else if (i >= copyLen - fadeOutSamples) {
        val *= (copyLen - 1 - i) / Math.max(1, fadeOutSamples);
      }
      dstData[i] = val;
    }
  }

  return sliced;
}

/**
 * Extracts normalized waveform peaks (e.g. 160 bars) from an AudioBuffer for the full-song range trimmer.
 */
export function extractQuickWaveformPeaks(buffer: AudioBuffer, barCount = 160): number[] {
  const ch0 = buffer.getChannelData(0);
  const len = ch0.length;
  const blockSize = Math.max(1, Math.floor(len / barCount));
  const raw = new Array<number>(barCount).fill(0);
  let maxVal = 1e-6;

  for (let b = 0; b < barCount; b++) {
    const start = b * blockSize;
    const end = Math.min(len, start + blockSize);
    const step = Math.max(1, Math.floor((end - start) / 48));
    let peak = 0;
    for (let i = start; i < end; i += step) {
      const a = Math.abs(ch0[i]);
      if (a > peak) peak = a;
    }
    raw[b] = peak;
    if (peak > maxVal) maxVal = peak;
  }

  return raw.map((v) => Math.max(0.08, v / maxVal));
}

