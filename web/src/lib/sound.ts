/** Tiny synthesised sound effects (no assets). Only plays after user interaction. */

let ctx: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    if (!ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return null;
      ctx = new Ctor();
    }
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, start: number, duration: number, gainValue: number, type: OscillatorType = 'sine') {
  const ac = audio();
  if (!ac) return;
  const osc = ac.createOscillator();
  const gain = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, ac.currentTime + start);
  gain.gain.setValueAtTime(0.0001, ac.currentTime + start);
  gain.gain.exponentialRampToValueAtTime(gainValue, ac.currentTime + start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + start + duration);
  osc.connect(gain).connect(ac.destination);
  osc.start(ac.currentTime + start);
  osc.stop(ac.currentTime + start + duration + 0.02);
}

export function playNumberSound(enabled: boolean): void {
  if (!enabled) return;
  tone(660, 0, 0.12, 0.05, 'triangle');
  tone(880, 0.09, 0.16, 0.045, 'triangle');
}

export function playWinSound(enabled: boolean): void {
  if (!enabled) return;
  tone(523.25, 0, 0.18, 0.06, 'triangle');
  tone(659.25, 0.1, 0.18, 0.055, 'triangle');
  tone(783.99, 0.2, 0.22, 0.055, 'triangle');
  tone(1046.5, 0.32, 0.36, 0.05, 'triangle');
}

export function playClaimSound(enabled: boolean): void {
  if (!enabled) return;
  tone(740, 0, 0.1, 0.045, 'sine');
  tone(988, 0.08, 0.14, 0.04, 'sine');
}
