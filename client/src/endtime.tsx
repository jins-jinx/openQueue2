import { useEffect, useRef, useState } from 'preact/hooks';
import type { SessionSnapshot } from '../../shared/types';
import { call, type QSocket } from './api';
import { Button, inputClass, useAction } from './ui';

export const WARN_MS = 15 * 60_000;

export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const pad = (n: number) => String(n).padStart(2, '0');
const toPicker = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Default "Ends at": 2 hours from now, rounded up to the next half hour. */
export function defaultEndPicker(nowMs = Date.now()): string {
  const d = new Date(nowMs + 2 * 3600_000);
  if (d.getMinutes() % 30 || d.getSeconds() || d.getMilliseconds()) {
    d.setMinutes(d.getMinutes() < 30 ? 30 : 60, 0, 0);
  }
  return toPicker(d);
}

/** "HH:MM" from a time picker → the next such moment (a time earlier than now means after midnight). */
export function pickerToIso(hhmm: string, nowMs = Date.now()): string {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date(nowMs);
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= nowMs) d.setDate(d.getDate() + 1);
  return d.toISOString();
}

/**
 * "Now" on the server's clock (phones with a wrong clock still count down correctly), re-rendering
 * every 15 s, or every second in the final minute.
 */
export function useServerNow(snap: SessionSnapshot | null): number {
  const offset = useRef(0);
  useEffect(() => {
    if (snap) offset.current = Date.parse(snap.serverNow) - Date.now();
  }, [snap?.serverNow]);
  const [, tick] = useState(0);
  const now = Date.now() + offset.current;
  const left = snap?.session.endsAt ? Date.parse(snap.session.endsAt) - now : Infinity;
  const every = left > 0 && left <= 60_000 ? 1000 : 15_000;
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), every);
    return () => clearInterval(t);
  }, [every]);
  return now;
}

export type EndPhase = 'none' | 'open' | 'warning' | 'timesUp' | 'ended';

export function endPhase(snap: SessionSnapshot, now: number): EndPhase {
  if (snap.session.status === 'COMPLETED') return 'ended';
  if (!snap.session.endsAt) return 'none';
  const left = Date.parse(snap.session.endsAt) - now;
  return left <= 0 ? 'timesUp' : left <= WARN_MS ? 'warning' : 'open';
}

export function leftText(endsAt: string, now: number): string {
  const ms = Date.parse(endsAt) - now;
  if (ms < 60_000) return `${Math.max(0, Math.ceil(ms / 1000))} s left`;
  return `${Math.ceil(ms / 60_000)} min left`;
}

/** Warning (last 15 min) and "time's up" banner. Everyone sees it; only QMs get the extend controls. */
export function EndTimeBanner(props: { snap: SessionSnapshot; now: number; isQm: boolean; socket: QSocket; onError: (m: string) => void }) {
  const { snap, now } = props;
  const phase = endPhase(snap, now);
  if (phase !== 'warning' && phase !== 'timesUp') return null;
  const endsAt = snap.session.endsAt!;
  return (
    <div class="space-y-3 rounded-2xl border-2 border-amber-400/60 bg-amber-400/10 p-4">
      {phase === 'warning' ? (
        <p class="font-semibold text-amber-200">
          Session ends at {fmtTime(endsAt)} · {leftText(endsAt, now)}
        </p>
      ) : (
        <p class="font-semibold text-amber-200">
          Time’s up — finishing current matches. No new matches will start.
          {props.isQm && <span class="block text-sm font-normal text-amber-100/80">Extend to keep playing.</span>}
        </p>
      )}
      {props.isQm && <ExtendControls endsAt={endsAt} now={now} socket={props.socket} onError={props.onError} />}
    </div>
  );
}

/** QM-only: +15 / +30 / +1 hr from the current end (or from now if it has passed), or pick a time. */
export function ExtendControls(props: { endsAt: string | null; now: number; socket: QSocket; onError: (m: string) => void; alwaysShowPicker?: boolean }) {
  const [run, busy] = useAction(props.onError);
  const [picking, setPicking] = useState(Boolean(props.alwaysShowPicker));
  const [picker, setPicker] = useState(props.endsAt ? toPicker(new Date(props.endsAt)) : defaultEndPicker(props.now));
  const base = Math.max(props.endsAt ? Date.parse(props.endsAt) : props.now, props.now);
  const send = (iso: string) => run(() => call(props.socket.timeout(8000).emitWithAck('qm:endTime', iso)));
  const add = (min: number) => send(new Date(base + min * 60_000).toISOString());

  return (
    <div class="space-y-2">
      <div class="grid grid-cols-4 gap-2">
        <Button variant="secondary" class="px-2 text-sm" disabled={busy} onClick={() => add(15)}>+15 min</Button>
        <Button variant="secondary" class="px-2 text-sm" disabled={busy} onClick={() => add(30)}>+30 min</Button>
        <Button variant="secondary" class="px-2 text-sm" disabled={busy} onClick={() => add(60)}>+1 hr</Button>
        <Button variant="secondary" class="px-2 text-sm" disabled={busy} onClick={() => setPicking(!picking)}>Pick time</Button>
      </div>
      {picking && (
        <form
          class="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(pickerToIso(picker, props.now));
          }}
        >
          <input type="time" class={`${inputClass} py-2`} value={picker} onInput={(e) => setPicker(e.currentTarget.value)} required />
          <Button type="submit" disabled={busy}>Set</Button>
        </form>
      )}
    </div>
  );
}
