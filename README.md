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
- `PUBLIC_URL` – optional address to put in QR codes, e.g. `http://badminton.lan`. Without it, QR codes use the laptop's Wi-Fi address.

Open `http://localhost:3000/display` on the host laptop for a big-screen view: join QR plus live courts and queue.

### Let phones reach the laptop

Players connect from their phones, so the laptop has to be reachable on the local network. Two things decide whether that works: the **firewall** and the **network**.

**1. Open the firewall for the server port** (one-time, per laptop). Without this the laptop can open `http://localhost:3000` itself, but every phone will "time out" — because the laptop reaching itself uses loopback, which skips the firewall, while phones don't.

- **Windows** — run PowerShell *as Administrator*:
  ```powershell
  New-NetFirewallRule -DisplayName "openQueue" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 3000 -Profile Any
  ```
  (`-Profile Any` matters: a hotspot or venue Wi-Fi is often classed "Public", and a rule for only "Private" won't apply.)
- **macOS** — the first time you `npm start`, click **Allow** when asked whether `node` may accept incoming connections (or System Settings → Network → Firewall → Options).
- **Linux (ufw)** — `sudo ufw allow 3000/tcp`.

**2. Put the laptop and all phones on the _same_ network.**

| Setup | Works? | Notes |
| --- | --- | --- |
| **Wi-Fi router, no internet needed** | ✅ Best | Plug in any spare router (or a cheap travel router), connect everyone to it, run the server. Routers never block device-to-device traffic — this is the intended venue setup. |
| **Laptop Mobile Hotspot** (Windows → Settings → Network & internet → Mobile hotspot) | ✅ | Phones join the *laptop*; they reach it at `http://192.168.137.1:3000`. Windows needs *some* source connection to switch the hotspot on, but local access usually keeps working even after that source drops — so you can turn the source off during play. |
| **A phone's hotspot** | ⚠️ Usually not | Most phone hotspots isolate the connected devices from each other, so only the phone *hosting* the hotspot can reach the laptop; the other phones time out. There's no laptop-side fix — use a router. |

**3. Find the laptop's address.** `npm start` prints it, or run `ipconfig` (Windows) / `ifconfig` / `ip addr` (macOS/Linux) and take the IPv4 on the network everyone joined (ignore `169.254.x` — those are dead adapters). Players open `http://<that-address>:3000`, or just scan the QR in the Queue Master panel / on the display.

### Development

```sh
npm run dev     # API server with reload on :3000 + Vite dev server on :5173 (proxies /api and /socket.io)
npm test        # unit + service tests (in-memory SQLite)
npm run typecheck
```

To browse the data, run `npm run db:studio` (needs `data/openqueue.db` to exist, i.e. run `npm start` once). Or open that file with [DB Browser for SQLite](https://sqlitebrowser.org/), which works offline.

After changing `server/db/schema.ts`, run `npm run db:generate` to create a migration in `drizzle/`; migrations apply automatically on startup. To try pending migrations safely first, run them on a copy: `npx tsx scripts/check-migrations.ts <copy-of-db>`.

## How a night works

1. Someone taps **Start a new session**, picks courts, scoring rules and a QM PIN. They're a Queue Master (QM) automatically.
2. Players scan the QR with their phone camera (or type the 6-letter code), enter their name and tap **JOIN SESSION**. They're shown a player code to screenshot, which gets their profile back on another phone. Then they tap **I AM READY TO PLAY**.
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
