import type { ButtonHTMLAttributes, ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { playUpChime, setSoundEnabled, soundEnabled } from './sound';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
};

const VARIANTS = {
  primary: 'bg-lime-400 text-neutral-950 active:bg-lime-300',
  secondary: 'bg-neutral-800 text-neutral-100 active:bg-neutral-700',
  danger: 'bg-red-600 text-white active:bg-red-500',
  ghost: 'bg-transparent text-neutral-300 underline underline-offset-4',
};

export function Button({ variant = 'primary', class: cls, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      {...rest}
      class={`rounded-xl px-4 py-3 font-semibold transition-colors disabled:opacity-40 ${VARIANTS[variant]} ${cls ?? ''}`}
    />
  );
}

export function Field(props: { label: string; children: ComponentChildren; hint?: string }) {
  return (
    <label class="block space-y-1">
      <span class="text-sm text-neutral-400">{props.label}</span>
      {props.children}
      {props.hint && <span class="block text-xs text-neutral-500">{props.hint}</span>}
    </label>
  );
}

export const inputClass =
  'w-full rounded-xl bg-neutral-900 border border-neutral-700 px-4 py-3 text-lg text-neutral-100 focus:border-lime-400 focus:outline-none';

export function Card(props: { children: ComponentChildren; class?: string }) {
  return <div class={`rounded-2xl bg-neutral-900 p-4 ${props.class ?? ''}`}>{props.children}</div>;
}

export function ErrorText(props: { error: string | null }) {
  return props.error ? <p class="rounded-lg bg-red-950 px-3 py-2 text-sm text-red-200">{props.error}</p> : null;
}

/** Bottom toast that clears itself. */
export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg(null), 4000);
    return () => clearTimeout(t);
  }, [msg]);
  const el = msg ? (
    <div class="fixed inset-x-4 bottom-4 z-50 rounded-xl bg-red-600 px-4 py-3 text-center font-medium text-white shadow-lg">
      {msg}
    </div>
  ) : null;
  return [el, setMsg] as const;
}

/** Run an async action, surfacing its error. Returns [run, busy]. */
export function useAction(onError: (msg: string) => void) {
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return [run, busy] as const;
}

/** Flat speaker icon that matches the app theme (no emoji / 3D). */
function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="size-5">
      <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none" />
      {on ? (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.5 6a9 9 0 0 1 0 12" />
        </>
      ) : (
        <path d="m22 9-5 6M17 9l5 6" />
      )}
    </svg>
  );
}

/** Sound on/off toggle; turning it on plays a chime once as a test. Saved per phone. */
export function SoundToggle() {
  const [on, setOn] = useState(soundEnabled());
  return (
    <button
      type="button"
      class={`grid size-9 place-items-center rounded-lg transition-colors ${on ? 'text-lime-400 active:bg-neutral-800' : 'text-neutral-500 active:bg-neutral-800'}`}
      aria-label={on ? 'Turn sounds off' : 'Turn sounds on'}
      title={on ? 'Sounds on' : 'Sounds off'}
      onClick={() => {
        setSoundEnabled(!on);
        setOn(!on);
        if (!on) playUpChime(true);
      }}
    >
      <SpeakerIcon on={on} />
    </button>
  );
}

/** Deterministic colour from a string, for avatars. */
const AVATAR_COLORS = ['bg-lime-400', 'bg-sky-400', 'bg-orange-400', 'bg-violet-400', 'bg-rose-400', 'bg-teal-400', 'bg-amber-400'];
export function Avatar({ name, class: cls }: { name: string; class?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || '?';
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  const color = AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  return (
    <span class={`grid shrink-0 place-items-center rounded-full font-black text-neutral-950 ${color} ${cls ?? 'size-10 text-sm'}`}>
      {initials}
    </span>
  );
}
