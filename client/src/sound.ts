/**
 * Short UI sounds, synthesised with Web Audio (no files to load, works offline).
 *
 * Phones only let a page make sound after the user has touched it, so the audio context is
 * unlocked on the first tap anywhere (e.g. "I'm ready"). Like vibration, sounds only play while
 * the page is open with the screen on. All sounds respect the mute toggle (except a forced test).
 */

const SOUND_KEY = 'oq.sound';

let ctx: AudioContext | null = null;

export const soundEnabled = () => localStorage.getItem(SOUND_KEY) !== 'off';
export const setSoundEnabled = (on: boolean) => localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');

function unlock() {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AC) return;
  // iOS 17+: play even when the ring/silent switch is on silent.
  const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
  if (session) session.type = 'playback';
  ctx ??= new AC();
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  // iOS needs a sound started inside the gesture to fully unlock; a 1-sample silent buffer does it.
  const src = ctx.createBufferSource();
  src.buffer = ctx.createBuffer(1, 1, 22050);
  src.connect(ctx.destination);
  src.start(0);
}

/** True once the browser has allowed audio (after a user gesture). */
export const audioReady = () => ctx != null && ctx.state === 'running';

/** Explicitly unlock audio — call it from a click handler (e.g. an "Enable sound" button). */
export function primeAudio() {
  unlock();
}

/** Call once at startup. Keeps re-unlocking on taps (iOS can suspend audio after interruptions). */
export function installAudioUnlock() {
  for (const ev of ['pointerdown', 'touchend', 'keydown'])
    addEventListener(ev, () => {
      if (!ctx || ctx.state !== 'running') unlock();
    }, { passive: true });
}

interface Tone {
  freq: number;
  /** Seconds from the start of this sound. */
  at: number;
  dur: number;
  gain?: number;
  type?: OscillatorType;
}

/** Play a sequence of short tones. Silently does nothing if muted (unless forced) or not unlocked. */
function play(seq: Tone[], force = false) {
  if ((!force && !soundEnabled()) || !ctx) return;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  const t0 = ctx.currentTime + 0.02;
  for (const n of seq) {
    const start = t0 + n.at;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = n.type ?? 'triangle';
    osc.frequency.value = n.freq;
    const peak = n.gain ?? 0.5;
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(peak, start + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, start + n.dur);
    osc.connect(g).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + n.dur + 0.02);
  }
}

// Note frequencies used below (Hz): C5 523, E5 659, G5 784, C6 1047, E6 1319, G6 1568.

/** "You're up!" — three rising notes, played twice. The strongest alert. */
export function playUpChime(force = false) {
  const notes = [1047, 1319, 1568];
  play(
    [0, 1].flatMap((rep) => notes.map((freq, i) => ({ freq, at: rep * 0.7 + i * 0.14, dur: 0.35, gain: 0.6 }))),
    force,
  );
}

/** Someone joined the session — soft single blip (heard by everyone already in). */
export function playJoin() {
  play([{ freq: 784, at: 0, dur: 0.18, gain: 0.25, type: 'sine' }]);
}

/** You tapped "I'm ready" — quick rising confirmation. */
export function playReady() {
  play([
    { freq: 659, at: 0, dur: 0.12, gain: 0.4 },
    { freq: 988, at: 0.1, dur: 0.16, gain: 0.4 },
  ]);
}

/** A match is suggested and waiting for QM approval — gentle two-note notification. */
export function playPending() {
  play([
    { freq: 880, at: 0, dur: 0.22, gain: 0.35, type: 'sine' },
    { freq: 1175, at: 0.18, dur: 0.3, gain: 0.35, type: 'sine' },
  ]);
}

/** Umpire added a point — short pop, pitched a little by team. */
export function playPoint(team: 'a' | 'b') {
  play([{ freq: team === 'a' ? 740 : 620, at: 0, dur: 0.09, gain: 0.5, type: 'square' }]);
}

/** A game ended — short triumphant fanfare (heard across the session). */
export function playGameOver() {
  play([
    { freq: 784, at: 0, dur: 0.16, gain: 0.5 },
    { freq: 1047, at: 0.14, dur: 0.16, gain: 0.5 },
    { freq: 1319, at: 0.28, dur: 0.16, gain: 0.5 },
    { freq: 1568, at: 0.42, dur: 0.5, gain: 0.55 },
  ]);
}
