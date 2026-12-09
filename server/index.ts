import express, { type NextFunction, type Request, type Response } from 'express';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Server, type Socket } from 'socket.io';
import type { Ack, ClientToServerEvents, ServerToClientEvents } from '../shared/types';
import { openDb } from './db/client';
import { AppError, Service } from './service';

const PORT = Number(process.env.PORT ?? 3000);
const DB_FILE = process.env.DB_FILE ?? 'data/openqueue.db';
const CLIENT_DIR = fileURLToPath(new URL('../dist/client', import.meta.url));

const service = new Service(openDb(DB_FILE));
const app = express();
app.use(express.json({ limit: '16kb' }));

const STATUS: Record<AppError['code'], number> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  STALE: 409,
};

const bearer = (req: Request) => req.headers.authorization?.replace(/^Bearer\s+/i, '');

// ───────────── REST: identity + session creation ─────────────

app.post('/api/register', (req, res) => {
  res.json(service.register(req.body?.name));
});

app.post('/api/recover', (req, res) => {
  res.json(service.recover(req.body?.code));
});

/**
 * Where phones can reach this server. The QR code must never point at `localhost` (that would be
 * the phone itself), so a page opened on the host laptop uses this instead of its own address.
 */
app.get('/api/server-info', (_req, res) => {
  res.json({ publicUrl: process.env.PUBLIC_URL?.replace(/\/$/, '') ?? null, lanUrls: lanUrls() });
});

app.get('/api/me', (req, res) => {
  res.json(service.playerByToken(bearer(req)));
});

app.get('/api/me/matches', (req, res) => {
  const me = service.playerByToken(bearer(req));
  res.json(service.playerMatches(me.id, Number(req.query.limit ?? 30)));
});

app.get('/api/sessions/:code/matches', (req, res) => {
  service.playerByToken(bearer(req));
  res.json(service.sessionMatches(service.sessionIdByCode(req.params.code)));
});

app.get('/api/matches/:id', (req, res) => {
  service.playerByToken(bearer(req));
  res.json(service.matchDetail(req.params.id));
});

// Laptop display's "End session now": no sign-in there, so it's authorised by the QM PIN.
app.post('/api/sessions/:code/terminate', (req, res) => {
  const sessionId = service.sessionIdByCode(req.params.code);
  const result = service.forceTerminate(sessionId, req.body?.pin);
  broadcast(sessionId);
  res.json(result);
});

app.post('/api/sessions', (req, res) => {
  const me = service.playerByToken(bearer(req));
  res.json(service.createSession(me.id, req.body ?? {}));
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Static client (production build) with SPA fallback.
if (existsSync(CLIENT_DIR)) {
  app.use(express.static(CLIENT_DIR, { maxAge: '1h', index: false }));
  app.get(/.*/, (_req, res) => res.sendFile(join(CLIENT_DIR, 'index.html')));
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AppError) return void res.status(STATUS[err.code]).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong' });
});

// ───────────── Socket.io: everything live ─────────────

const httpServer = createServer(app);
const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
  serveClient: false,
});

interface SocketData {
  /** Unset for spectators (join preview, laptop display), who can only watch. */
  playerId?: string;
  sessionId?: string;
}
type S = Socket<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>;

io.use((socket, next) => {
  try {
    if (socket.handshake.auth?.spectate === true) return next();
    socket.data.playerId = service.playerByToken(socket.handshake.auth?.token).id;
    next();
  } catch (e) {
    next(new Error(e instanceof AppError ? e.message : 'Not signed in'));
  }
});

const room = (sessionId: string) => `session:${sessionId}`;

function broadcast(sessionId: string) {
  io.to(room(sessionId)).emit('state', service.snapshot(sessionId));
}

/** Wrap a handler: run it, ack the result, broadcast fresh state on success. */
function handler<A extends unknown[], T>(socket: S, fn: (sessionId: string, ...args: A) => T, opts = { broadcast: true }) {
  return (...args: [...A, (r: Ack<T>) => void]) => {
    const ack = args.pop() as (r: Ack<T>) => void;
    const reply = typeof ack === 'function' ? ack : () => {};
    try {
      const sessionId = socket.data.sessionId;
      if (!sessionId) throw new AppError('BAD_REQUEST', 'Join a session first');
      const data = fn(sessionId, ...(args as unknown as A));
      reply({ ok: true, data });
      if (opts.broadcast) broadcast(sessionId);
    } catch (e) {
      if (!(e instanceof AppError)) console.error(e);
      reply({ ok: false, error: e instanceof AppError ? (e.code === 'STALE' ? 'STALE' : e.message) : 'Something went wrong' });
      // A stale score update means this client is behind: push it the current state.
      if (e instanceof AppError && e.code === 'STALE' && socket.data.sessionId)
        socket.emit('state', service.snapshot(socket.data.sessionId));
    }
  };
}

function joinRoom(socket: S, joinCode: unknown): string {
  const sessionId = service.joinSession(socket.data.playerId!, joinCode);
  if (socket.data.sessionId && socket.data.sessionId !== sessionId) socket.leave(room(socket.data.sessionId));
  socket.data.sessionId = sessionId;
  socket.join(room(sessionId));
  return sessionId;
}

io.on('connection', (socket: S) => {
  // Spectators get live state for one session and nothing else: no roster entry, no actions.
  if (!socket.data.playerId) {
    try {
      const sessionId = service.sessionIdByCode(socket.handshake.auth?.joinCode);
      socket.data.sessionId = sessionId;
      socket.join(room(sessionId));
      socket.emit('state', service.snapshot(sessionId));
    } catch (e) {
      socket.emit('joinError', e instanceof AppError ? e.message : 'Could not open session');
    }
    return;
  }
  const me = socket.data.playerId;

  // Join during the handshake so events buffered while offline (e.g. score taps) are
  // processed in the right session as soon as the client reconnects.
  const code = socket.handshake.auth?.joinCode;
  if (code) {
    try {
      const sessionId = joinRoom(socket, code);
      socket.emit('state', service.snapshot(sessionId));
      socket.to(room(sessionId)).emit('state', service.snapshot(sessionId));
    } catch (e) {
      socket.emit('joinError', e instanceof AppError ? e.message : 'Could not join session');
    }
  }

  socket.on('session:join', (joinCode, ack) => {
    try {
      const sessionId = joinRoom(socket, joinCode);
      ack({ ok: true, data: service.snapshot(sessionId) });
      broadcast(sessionId); // others see the new roster entry
    } catch (e) {
      ack({ ok: false, error: e instanceof AppError ? e.message : 'Something went wrong' });
    }
  });

  socket.on(
    'session:leave',
    handler(socket, (sid) => {
      service.leaveSession(sid, me);
      socket.leave(room(sid));
      socket.data.sessionId = undefined;
      broadcast(sid); // the handler's own broadcast is skipped: sessionId was cleared, so do it here
    }, { broadcast: false }),
  );
  socket.on('player:ready', handler(socket, (sid, ready: boolean) => service.setReady(sid, me, ready)));
  socket.on('profile:rename', handler(socket, (_sid, name: string) => service.rename(me, name)));
  socket.on('qm:unlock', handler(socket, (sid, pin: string) => service.unlockQm(sid, me, pin)));
  socket.on('qm:approve', handler(socket, (sid, lineup) => service.approve(sid, me, lineup)));
  socket.on('qm:cancelMatch', handler(socket, (sid, matchId: string) => service.cancelMatch(sid, me, matchId)));
  socket.on('qm:settings', handler(socket, (sid, s) => service.updateSettings(sid, me, s)));
  socket.on('qm:addCourt', handler(socket, (sid) => service.addCourt(sid, me)));
  socket.on(
    'qm:endTime',
    handler(socket, (sid, endsAt: string) => {
      service.setEndTime(sid, me, endsAt);
      closingAnnounced.delete(sid); // if extended past "time's up", announce again next time
    }),
  );
  socket.on('qm:removeCourt', handler(socket, (sid, courtId: string) => service.removeCourt(sid, me, courtId)));
  socket.on('qm:endSession', handler(socket, (sid) => service.endSession(sid, me)));
  socket.on('umpire:score', handler(socket, (sid, u) => service.updateScore(sid, me, u)));
  socket.on('umpire:submit', handler(socket, (sid, u) => service.submit(sid, me, u)));
});

// Auto-expiry sweep: close sessions past their end time, and push "time's up" to clients once.
const closingAnnounced = new Set<string>();
setInterval(() => {
  try {
    const { completed, closing } = service.expireDue();
    for (const id of completed) {
      closingAnnounced.delete(id);
      broadcast(id);
    }
    for (const id of closing)
      if (!closingAnnounced.has(id)) {
        closingAnnounced.add(id);
        broadcast(id);
      }
  } catch (e) {
    console.error('Session expiry sweep failed', e);
  }
}, 15_000).unref();

/**
 * The laptop's current LAN addresses, best first. Read fresh every call: the address changes
 * whenever the laptop joins a different Wi-Fi. Skips 169.254.x.x (an adapter with no network).
 */
function lanUrls(): string[] {
  const port = PORT === 80 ? '' : `:${PORT}`;
  const rank = (ip: string) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : ip.startsWith('172.') ? 2 : 3);
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i!.address)
    .sort((a, b) => rank(a) - rank(b))
    .map((ip) => `http://${ip}${port}`);
}

// Say so in the terminal when the laptop switches networks, so the printed address is never stale.
let lastLan = lanUrls().join(' ');
setInterval(() => {
  const now = lanUrls().join(' ');
  if (now === lastLan) return;
  lastLan = now;
  if (now) {
    console.log('Network changed. Phones can now reach this server at:');
    for (const url of now.split(' ')) console.log(`  LAN: ${url}`);
  }
  else console.log('Network changed: no Wi-Fi/LAN connection right now. Phones can’t reach this server.');
}, 5_000).unref();

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`openQueue server listening on port ${PORT}`);
  for (const url of lanUrls()) console.log(`  LAN: ${url}`);
  if (process.env.PUBLIC_URL) console.log(`  Public URL (used in QR codes): ${process.env.PUBLIC_URL}`);
  if (!existsSync(CLIENT_DIR)) console.log('  (no client build found — run `npm run build`, or use `npm run dev`)');
});
