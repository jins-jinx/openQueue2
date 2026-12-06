# Badminton Project — Technical & Product Specification

## 1. Executive Summary & Problem Statement

Casual company badminton sessions suffer from three recurring operational bottlenecks:

1. **Unfair Playtime:** Players who arrive late pay the same court fee as everyone else but receive significantly less court time due to ad-hoc rotations.
2. **Lack of Court Visibility:** Without a central tracker, players do not know who is playing next on which court, nor can they view live scores across courts.
3. **Social Cliques:** Players naturally form closed mini-groups and rotate exclusively among themselves on a single court, breaking true group-wide rotation.

**Goal:** Build a centralized, ultra-fast, local-first (intranet) queuing and live-scoring web application tailored for low-signal badminton venues, architected for a seamless future migration to an online cloud deployment.

## 2. Network & Deployment Architecture

Badminton venues typically have thick concrete walls and poor cellular reception. The MVP will run entirely on a local intranet.

* **Hardware:** A dedicated pocket travel router (e.g., GL.iNet or TP-Link) powered by a standard power bank, hosting a local Wi-Fi network (`Badminton-Queue`) connected to a host laptop running the server.
* **Zero-Friction Access:**
  * **Primary:** Router DNS redirection (e.g., `http://badminton.lan` → host laptop IP) so players never have to type raw IP addresses.
  * **Secondary:** mDNS (`http://badminton.local`). Note: `.local` resolution is unreliable on many Android browsers, so it must not be the only access path.
  * **Session QR Code:** Encodes the direct session URL (`/?code=XXXXXX`). Players scan it with their normal phone camera. It is shown full-screen from the QM's phone (**Show join QR**) and on the laptop display page (§7). Phones must already be on the venue Wi-Fi.
  * **Plain HTTP (decision):** The MVP is served over `http://` with no certificate. Browsers with an HTTPS-only setting enabled (e.g. Firefox/Brave HTTPS-Only Mode, Chrome "Always Use Secure Connections", or any iOS app that opens web pages with HTTPS upgrade set to error on failure) refuse to open it. The laptop display (§7) tells those players how to get in: type the address into Safari or another browser, or turn the setting off. HTTPS on a real domain (Let's Encrypt certificate plus a router DNS entry) is deferred to the roadmap (§8).
  * **QR never points at `localhost`:** when the page showing the QR is opened on the host laptop itself, the QR uses the laptop's LAN address (or `PUBLIC_URL`, e.g. `http://badminton.lan`, if set).
* **Fully Offline:** No CDN dependencies (fonts, CSS, JS). The frontend is bundled locally with **Vite** and served as static files by the Node server.
* **Future Online Migration Path:**
  * Built using **Drizzle ORM** with standard SQL data types (`INTEGER`, `TEXT`, `REAL`, ISO-8601 timestamps) so migrating from local **SQLite** to cloud **PostgreSQL** requires only updating the connection string and running migrations.

## 3. Tech Stack ("Impatient UX" Edition)

Optimized for sub-second load times and zero input lag on older or budget smartphones:

* **Backend:** Node.js + Express (or Fastify) + **Socket.io** (real-time bidirectional state sync for live scores and court assignments).
* **Database:** **SQLite** with Write-Ahead Logging enabled (`PRAGMA journal_mode = WAL;`) to allow concurrent reads from all players while umpires write score updates without locking.
* **ORM:** **Drizzle ORM** (lightweight, zero-overhead, seamless SQLite-to-PostgreSQL portability).
* **Frontend:** **Preact** (3KB React-compatible runtime) + **Tailwind CSS** (zero runtime styling overhead), built with **Vite**.

## 4. User Roles & Permissions

Every participant connected to the session is a **Player**. Additional capabilities (Umpire, Queue Master) are layered on top of a player — they are not separate accounts.

1. **Player:**
   * **Join-first onboarding:** Scanning the QR opens a live preview of the session (name, players present, court scores) with a single **Your name → JOIN SESSION** step. There is no separate sign-up screen.
   * Joining creates a profile from the name alone (persisted via `localStorage` auth token for instant future logins). The server generates a **player code** (e.g. `KX7M-42PQ`) that the player is prompted to screenshot; it can be viewed again any time via **My code**.
   * **Account recovery:** If the token is lost (new phone, cleared browser), the player enters their player code ("Played before?") to reclaim their existing profile; the server issues a new `auth_token` and invalidates the old one.
   * Toggles **"Ready"** status when physically prepared to play.
   * Views live court assignments, queue position, and real-time scores across all courts.
2. **Umpire (temporary, per match):**
   * Drafted **only from the READY pool** — the 5th player in the queue when a match is suggested. RESTING players are never drafted.
   * Receives a dedicated two-button scoring interface on their phone.
   * **Fairness Rule:** Umpiring does **not** increment `games_played`. If an umpire's turn to play comes up while officiating, their `priority_next` flag is set; the next time they are READY they are placed in the very next match ahead of everyone else.
   * **When does an umpire's "turn come up"?** Whenever a QM approves a match on another court while someone is umpiring, the server re-ranks that match's 4 players together with every current umpire, as if the umpires were still READY. It uses the same priority order as §5, with the umpire's `games_played` and their `ready_since` kept from when they were drafted. If an umpire would have been one of the top 4, their `priority_next` is set to `1`. The flag is only ever set, never cleared by this check, and is cleared only when the umpire is placed in a match as a player.
3. **Queue Master (QM) — a Player with admin powers:**
   * Any player becomes a QM by entering the session's **QM PIN**. A session may have multiple QMs. QMs still play, rest and umpire like everyone else.
   * The system auto-suggests the optimal 4 players, 1 umpire, and an open court. **No match starts until a QM taps "Approve & Start Match".**
   * Before approving, a QM can swap players via an override dropdown (injuries, restroom breaks, late arrivals).
   * A QM can cancel an in-progress match (see §6 Cancelled Matches).
   * A QM configures session settings (courts, scoring rules, QM PIN).

## 5. Fair-Play Matchmaking & Anti-Clique Engine

The single goal of matchmaking is **equal playing time**. Instead of a naive First-In, First-Out (FIFO) queue, selection uses a deterministic priority order across all players with `status = 'READY'`.

### Minimum Players Rule

A match requires **5 READY players** (4 players + 1 umpire). With fewer than 5 READY players, no match is suggested and none can be started.

### Priority Rules (In Order of Weight)

1. **`priority_next = 1` (Override):** Umpires whose turn came up while officiating go first. The flag is cleared once they are placed in a match.
2. **Lowest `games_played` (Primary):** Ensures latecomers (`games_played = 0`) immediately jump to the front of the queue once marked `READY`, guaranteeing equal value for equal court fees. **This is intentional:** a latecomer may play several matches back-to-back until their count catches up.
3. **Longest `ready_since` Timestamp (Tie-Breaker):** Among players with the same number of games played, whoever has been waiting in the `READY` state longest is picked first.

### Anti-Clique Mixer (Team Split Only)

The mixer **never changes who plays** — the top 4 in the queue always play, so playtime stays equal. It only decides how those 4 are split into Team A (2) vs. Team B (2). Of the 3 possible splits, it picks the one with the lowest penalty, where a penalty is added for each teammate pair that were teammates in either player's previous 2 matches this session. Ties are broken deterministically (first split in a fixed order).

### Core Matchmaking Query Logic (Conceptual)

```sql
SELECT
    sp.player_id,
    p.name,
    sp.games_played,
    sp.ready_since
FROM session_players sp
JOIN players p ON sp.player_id = p.id
WHERE sp.session_id = :current_session_id
  AND sp.status = 'READY'
ORDER BY
    sp.priority_next DESC,
    sp.games_played ASC,
    sp.ready_since ASC
LIMIT 5; -- Top 4 become Players; 5th becomes Umpire.
         -- If fewer than 5 rows are returned, no match is suggested.
```

## 6. Database Schema & Scalable Stats Architecture (SQLite / Drizzle Ready)

To avoid expensive `COUNT` and `JOIN` aggregations when the database grows to millions of match records, the system uses **Event Sourcing + Pre-Aggregated Materialized Stats**:

* **Source of Truth (`matches` & `match_players`):** Stores immutable per-match records and outcomes for full auditability and head-to-head history.
* **Fast Read Cache (`players`):** Stores pre-aggregated lifetime counters updated atomically inside an ACID transaction whenever a match finishes, enabling O(1) leaderboard and profile lookups.

### `players` (Persistent Identity & Pre-Aggregated Career Stats)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`name`|`TEXT`|`NOT NULL`|Display name / nickname|
|`recovery_code`|`TEXT`|`UNIQUE, NOT NULL`|Auto-generated player code (`XXXX-XXXX`, no look-alike characters); used for account recovery|
|`auth_token`|`TEXT`|`UNIQUE, NOT NULL`|Stored in client `localStorage` for 1-tap session rejoin; rotated on recovery|
|`total_wins`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career wins|
|`total_losses`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career losses|
|`total_games_played`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career matches played (includes cancelled matches)|
|`current_streak`|`INTEGER`|`DEFAULT 0`|Positive for win streak, negative for loss streak|
|`created_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### `sessions` (Each Badminton Night)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`name`|`TEXT`|`NOT NULL`|e.g., "Thursday Night — 2026-12-10"|
|`join_code`|`TEXT`|`UNIQUE, NOT NULL`|Embedded in session QR code|
|`qm_pin_hash`|`TEXT`|`NOT NULL`|Hashed QM PIN; entering the PIN grants QM powers|
|`points_to_win`|`INTEGER`|`NOT NULL, DEFAULT 21`|Configurable per session (e.g., 11 / 15 / 21)|
|`win_by_two`|`INTEGER`|`NOT NULL, DEFAULT 1`|`1` = must win by 2 points (deuce)|
|`point_cap`|`INTEGER`|`NULLABLE`|Hard cap when `win_by_two = 1` (e.g., 30); `NULL` = no cap|
|`status`|`TEXT`|`NOT NULL`|`'ACTIVE'`, `'COMPLETED'`|
|`ends_at`|`TEXT`|`NULLABLE`|ISO-8601 end time, required when creating a session (within 24 h). `NULL` only for sessions created before end times existed: they never auto-close|
|`created_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### `courts` (Physical Courts Available in Session)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`|
|`court_number`|`INTEGER`|`NOT NULL`|e.g., `1`, `2`, `3`; `UNIQUE(session_id, court_number)`|
|`status`|`TEXT`|`NOT NULL`|`'AVAILABLE'`, `'IN_USE'`|

### `session_players` (Session Roster & Queue State)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`; `UNIQUE(session_id, player_id)`|
|`player_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`status`|`TEXT`|`NOT NULL`|`'RESTING'`, `'READY'`, `'PLAYING'`, `'UMPIRING'`, `'LEFT'` (tapped Leave; hidden from the roster, restored to `'RESTING'` on rejoin with `games_played` kept; not allowed mid-match)|
|`is_qm`|`INTEGER`|`DEFAULT 0`|`1` after the player enters the correct QM PIN|
|`priority_next`|`INTEGER`|`DEFAULT 0`|`1` = umpire whose turn came up while officiating; ranked first, cleared once placed|
|`games_played`|`INTEGER`|`DEFAULT 0`|Session-specific count; incremented when a match ends (completed or cancelled) as a Player|
|`ready_since`|`TEXT`|`NULLABLE`|Updated every time player toggles status to `'READY'`; kept unchanged while `'UMPIRING'` so the umpire's queue rank can be checked (§4)|
|`joined_at`|`TEXT`|`NOT NULL`|Arrival timestamp|

### `matches` (Active & Historical Games)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`|
|`court_id`|`TEXT`|`FOREIGN KEY`|References `courts.id`|
|`umpire_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`approved_by`|`TEXT`|`FOREIGN KEY`|References `players.id` (the QM who approved the match)|
|`team_a_score`|`INTEGER`|`DEFAULT 0`|Live synced via WebSockets|
|`team_b_score`|`INTEGER`|`DEFAULT 0`|Live synced via WebSockets|
|`score_version`|`INTEGER`|`DEFAULT 0`|Incremented on every score change; clients send the version they based an update on so retries after reconnect are idempotent|
|`status`|`TEXT`|`NOT NULL`|`'IN_PROGRESS'`, `'COMPLETED'`, `'CANCELLED'`|
|`started_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|
|`ended_at`|`TEXT`|`NULLABLE`|ISO-8601 timestamp|

### `match_players` (Lineup & Team Assignments — Source of Truth)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`match_id`|`TEXT`|`FOREIGN KEY`|References `matches.id`|
|`player_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`team`|`TEXT`|`NOT NULL`|`'A'` or `'B'`|
|`is_winner`|`INTEGER`|`NULLABLE`|`1` for win, `0` for loss, `NULL` for cancelled (SQLite boolean compatible)|
|`created_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### `score_events` (Score Log)

Every accepted umpire score update is appended here, including undos, so a match can be replayed point by point. Rejected (stale) updates are not logged.

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`match_id`|`TEXT`|`FOREIGN KEY`|References `matches.id`; `UNIQUE(match_id, score_version)`|
|`score_version`|`INTEGER`|`NOT NULL`|The match's `score_version` after this change (orders events exactly as applied)|
|`team_a_score`|`INTEGER`|`NOT NULL`|Score after the change|
|`team_b_score`|`INTEGER`|`NOT NULL`|Score after the change|
|`actor_id`|`TEXT`|`FOREIGN KEY`|References `players.id` (the umpire, or a QM stepping in)|
|`created_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### Indexing & Transactional Integrity Rules

* **Composite History Index:** Create an index on `match_players(player_id, created_at DESC)` so fetching a single player's recent match log scans only their index slice rather than the full table.
* **Atomic Match Start (`db.transaction`):** When a QM approves a match: re-verify all 5 participants are still `READY` and the court is `AVAILABLE`; insert `matches` + `match_players`; set 4 players to `PLAYING` and 1 to `UMPIRING`; clear `priority_next` for placed players; run the umpire turn check (§4) and set `priority_next` for any umpire on another court who would have made the top 4; set the court to `IN_USE`. If any check fails, abort and re-suggest.
* **Atomic Match Completion (`db.transaction`):** When an umpire finalizes a match, execute all updates inside one ACID transaction:
  1. Validate the final score meets the session's winning condition (no ties). Set `matches.status = 'COMPLETED'` and record `ended_at`.
  2. Set `match_players.is_winner` (`1` or `0`) for all 4 participants.
  3. Increment `session_players.games_played` for the 4 players and reset all 5 participants (4 players + 1 umpire) to `status = 'RESTING'`. Set the court to `AVAILABLE`.
  4. Atomically update career stats on `players` (`total_wins`, `total_losses`, `total_games_played`, and `current_streak`).

### Session End Time & Auto-Expiry

* **Required at creation:** the creator picks an **Ends at** clock time (default: 2 hours from now, rounded up to the next half hour; a time earlier than now means after midnight).
* **Last 15 minutes:** every player and the laptop display show "Session ends at HH:MM · N min left". Only QMs see the extend controls (**+15 min**, **+30 min**, **+1 hr**, **Pick time**). QMs can also change the end time any time from settings (extend or shorten).
* **At the end time ("time's up"):** no new matches are suggested or approved; running matches continue and can be scored and submitted. Everyone sees "Time's up — finishing current matches". A QM extending the session lifts this.
* **Auto-close:** the session becomes `COMPLETED` as soon as it is past its end time and no match is in progress: immediately at the end time if courts are idle, otherwise when the last running match is submitted or cancelled. A server sweep checks every 15 s and pushes the change to all clients.
* Matchmaking has no "last call" cutoff before the end time; the QM decides whether to approve a late match.
* Countdowns use the server's clock (sent with each snapshot), so phones with a wrong clock still count down correctly.

### Cancelled Matches

A QM may cancel an in-progress match (e.g., injury). A cancelled match **counts as played**:

1. Set `matches.status = 'CANCELLED'` and record `ended_at`. `match_players.is_winner` stays `NULL`.
2. Increment `session_players.games_played` and `players.total_games_played` for the 4 players. No win/loss is recorded and `current_streak` is unchanged.
3. Reset all 5 participants to `RESTING` and set the court to `AVAILABLE`.

## 7. UX & Screen State Machine ("Zero-Friction" Design)

The client app uses **One-Screen Role Morphing** — players never navigate menus. Socket events dynamically transform their screen based on `session_players.status`:

1. **State: `RESTING` (Default on Join / Post-Match)**
   * Displays personal stats (`Games Played: X`) and live court scoreboards.
   * Features one massive, high-contrast button: **[ I AM READY TO PLAY ]**.
2. **State: `READY` (In Queue)**
   * Button toggles to **[ READY — Tap to Cancel / Rest ]**.
   * Displays live queue standing (e.g., *"You are #2 in line for the next open court"*).
   * If fewer than 5 players are READY, shows *"Waiting for N more players"*.
3. **State: `PLAYING` (Match Assigned)**
   * Phone vibrates (`navigator.vibrate`) and displays a full-screen alert: **"COURT 2 — YOU'RE UP!"**
   * Clearly displays Partner vs. Opponents and the assigned Umpire.
4. **State: `UMPIRING` (Officiating)**
   * Screen morphs into a landscape/portrait **Live Scoreboard Controller**:
     * Huge tap targets: **[ +1 TEAM A ]** and **[ +1 TEAM B ]** with **Optimistic UI** (instant local increment + background WebSocket sync, reconciled via `score_version`).
     * Includes **[ Undo Last Point ]** and **[ End Match & Submit Final Score ]** (triggers the atomic match-completion transaction).
   * **Scoring rules (configurable per session):** rally scoring to `points_to_win`. If `win_by_two = 1`, a team must lead by 2, up to `point_cap` (first to the cap wins). When the winning condition is reached the controller prompts the umpire to confirm the end of the match. Submitting a tied score is rejected.

**QM Overlay:** Players with `is_qm = 1` additionally see a QM panel on the same screen: the suggested next match (4 players, umpire, court) with **[ Approve & Start Match ]**, swap dropdowns, a cancel-match control for in-progress matches, and session settings.

**Match History:** The session screen lists tonight's finished matches (teams, final score, winner, court, umpire, duration). **My match history** lists the player's own matches across all sessions (via the `match_players(player_id, created_at DESC)` index). Tapping a match opens its point-by-point score log from `score_events`, with undos marked.

**Umpire Full Screen:** The umpire controller has a **⛶ Full screen** button on every device. Where the browser supports the Fullscreen API (Android, desktop, iPad) it uses real OS full screen. iPhone Safari has no full-screen API for web pages, so there the button toggles an in-app focus mode that hides the controller's header and lets the two score pads fill all the space Safari leaves; for an edge-to-edge view the app can still be launched from the home screen (**Share → Add to Home Screen**; the page ships a web app manifest and Apple meta tags). The controller also requests a screen wake lock, which browsers only grant on HTTPS/localhost.

**Vibration & Sound:** On assignment (playing or umpiring), `navigator.vibrate` buzzes the phone on Android, and a short synthesised chime plays on all phones (Web Audio; unlocked by the player's first tap; on iOS 17+ it plays even with the silent switch on). Players can mute the chime with the 🔔 toggle in the header (saved per phone). iOS does not support web vibration in any browser, and neither alert can reach a page whose screen is off without HTTPS push notifications (roadmap). The same Web Audio layer also plays short distinct cues for everyday events (all muted by the 🔔 toggle, which is in both the main and umpire headers): a soft blip when another player joins, a rising confirmation when you tap "I'm ready", a gentle two-note notification to the QM (and to players in the lineup) when a match is suggested and waiting for approval, a quick pop each time the umpire adds a point, and a short fanfare across the session when a game ends. The laptop display plays the join, match-ready and game-ended cues too; because browsers mute a page until it is clicked, the display shows an **Enable sound** button (and then the 🔔 toggle) so an untouched screen can be switched on with one tap.

**Laptop Display (`/display?code=XXXXXX`):** A page for the host laptop or a court-side screen: a large join QR and code beside live court scoreboards and the queue (who is up next). It watches the session as a spectator and does not join the roster. Its one action is **End session now** (force terminate): since the display isn't signed in, it requires the QM PIN. It ends the session immediately; matches in progress are cancelled (counted as played, no win/loss).

**QM PIN attempts:** 5 wrong PINs in a row (from phones or the display) lock PIN entry for that session for 1 minute.

## 8. Future Roadmap (Post-MVP)

* Cloud migration (SQLite → PostgreSQL) for persistent cross-session leaderboards, win/loss ratios, and ELO skill balancing.
* Automated court fee splitting & payment status tracker per session.
* HTTPS on a real domain so browsers with HTTPS-only settings can join without changes.
* Richer "Jumbotron" view (the MVP has a basic laptop display, §7).
