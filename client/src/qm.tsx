import { useEffect, useState } from 'preact/hooks';
import type { Suggestion } from '../../shared/types';
import { call } from './api';
import { ScoringFields } from './app';
import { endPhase, ExtendControls } from './endtime';
import { FullscreenQr } from './invite';
import type { Ctx } from './session';
import { Button, Card, Field, inputClass, useAction } from './ui';

export function BecomeQm({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState('');
  const [run, busy] = useAction(ctx.showError);
  if (!open)
    return (
      <Button variant="ghost" class="w-full text-sm" onClick={() => setOpen(true)}>
        I’m a Queue Master
      </Button>
    );
  return (
    <Card>
      <form
        class="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => call(ctx.socket.timeout(8000).emitWithAck('qm:unlock', pin)));
        }}
      >
        <input class={inputClass} placeholder="QM PIN" value={pin} onInput={(e) => setPin(e.currentTarget.value)} inputMode="numeric" autoFocus />
        <Button type="submit" disabled={busy || !pin}>Unlock</Button>
      </form>
    </Card>
  );
}

export function QmPanel({ ctx }: { ctx: Ctx }) {
  const { session } = ctx.snap;
  const active = session.status === 'ACTIVE';
  const [qr, setQr] = useState(false);
  return (
    <section class="space-y-2">
      <h2 class="text-sm font-semibold uppercase tracking-wider text-lime-400">Queue Master</h2>
      {active && (
        <div class="grid grid-cols-2 gap-2">
          <Button onClick={() => setQr(true)}>Show join QR</Button>
          <a
            href={`/display?code=${session.joinCode}`}
            target="_blank"
            class="flex items-center justify-center rounded-xl bg-neutral-800 px-4 py-3 text-center font-semibold active:bg-neutral-700"
          >
            Laptop display ↗
          </a>
        </div>
      )}
      {qr && <FullscreenQr joinCode={session.joinCode} sessionName={session.name} onClose={() => setQr(false)} />}
      {active && <NextMatch ctx={ctx} />}
      {active && <LiveMatches ctx={ctx} />}
      <Admin ctx={ctx} />
    </section>
  );
}

function NextMatch({ ctx }: { ctx: Ctx }) {
  const { snap } = ctx;
  const s = snap.suggestion;
  const [draft, setDraft] = useState<Suggestion | null>(s);
  // Reset local swaps whenever the system's suggestion changes.
  const sKey = JSON.stringify(s);
  useEffect(() => setDraft(s), [sKey]);
  const [run, busy] = useAction(ctx.showError);

  if (!s || !draft) {
    const free = snap.courts.some((c) => c.status === 'AVAILABLE');
    return (
      <Card class="text-neutral-400">
        {endPhase(snap, ctx.now) === 'timesUp'
          ? 'Time’s up — no new matches. Extend the session above to keep playing.'
          : !free
          ? 'All courts are in use. The next match will be suggested when one frees up.'
          : `Waiting for ${snap.waitingFor} more ready player${snap.waitingFor === 1 ? '' : 's'} (5 needed: 4 players + 1 umpire).`}
      </Card>
    );
  }

  const ids = [...draft.teamA, ...draft.teamB, draft.umpireId];
  const valid = new Set(ids).size === 5;
  const swapped = JSON.stringify(draft) !== sKey;
  const options = snap.queue;

  const pick = (slot: 'A0' | 'A1' | 'B0' | 'B1' | 'U', id: string) => {
    const d: Suggestion = { ...draft, teamA: [...draft.teamA], teamB: [...draft.teamB] };
    if (slot === 'U') d.umpireId = id;
    else (slot[0] === 'A' ? d.teamA : d.teamB)[Number(slot[1])] = id;
    setDraft(d);
  };

  const Select = ({ slot, value }: { slot: 'A0' | 'A1' | 'B0' | 'B1' | 'U'; value: string }) => (
    <select class={`${inputClass} py-2 text-base`} value={value} onChange={(e) => pick(slot, e.currentTarget.value)}>
      {options.map((id) => (
        <option key={id} value={id}>
          {ctx.nameOf(id)}
        </option>
      ))}
    </select>
  );

  return (
    <Card class="space-y-3 border-2 border-lime-400/40">
      <p class="font-semibold">Next match · Court {ctx.courtOf(draft.courtId)?.courtNumber}</p>
      <div class="grid grid-cols-2 gap-2">
        <Field label="Team A">
          <Select slot="A0" value={draft.teamA[0]} />
          <Select slot="A1" value={draft.teamA[1]} />
        </Field>
        <Field label="Team B">
          <Select slot="B0" value={draft.teamB[0]} />
          <Select slot="B1" value={draft.teamB[1]} />
        </Field>
      </div>
      <Field label="Umpire">
        <Select slot="U" value={draft.umpireId} />
      </Field>
      {!valid && <p class="text-sm text-red-300">Each person can only be in one spot.</p>}
      <div class="flex gap-2">
        {swapped && (
          <Button variant="secondary" onClick={() => setDraft(s)}>
            Reset
          </Button>
        )}
        <Button
          class="flex-1 text-lg"
          disabled={!valid || busy}
          onClick={() => run(() => call(ctx.socket.timeout(8000).emitWithAck('qm:approve', draft)))}
        >
          Approve & Start Match
        </Button>
      </div>
    </Card>
  );
}

function LiveMatches({ ctx }: { ctx: Ctx }) {
  const live = ctx.snap.courts.filter((c) => c.match);
  const [run, busy] = useAction(ctx.showError);
  if (!live.length) return null;
  return (
    <Card class="space-y-2">
      <p class="text-sm text-neutral-400">In progress</p>
      {live.map((c) => (
        <div key={c.id} class="flex items-center justify-between gap-2">
          <span class="truncate text-sm">
            Court {c.courtNumber}: {c.match!.teamAScore}–{c.match!.teamBScore}
          </span>
          <Button
            variant="danger"
            class="px-3 py-1.5 text-sm"
            disabled={busy}
            onClick={() => {
              if (confirm(`Cancel the match on Court ${c.courtNumber}? It still counts as a game played, with no win or loss.`))
                run(() => call(ctx.socket.timeout(8000).emitWithAck('qm:cancelMatch', c.match!.id)));
            }}
          >
            Cancel
          </Button>
        </div>
      ))}
    </Card>
  );
}

function Admin({ ctx }: { ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const { session, courts } = ctx.snap;
  const active = session.status === 'ACTIVE';
  const [rules, setRules] = useState({ pointsToWin: session.pointsToWin, winByTwo: session.winByTwo, pointCap: session.pointCap });
  useEffect(
    () => setRules({ pointsToWin: session.pointsToWin, winByTwo: session.winByTwo, pointCap: session.pointCap }),
    [session.pointsToWin, session.winByTwo, session.pointCap],
  );
  const [run, busy] = useAction(ctx.showError);
  const emit = ctx.socket.timeout(8000);

  if (!open)
    return (
      <Button variant="secondary" class="w-full" onClick={() => setOpen(true)}>
        Courts & settings
      </Button>
    );

  return (
    <Card class="space-y-5">
      {active && (
        <div class="space-y-2">
          <p class="font-semibold">Courts</p>
          <div class="flex flex-wrap gap-2">
            {courts.map((c) => (
              <span key={c.id} class="flex items-center gap-2 rounded-lg bg-neutral-800 px-3 py-1.5">
                Court {c.courtNumber}
                {c.status === 'AVAILABLE' && (
                  <button
                    type="button"
                    aria-label={`Remove court ${c.courtNumber}`}
                    class="text-neutral-400"
                    disabled={busy}
                    onClick={() => run(() => call(emit.emitWithAck('qm:removeCourt', c.id)))}
                  >
                    ✕
                  </button>
                )}
              </span>
            ))}
            <Button variant="secondary" class="py-1.5 text-sm" disabled={busy} onClick={() => run(() => call(emit.emitWithAck('qm:addCourt')))}>
              + Add court
            </Button>
          </div>
        </div>
      )}

      {active && (
        <div class="space-y-2">
          <p class="font-semibold">End time</p>
          <p class="text-sm text-neutral-400">
            {session.endsAt ? `Ends at ${new Date(session.endsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'No end time set — the session won’t close by itself.'}
          </p>
          <ExtendControls endsAt={session.endsAt} now={ctx.now} socket={ctx.socket} onError={ctx.showError} alwaysShowPicker />
        </div>
      )}

      {active && (
        <form
          class="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => call(emit.emitWithAck('qm:settings', rules)));
          }}
        >
          <p class="font-semibold">Scoring</p>
          <Field label="Points to win">
            <input
              class={inputClass}
              type="number"
              min={1}
              max={50}
              value={rules.pointsToWin}
              onInput={(e) => setRules({ ...rules, pointsToWin: Number(e.currentTarget.value) })}
            />
          </Field>
          <ScoringFields winByTwo={rules.winByTwo} pointCap={rules.pointCap} onChange={(winByTwo, pointCap) => setRules({ ...rules, winByTwo, pointCap })} />
          <Button type="submit" variant="secondary" class="w-full" disabled={busy}>
            Save scoring rules
          </Button>
        </form>
      )}

      {active && (
        <Button
          variant="danger"
          class="w-full"
          disabled={busy}
          onClick={() => {
            if (confirm('End this session for everyone?')) run(() => call(emit.emitWithAck('qm:endSession')));
          }}
        >
          End session
        </Button>
      )}
      <Button variant="ghost" class="w-full" onClick={() => setOpen(false)}>
        Close
      </Button>
    </Card>
  );
}
