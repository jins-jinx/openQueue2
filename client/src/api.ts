import { io, type Socket } from 'socket.io-client';
import type { Ack, ClientToServerEvents, ServerToClientEvents } from '../../shared/types';

const TOKEN_KEY = 'oq.token';
const CODE_KEY = 'oq.joinCode';
const UNSAVED_KEY = 'oq.codeUnsaved';

export const store = {
  get token() {
    return localStorage.getItem(TOKEN_KEY);
  },
  set token(v: string | null) {
    v ? localStorage.setItem(TOKEN_KEY, v) : localStorage.removeItem(TOKEN_KEY);
  },
  get joinCode() {
    return localStorage.getItem(CODE_KEY);
  },
  set joinCode(v: string | null) {
    v ? localStorage.setItem(CODE_KEY, v) : localStorage.removeItem(CODE_KEY);
  },
  /** True until a new player confirms they saved their player code. */
  get codeUnsaved() {
    return localStorage.getItem(UNSAVED_KEY) === '1';
  },
  set codeUnsaved(v: boolean) {
    v ? localStorage.setItem(UNSAVED_KEY, '1') : localStorage.removeItem(UNSAVED_KEY);
  },
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(store.token ? { Authorization: `Bearer ${store.token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server — are you on the Badminton-Queue Wi-Fi?");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error ?? 'Something went wrong');
  return data as T;
}

export type QSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

export function connectSocket(joinCode: string): QSocket {
  // auth is a function so every reconnect sends the current token.
  return io({ auth: (cb) => cb({ token: store.token, joinCode }) });
}

/** Unwrap a socket ack; throws with the server's message on failure. */
export async function call<T>(p: Promise<Ack<T>>): Promise<T | undefined> {
  let r: Ack<T>;
  try {
    r = await p;
  } catch {
    throw new Error('No response from the server — check your Wi-Fi');
  }
  if (!r.ok) throw new Error(r.error);
  return r.data;
}
