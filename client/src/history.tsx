import { useEffect, useState } from 'preact/hooks';
import type { MatchDetail, MatchSummary, ScoreEventView } from '../../shared/types';
import { api } from './api';
import type { Ctx } from './session';
import { Button } from './ui';

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const date = (iso: string) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric' });
const minutes = (m: MatchSummary) =>
  m.endedAt ? Math.max(1, Math.round((Date.parse(m.endedAt) - Date.parse(m.startedAt)) / 60_000)) : null;
const names = (team: { name: string }[]) => team.map((p) => p.name).join(' & ');

/** Fetch JSON, refetching whenever `deps` change. */
function useFetch<T>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!path) return;
    let live = true;
    api<T>(path)
      .then((d) => live && (setData(d), setError(null)))
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [path, ...deps]);
  return { data, error };
}

/** "Matches tonight" section of the session screen. */
export function SessionHistory({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useFetch<MatchSummary[]>(`/sessions/${ctx.snap.session.joinCode}/matches`, [ctx.snap.finishedMatches]);
  if (ctx.snap.finishedMatches === 0) return null;
  return (
    <section class="space-y-2">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-neutral-400">Matches tonight ({ctx.snap.finishedMatches})</h2>
      {error && <p class="text-sm text-red-300">{error}</p>}
      <MatchList matches={data ?? []} onOpen={setOpen} />
      {open && <MatchSheet matchId={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

/** Full-screen sheet with the signed-in player's matches across all sessions. */
export function MyHistorySheet({ meId, onClose }: { meId: string; onClose: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const { data, error } = useFetch<MatchSummary[]>('/me/matches');
  return (
    <Sheet title="My matches" onClose={onClose}>
      {error && <p class="text-red-300">{error}</p>}
      {data && data.length === 0 && <p class="text-neutral-400">No finished matches yet.</p>}
      <MatchList matches={data ?? []} onOpen={setOpen} meId={meId} showSession />
      {open && <MatchSheet matchId={open} onClose={() => setOpen(null)} />}
    </Sheet>
  );
}

function MatchList({ matches, onOpen, meId, showSession }: { matches: MatchSummary[]; onOpen: (id: string) => void; meId?: string; showSession?: boolean }) {
  return (
    <ul class="space-y-2">
      {matches.map((m) => {
        const myTeam = meId ? (m.teamA.some((p) => p.id === meId) ? 'A' : m.teamB.some((p) => p.id === meId) ? 'B' : null) : null;
        const result = m.status === 'CANCELLED' ? 'Cancelled' : myTeam ? (m.winner === myTeam ? 'Won' : 'Lost') : null;
        return (
          <li key={m.id}>
            <button type="button" onClick={() => onOpen(m.id)} class="w-full rounded-2xl bg-neutral-900 p-3 text-left active:bg-neutral-800">
              <div class="mb-1 flex items-center justify-between text-xs text-neutral-400">
                <span>
                  {showSession ? `${date(m.startedAt)} · ${m.sessionName} · ` : ''}Court {m.courtNumber} · {time(m.startedAt)}
                  {minutes(m) ? ` · ${minutes(m)} min` : ''}
                </span>
                {result && (
                  <span
                    class={`rounded px-1.5 py-0.5 font-bold ${
                      result === 'Won' ? 'bg-lime-400 text-neutral-950' : result === 'Lost' ? 'bg-neutral-700' : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {result}
                  </span>
                )}
              </div>
              <TeamLine team={names(m.teamA)} score={m.teamAScore} won={m.winner === 'A'} />
              <TeamLine team={names(m.teamB)} score={m.teamBScore} won={m.winner === 'B'} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function TeamLine({ team, score, won }: { team: string; score: number; won: boolean }) {
  return (
    <div class={`flex items-center justify-between gap-2 ${won ? 'font-bold text-neutral-100' : 'text-neutral-300'}`}>
      <span class="truncate">
        {won && <span class="mr-1 text-lime-400">●</span>}
        {team}
      </span>
      <span class="font-mono text-xl">{score}</span>
    </div>
  );
}

/** What changed between two consecutive scores, for the point log. */
function describe(prev: { teamAScore: number; teamBScore: number }, e: ScoreEventView): { label: string; kind: 'A' | 'B' | 'undo' | 'set' } {
  const da = e.teamAScore - prev.teamAScore;
  const db = e.teamBScore - prev.teamBScore;
  if (da === 1 && db === 0) return { label: 'Team A point', kind: 'A' };
  if (db === 1 && da === 0) return { label: 'Team B point', kind: 'B' };
  if (da + db < 0) return { label: 'Undo', kind: 'undo' };
  return { label: `Score set to ${e.teamAScore}–${e.teamBScore}`, kind: 'set' };
}

function MatchSheet({ matchId, onClose }: { matchId: string; onClose: () => void }) {
  const { data: m, error } = useFetch<MatchDetail>(`/matches/${matchId}`);
  return (
    <Sheet title="Match" onClose={onClose}>
      {error && <p class="text-red-300">{error}</p>}
      {!m ? (
        !error && <p class="text-neutral-400">Loading…</p>
      ) : (
        <div class="space-y-4">
          <div class="rounded-2xl bg-neutral-900 p-4">
            <p class="mb-2 text-sm text-neutral-400">
              {m.sessionName} · Court {m.courtNumber} · {time(m.startedAt)}
              {minutes(m) ? ` · ${minutes(m)} min` : ''}
              {m.status === 'CANCELLED' && <span class="ml-2 text-amber-300">Cancelled</span>}
            </p>
            <TeamLine team={names(m.teamA)} score={m.teamAScore} won={m.winner === 'A'} />
            <TeamLine team={names(m.teamB)} score={m.teamBScore} won={m.winner === 'B'} />
            <p class="mt-2 text-sm text-neutral-500">Umpire: {m.umpire.name}</p>
          </div>

          <div>
            <h3 class="mb-2 text-sm font-semibold uppercase tracking-wider text-neutral-400">Score log ({m.events.length})</h3>
            {m.events.length === 0 ? (
              <p class="text-neutral-500">No points were recorded.</p>
            ) : (
              <ol class="space-y-1">
                {m.events.map((e, i) => {
                  const d = describe(i === 0 ? { teamAScore: 0, teamBScore: 0 } : m.events[i - 1], e);
                  return (
                    <li
                      key={i}
                      class={`flex items-center gap-3 rounded-lg px-3 py-1.5 ${d.kind === 'undo' ? 'bg-amber-500/10 text-amber-200' : 'bg-neutral-900'}`}
                    >
                      <span
                        class={`size-2 shrink-0 rounded-full ${d.kind === 'A' ? 'bg-sky-500' : d.kind === 'B' ? 'bg-orange-500' : 'bg-neutral-500'}`}
                      />
                      <span class="flex-1 text-sm">{d.label}</span>
                      <span class="font-mono font-bold">
                        {e.teamAScore}–{e.teamBScore}
                      </span>
                      <span class="w-16 text-right text-xs text-neutral-500">{time(e.at)}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: preact.ComponentChildren }) {
  return (
    <div class="fixed inset-0 z-50 overflow-y-auto bg-neutral-950">
      <div class="mx-auto max-w-md space-y-4 p-4 pb-16">
        <div class="flex items-center justify-between">
          <h2 class="text-xl font-black">{title}</h2>
          <Button variant="secondary" class="px-3 py-1.5 text-sm" onClick={onClose}>
            Close
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}
