import { useCallback, useEffect, useState } from 'react';

const SOUND_KEY = 'anush.ux.navSound';
const HAPTIC_KEY = 'anush.ux.navHaptics';
const COOLDOWN_MS = 120;

let audioCtx: AudioContext | null = null;
let lastPlayedAt = 0;

type Listener = () => void;
const listeners = new Set<Listener>();

function emitChange() {
  listeners.forEach((fn) => fn());
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === '1' || raw === 'true';
  } catch {
    return fallback;
  }
}

function writeFlag(key: string, value: boolean) {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Ignore storage quota / private mode errors.
  }
  emitChange();
}

export function isNavSoundEnabled(): boolean {
  return readFlag(SOUND_KEY, true);
}

export function setNavSoundEnabled(enabled: boolean): void {
  writeFlag(SOUND_KEY, enabled);
}

export function isNavHapticsEnabled(): boolean {
  return readFlag(HAPTIC_KEY, true);
}

export function setNavHapticsEnabled(enabled: boolean): void {
  writeFlag(HAPTIC_KEY, enabled);
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) {
    audioCtx = new Ctx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Synthesizes a soft, low-volume ~35ms "liquid droplet / muted glass tap"
 * using Web Audio API — gentle high-mid roll-off so it stays pleasant on
 * office speakers and never feels harsh or fatiguing.
 */
export function playLiquidTapSound(): void {
  if (!isNavSoundEnabled()) return;

  const nowMs = performance.now();
  if (nowMs - lastPlayedAt < COOLDOWN_MS) return;
  lastPlayedAt = nowMs;

  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const duration = 0.038; // ~38ms crisp droplet

    // Warm low-pass filter to roll off harsh highs
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1450, now);
    filter.Q.setValueAtTime(1.1, now);
    filter.connect(ctx.destination);

    // Primary organic liquid droplet (subtle upward pitch glide)
    const dropOsc = ctx.createOscillator();
    const dropGain = ctx.createGain();
    dropOsc.type = 'sine';
    dropOsc.frequency.setValueAtTime(490, now);
    dropOsc.frequency.exponentialRampToValueAtTime(760, now + duration);

    dropGain.gain.setValueAtTime(0.0001, now);
    dropGain.gain.linearRampToValueAtTime(0.052, now + 0.005);
    dropGain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    dropOsc.connect(dropGain);
    dropGain.connect(filter);
    dropOsc.start(now);
    dropOsc.stop(now + duration + 0.004);

    // Delicate muted glass tick harmonic (adds tactile clarity)
    const tickOsc = ctx.createOscillator();
    const tickGain = ctx.createGain();
    tickOsc.type = 'triangle';
    tickOsc.frequency.setValueAtTime(980, now);
    tickOsc.frequency.exponentialRampToValueAtTime(640, now + 0.018);

    tickGain.gain.setValueAtTime(0.0001, now);
    tickGain.gain.linearRampToValueAtTime(0.018, now + 0.0025);
    tickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.018);

    tickOsc.connect(tickGain);
    tickGain.connect(filter);
    tickOsc.start(now);
    tickOsc.stop(now + 0.022);
  } catch {
    // Gracefully ignore if audio is blocked by browser autoplay policy.
  }
}

/** Triggers a subtle 10ms micro-haptic pulse on supported touch devices. */
export function triggerLightHaptic(): void {
  if (!isNavHapticsEnabled()) return;
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // Ignore unsupported vibration errors.
  }
}

/** Combined tactile feedback for sidebar navigation selection. */
export function triggerNavFeedback(): void {
  playLiquidTapSound();
  triggerLightHaptic();
}

/** React hook exposing current sound/haptic preferences and clean toggles. */
export function useNavFeedback() {
  const [soundEnabled, setSound] = useState(isNavSoundEnabled);
  const [hapticsEnabled, setHaptics] = useState(isNavHapticsEnabled);

  useEffect(() => {
    const sync = () => {
      setSound(isNavSoundEnabled());
      setHaptics(isNavHapticsEnabled());
    };
    listeners.add(sync);
    return () => {
      listeners.delete(sync);
    };
  }, []);

  const toggleSound = useCallback(() => {
    const next = !isNavSoundEnabled();
    setNavSoundEnabled(next);
    if (next) playLiquidTapSound();
  }, []);

  const toggleHaptics = useCallback(() => {
    const next = !isNavHapticsEnabled();
    setNavHapticsEnabled(next);
    if (next) triggerLightHaptic();
  }, []);

  return {
    soundEnabled,
    hapticsEnabled,
    toggleSound,
    toggleHaptics,
    trigger: triggerNavFeedback,
  };
}
