import { useState } from 'preact/hooks';
import type { RosterEntry } from '../../shared/types';
import { call } from './api';
import { MyHistorySheet } from './history';
import type { Ctx } from './session';
import { Avatar, Button, Field, inputClass, useAction } from './ui';

type View = 'menu' | 'profile' | 'code' | 'qm' | 'history';

/** Hamburger menu: profile, player code, become QM, leave and sign out — keeps the header uncluttered. */
export function AppMenu(props: {
  ctx: Ctx;
  mine: RosterEntry;
  refreshMe: () => void;
  onLeave: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>('menu');
  const close = () => {
    setOpen(false);
    setView('menu');
  };

  return (
    <>
      <button
        type="button"
        aria-label="Menu"
        onClick={() => setOpen(true)}
        class="grid size-9 place-items-center rounded-lg text-neutral-300 active:bg-neutral-800"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" class="size-6">
          <path d="M4 6h16M4 12h16M4 18h16" />
        </svg>
      </button>

      {open && (
        <div class="fixed inset-0 z-50 flex justify-end bg-neutral-950/60" onClick={close}>
          <div class="h-full w-full max-w-xs overflow-y-auto bg-neutral-900 p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            {view === 'menu' && <MenuList {...props} setView={setView} close={close} />}
            {view === 'profile' && <Profile ctx={props.ctx} mine={props.mine} refreshMe={props.refreshMe} back={() => setView('menu')} />}
            {view === 'code' && <CodeView ctx={props.ctx} back={() => setView('menu')} />}
            {view === 'qm' && <BecomeQmView ctx={props.ctx} onDone={close} back={() => setView('menu')} />}
            {view === 'history' && <MyHistorySheet meId={props.ctx.me.id} onClose={() => setView('menu')} />}
          </div>
        </div>
      )}
    </>
  );
}

function Header({ title, back }: { title: string; back: () => void }) {
  return (
    <div class="mb-4 flex items-center gap-2">
      <button type="button" aria-label="Back" onClick={back} class="grid size-8 place-items-center rounded-lg text-neutral-300 active:bg-neutral-800">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-5">
          <path d="m15 18-6-6 6-6" />
        </svg>
      </button>
      <h2 class="text-lg font-black">{title}</h2>
    </div>
  );
}

function Row({ onClick, children, danger }: { onClick: () => void; children: preact.ComponentChildren; danger?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      class={`flex w-full items-center justify-between rounded-xl px-4 py-3 text-left font-semibold active:bg-neutral-800 ${danger ? 'text-red-300' : 'text-neutral-100'}`}
    >
      {children}
      <span class="text-neutral-600">›</span>
    </button>
  );
}

function MenuList({ ctx, mine, onLeave, onSignOut, setView, close }: {
  ctx: Ctx;
  mine: RosterEntry;
  onLeave: () => void;
  onSignOut: () => void;
  setView: (v: View) => void;
  close: () => void;
}) {
  const active = ctx.snap.session.status === 'ACTIVE';
  return (
    <div class="space-y-1">
      <div class="mb-3 flex items-center justify-between">
        <h2 class="text-lg font-black">Menu</h2>
        <button type="button" aria-label="Close" onClick={close} class="grid size-8 place-items-center rounded-lg text-neutral-400 active:bg-neutral-800">✕</button>
      </div>

      <button type="button" onClick={() => setView('profile')} class="mb-2 flex w-full items-center gap-3 rounded-2xl bg-neutral-950 p-3 text-left active:bg-neutral-800">
        <Avatar name={ctx.me.name} class="size-12 text-base" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-lg font-bold">{ctx.me.name}</span>
          <span class="block text-sm text-neutral-400">
            {mine.isQm ? 'Queue Master · ' : ''}View profile
          </span>
        </span>
        <span class="text-neutral-600">›</span>
      </button>

      <Row onClick={() => setView('history')}>Match history</Row>
      <Row onClick={() => setView('code')}>My player code</Row>
      {active && !mine.isQm && <Row onClick={() => setView('qm')}>I’m a Queue Master</Row>}
      <div class="my-2 border-t border-neutral-800" />
      <Row onClick={onLeave} danger>Leave session</Row>
      <Row onClick={onSignOut} danger>Sign out</Row>
    </div>
  );
}

function Profile({ ctx, mine, refreshMe, back }: { ctx: Ctx; mine: RosterEntry; refreshMe: () => void; back: () => void }) {
  const { me } = ctx;
  const [name, setName] = useState(me.name);
  const [saved, setSaved] = useState(false);
  const [run, busy] = useAction(ctx.showError);
  const dirty = name.trim() && name.trim() !== me.name;

  const save = (e: Event) => {
    e.preventDefault();
    run(async () => {
      await call(ctx.socket.timeout(8000).emitWithAck('profile:rename', name.trim()));
      refreshMe();
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    });
  };

  const streak = me.currentStreak > 0 ? `W${me.currentStreak}` : me.currentStreak < 0 ? `L${-me.currentStreak}` : '–';
  return (
    <div>
      <Header title="Profile" back={back} />
      <div class="flex flex-col items-center gap-3">
        <Avatar name={me.name} class="size-20 text-2xl" />
        {mine.isQm && <span class="rounded bg-lime-400 px-2 py-0.5 text-xs font-bold text-neutral-950">QUEUE MASTER</span>}
      </div>
      <form class="mt-4 space-y-2" onSubmit={save}>
        <Field label="Display name">
          <input class={inputClass} value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={40} required />
        </Field>
        <Button type="submit" class="w-full" disabled={busy || !dirty}>
          {saved ? 'Saved ✓' : 'Save name'}
        </Button>
      </form>

      <div class="mt-5 grid grid-cols-3 gap-2 text-center">
        <Stat label="Tonight" value={mine.gamesPlayed} />
        <Stat label="Career W–L" value={`${me.totalWins}–${me.totalLosses}`} />
        <Stat label="Streak" value={streak} />
      </div>
      <p class="mt-2 text-center text-sm text-neutral-500">{me.totalGamesPlayed} games all-time</p>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div class="rounded-xl bg-neutral-950 py-2">
      <div class="text-xl font-bold">{value}</div>
      <div class="text-xs text-neutral-400">{label}</div>
    </div>
  );
}

function CodeView({ ctx, back }: { ctx: Ctx; back: () => void }) {
  return (
    <div>
      <Header title="My player code" back={back} />
      <div class="rounded-2xl bg-neutral-950 p-5 text-center">
        <p class="font-mono text-4xl font-black tracking-widest text-amber-300">{ctx.me.recoveryCode}</p>
      </div>
      <p class="mt-3 text-sm text-neutral-400">
        Screenshot this. Enter it under <b>“Played before?”</b> to get your profile and stats back on another phone or
        after clearing your browser.
      </p>
    </div>
  );
}

function BecomeQmView({ ctx, onDone, back }: { ctx: Ctx; onDone: () => void; back: () => void }) {
  const [pin, setPin] = useState('');
  const [run, busy] = useAction(ctx.showError);
  return (
    <div>
      <Header title="Queue Master" back={back} />
      <p class="mb-3 text-sm text-neutral-400">Enter the session’s QM PIN to approve matches, manage courts and settings.</p>
      <form
        class="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await call(ctx.socket.timeout(8000).emitWithAck('qm:unlock', pin));
            onDone();
          });
        }}
      >
        <input class={inputClass} placeholder="QM PIN" value={pin} onInput={(e) => setPin(e.currentTarget.value)} inputMode="numeric" autoFocus />
        <Button type="submit" class="w-full" disabled={busy || !pin}>Unlock</Button>
      </form>
    </div>
  );
}
