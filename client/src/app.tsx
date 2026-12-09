import { useEffect, useState } from 'preact/hooks';
import { Birdie } from './birdie';
import type { AuthResult, Me } from '../../shared/types';
import { api, ApiError, store } from './api';
import { DisplayScreen } from './display';
import { defaultEndPicker, pickerToIso } from './endtime';
import { useSpectate } from './invite';
import { SessionScreen } from './session';
import { Button, ErrorText, Field, inputClass } from './ui';

type Phase =
  | { kind: 'loading' }
  | { kind: 'display'; code: string | null }
  | { kind: 'home'; error?: string }
  | { kind: 'join'; code: string }
  | { kind: 'recover'; code: string | null }
  | { kind: 'create' }
  | { kind: 'session'; code: string };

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

  const boot = () => {
    setBootError(null);
    if (location.pathname.startsWith('/display')) {
      const code = new URLSearchParams(location.search).get('code');
      return setPhase({ kind: 'display', code: code ? code.toUpperCase() : null });
    }
    const code = takeUrlCode();
    const route = (player: Me | null) => {
      setMe(player);
      setPhase(code ? (player ? { kind: 'session', code } : { kind: 'join', code }) : { kind: 'home' });
    };
    if (!store.token) return route(null);
    api<Me>('/me')
      .then(route)
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) {
          store.token = null;
          route(null);
        } else setBootError(e.message);
      });
  };

  useEffect(boot, []);

  const signedIn = (r: AuthResult, isNew: boolean) => {
    store.token = r.token;
    if (isNew) store.codeUnsaved = true;
    setMe(r.player);
  };

  const openSession = (code: string) => {
    store.joinCode = code;
    setPhase(me ? { kind: 'session', code } : { kind: 'join', code });
  };

  const signOut = () => {
    store.token = null;
    store.joinCode = null;
    store.codeUnsaved = false;
    setMe(null);
    setPhase({ kind: 'home' });
  };

  if (bootError)
    return (
      <Shell>
        <ErrorText error={bootError} />
        <Button onClick={boot}>Try again</Button>
      </Shell>
    );

  switch (phase.kind) {
    case 'loading':
      return <Shell><p class="text-neutral-400">Loading…</p></Shell>;

    case 'display':
      return <DisplayScreen code={phase.code} onCode={(code) => setPhase({ kind: 'display', code })} />;

    case 'home':
      return (
        <Home
          me={me}
          error={phase.error}
          onJoin={openSession}
          onCreate={() => setPhase({ kind: 'create' })}
          onRecover={() => setPhase({ kind: 'recover', code: null })}
          onSignOut={signOut}
        />
      );

    case 'join':
      return (
        <JoinScreen
          code={phase.code}
          onJoined={(r) => {
            signedIn(r, true);
            setPhase({ kind: 'session', code: phase.code });
          }}
          onRecover={() => setPhase({ kind: 'recover', code: phase.code })}
          onBack={(error) => {
            store.joinCode = null;
            setPhase({ kind: 'home', error });
          }}
        />
      );

    case 'recover':
      return (
        <RecoverScreen
          onDone={(r) => {
            signedIn(r, false);
            setPhase(phase.code ? { kind: 'session', code: phase.code } : { kind: 'home' });
          }}
          onBack={() => setPhase(phase.code ? { kind: 'join', code: phase.code } : { kind: 'home' })}
        />
      );

    case 'create':
      return (
        <CreateSession
          me={me}
          onSignedUp={(r) => signedIn(r, true)}
          onCreated={(code) => {
            store.joinCode = code;
            setPhase({ kind: 'session', code });
          }}
          onCancel={() => setPhase({ kind: 'home' })}
        />
      );

    case 'session':
      return (
        <SessionScreen
          key={phase.code}
          code={phase.code}
          me={me!}
          refreshMe={() => api<Me>('/me').then(setMe).catch(() => {})}
          onLeave={(error) => {
            store.joinCode = null;
            setPhase({ kind: 'home', error });
          }}
          onSignOut={signOut}
        />
      );
  }
}

function Shell(props: { children: preact.ComponentChildren }) {
  return <main class="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">{props.children}</main>;
}

function Logo() {
  return (
    <div class="flex items-center gap-3">
      <Birdie size={76} class="-ml-2 shrink-0" />
      <h1 class="text-4xl font-black tracking-tight">
        open<span class="text-lime-400">Queue</span>
      </h1>
    </div>
  );
}

const codeInputClass = `${inputClass} text-center font-mono text-2xl tracking-[0.3em] uppercase`;

/** Landing page without a session code: joining is the main action. */
function Home(props: {
  me: Me | null;
  error?: string;
  onJoin: (code: string) => void;
  onCreate: () => void;
  onRecover: () => void;
  onSignOut: () => void;
}) {
  const [code, setCode] = useState('');
  return (
    <Shell>
      <Logo />
      <p class="text-neutral-400">Fair rotation and live scores for badminton night.</p>
      <ErrorText error={props.error ?? null} />
      <form
        class="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.trim()) props.onJoin(code.trim().toUpperCase());
        }}
      >
        <Field label="Session code" hint="Or just scan the session QR code with your phone camera.">
          <input class={codeInputClass} value={code} onInput={(e) => setCode(e.currentTarget.value)} maxLength={6} autoCapitalize="characters" />
        </Field>
        <Button type="submit" class="w-full text-lg" disabled={code.trim().length < 6}>
          Join session
        </Button>
      </form>
      <Button variant="secondary" onClick={props.onCreate}>Start a new session</Button>
      <p class="text-center text-sm text-neutral-500">
        {props.me ? (
          <>
            Playing as <b class="text-neutral-300">{props.me.name}</b> ·{' '}
            <button type="button" class="underline" onClick={props.onSignOut}>Not you?</button>
          </>
        ) : (
          <button type="button" class="underline" onClick={props.onRecover}>Played before? Use your player code</button>
        )}
      </p>
    </Shell>
  );
}

/** What a new player sees after scanning: the live session, and a one-step join. */
function JoinScreen(props: {
  code: string;
  onJoined: (r: AuthResult) => void;
  onRecover: () => void;
  onBack: (error?: string) => void;
}) {
  const { snap, error: watchError } = useSpectate(props.code);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (watchError) props.onBack(watchError);
  }, [watchError]);

  const join = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      props.onJoined(await api<AuthResult>('/register', { name }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  const names = new Map(snap?.roster.map((r) => [r.playerId, r.name]));
  const nameOf = (id: string) => names.get(id) ?? '?';
  const live = snap?.courts.filter((c) => c.match).length ?? 0;
  const ended = snap?.session.status === 'COMPLETED';

  return (
    <Shell>
      <div class="rounded-2xl bg-neutral-900 p-4">
        {snap ? (
          <>
            <p class="text-sm font-semibold uppercase tracking-wider text-lime-400">You’re invited to</p>
            <h1 class="text-2xl font-black">{snap.session.name}</h1>
            <p class="mb-3 text-neutral-400">
              {snap.roster.length} here · {live} of {snap.courts.length} court{snap.courts.length === 1 ? '' : 's'} playing
            </p>
            <ul class="space-y-1.5">
              {snap.courts.map((c) => (
                <li key={c.id} class="flex items-center gap-3 rounded-xl bg-neutral-950 px-3 py-2">
                  <span class="w-14 shrink-0 text-sm text-neutral-400">Court {c.courtNumber}</span>
                  {c.match ? (
                    <span class="flex min-w-0 flex-1 items-center justify-between gap-2">
                      <span class="truncate text-sm">
                        {c.match.teamA.map(nameOf).join(' & ')} vs {c.match.teamB.map(nameOf).join(' & ')}
                      </span>
                      <span class="font-mono font-bold">
                        {c.match.teamAScore}–{c.match.teamBScore}
                      </span>
                    </span>
                  ) : (
                    <span class="text-sm text-neutral-500">Open</span>
                  )}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p class="text-neutral-400">Loading session {props.code}…</p>
        )}
      </div>

      {ended ? (
        <p class="text-center text-neutral-400">This session has ended.</p>
      ) : (
        <form class="space-y-3" onSubmit={join}>
          <Field label="Your name">
            <input
              class={inputClass}
              value={name}
              onInput={(e) => setName(e.currentTarget.value)}
              autoComplete="nickname"
              placeholder="What should we call you?"
              required
              maxLength={40}
            />
          </Field>
          <ErrorText error={error} />
          <Button type="submit" class="w-full py-4 text-xl" disabled={busy || !snap || !name.trim()}>
            JOIN SESSION
          </Button>
        </form>
      )}
      <div class="flex justify-between text-sm text-neutral-500">
        <button type="button" class="underline" onClick={props.onRecover}>Played before? Use your code</button>
        <button type="button" class="underline" onClick={() => props.onBack()}>Different session</button>
      </div>
    </Shell>
  );
}

function RecoverScreen(props: { onDone: (r: AuthResult) => void; onBack: () => void }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      props.onDone(await api<AuthResult>('/recover', { code }));
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Shell>
      <h1 class="text-2xl font-black">Welcome back</h1>
      <p class="text-neutral-400">Enter the player code you saved when you first joined. Your stats come with you.</p>
      <form class="space-y-3" onSubmit={submit}>
        <Field label="Player code">
          <input class={codeInputClass} value={code} onInput={(e) => setCode(e.currentTarget.value)} placeholder="XXXX-XXXX" maxLength={10} autoCapitalize="characters" autoFocus />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" class="w-full text-lg" disabled={busy || !code.trim()}>Get my profile back</Button>
      </form>
      <Button variant="ghost" onClick={props.onBack}>Back</Button>
    </Shell>
  );
}

function CreateSession(props: {
  me: Me | null;
  onSignedUp: (r: AuthResult) => void;
  onCreated: (code: string) => void;
  onCancel: () => void;
}) {
  const [yourName, setYourName] = useState('');
  const [f, setF] = useState({
    name: `Badminton — ${new Date().toLocaleDateString()}`,
    courts: 2,
    pointsToWin: 21,
    winByTwo: true,
    pointCap: 30 as number | null,
    qmPin: '',
    endsAt: defaultEndPicker(),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });

  const submit = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      // The host needs a profile too; make one on the spot if they don't have one.
      if (!props.me) props.onSignedUp(await api<AuthResult>('/register', { name: yourName }));
      const { joinCode } = await api<{ joinCode: string }>('/sessions', { ...f, endsAt: pickerToIso(f.endsAt) });
      props.onCreated(joinCode);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <Shell>
      <h1 class="text-2xl font-black">New session</h1>
      <form class="space-y-4" onSubmit={submit}>
        {!props.me && (
          <Field label="Your name">
            <input class={inputClass} value={yourName} onInput={(e) => setYourName(e.currentTarget.value)} required maxLength={40} autoComplete="nickname" />
          </Field>
        )}
        <Field label="Session name">
          <input class={inputClass} value={f.name} onInput={(e) => set('name', e.currentTarget.value)} required maxLength={60} />
        </Field>
        <Field label="Ends at" hint="The session closes by itself at this time (after any running matches finish). QMs can extend it.">
          <input class={inputClass} type="time" value={f.endsAt} onInput={(e) => set('endsAt', e.currentTarget.value)} required />
        </Field>
        <div class="grid grid-cols-2 gap-3">
          <Field label="Courts">
            <input class={inputClass} type="number" min={1} max={20} value={f.courts} onInput={(e) => set('courts', Number(e.currentTarget.value))} />
          </Field>
          <Field label="Points to win">
            <input class={inputClass} type="number" min={1} max={50} value={f.pointsToWin} onInput={(e) => set('pointsToWin', Number(e.currentTarget.value))} />
          </Field>
        </div>
        <ScoringFields winByTwo={f.winByTwo} pointCap={f.pointCap} onChange={(winByTwo, pointCap) => setF({ ...f, winByTwo, pointCap })} />
        <Field label="QM PIN" hint="Anyone who enters this PIN can approve matches. 4–12 characters.">
          <input class={inputClass} value={f.qmPin} onInput={(e) => set('qmPin', e.currentTarget.value)} required minLength={4} maxLength={12} inputMode="numeric" />
        </Field>
        <ErrorText error={error} />
        <Button type="submit" class="w-full text-lg" disabled={busy}>Create session</Button>
        <Button variant="ghost" class="w-full" onClick={props.onCancel}>Back</Button>
      </form>
    </Shell>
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
