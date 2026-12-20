/**
 * Tablet/iPad PWA-safe Web Audio Engine (no external MP3 required).
 * Uses a single shared AudioContext that auto-unlocks on the first user touch/click
 * so iOS Safari and Android Chrome never silently drop alert sounds.
 */

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

let sharedCtx: AudioContext | null = null;
let unlockBound = false;

function getAudioContext(): AudioContext | null {
  try {
    if (sharedCtx) return sharedCtx;
    const AudioCtx = window.AudioContext || (window as WebkitWindow).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedCtx = new AudioCtx();
    return sharedCtx;
  } catch {
    return null;
  }
}

/**
 * Unlocks/resumes the shared AudioContext on user gesture (required by iOS Safari & Chrome).
 */
export function unlockAudio(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    // Play a tiny silent buffer once to guarantee iOS Safari unlocks audio output
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // Ignore if AudioContext unavailable
  }
}

/**
 * Binds global first-interaction listeners so tapping anywhere on the tablet
 * immediately unlocks audio for incoming order & check-bill alerts.
 */
export function initAudioUnlockListeners(): () => void {
  if (typeof window === 'undefined' || unlockBound) return () => {};
  unlockBound = true;
  const handler = () => {
    unlockAudio();
  };
  window.addEventListener('pointerdown', handler, { passive: true });
  window.addEventListener('touchstart', handler, { passive: true });
  window.addEventListener('click', handler, { passive: true });
  return () => {
    unlockBound = false;
    window.removeEventListener('pointerdown', handler);
    window.removeEventListener('touchstart', handler);
    window.removeEventListener('click', handler);
  };
}

function playToneSequence(notes: Array<{ freq: number; delay: number; duration: number; gain: number; type?: OscillatorType }>): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    const run = () => {
      const now = ctx.currentTime + 0.02;
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        osc.type = n.type || 'sine';
        osc.frequency.setValueAtTime(n.freq, now + n.delay);
        gainNode.gain.setValueAtTime(0.001, now + n.delay);
        gainNode.gain.linearRampToValueAtTime(n.gain, now + n.delay + 0.015);
        gainNode.gain.exponentialRampToValueAtTime(0.001, now + n.delay + n.duration);
        osc.connect(gainNode);
        gainNode.connect(ctx.destination);
        osc.start(now + n.delay);
        osc.stop(now + n.delay + n.duration + 0.02);
      });
    };

    if (ctx.state === 'suspended') {
      ctx.resume().then(run).catch(() => {});
    } else {
      run();
    }
  } catch {
    // AudioContext unavailable
  }
}

/**
 * Crisp 2-note restaurant chime (A5 -> D6) for new kitchen orders & ready-to-serve alerts.
 */
export function playKitchenChime(): void {
  playToneSequence([
    { freq: 880, delay: 0, duration: 0.35, gain: 0.32, type: 'triangle' },
    { freq: 1174.66, delay: 0.13, duration: 0.5, gain: 0.34, type: 'triangle' },
  ]);
}

/**
 * Distinct 3-note service bell chime (C6 -> E6 -> G6) for Customer Check-Bill alerts on Cashier.
 */
export function playBillRequestChime(): void {
  playToneSequence([
    { freq: 1046.5, delay: 0, duration: 0.28, gain: 0.36, type: 'triangle' },
    { freq: 1318.5, delay: 0.11, duration: 0.28, gain: 0.36, type: 'triangle' },
    { freq: 1567.98, delay: 0.22, duration: 0.55, gain: 0.38, type: 'sine' },
  ]);
}

/**
 * Distinct 3-pulse SLA reminder chime (D5 -> A5 -> D5) for overdue kitchen queues (>= 15 mins).
 */
export function playOverdueAlertChime(): void {
  playToneSequence([
    { freq: 587.33, delay: 0, duration: 0.2, gain: 0.34, type: 'triangle' },
    { freq: 880, delay: 0.18, duration: 0.26, gain: 0.36, type: 'triangle' },
    { freq: 587.33, delay: 0.42, duration: 0.28, gain: 0.34, type: 'triangle' },
  ]);
}

/**
 * Requests Screen Wake Lock so the kitchen / cashier / TV iPad never sleeps during service.
 */
export async function requestWakeLock(): Promise<WakeLockSentinel | null> {
  try {
    if ('wakeLock' in navigator) {
      return await navigator.wakeLock.request('screen');
    }
  } catch {
    // Unsupported or denied
  }
  return null;
}
