/**
 * "You're up" chime, synthesised with Web Audio (no file to load, works offline).
 *
 * Phones only let a page make sound after the user has touched it, so the audio context is
 * unlocked on the first tap anywhere (e.g. "I'm ready"). Like vibration, it only plays while the
 * page is open with the screen on.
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

/** Call once at startup. Keeps re-unlocking on taps (iOS can suspend audio after interruptions). */
export function installAudioUnlock() {
  for (const ev of ['pointerdown', 'touchend', 'keydown'])
    addEventListener(ev, () => {
      if (!ctx || ctx.state !== 'running') unlock();
    }, { passive: true });
}

/** Three rising notes, played twice. Silently does nothing if sound is off or not yet unlocked. */
export function playUpChime(force = false) {
  if ((!force && !soundEnabled()) || !ctx) return;
  if (ctx.state !== 'running') ctx.resume().catch(() => {});
  const notes = [1046.5, 1318.5, 1568]; // C6 E6 G6
  const t0 = ctx.currentTime + 0.05;
  for (let rep = 0; rep < 2; rep++)
    notes.forEach((freq, i) => {
      const start = t0 + rep * 0.7 + i * 0.14;
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'triangle';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.6, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
}
