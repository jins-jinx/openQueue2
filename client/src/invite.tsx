import QRCode from 'qrcode';
import { io } from 'socket.io-client';
import { useEffect, useState } from 'preact/hooks';
import type { SessionSnapshot } from '../../shared/types';
import { api, type QSocket } from './api';

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/**
 * The link a phone should open to join. Uses PUBLIC_URL if the server has one (e.g. router DNS
 * http://badminton.lan); otherwise this page's address — unless that's localhost on the host
 * laptop, which a phone can't reach, so the laptop's Wi-Fi address is used instead.
 */
export function useJoinUrl(joinCode: string): string | null {
  const isLocal = LOCAL_HOSTS.includes(location.hostname);
  const [base, setBase] = useState<string | null>(isLocal ? null : location.origin);
  useEffect(() => {
    const load = () =>
      api<{ publicUrl: string | null; lanUrls: string[] }>('/server-info')
        .then((i) => setBase(i.publicUrl ?? (isLocal ? (i.lanUrls[0] ?? location.origin) : location.origin)))
        .catch(() => setBase((b) => b ?? location.origin));
    load();
    // On the host laptop the Wi-Fi address changes when it switches networks: keep the QR current.
    if (!isLocal) return;
    const t = setInterval(load, 10_000);
    addEventListener('online', load);
    return () => {
      clearInterval(t);
      removeEventListener('online', load);
    };
  }, []);
  return base ? `${base}/?code=${joinCode}` : null;
}

export function QrCode({ url, class: cls }: { url: string | null; class?: string }) {
  const [svg, setSvg] = useState('');
  useEffect(() => {
    if (url) QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#0a0a0a', light: '#ffffff' } }).then(setSvg);
  }, [url]);
  return <div class={`aspect-square overflow-hidden rounded-xl bg-white p-2 ${cls ?? ''}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Full-screen QR the QM can hold up for people to scan. */
export function FullscreenQr({ joinCode, sessionName, onClose }: { joinCode: string; sessionName: string; onClose: () => void }) {
  const url = useJoinUrl(joinCode);
  return (
    <button type="button" onClick={onClose} class="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-white p-6 text-neutral-950">
      <p class="text-2xl font-black">{sessionName}</p>
      <QrCode url={url} class="w-full max-w-sm p-0" />
      <p class="text-lg font-semibold">Scan with your phone camera to join</p>
      <p class="font-mono text-4xl font-black tracking-[0.3em]">{joinCode}</p>
      <p class="break-all text-sm text-neutral-500">{url}</p>
      <p class="text-sm text-neutral-400">Tap anywhere to close</p>
    </button>
  );
}

/** Watch a session live without joining it (join preview, laptop display). */
export function useSpectate(joinCode: string) {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setSnap(null);
    setError(null);
    const s: QSocket = io({ auth: { spectate: true, joinCode } });
    s.on('state', setSnap);
    s.on('joinError', (msg) => {
      setError(msg);
      s.disconnect();
    });
    return () => s.disconnect();
  }, [joinCode]);
  return { snap, error };
}
