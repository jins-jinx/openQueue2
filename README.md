# openQueue

Fair-rotation queue and live scoring for casual badminton nights. Runs entirely on a local Wi-Fi network; see [`badminton_project_specification.md`](badminton_project_specification.md) for the full spec.

## Run it

Requires Node.js 22+.

```sh
npm install
npm run build   # bundle the phone UI into dist/client
npm start       # serve on http://0.0.0.0:3000
```

The server prints its LAN address(es). Players open that address on the venue Wi-Fi, or scan the QR code shown in the Queue Master panel.

- `PORT` – listening port (default `3000`). Use `80` so router DNS (e.g. `http://badminton.lan`) works without a port number.
- `DB_FILE` – SQLite file (default `data/openqueue.db`, created automatically, WAL mode).

### Development

```sh
npm run dev     # API server with reload on :3000 + Vite dev server on :5173 (proxies /api and /socket.io)
npm test        # unit + service tests (in-memory SQLite)
npm run typecheck
```

To browse the data, run `npm run db:studio` (needs `data/openqueue.db` to exist, i.e. run `npm start` once). Or open that file with [DB Browser for SQLite](https://sqlitebrowser.org/), which works offline.

After changing `server/db/schema.ts`, run `npm run db:generate` to create a migration in `drizzle/`; migrations apply automatically on startup.

## How a night works

1. Someone taps **Start a new session**, picks courts, scoring rules and a QM PIN. They're a Queue Master (QM) automatically.
2. Players join with the 6-letter code or the QR, and tap **I AM READY TO PLAY**.
3. With 5+ players ready and a court free, the system suggests 4 players + 1 umpire. A QM can swap people, then taps **Approve & Start Match**. Anyone who enters the QM PIN becomes a QM.
4. The umpire's phone turns into the scoreboard. When the game is won they tap **End match & submit**; everyone goes back to resting and the court frees up.

## Layout

```
shared/     scoring rules, matchmaking, and types used by server and client
server/     Express + Socket.io, Drizzle schema, Service (all transactional rules)
client/     Preact + Tailwind phone UI
drizzle/    generated SQL migrations
tests/      Vitest suites
```
