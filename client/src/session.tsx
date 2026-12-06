import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { CourtView, LiveMatch, Me, PlayerStatus, RosterEntry, SessionSnapshot } from '../../shared/types';
import { call, connectSocket, store, type QSocket } from './api';
import { PendingMatch, QmPanel } from './qm';
import { AppMenu } from './menu';
import { Button, Card, SoundToggle, useAction, useToast } from './ui';
import { EndTimeBanner, endPhase, fmtTime, useServerNow } from './endtime';
import { playGameOver, playJoin, playPending, playReady, playUpChime } from './sound';
import { MyHistorySheet, SessionHistory } from './history';
import { UmpireController } from './umpire';

export interface Ctx {
  snap: SessionSnapshot;
  socket: QSocket;
  me: Me;
  nameOf: (playerId: string) => string;
  courtOf: (courtId: string) => CourtView | undefined;
  showError: (msg: string) => void;
  /** Current time on the server's clock (ms). */
  now: number;
}

export function SessionScreen(props: {
  code: string;
  me: Me;
  refreshMe: () => void;
  onLeave: (error?: string) => void;
  onSignOut: () => void;
}) {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [toast, showError] = useToast();
  const socketRef = useRef<QSocket | null>(null);

  useEffect(() => {
    const s = connectSocket(props.code);
    socketRef.current = s;
    s.on('state', setSnap);
    s.on('joinError', (msg) => {
      s.disconnect();
      props.onLeave(msg);
    });
    s.on('connect', () => setConnected(true));
    s.on('disconnect', () => setConnected(false));
    s.on('connect_error', (err) => {
      setConnected(false);
      if (/sign(ed)? in/i.test(err.message)) {
        s.disconnect();
        props.onSignOut();
      }
    });
    return () => s.disconnect();
  }, [props.code]);

  const mine = snap?.roster.find((r) => r.playerId === props.me.id);
  const status = mine?.status;

  // Buzz + full-screen alert when a match is assigned; refresh career stats after one ends.
  const prevStatus = useRef<PlayerStatus | undefined>(undefined);
  const [alert, setAlert] = useState(false);
  useEffect(() => {
    const prev = prevStatus.current;
    prevStatus.current = status;
    if (!prev || prev === status) return;
    if (status === 'PLAYING' || status === 'UMPIRING') {
      navigator.vibrate?.([300, 120, 300, 120, 300]);
      playUpChime();
      if (status === 'PLAYING') setAlert(true);
    }
    if ((prev === 'PLAYING' || prev === 'UMPIRING') && status === 'RESTING') {
      setAlert(false);
      props.refreshMe();
    }
  }, [status]);

  // Event sounds (join, waiting-for-approval, game ended), edge-detected from the snapshot.
  const soundPrev = useRef<{ roster: number; pending: boolean; finished: number } | null>(null);
  useEffect(() => {
    if (!snap || !mine) return;
    const inPending =
      !!snap.suggestion &&
      (mine.isQm || [...snap.suggestion.teamA, ...snap.suggestion.teamB, snap.suggestion.umpireId].includes(props.me.id));
    const cur = { roster: snap.roster.length, pending: inPending, finished: snap.finishedMatches };
    const prev = soundPrev.current;
    soundPrev.current = cur;
    if (!prev) return; // first snapshot: set the baseline, don't replay history
    if (cur.roster > prev.roster) playJoin();
    if (cur.pending && !prev.pending) playPending();
    if (cur.finished > prev.finished) playGameOver();
  }, [snap]);

  /** Take me off the roster on the server, then go back to the home screen. */
  const leave = async () => {
    const s = socketRef.current;
    if (s?.connected) {
      const r = await s.timeout(5000).emitWithAck('session:leave').catch(() => null);
      if (r && !r.ok) return showError(r.error); // e.g. mid-match
    }
    props.onLeave();
  };

  const now = useServerNow(snap);
  const [codeUnsaved, setCodeUnsaved] = useState(store.codeUnsaved);

  const names = useMemo(() => new Map(snap?.roster.map((r) => [r.playerId, r.name])), [snap]);

  if (!snap || !mine || !socketRef.current)
    return (
      <main class="flex min-h-dvh flex-col items-center justify-center gap-4 p-6 text-neutral-400">
        <p>Connecting to the session…</p>
        <Button variant="ghost" onClick={() => props.onLeave()}>Back</Button>
      </main>
    );

  const ctx: Ctx = {
    snap,
    socket: socketRef.current,
    me: props.me,
    nameOf: (id) => names.get(id) ?? '?',
    courtOf: (id) => snap.courts.find((c) => c.id === id),
    showError,
    now,
  };
  const myCourt = snap.courts.find((c) => c.match && matchHas(c.match, props.me.id));

  if (status === 'UMPIRING' && myCourt?.match)
    return (
      <>
        <UmpireController ctx={ctx} court={myCourt} match={myCourt.match} />
        {!connected && <OfflineBar />}
        {toast}
      </>
    );

  return (
    <main class="mx-auto max-w-md space-y-4 p-4 pb-16">
      <header class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <h1 class="truncate text-xl font-black leading-tight">
            {snap.session.name}
            {mine.isQm && <span class="ml-2 rounded bg-lime-400 px-1.5 py-0.5 align-middle text-xs font-bold text-neutral-950">QM</span>}
          </h1>
          <p class="text-sm text-neutral-400">
            Code <span class="font-mono text-neutral-200">{snap.session.joinCode}</span>
            {snap.session.endsAt && snap.session.status === 'ACTIVE' && <> · ends {fmtTime(snap.session.endsAt)}</>}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1">
          <SoundToggle />
          <AppMenu ctx={ctx} mine={mine} refreshMe={props.refreshMe} onLeave={leave} onSignOut={props.onSignOut} />
        </div>
      </header>

      {codeUnsaved && (
        <Card class="space-y-3 border-2 border-amber-400/60">
          <p class="font-semibold">Save your player code</p>
          <p class="text-center font-mono text-3xl font-black tracking-widest text-amber-300">{props.me.recoveryCode}</p>
          <p class="text-sm text-neutral-400">
            Screenshot this. It’s how you get your profile and stats back on another phone or after clearing your browser.
          </p>
          <Button
            variant="secondary"
            class="w-full"
            onClick={() => {
              store.codeUnsaved = false;
              setCodeUnsaved(false);
            }}
          >
            I saved it
          </Button>
        </Card>
      )}

      {!connected && <OfflineBar />}
      <EndTimeBanner snap={snap} now={now} isQm={mine.isQm} socket={socketRef.current} onError={showError} />
      {snap.session.status === 'COMPLETED' && (
        <Card class="bg-neutral-800 text-center">This session has ended. Thanks for playing!</Card>
      )}

      {mine.isQm && snap.session.status === 'ACTIVE' && <PendingMatch ctx={ctx} />}
      <MyCard ctx={ctx} mine={mine} court={myCourt} />
      {mine.isQm && <QmPanel ctx={ctx} />}
      <Courts ctx={ctx} />
      <SessionHistory ctx={ctx} />
      <Roster ctx={ctx} />

      {alert && myCourt?.match && <MatchAlert ctx={ctx} court={myCourt} match={myCourt.match} onClose={() => setAlert(false)} />}
      {toast}
    </main>
  );
}

const matchHas = (m: LiveMatch, id: string) => m.umpireId === id || m.teamA.includes(id) || m.teamB.includes(id);

function OfflineBar() {
  return (
    <div class="fixed inset-x-0 top-0 z-40 bg-amber-500 py-1 text-center text-sm font-semibold text-neutral-950">
      Reconnecting… your taps will sync when you’re back
    </div>
  );
}

function MyCard({ ctx, mine, court }: { ctx: Ctx; mine: RosterEntry; court?: CourtView }) {
  const { snap, me } = ctx;
  const [run, busy] = useAction(ctx.showError);
  const setReady = (ready: boolean) => {
    if (ready) playReady();
    return run(() => call(ctx.socket.timeout(8000).emitWithAck('player:ready', ready)));
  };
  const ended = snap.session.status !== 'ACTIVE';
  const [history, setHistory] = useState(false);

  const stats = (
    <div class="space-y-2">
      <div class="grid grid-cols-3 gap-2 text-center">
        <Stat label="Games tonight" value={mine.gamesPlayed} />
        <Stat label="Career W–L" value={`${me.totalWins}–${me.totalLosses}`} />
        <Stat label="Streak" value={me.currentStreak > 0 ? `W${me.currentStreak}` : me.currentStreak < 0 ? `L${-me.currentStreak}` : '–'} />
      </div>
      <Button variant="ghost" class="w-full py-1 text-sm" onClick={() => setHistory(true)}>
        My match history
      </Button>
      {history && <MyHistorySheet meId={me.id} onClose={() => setHistory(false)} />}
    </div>
  );

  if (mine.status === 'PLAYING' && court?.match) {
    const m = court.match;
    const myTeam = m.teamA.includes(me.id) ? m.teamA : m.teamB;
    const partner = myTeam.find((p) => p !== me.id)!;
    const opponents = myTeam === m.teamA ? m.teamB : m.teamA;
    return (
      <Card class="space-y-2 border-2 border-lime-400">
        <p class="text-sm font-semibold uppercase tracking-wider text-lime-400">You’re playing · Court {court.courtNumber}</p>
        <p class="text-lg">
          You & <b>{ctx.nameOf(partner)}</b> vs <b>{ctx.nameOf(opponents[0])}</b> & <b>{ctx.nameOf(opponents[1])}</b>
        </p>
        <p class="text-sm text-neutral-400">Umpire: {ctx.nameOf(m.umpireId)}</p>
        <p class="text-center font-mono text-4xl font-black">
          {myTeam === m.teamA ? `${m.teamAScore} – ${m.teamBScore}` : `${m.teamBScore} – ${m.teamAScore}`}
        </p>
      </Card>
    );
  }

  if (mine.status === 'READY') return <SearchingPanel ctx={ctx} mine={mine} disabled={busy || ended} onCancel={() => setReady(false)} />;

  return (
    <Card class="space-y-4">
      {mine.priorityNext && (
        <p class="rounded-lg bg-lime-400/10 px-3 py-2 text-center text-sm text-lime-300">
          You umpired when it was your turn — you’ll go first next time you’re ready.
        </p>
      )}
      <button
        type="button"
        disabled={busy || ended}
        onClick={() => setReady(true)}
        class="w-full rounded-2xl bg-lime-400 py-10 text-2xl font-black text-neutral-950 shadow-lg shadow-lime-400/20 active:bg-lime-300 disabled:opacity-40"
      >
        I AM READY TO PLAY
      </button>
      {stats}
    </Card>
  );
}

/** Elapsed whole seconds since the player went READY, on the server's clock, ticking locally. */
function useQueueTimer(serverNow: number, readySince: string | null): number {
  const [localNow, setLocalNow] = useState(Date.now());
  const offset = useRef(serverNow - Date.now()); // server clock minus this phone's clock
  useEffect(() => {
    const t = setInterval(() => setLocalNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  if (!readySince) return 0;
  return Math.max(0, Math.floor((localNow + offset.current - Date.parse(readySince)) / 1000));
}

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** "Finding a match" takeover with a live wait timer; live courts stay visible below it. */
function SearchingPanel({ ctx, mine, disabled, onCancel }: { ctx: Ctx; mine: RosterEntry; disabled: boolean; onCancel: () => void }) {
  const elapsed = useQueueTimer(ctx.now, mine.readySince);
  const inMatch = !!ctx.snap.suggestion && [...ctx.snap.suggestion.teamA, ...ctx.snap.suggestion.teamB, ctx.snap.suggestion.umpireId].includes(ctx.me.id);
  return (
    <Card class="relative overflow-hidden border-2 border-lime-400/40 bg-gradient-to-b from-lime-400/10 to-transparent">
      <div class="flex flex-col items-center gap-4 py-6">
        <span class={`size-14 rounded-full border-4 border-neutral-700 ${inMatch ? 'border-t-lime-400' : 'border-t-lime-400 animate-spin'}`} />
        <p class="text-xs font-bold uppercase tracking-[0.3em] text-lime-400">{inMatch ? 'Match found' : 'Searching for a match'}</p>
        <p class="font-mono text-6xl font-black tabular-nums leading-none">{mmss(elapsed)}</p>
        <p class="px-2 text-center text-neutral-300">{queueMessage(ctx, ctx.me.id)}</p>
      </div>
      <Button variant="secondary" class="w-full" disabled={disabled} onClick={onCancel}>
        Cancel — rest instead
      </Button>
    </Card>
  );
}

function queueMessage({ snap, courtOf, now }: Ctx, myId: string): string {
  if (endPhase(snap, now) === 'timesUp') return 'Time’s up — no new matches unless a QM extends the session';
  const s = snap.suggestion;
  if (s) {
    const n = courtOf(s.courtId)?.courtNumber;
    if (s.umpireId === myId) return `You’ll umpire the next match on Court ${n} — waiting for QM approval`;
    if ([...s.teamA, ...s.teamB].includes(myId)) return `You’re in the next match on Court ${n} — waiting for QM approval`;
  }
  if (snap.waitingFor > 0)
    return `Waiting for ${snap.waitingFor} more player${snap.waitingFor === 1 ? '' : 's'} to be ready`;
  const pos = snap.queue.indexOf(myId) + 1;
  return `You are #${pos} in line for the next open court`;
}

function Stat(props: { label: string; value: string | number }) {
  return (
    <div class="rounded-xl bg-neutral-950 py-2">
      <div class="text-xl font-bold">{props.value}</div>
      <div class="text-xs text-neutral-400">{props.label}</div>
    </div>
  );
}

function Courts({ ctx }: { ctx: Ctx }) {
  return (
    <section class="space-y-2">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">Courts</h2>
      {ctx.snap.courts.map((c) => (
        <Card key={c.id} class="flex items-center gap-3">
          <div class="flex size-12 shrink-0 items-center justify-center rounded-xl bg-neutral-800 text-xl font-black">{c.courtNumber}</div>
          {c.match ? (
            <div class="min-w-0 flex-1">
              <div class="flex items-center justify-between gap-2">
                <span class="truncate">{c.match.teamA.map(ctx.nameOf).join(' & ')}</span>
                <span class="font-mono text-2xl font-black">{c.match.teamAScore}</span>
              </div>
              <div class="flex items-center justify-between gap-2">
                <span class="truncate">{c.match.teamB.map(ctx.nameOf).join(' & ')}</span>
                <span class="font-mono text-2xl font-black">{c.match.teamBScore}</span>
              </div>
              <div class="text-xs text-neutral-500">Umpire: {ctx.nameOf(c.match.umpireId)}</div>
            </div>
          ) : (
            <span class="text-neutral-400">Open</span>
          )}
        </Card>
      ))}
    </section>
  );
}

function Roster({ ctx }: { ctx: Ctx }) {
  const { snap } = ctx;
  const byId = new Map(snap.roster.map((r) => [r.playerId, r]));
  const resting = snap.roster.filter((r) => r.status === 'RESTING');
  return (
    <section class="space-y-2">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">Queue ({snap.queue.length} ready)</h2>
      {snap.queue.length === 0 ? (
        <p class="text-sm text-neutral-500">Nobody is ready yet.</p>
      ) : (
        <ol class="space-y-1">
          {snap.queue.map((id, i) => {
            const r = byId.get(id)!;
            return (
              <li key={id} class={`flex items-center gap-3 rounded-xl px-3 py-2 ${id === ctx.me.id ? 'bg-lime-400/10' : 'bg-neutral-900'}`}>
                <span class="w-6 text-right font-mono text-neutral-500">{i + 1}</span>
                <span class="flex-1 truncate">
                  {r.name}
                  {r.priorityNext && <span title="Umpired on their turn" class="ml-1 text-lime-400">★</span>}
                </span>
                <span class="text-sm text-neutral-400">{r.gamesPlayed} played</span>
              </li>
            );
          })}
        </ol>
      )}
      {resting.length > 0 && (
        <p class="text-sm text-neutral-500">
          Resting: {resting.map((r) => `${r.name} (${r.gamesPlayed})`).join(', ')}
        </p>
      )}
    </section>
  );
}

function MatchAlert({ ctx, court, match, onClose }: { ctx: Ctx; court: CourtView; match: LiveMatch; onClose: () => void }) {
  const myTeam = match.teamA.includes(ctx.me.id) ? match.teamA : match.teamB;
  const opponents = myTeam === match.teamA ? match.teamB : match.teamA;
  const partner = myTeam.find((p) => p !== ctx.me.id)!;
  return (
    <button type="button" onClick={onClose} class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-lime-400 p-8 text-center text-neutral-950">
      <p class="text-5xl font-black leading-none">COURT {court.courtNumber}</p>
      <p class="text-4xl font-black">YOU’RE UP!</p>
      <p class="text-xl">
        You & <b>{ctx.nameOf(partner)}</b>
        <br />vs<br />
        <b>{ctx.nameOf(opponents[0])}</b> & <b>{ctx.nameOf(opponents[1])}</b>
      </p>
      <p>Umpire: <b>{ctx.nameOf(match.umpireId)}</b></p>
      <p class="text-sm opacity-70">Tap anywhere to close</p>
    </button>
  );
}
