import { useEffect, useRef, useState } from 'preact/hooks';
import { endPhase, fmtTime, leftText, useServerNow } from './endtime';
import { QrCode, useJoinUrl, useSpectate } from './invite';
import { api } from './api';
import { audioReady, playGameOver, playJoin, playPending, primeAudio } from './sound';
import { Button, ErrorText, inputClass, SoundToggle } from './ui';

/**
 * Laptop / TV display at /display?code=XXXXXX: a big join QR beside live courts and the queue.
 * Read-only — it watches the session without being a player.
 */
export function DisplayScreen({ code, onCode }: { code: string | null; onCode: (code: string) => void }) {
  if (!code) return <PickCode onCode={onCode} />;
  return <Board code={code} onCode={onCode} />;
}

/**
 * Browsers mute a page until it's clicked. The display often sits untouched, so show a clear
 * "Enable sound" button until audio is allowed; after that, the normal mute toggle.
 */
function SoundSetup() {
  const [ready, setReady] = useState(audioReady());
  if (ready) return <SoundToggle />;
  return (
    <Button
      variant="secondary"
      class="px-3 py-1.5 text-sm"
      onClick={() => {
        primeAudio();
        setReady(true);
        playJoin(); // short confirmation that sound is on
      }}
    >
      🔔 Enable sound
    </Button>
  );
}

function PickCode({ onCode, error }: { onCode: (code: string) => void; error?: string }) {
  const [code, setCode] = useState('');
  return (
    <main class="flex min-h-dvh items-center justify-center p-6">
      <form
        class="w-full max-w-sm space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) {
            history.replaceState(null, '', `/display?code=${code.trim().toUpperCase()}`);
            onCode(code.trim().toUpperCase());
          }
        }}
      >
        <h1 class="text-2xl font-black">Session display</h1>
        {error && <p class="text-red-300">{error}</p>}
        <input class={`${inputClass} text-center font-mono text-2xl tracking-[0.3em] uppercase`} placeholder="CODE" value={code} onInput={(e) => setCode(e.currentTarget.value)} maxLength={6} autoFocus />
        <Button type="submit" class="w-full">Show</Button>
      </form>
    </main>
  );
}

function Board({ code, onCode }: { code: string; onCode: (code: string) => void }) {
  const { snap, error } = useSpectate(code);
  const url = useJoinUrl(code);
  const now = useServerNow(snap);

  // Audible cues for the big screen: a player joins, a match is ready to approve, a game ends.
  const soundPrev = useRef<{ roster: number; pending: boolean; finished: number } | null>(null);
  useEffect(() => {
    if (!snap) return;
    const cur = { roster: snap.roster.length, pending: !!snap.suggestion, finished: snap.finishedMatches };
    const prev = soundPrev.current;
    soundPrev.current = cur;
    if (!prev) return; // first snapshot: baseline only
    if (cur.roster > prev.roster) playJoin();
    if (cur.pending && !prev.pending) playPending();
    if (cur.finished > prev.finished) playGameOver();
  }, [snap]);

  if (error) return <PickCode onCode={onCode} error={error} />;
  if (!snap) return <main class="flex min-h-dvh items-center justify-center text-2xl text-neutral-400">Connecting…</main>;

  const names = new Map(snap.roster.map((r) => [r.playerId, r.name]));
  const nameOf = (id: string) => names.get(id) ?? '?';
  const byId = new Map(snap.roster.map((r) => [r.playerId, r]));
  const ended = snap.session.status === 'COMPLETED';
  const s = snap.suggestion;
  const upNext = new Set(s ? [...s.teamA, ...s.teamB, s.umpireId] : []);

  return (
    <main class="relative grid min-h-dvh grid-cols-1 gap-6 p-6 lg:grid-cols-[minmax(280px,1fr)_2fr]">
      <div class="absolute right-4 top-4 z-20">
        <SoundSetup />
      </div>
      <aside class="flex flex-col items-center justify-center gap-4 rounded-3xl bg-neutral-900 p-6 text-center">
        <h1 class="text-3xl font-black">{snap.session.name}</h1>
        {(() => {
          const phase = endPhase(snap, now);
          const endsAt = snap.session.endsAt;
          if (phase === 'open') return <p class="text-lg text-neutral-400">Ends at {fmtTime(endsAt!)}</p>;
          if (phase === 'warning')
            return (
              <p class="rounded-xl bg-amber-400/15 px-4 py-2 text-xl font-bold text-amber-200">
                Ends at {fmtTime(endsAt!)} · {leftText(endsAt!, now)}
              </p>
            );
          if (phase === 'timesUp')
            return (
              <p class="rounded-xl bg-amber-400/15 px-4 py-2 text-xl font-bold text-amber-200">
                Time’s up — finishing current matches
              </p>
            );
          return null;
        })()}
        {ended ? (
          <p class="text-xl text-neutral-400">This session has ended. Thanks for playing!</p>
        ) : (
          <>
            <QrCode url={url} class="w-full max-w-xs" />
            <p class="text-xl font-semibold">Scan with your phone camera to join</p>
            <p class="font-mono text-5xl font-black tracking-[0.25em] text-lime-400">{snap.session.joinCode}</p>
            <p class="break-all text-neutral-500">{url}</p>
            <p class="text-sm text-neutral-500">Connect to the venue Wi-Fi first.</p>
            <div class="w-full max-w-sm rounded-2xl border border-amber-400/40 bg-amber-400/10 p-4 text-left">
              <p class="font-semibold text-amber-300">Page won’t open? (“HTTPS-Only” / “not secure”)</p>
              <p class="mt-1 text-sm text-neutral-300">
                The app that opened the link is blocking this local Wi-Fi page. Type the address above into{' '}
                <b>Safari</b> (iPhone) or another browser, or turn off <b>HTTPS-Only Mode</b> /{' '}
                <b>Always Use Secure Connections</b> in that app’s settings.
              </p>
            </div>
            <EndNow joinCode={snap.session.joinCode} liveMatches={snap.courts.filter((c) => c.match).length} />
          </>
        )}
      </aside>

      <section class="space-y-6">
        <div class="grid gap-4 sm:grid-cols-2">
          {snap.courts.map((c) => (
            <div key={c.id} class="rounded-3xl bg-neutral-900 p-5">
              <p class="mb-2 text-sm font-semibold uppercase tracking-wider text-neutral-400">Court {c.courtNumber}</p>
              {c.match ? (
                <div class="space-y-2">
                  {(['A', 'B'] as const).map((t) => (
                    <div key={t} class="flex items-center justify-between gap-3">
                      <span class="truncate text-xl font-semibold">{(t === 'A' ? c.match!.teamA : c.match!.teamB).map(nameOf).join(' & ')}</span>
                      <span class="font-mono text-5xl font-black">{t === 'A' ? c.match!.teamAScore : c.match!.teamBScore}</span>
                    </div>
                  ))}
                  <p class="text-sm text-neutral-500">Umpire: {nameOf(c.match.umpireId)}</p>
                </div>
              ) : (
                <p class="py-6 text-center text-2xl text-neutral-500">Open</p>
              )}
            </div>
          ))}
        </div>

        <div class="rounded-3xl bg-neutral-900 p-5">
          <div class="mb-3 flex items-baseline justify-between">
            <h2 class="text-xl font-bold">Queue</h2>
            <span class="text-neutral-400">
              {snap.roster.length} here · {snap.queue.length} ready
            </span>
          </div>
          {!ended && snap.waitingFor > 0 && (
            <p class="mb-3 text-lg text-amber-300">
              Waiting for {snap.waitingFor} more ready player{snap.waitingFor === 1 ? '' : 's'}
            </p>
          )}
          {snap.queue.length === 0 ? (
            <p class="text-neutral-500">Nobody is ready yet.</p>
          ) : (
            <ol class="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              {snap.queue.map((id, i) => (
                <li key={id} class={`flex items-center gap-3 rounded-xl px-3 py-1.5 text-lg ${upNext.has(id) ? 'bg-lime-400/10' : ''}`}>
                  <span class="w-6 text-right font-mono text-neutral-500">{i + 1}</span>
                  <span class="flex-1 truncate">{nameOf(id)}</span>
                  {upNext.has(id) && <span class="text-sm font-semibold text-lime-400">{id === s?.umpireId ? 'umpire next' : 'up next'}</span>}
                  <span class="text-sm text-neutral-500">{byId.get(id)?.gamesPlayed} played</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </section>
    </main>
  );
}

/** Force-terminate from the laptop. The display isn't signed in, so it asks for the QM PIN. */
function EndNow({ joinCode, liveMatches }: { joinCode: string; liveMatches: number }) {
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setOpen(false);
    setPin('');
    setError(null);
  };

  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} class="mt-2 text-sm text-neutral-500 underline underline-offset-4 hover:text-red-300">
        End session now
      </button>
    );

  return (
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/90 p-6">
      <form
        class="w-full max-w-sm space-y-4 rounded-3xl bg-neutral-900 p-6 text-left"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(null);
          try {
            await api(`/sessions/${joinCode}/terminate`, { pin });
            close(); // the live state flips to "ended" by itself
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <h2 class="text-2xl font-black">End session now?</h2>
        <p class="text-neutral-300">
          This ends the session for everyone immediately.
          {liveMatches > 0 && (
            <>
              {' '}
              <b class="text-amber-300">
                {liveMatches} match{liveMatches === 1 ? '' : 'es'} in progress will be cancelled
              </b>{' '}
              (counted as played, no win or loss).
            </>
          )}
        </p>
        <input
          class={`${inputClass} text-center font-mono text-2xl tracking-[0.3em]`}
          type="password"
          inputMode="numeric"
          placeholder="QM PIN"
          autoComplete="off"
          value={pin}
          onInput={(e) => setPin(e.currentTarget.value)}
          autoFocus
          required
        />
        <ErrorText error={error} />
        <div class="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={close}>Keep playing</Button>
          <Button type="submit" variant="danger" disabled={busy || !pin}>End session</Button>
        </div>
      </form>
    </div>
  );
}
