import { useEffect, useRef, useState } from 'preact/hooks';
import { canScore, isWon, type ScoringRules } from '../../shared/scoring';
import type { CourtView, LiveMatch } from '../../shared/types';
import { call } from './api';
import type { Ctx } from './session';
import { Button, useAction } from './ui';

interface Score {
  a: number;
  b: number;
  /** score_version this local score corresponds to once the server has applied it. */
  v: number;
}

/**
 * Live scoreboard controller (spec §7 UMPIRING). Optimistic: taps update locally at once and
 * are sent as absolute scores with the version they build on; the server rejects out-of-date
 * ones (STALE) and we resync from its state.
 */
export function UmpireController({ ctx, court, match }: { ctx: Ctx; court: CourtView; match: LiveMatch }) {
  const { session } = ctx.snap;
  const rules: ScoringRules = { pointsToWin: session.pointsToWin, winByTwo: session.winByTwo, pointCap: session.pointCap };

  const local = useRef<Score>({ a: match.teamAScore, b: match.teamBScore, v: match.scoreVersion });
  const history = useRef<Array<{ a: number; b: number }>>([]);
  const [, rerender] = useState(0);
  const set = (s: Score) => {
    local.current = s;
    rerender((n) => n + 1);
  };

  // Adopt the server's score whenever it has caught up with (or moved past) ours.
  const adoptServer = () => set({ a: match.teamAScore, b: match.teamBScore, v: match.scoreVersion });
  const resyncNext = useRef(false);
  useEffect(() => {
    if (resyncNext.current || match.scoreVersion >= local.current.v) {
      resyncNext.current = false;
      if (match.scoreVersion > local.current.v) history.current = []; // someone else changed it
      adoptServer();
    }
  }, [match.scoreVersion, match.teamAScore, match.teamBScore]);

  const send = (a: number, b: number) => {
    const base = local.current.v;
    set({ a, b, v: base + 1 });
    navigator.vibrate?.(25);
    ctx.socket
      .timeout(10_000)
      .emitWithAck('umpire:score', { matchId: match.id, teamAScore: a, teamBScore: b, baseVersion: base })
      .then((r) => {
        if (r.ok) return;
        if (r.error !== 'STALE') ctx.showError(r.error);
        // Server already pushed its current state; take it.
        resyncNext.current = true;
        adoptServer();
      })
      .catch(() => {
        // Timed out: the packet is buffered and will be sent on reconnect. Keep the local score.
      });
  };

  const point = (team: 'a' | 'b') => {
    const { a, b } = local.current;
    if (!canScore(a, b, rules)) return;
    history.current.push({ a, b });
    send(team === 'a' ? a + 1 : a, team === 'b' ? b + 1 : b);
  };

  const undo = () => {
    const prev = history.current.pop();
    if (prev) send(prev.a, prev.b);
  };

  const [run, busy] = useAction(ctx.showError);
  const { a, b } = local.current;
  const won = isWon(a, b, rules);
  const submit = () =>
    run(() =>
      call(ctx.socket.timeout(10_000).emitWithAck('umpire:submit', { matchId: match.id, teamAScore: a, teamBScore: b })),
    );

  const ruleText = `First to ${rules.pointsToWin}${rules.winByTwo ? `, win by 2${rules.pointCap ? `, cap ${rules.pointCap}` : ''}` : ''}`;
  const winnerNames = (a > b ? match.teamA : match.teamB).map(ctx.nameOf).join(' & ');

  return (
    <main class="flex h-dvh flex-col bg-neutral-950 select-none">
      <header class="flex items-center justify-between px-4 py-2 text-sm">
        <span class="font-bold">Court {court.courtNumber} · You’re umpiring</span>
        <span class="text-neutral-400">{ruleText}</span>
      </header>

      <div class="grid flex-1 grid-rows-2 gap-2 px-2 landscape:grid-cols-2 landscape:grid-rows-1">
        <TeamPad label="TEAM A" names={match.teamA.map(ctx.nameOf)} score={a} disabled={won} color="bg-sky-600 active:bg-sky-500" onTap={() => point('a')} />
        <TeamPad label="TEAM B" names={match.teamB.map(ctx.nameOf)} score={b} disabled={won} color="bg-orange-600 active:bg-orange-500" onTap={() => point('b')} />
      </div>

      <footer class="space-y-2 p-2">
        {won && (
          <p class="rounded-xl bg-lime-400 px-3 py-2 text-center font-bold text-neutral-950">
            Game! {winnerNames} win {Math.max(a, b)}–{Math.min(a, b)}. Submit to finish.
          </p>
        )}
        <div class="grid grid-cols-2 gap-2">
          <Button variant="secondary" class="py-4" disabled={history.current.length === 0} onClick={undo}>
            Undo last point
          </Button>
          <Button class="py-4" disabled={!won || busy} onClick={submit}>
            End match & submit
          </Button>
        </div>
      </footer>
    </main>
  );
}

function TeamPad(props: { label: string; names: string[]; score: number; disabled: boolean; color: string; onTap: () => void }) {
  return (
    <button
      type="button"
      disabled={props.disabled}
      onClick={props.onTap}
      class={`flex flex-col items-center justify-center rounded-3xl text-white disabled:opacity-60 ${props.color}`}
    >
      <span class="text-sm font-semibold tracking-widest opacity-80">{props.label}</span>
      <span class="truncate px-4 text-lg font-semibold">{props.names.join(' & ')}</span>
      <span class="font-mono text-8xl font-black leading-none">{props.score}</span>
      {!props.disabled && <span class="mt-2 text-xl font-black">+1</span>}
    </button>
  );
}
