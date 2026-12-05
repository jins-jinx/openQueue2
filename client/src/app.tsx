import { useEffect, useState } from 'preact/hooks';
import type { AuthResult, Me } from '../../shared/types';
import { api, ApiError, store } from './api';
import { SessionScreen } from './session';
import { Button, ErrorText, Field, inputClass } from './ui';

type Phase = { kind: 'loading' } | { kind: 'auth' } | { kind: 'lobby'; error?: string } | { kind: 'session'; code: string };

/** A ?code=XXXXXX in the URL (from the session QR) wins over the remembered code. */
function takeUrlCode(): string | null {
  const code = new URLSearchParams(location.search).get('code');
  if (code) {
    store.joinCode = code.toUpperCase();
    history.replaceState(null, '', location.pathname);
  }
  return store.joinCode;
}

export function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [phase, setPhase] = useState<Phase>({ kind: 'loading' });
  const [bootError, setBootError] = useState<string | null>(null);

  const afterSignIn = (player: Me) => {
    setMe(player);
    const code = takeUrlCode();
    setPhase(code ? { kind: 'session', code } : { kind: 'lobby' });
  };

  const boot = () => {
    setBootError(null);
    if (!store.token) return setPhase({ kind: 'auth' });
    api<Me>('/me')
      .then(afterSignIn)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          store.token = null;
          setPhase({ kind: 'auth' });
        } else setBootError(e.message);
      });
  };

  useEffect(boot, []);

  const signOut = () => {
    store.token = null;
    store.joinCode = null;
    setMe(null);
    setPhase({ kind: 'auth' });
  };

  if (bootError)
    return (
      <Shell>
        <ErrorText error={bootError} />
        <Button onClick={boot}>Try again</Button>
      </Shell>
    );
  if (phase.kind === 'loading') return <Shell><p class="text-neutral-400">Loading…</p></Shell>;
  if (phase.kind === 'auth')
    return (
      <AuthScreen
        onDone={(r) => {
          store.token = r.token;
          afterSignIn(r.player);
        }}
      />
    );
  if (phase.kind === 'lobby' || !me)
    return (
      <Lobby
        me={me!}
        error={phase.kind === 'lobby' ? phase.error : undefined}
        onJoin={(code) => {
          store.joinCode = code;
          setPhase({ kind: 'session', code });
        }}
        onSignOut={signOut}
      />
    );
  return (
    <SessionScreen
      key={phase.code}
      code={phase.code}
      me={me}
      refreshMe={() => api<Me>('/me').then(setMe).catch(() => {})}
      onLeave={(error) => {
        store.joinCode = null;
        setPhase({ kind: 'lobby', error });
      }}
      onSignOut={signOut}
    />
  );
}

function Shell(props: { children: preact.ComponentChildren }) {
  return <main class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">{props.children}</main>;
}

function AuthScreen({ onDone }: { onDone: (r: AuthResult) => void }) {
  const [mode, setMode] = useState<'new' | 'recover'>('new');
  const [name, setName] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onDone(
        mode === 'new'
          ? await api<AuthResult>('/register', { name, employeeId })
          : await api<AuthResult>('/recover', { employeeId }),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h1 class="text-4xl font-black tracking-tight">
        open<span class="text-lime-400">Queue</span>
      </h1>
      <p class="text-neutral-400">Fair rotation and live scores for badminton night.</p>
      <form class="space-y-4" onSubmit={submit}>
        {mode === 'new' && (
          <Field label="Your name">
            <input class={inputClass} value={name} onInput={(e) => setName(e.currentTarget.value)} autoComplete="nickname" required maxLength={40} />
          </Field>
        )}
        <Field label="Employee ID" hint={mode === 'new' ? 'Used to get your profile back on a new phone.' : undefined}>
          <input class={inputClass} value={employeeId} onInput={(e) => setEmployeeId(e.currentTarget.value)} required maxLength={40} autoCapitalize="characters" />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" class="w-full text-lg" disabled={busy}>
          {mode === 'new' ? "Let's play" : 'Get my profile back'}
        </Button>
      </form>
      <Button
        variant="ghost"
        onClick={() => {
          setMode(mode === 'new' ? 'recover' : 'new');
          setError(null);
        }}
      >
        {mode === 'new' ? 'I already have an account' : 'I’m new here'}
      </Button>
    </Shell>
  );
}

function Lobby(props: { me: Me; error?: string; onJoin: (code: string) => void; onSignOut: () => void }) {
  const [code, setCode] = useState('');
  const [creating, setCreating] = useState(false);
  return (
    <Shell>
      <div class="flex items-center justify-between">
        <h1 class="text-2xl font-black">Hi, {props.me.name}</h1>
        <Button variant="ghost" onClick={props.onSignOut}>Sign out</Button>
      </div>
      <ErrorText error={props.error ?? null} />
      {creating ? (
        <CreateSession onCreated={props.onJoin} onCancel={() => setCreating(false)} />
      ) : (
        <>
          <form
            class="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.trim()) props.onJoin(code.trim().toUpperCase());
            }}
          >
            <Field label="Session code" hint="Or scan the session QR code.">
              <input
                class={`${inputClass} text-center font-mono text-2xl tracking-[0.3em] uppercase`}
                value={code}
                onInput={(e) => setCode(e.currentTarget.value)}
                maxLength={6}
                autoCapitalize="characters"
              />
            </Field>
            <Button type="submit" class="w-full text-lg">Join session</Button>
          </form>
          <Button variant="secondary" onClick={() => setCreating(true)}>Start a new session</Button>
        </>
      )}
    </Shell>
  );
}

function CreateSession(props: { onCreated: (code: string) => void; onCancel: () => void }) {
  const [f, setF] = useState({
    name: `Badminton — ${new Date().toLocaleDateString()}`,
    courts: 2,
    pointsToWin: 21,
    winByTwo: true,
    pointCap: 30 as number | null,
    qmPin: '',
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { joinCode } = await api<{ joinCode: string }>('/sessions', f);
      props.onCreated(joinCode);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form class="space-y-4" onSubmit={submit}>
      <Field label="Session name">
        <input class={inputClass} value={f.name} onInput={(e) => set('name', e.currentTarget.value)} required maxLength={60} />
      </Field>
      <div class="grid grid-cols-2 gap-3">
        <Field label="Courts">
          <input class={inputClass} type="number" min={1} max={20} value={f.courts} onInput={(e) => set('courts', Number(e.currentTarget.value))} />
        </Field>
        <Field label="Points to win">
          <input class={inputClass} type="number" min={1} max={50} value={f.pointsToWin} onInput={(e) => set('pointsToWin', Number(e.currentTarget.value))} />
        </Field>
      </div>
      <ScoringFields
        winByTwo={f.winByTwo}
        pointCap={f.pointCap}
        onChange={(winByTwo, pointCap) => setF({ ...f, winByTwo, pointCap })}
      />
      <Field label="QM PIN" hint="Anyone who enters this PIN can approve matches. 4–12 characters.">
        <input class={inputClass} value={f.qmPin} onInput={(e) => set('qmPin', e.currentTarget.value)} required minLength={4} maxLength={12} inputMode="numeric" />
      </Field>
      <ErrorText error={error} />
      <Button type="submit" class="w-full text-lg" disabled={busy}>Create session</Button>
      <Button variant="ghost" class="w-full" onClick={props.onCancel}>Back</Button>
    </form>
  );
}

export function ScoringFields(props: {
  winByTwo: boolean;
  pointCap: number | null;
  onChange: (winByTwo: boolean, pointCap: number | null) => void;
}) {
  return (
    <div class="grid grid-cols-2 items-end gap-3">
      <label class="flex items-center gap-3 rounded-xl bg-neutral-900 px-4 py-3">
        <input
          type="checkbox"
          class="size-5 accent-lime-400"
          checked={props.winByTwo}
          onChange={(e) => props.onChange(e.currentTarget.checked, props.pointCap)}
        />
        <span>Win by 2</span>
      </label>
      <Field label="Cap (blank = none)">
        <input
          class={inputClass}
          type="number"
          disabled={!props.winByTwo}
          value={props.pointCap ?? ''}
          onInput={(e) => props.onChange(props.winByTwo, e.currentTarget.value ? Number(e.currentTarget.value) : null)}
        />
      </Field>
    </div>
  );
}
