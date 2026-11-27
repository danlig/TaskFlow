/**
 * Offline synthesized Web Audio sound effects & haptics for TaskFlow.
 * Zero external audio assets required; safe to import in Node/Vitest environments.
 */

type AudioContextCtor = typeof AudioContext;

let sharedAudioCtx: AudioContext | null = null;
let soundEnabledCache = true;
let unlockInitialized = false;
let lastTaskSoundAt = 0;

function getAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return win.AudioContext ?? win.webkitAudioContext ?? null;
}

function getOrCreateAudioContext(): AudioContext | null {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return null;
  try {
    if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
      sharedAudioCtx = new Ctor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function setSoundEnabledCache(enabled: boolean): void {
  soundEnabledCache = enabled;
}

export function isSoundEnabled(): boolean {
  return soundEnabledCache;
}

export function unlockAudio(): void {
  getOrCreateAudioContext();
}

export function initAudioUnlock(): () => void {
  if (typeof window === 'undefined' || unlockInitialized) {
    return () => {};
  }
  unlockInitialized = true;
  const handleGesture = () => {
    unlockAudio();
  };
  window.addEventListener('pointerdown', handleGesture, { passive: true });
  window.addEventListener('touchstart', handleGesture, { passive: true });
  window.addEventListener('keydown', handleGesture, { passive: true });

  return () => {
    unlockInitialized = false;
    window.removeEventListener('pointerdown', handleGesture);
    window.removeEventListener('touchstart', handleGesture);
    window.removeEventListener('keydown', handleGesture);
  };
}

export function triggerHaptic(pattern: number | number[] = 12): void {
  if (typeof navigator === 'undefined') return;
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Ignore vibration errors in restricted contexts
  }
}

function scheduleTone(
  ctx: AudioContext,
  options: {
    freq: number;
    startOffset: number;
    duration: number;
    peakGain: number;
    type?: OscillatorType;
  }
): void {
  const startAt = ctx.currentTime + options.startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = options.type ?? 'sine';
  osc.frequency.setValueAtTime(options.freq, startAt);

  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(options.peakGain, startAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + options.duration);

  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(startAt);
  osc.stop(startAt + options.duration + 0.02);
}

/**
 * Crisp two-note harmonic chime played when completing a task or subtask.
 */
export function playTaskCompleteSound(force = false): void {
  if (!force && !soundEnabledCache) return;
  const now = Date.now();
  if (!force && now - lastTaskSoundAt < 60) {
    return;
  }
  lastTaskSoundAt = now;

  triggerHaptic(12);

  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    // Soft tactile pop + uplifting E5 -> B5 chime (~180ms)
    scheduleTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.09, peakGain: 0.14, type: 'sine' });
    scheduleTone(ctx, { freq: 659.25, startOffset: 0, duration: 0.08, peakGain: 0.04, type: 'triangle' });
    scheduleTone(ctx, { freq: 987.77, startOffset: 0.065, duration: 0.14, peakGain: 0.15, type: 'sine' });
    scheduleTone(ctx, { freq: 987.77, startOffset: 0.065, duration: 0.12, peakGain: 0.04, type: 'triangle' });
  } catch {
    // Ignore audio synthesis errors
  }
}

/**
 * Melodic completion bell played when a Pomodoro focus or break phase finishes.
 */
export function playPomodoroCompleteSound(
  finishedPhase: 'focus' | 'shortBreak' | 'longBreak',
  force = false
): void {
  if (!force && !soundEnabledCache) return;

  if (finishedPhase === 'focus') {
    triggerHaptic([100, 60, 100, 60, 180]);
  } else {
    triggerHaptic([80, 50, 120]);
  }

  const ctx = getOrCreateAudioContext();
  if (!ctx) return;

  try {
    if (finishedPhase === 'focus') {
      // Uplifting 4-note resonant bell arpeggio: D5 -> F#5 -> A5 -> D6
      const notes = [
        { freq: 587.33, offset: 0, dur: 0.28 },
        { freq: 739.99, offset: 0.14, dur: 0.28 },
        { freq: 880.0, offset: 0.28, dur: 0.32 },
        { freq: 1174.66, offset: 0.44, dur: 0.45 },
      ];
      for (const n of notes) {
        scheduleTone(ctx, { freq: n.freq, startOffset: n.offset, duration: n.dur, peakGain: 0.16, type: 'sine' });
        scheduleTone(ctx, { freq: n.freq * 2, startOffset: n.offset, duration: n.dur * 0.65, peakGain: 0.035, type: 'sine' });
      }
    } else {
      // Gentle 2-note ready chime: A4 -> E5
      scheduleTone(ctx, { freq: 440.0, startOffset: 0, duration: 0.24, peakGain: 0.14, type: 'sine' });
      scheduleTone(ctx, { freq: 659.25, startOffset: 0.18, duration: 0.36, peakGain: 0.16, type: 'sine' });
      scheduleTone(ctx, { freq: 1318.5, startOffset: 0.18, duration: 0.22, peakGain: 0.03, type: 'sine' });
    }
  } catch {
    // Ignore audio synthesis errors
  }
}
