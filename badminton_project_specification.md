# Badminton Project — Technical \& Product Specification

## 1\. Executive Summary \& Problem Statement

Casual company badminton sessions suffer from three recurring operational bottlenecks:

1. **Unfair Playtime:** Players who arrive late pay the same court fee as everyone else but receive significantly less court time due to ad-hoc rotations.
2. **Lack of Court Visibility:** Without a central tracker, players do not know who is playing next on which court, nor can they view live scores across courts.
3. **Social Cliques:** Players naturally form closed mini-groups and rotate exclusively among themselves on a single court, breaking true group-wide rotation.

**Goal:** Build a centralized, ultra-fast, local-first (intranet) queuing and live-scoring web application tailored for low-signal badminton venues, architected for a seamless future migration to an online cloud deployment.

## 2\. Network \& Deployment Architecture

Badminton venues typically have thick concrete walls and poor cellular reception. The MVP will run entirely on a local intranet.

* **Hardware:** A dedicated pocket travel router (e.g., GL.iNet or TP-Link) powered by a standard power bank, hosting a local Wi-Fi network (`Badminton-Queue`) connected to a host laptop running the server.
* **Zero-Friction Access:**

  * Configure local mDNS (e.g., `http://badminton.local`) or router DNS redirection so players never have to type raw IP addresses.
  * **Session QR Code:** Encodes the local Wi-Fi credentials and/or the direct local session URL.
* **Future Online Migration Path:**

  * Built using **Drizzle ORM** (or Prisma) with standard SQL data types (`INTEGER`, `TEXT`, `REAL`, ISO-8601 timestamps) so migrating from local **SQLite** to cloud **PostgreSQL** requires only updating the connection string and running migrations.

## 3\. Tech Stack ("Impatient UX" Edition)

Optimized for sub-second load times and zero input lag on older or budget smartphones:

* **Backend:** Node.js + Express (or Fastify) + **Socket.io** (real-time bidirectional state sync for live scores and court assignments).
* **Database:** **SQLite** with Write-Ahead Logging enabled (`PRAGMA journal\_mode = WAL;`) to allow concurrent reads from all players while umpires write score updates without locking.
* **ORM:** **Drizzle ORM** (lightweight, zero-overhead, seamless SQLite-to-PostgreSQL portability).
* **Frontend:** **Preact** (3KB React-compatible runtime) + **Tailwind CSS** (zero runtime styling overhead).

## 4\. User Roles \& Permissions

Every participant connected to the session is assigned a dynamic role based on the current state of the courts:

1. **Player:**

   * Registers once (persisted via `localStorage` magic token for instant future logins).
   * Toggles **"Ready"** status when physically prepared to play.
   * Views live court assignments, queue position, and real-time scores across all courts.
2. **Umpire:**

   * Automatically drafted from the pool of **Ready / Resting** players when a match is created.
   * Receives a dedicated two-button scoring interface on their phone.
   * **Fairness Rule:** Umpiring does **not** increment `games\_played`. If an umpire's turn to play comes up while officiating, they are locked into priority placement for the *next* available court once their match concludes.
3. **Queue Master (QM) — *Hybrid Control (Subject to Final Confirmation)*:**

   * System auto-suggests the optimal 4 players, 1 umpire, and open court.
   * QM has a one-tap **"Approve \& Start Match"** button, plus an override/swap dropdown to handle sudden injuries, restroom breaks, or late arrivals.

## 5\. Fair-Play Matchmaking \& Anti-Clique Engine

Instead of a naive First-In, First-Out (FIFO) queue, matchmaking uses a deterministic priority score calculated across all players with `status = 'READY'`:

### Priority Rules (In Order of Weight)

1. **Lowest `games\_played` (Primary):** Ensures latecomers (`games\_played = 0`) immediately jump to the front of the queue once marked `READY`, guaranteeing equal value for equal court fees.
2. **Longest `ready\_since` Timestamp (Tie-Breaker):** Among players with the same number of games played, whoever has been waiting in the `READY` state longest is picked first.
3. **Anti-Clique Mixer (Soft Constraint):** When grouping 4 players into Team A (`2`) vs. Team B (`2`), the algorithm penalizes pairings where the same two teammates or same four players appeared together in the previous 2 matches.

### Core Matchmaking Query Logic (Conceptual)

```
SELECT 
    sp.player\_id,
    p.name,
    sp.games\_played,
    sp.ready\_since
FROM session\_players sp
JOIN players p ON sp.player\_id = p.id
WHERE sp.session\_id = :current\_session\_id
  AND sp.status = 'READY'
ORDER BY 
    sp.games\_played ASC,
    sp.ready\_since ASC
LIMIT 5; -- Top 4 become Players; 5th becomes Umpire (or next eligible resting player)

```

## 6\. Database Schema \& Scalable Stats Architecture (SQLite / Drizzle Ready)

To avoid expensive `COUNT` and `JOIN` aggregations when the database grows to millions of match records, the system uses **Event Sourcing + Pre-Aggregated Materialized Stats**:

* **Source of Truth (`matches` \& `match\_players`):** Stores immutable per-match records and outcomes for full auditability and head-to-head history.
* **Fast Read Cache (`players`):** Stores pre-aggregated lifetime counters updated atomically inside an ACID transaction whenever a match finishes, enabling $O(1)$ leaderboard and profile lookups.

### `players` (Persistent Identity \& Pre-Aggregated Career Stats)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`name`|`TEXT`|`NOT NULL`|Display name / nickname|
|`employee\_id`|`TEXT`|`UNIQUE`|Optional identifier for company tracking|
|`auth\_token`|`TEXT`|`UNIQUE, NOT NULL`|Stored in client `localStorage` for 1-tap session rejoin|
|`total\_wins`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career wins|
|`total\_losses`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career losses|
|`total\_games\_played`|`INTEGER`|`DEFAULT 0`|Pre-aggregated career matches played|
|`total\_points\_scored`|`INTEGER`|`DEFAULT 0`|Cumulative points for tie-breakers / differential|
|`current\_streak`|`INTEGER`|`DEFAULT 0`|Positive for win streak, negative for loss streak|
|`created\_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### `sessions` (Each Badminton Night)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`join\_code`|`TEXT`|`UNIQUE, NOT NULL`|Embedded in session QR code|
|`status`|`TEXT`|`NOT NULL`|`'ACTIVE'`, `'COMPLETED'`|
|`created\_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### `courts` (Physical Courts Available in Session)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session\_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`|
|`court\_number`|`INTEGER`|`NOT NULL`|e.g., `1`, `2`, `3`|
|`status`|`TEXT`|`NOT NULL`|`'AVAILABLE'`, `'IN\_USE'`|

### `session\_players` (Session Roster \& Queue State)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session\_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`|
|`player\_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`status`|`TEXT`|`NOT NULL`|`'RESTING'`, `'READY'`, `'PLAYING'`, `'UMPIRING'`|
|`games\_played`|`INTEGER`|`DEFAULT 0`|Session-specific count; incremented when match completes as a Player|
|`ready\_since`|`TEXT`|`NULLABLE`|Updated every time player toggles status to `'READY'`|
|`joined\_at`|`TEXT`|`NOT NULL`|Arrival timestamp|

### `matches` (Active \& Historical Games)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`session\_id`|`TEXT`|`FOREIGN KEY`|References `sessions.id`|
|`court\_id`|`TEXT`|`FOREIGN KEY`|References `courts.id`|
|`umpire\_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`team\_a\_score`|`INTEGER`|`DEFAULT 0`|Live synced via WebSockets|
|`team\_b\_score`|`INTEGER`|`DEFAULT 0`|Live synced via WebSockets|
|`status`|`TEXT`|`NOT NULL`|`'IN\_PROGRESS'`, `'COMPLETED'`, `'CANCELLED'`|
|`started\_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|
|`ended\_at`|`TEXT`|`NULLABLE`|ISO-8601 timestamp|

### `match\_players` (Lineup \& Team Assignments — Source of Truth)

|Column|Type|Constraints|Notes|
|-|-|-|-|
|`id`|`TEXT`|`PRIMARY KEY`|UUIDv4|
|`match\_id`|`TEXT`|`FOREIGN KEY`|References `matches.id`|
|`player\_id`|`TEXT`|`FOREIGN KEY`|References `players.id`|
|`team`|`TEXT`|`NOT NULL`|`'A'` or `'B'`|
|`is\_winner`|`INTEGER`|`NULLABLE`|`1` for win, `0` for loss (SQLite boolean compatible)|
|`created\_at`|`TEXT`|`NOT NULL`|ISO-8601 timestamp|

### Indexing \& Transactional Integrity Rules

* **Composite History Index:** Create an index on `match\_players(player\_id, created\_at DESC)` so fetching a single player's recent match log scans only their index slice rather than the full table.
* **Atomic Match Completion (`db.transaction`):** When an umpire finalizes a match, execute all updates inside one ACID transaction:

  1. Set `matches.status = 'COMPLETED'` and record `ended\_at`.
  2. Set `match\_players.is\_winner` (`1` or `0`) for all 4 participants.
  3. Increment `session\_players.games\_played` for the 4 players and reset all 5 participants (4 players + 1 umpire) to `status = 'RESTING'`.
  4. Atomically update career stats on `players` (`total\_wins`, `total\_losses`, `total\_games\_played`, `total\_points\_scored`, and `current\_streak`).

## 7\. UX \& Screen State Machine ("Zero-Friction" Design)

The client app uses **One-Screen Role Morphing**—players never navigate menus. Socket events dynamically transform their screen based on `session\_players.status`:

1. **State: `RESTING` (Default on Join / Post-Match)**

   * Displays personal stats (`Games Played: X`) and live court scoreboards.
   * Features one massive, high-contrast button: **\[ I AM READY TO PLAY ]**.
2. **State: `READY` (In Queue)**

   * Button toggles to

     $$
READY (Tap to Cancel / Rest)
$$

     .

   * Displays live queue standing (e.g., *"You are #2 in line for the next open court"*).
3. **State: `PLAYING` (Match Assigned)**

   * Phone vibrates (`navigator.vibrate`) and displays a full-screen alert: **"COURT 2 — YOU'RE UP!"**
   * Clearly displays Partner vs. Opponents and the assigned Umpire.
4. **State: `UMPIRING` (Officiating)**

   * Screen morphs into a landscape/portrait **Live Scoreboard Controller**:

     * Huge tap targets:

       $$
+1 TEAM A
$$

       and

       $$
+1 TEAM B
$$

       with **Optimistic UI** (instant local increment + background WebSocket sync).

     * Includes **\[ Undo Last Point ]** and **\[ End Match \& Submit Final Score ]** (triggers the atomic match-completion transaction).

## 8\. Future Roadmap (Post-MVP)

* Cloud migration (SQLite $\\rightarrow$ PostgreSQL) for persistent cross-session leaderboards, win/loss ratios, and ELO skill balancing.
* Automated court fee splitting \& payment status tracker per session.
* Public "Jumbotron" spectator view for a court-side tablet or laptop.

