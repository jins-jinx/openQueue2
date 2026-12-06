import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { pairKey, rankQueue, suggestLineup, umpiresWhoseTurnCameUp, type QueueEntry } from '../shared/matchmaking';
import { isReachable, isWon, type ScoringRules } from '../shared/scoring';
import type { AuthResult, CourtView, LiveMatch, MatchDetail, MatchSummary, Me, SessionSnapshot, Suggestion } from '../shared/types';
import type { DB } from './db/client';
import { courts, matches, matchPlayers, players, scoreEvents, sessionPlayers, sessions } from './db/schema';

export class AppError extends Error {
  constructor(
    public code: 'BAD_REQUEST' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'STALE',
    message: string,
  ) {
    super(message);
  }
}

const fail = (code: AppError['code'], message: string): never => {
  throw new AppError(code, message);
};


function hashPin(pin: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('base64')}$${scryptSync(pin, salt, 32).toString('base64')}`;
}

function verifyPin(pin: string, stored: string): boolean {
  const [, salt, hash] = stored.split('$');
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(pin, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(actual, expected);
}

function cleanText(v: unknown, field: string, max = 40): string {
  if (typeof v !== 'string' || !v.trim()) fail('BAD_REQUEST', `${field} is required`);
  const s = (v as string).trim();
  if (s.length > max) fail('BAD_REQUEST', `${field} must be at most ${max} characters`);
  return s;
}

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** XXXX-XXXX from an alphabet without look-alike characters (0/O, 1/I/L). */
function newRecoveryCode(): string {
  const c = Array.from(randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

/**
 * Accept what people actually type: any case, spaces or no dash, and O/I/L for 0/1. Generated codes
 * never contain O/I/L, so mapping them is safe (older backfilled codes are hex and may contain 0/1).
 */
function normalizeRecoveryCode(v: unknown): string {
  const raw = typeof v === 'string' ? v.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
  const c = raw.replace(/O/g, '0').replace(/[IL]/g, '1');
  if (c.length !== 8) fail('BAD_REQUEST', 'Player codes look like KX7M-42PQ (8 letters/numbers)');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
}

function validateRules(r: { pointsToWin: unknown; winByTwo: unknown; pointCap: unknown }): ScoringRules {
  const pointsToWin = Number(r.pointsToWin);
  if (!Number.isInteger(pointsToWin) || pointsToWin < 1 || pointsToWin > 50)
    fail('BAD_REQUEST', 'Points to win must be between 1 and 50');
  const winByTwo = Boolean(r.winByTwo);
  let pointCap: number | null = null;
  if (winByTwo && r.pointCap != null && r.pointCap !== '') {
    pointCap = Number(r.pointCap);
    if (!Number.isInteger(pointCap) || pointCap <= pointsToWin || pointCap > 99)
      fail('BAD_REQUEST', 'Point cap must be greater than points to win (max 99)');
  }
  return { pointsToWin, winByTwo, pointCap };
}

function toMe(p: typeof players.$inferSelect): Me {
  return {
    id: p.id,
    name: p.name,
    recoveryCode: p.recoveryCode,
    totalWins: p.totalWins,
    totalLosses: p.totalLosses,
    totalGamesPlayed: p.totalGamesPlayed,
    currentStreak: p.currentStreak,
  };
}

const toEntry = (sp: typeof sessionPlayers.$inferSelect): QueueEntry => ({
  playerId: sp.playerId,
  gamesPlayed: sp.gamesPlayed,
  readySince: sp.readySince,
  priorityNext: sp.priorityNext === 1,
});

export class Service {
  constructor(
    private db: DB,
    private now: () => string = () => new Date().toISOString(),
  ) {}

  // ───────────── Identity ─────────────

  /** Sign up with just a name; the server generates the player code used for recovery. */
  register(name: unknown): AuthResult {
    const n = cleanText(name, 'Name');
    let recoveryCode: string;
    do recoveryCode = newRecoveryCode();
    while (this.db.select().from(players).where(eq(players.recoveryCode, recoveryCode)).get());
    const row = {
      id: randomUUID(),
      name: n,
      recoveryCode,
      authToken: randomBytes(32).toString('base64url'),
      createdAt: this.now(),
    };
    this.db.insert(players).values(row).run();
    return { token: row.authToken, player: toMe(this.db.select().from(players).where(eq(players.id, row.id)).get()!) };
  }

  /** Reclaim a profile with its player code; rotates the token so the old device is logged out. */
  recover(code: unknown): AuthResult {
    const recoveryCode = normalizeRecoveryCode(code);
    const p = this.db.select().from(players).where(eq(players.recoveryCode, recoveryCode)).get();
    if (!p) return fail('NOT_FOUND', 'No player with that code — check it against your screenshot');
    const token = randomBytes(32).toString('base64url');
    this.db.update(players).set({ authToken: token }).where(eq(players.id, p.id)).run();
    return { token, player: toMe({ ...p, authToken: token }) };
  }

  /** Read-only lookup for spectators (join preview, laptop display). */
  sessionIdByCode(joinCode: unknown): string {
    const code = typeof joinCode === 'string' ? joinCode.trim().toUpperCase() : '';
    const s = this.db.select({ id: sessions.id }).from(sessions).where(eq(sessions.joinCode, code)).get();
    if (!s) return fail('NOT_FOUND', 'No session with that code');
    return s.id;
  }

  playerByToken(token: unknown): Me {
    if (typeof token !== 'string' || !token) return fail('UNAUTHORIZED', 'Not signed in');
    const p = this.db.select().from(players).where(eq(players.authToken, token)).get();
    if (!p) return fail('UNAUTHORIZED', 'Session expired — sign in again');
    return toMe(p);
  }

  me(playerId: string): Me {
    return toMe(this.db.select().from(players).where(eq(players.id, playerId)).get()!);
  }

  /** Change the signed-in player's display name. */
  rename(playerId: string, name: unknown): Me {
    const n = cleanText(name, 'Name');
    this.db.update(players).set({ name: n }).where(eq(players.id, playerId)).run();
    return this.me(playerId);
  }

  // ───────────── Sessions ─────────────

  createSession(
    creatorId: string,
    input: { name: unknown; qmPin: unknown; courts: unknown; pointsToWin: unknown; winByTwo: unknown; pointCap: unknown; endsAt: unknown },
  ): { joinCode: string } {
    const name = cleanText(input.name, 'Session name', 60);
    const pin = typeof input.qmPin === 'string' ? input.qmPin.trim() : '';
    if (pin.length < 4 || pin.length > 12) fail('BAD_REQUEST', 'QM PIN must be 4–12 characters');
    const courtCount = Number(input.courts);
    if (!Number.isInteger(courtCount) || courtCount < 1 || courtCount > 20)
      fail('BAD_REQUEST', 'Number of courts must be between 1 and 20');
    const rules = validateRules(input);
    const endsAt = this.validEndsAt(input.endsAt);

    return this.db.transaction((tx) => {
      let joinCode: string;
      do {
        joinCode = Array.from(randomBytes(6), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
      } while (tx.select().from(sessions).where(eq(sessions.joinCode, joinCode)).get());

      const sessionId = randomUUID();
      const now = this.now();
      tx.insert(sessions)
        .values({
          id: sessionId,
          name,
          joinCode,
          qmPinHash: hashPin(pin),
          pointsToWin: rules.pointsToWin,
          winByTwo: rules.winByTwo ? 1 : 0,
          pointCap: rules.pointCap,
          endsAt,
          status: 'ACTIVE',
          createdAt: now,
        })
        .run();
      for (let n = 1; n <= courtCount; n++)
        tx.insert(courts).values({ id: randomUUID(), sessionId, courtNumber: n, status: 'AVAILABLE' }).run();
      // The creator knows the PIN, so they start as a QM.
      tx.insert(sessionPlayers)
        .values({ id: randomUUID(), sessionId, playerId: creatorId, status: 'RESTING', isQm: 1, joinedAt: now })
        .run();
      return { joinCode };
    });
  }

  /** Join (or rejoin) a session by code. Returns the session id. */
  joinSession(playerId: string, joinCode: unknown): string {
    const code = typeof joinCode === 'string' ? joinCode.trim().toUpperCase() : '';
    const s = this.db.select().from(sessions).where(eq(sessions.joinCode, code)).get();
    if (!s) return fail('NOT_FOUND', 'No session with that code');
    const existing = this.sessionPlayer(s.id, playerId);
    if (!existing || existing.status === 'LEFT') {
      if (s.status !== 'ACTIVE') fail('BAD_REQUEST', 'This session has ended');
      if (existing)
        // Rejoining after Leave: back on the roster with tonight's games_played intact.
        this.db.update(sessionPlayers).set({ status: 'RESTING', readySince: null }).where(eq(sessionPlayers.id, existing.id)).run();
      else
        this.db
          .insert(sessionPlayers)
          .values({ id: randomUUID(), sessionId: s.id, playerId, status: 'RESTING', joinedAt: this.now() })
          .onConflictDoNothing()
          .run();
    }
    return s.id;
  }

  /** Take a player off the roster. Not allowed mid-match: the match has to end or be cancelled first. */
  leaveSession(sessionId: string, playerId: string): void {
    const sp = this.sessionPlayer(sessionId, playerId);
    if (!sp || sp.status === 'LEFT') return;
    if (sp.status === 'PLAYING' || sp.status === 'UMPIRING')
      fail('CONFLICT', 'You’re in a match — finish it (or ask a QM to cancel it) before leaving');
    this.db.update(sessionPlayers).set({ status: 'LEFT', readySince: null }).where(eq(sessionPlayers.id, sp.id)).run();
  }

  setReady(sessionId: string, playerId: string, ready: boolean): void {
    this.activeSession(sessionId);
    const sp = this.requireMember(sessionId, playerId);
    if (sp.status === 'PLAYING' || sp.status === 'UMPIRING') fail('CONFLICT', 'You are in a match right now');
    if (ready && sp.status === 'READY') return;
    if (!ready && sp.status === 'RESTING') return;
    this.db
      .update(sessionPlayers)
      .set(ready ? { status: 'READY', readySince: this.now() } : { status: 'RESTING', readySince: null })
      .where(eq(sessionPlayers.id, sp.id))
      .run();
  }

  unlockQm(sessionId: string, playerId: string, pin: unknown): void {
    const s = this.activeSession(sessionId);
    const sp = this.requireMember(sessionId, playerId);
    this.checkPin(s, pin);
    this.db.update(sessionPlayers).set({ isQm: 1 }).where(eq(sessionPlayers.id, sp.id)).run();
  }

  updateSettings(sessionId: string, qmId: string, input: { pointsToWin: unknown; winByTwo: unknown; pointCap: unknown }): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    const r = validateRules(input);
    this.db
      .update(sessions)
      .set({ pointsToWin: r.pointsToWin, winByTwo: r.winByTwo ? 1 : 0, pointCap: r.pointCap })
      .where(eq(sessions.id, sessionId))
      .run();
  }

  addCourt(sessionId: string, qmId: string): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    this.db.transaction((tx) => {
      const max = tx
        .select({ n: sql<number>`coalesce(max(${courts.courtNumber}), 0)` })
        .from(courts)
        .where(eq(courts.sessionId, sessionId))
        .get()!.n;
      if (max >= 20) fail('BAD_REQUEST', 'At most 20 courts');
      tx.insert(courts).values({ id: randomUUID(), sessionId, courtNumber: max + 1, status: 'AVAILABLE' }).run();
    });
  }

  /** Only courts that have never hosted a match can be removed (match history references them). */
  removeCourt(sessionId: string, qmId: string, courtId: string): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    this.db.transaction((tx) => {
      const c = tx
        .select()
        .from(courts)
        .where(and(eq(courts.id, courtId), eq(courts.sessionId, sessionId)))
        .get();
      if (!c) return fail('NOT_FOUND', 'Court not found');
      if (tx.select().from(matches).where(eq(matches.courtId, courtId)).get())
        fail('CONFLICT', 'This court already has match history and cannot be removed');
      tx.delete(courts).where(eq(courts.id, courtId)).run();
    });
  }

  endSession(sessionId: string, qmId: string): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    const live = this.db
      .select()
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), eq(matches.status, 'IN_PROGRESS')))
      .get();
    if (live) fail('CONFLICT', 'Finish or cancel all matches before ending the session');
    this.db.update(sessions).set({ status: 'COMPLETED' }).where(eq(sessions.id, sessionId)).run();
  }
  /** QM sets a new end time (extend, or shorten). Also lifts "time's up" if moved into the future. */
  setEndTime(sessionId: string, qmId: string, endsAt: unknown): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    this.db.update(sessions).set({ endsAt: this.validEndsAt(endsAt) }).where(eq(sessions.id, sessionId)).run();
  }

  /**
   * Called periodically. Sessions past their end time either complete now (nothing running) or are
   * "closing" (waiting for running matches; they complete when the last one is submitted/cancelled).
   */
  expireDue(): { completed: string[]; closing: string[] } {
    const due = this.db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.status, 'ACTIVE'), sql`${sessions.endsAt} IS NOT NULL`, sql`${sessions.endsAt} <= ${this.now()}`))
      .all();
    const completed: string[] = [];
    const closing: string[] = [];
    for (const { id } of due) (this.completeIfExpired(id) ? completed : closing).push(id);
    return { completed, closing };
  }

  /** Complete the session if it's past its end time and no match is still running. */
  private completeIfExpired(sessionId: string): boolean {
    const s = this.db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!s || s.status !== 'ACTIVE' || !this.isPastEnd(s)) return false;
    const live = this.db
      .select({ id: matches.id })
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), eq(matches.status, 'IN_PROGRESS')))
      .get();
    if (live) return false;
    this.db.update(sessions).set({ status: 'COMPLETED' }).where(eq(sessions.id, sessionId)).run();
    return true;
  }

  private isPastEnd(s: typeof sessions.$inferSelect): boolean {
    return s.endsAt != null && this.now() >= s.endsAt;
  }

  /** An end time must be in the future and within the next 24 hours. Returns normalized ISO-8601. */
  private validEndsAt(v: unknown): string {
    const t = typeof v === 'string' ? Date.parse(v) : NaN;
    if (Number.isNaN(t)) return fail('BAD_REQUEST', 'Choose when the session ends');
    const now = Date.parse(this.now());
    if (t <= now) fail('BAD_REQUEST', 'The end time must be in the future');
    if (t > now + 24 * 3600_000) fail('BAD_REQUEST', 'The end time must be within the next 24 hours');
    return new Date(t).toISOString();
  }


  // ───────────── Matches ─────────────

  /** Atomic match start (spec §6). The QM may have swapped players from the suggestion. */
  approve(sessionId: string, qmId: string, lineup: Suggestion): void {
    if (this.isPastEnd(this.activeSession(sessionId)))
      fail('CONFLICT', 'Time’s up — a QM needs to extend the session to start more matches');
    this.requireQm(sessionId, qmId);
    const teamsOk = Array.isArray(lineup?.teamA) && Array.isArray(lineup?.teamB) && lineup.teamA.length === 2 && lineup.teamB.length === 2;
    const ids = teamsOk ? [...lineup.teamA, ...lineup.teamB, lineup.umpireId] : [];
    if (!teamsOk || ids.some((x) => typeof x !== 'string') || new Set(ids).size !== 5)
      fail('BAD_REQUEST', 'A match needs 4 different players and a different umpire');

    this.db.transaction((tx) => {
      const court = tx
        .select()
        .from(courts)
        .where(and(eq(courts.id, lineup.courtId), eq(courts.sessionId, sessionId)))
        .get();
      if (!court) return fail('NOT_FOUND', 'Court not found');
      if (court.status !== 'AVAILABLE') fail('CONFLICT', `Court ${court.courtNumber} is already in use`);

      const members = tx
        .select()
        .from(sessionPlayers)
        .where(and(eq(sessionPlayers.sessionId, sessionId), inArray(sessionPlayers.playerId, ids as string[])))
        .all();
      if (members.length !== 5 || members.some((m) => m.status !== 'READY'))
        fail('CONFLICT', 'Everyone in the lineup must be READY — the queue changed, check the new suggestion');

      const playerIds = [...lineup.teamA, ...lineup.teamB];
      const placedFour = members.filter((m) => playerIds.includes(m.playerId)).map(toEntry);
      const umpiring = tx
        .select()
        .from(sessionPlayers)
        .where(and(eq(sessionPlayers.sessionId, sessionId), eq(sessionPlayers.status, 'UMPIRING')))
        .all()
        .map(toEntry);
      const flagged = umpiresWhoseTurnCameUp(placedFour, umpiring);

      const now = this.now();
      const matchId = randomUUID();
      tx.insert(matches)
        .values({
          id: matchId,
          sessionId,
          courtId: court.id,
          umpireId: lineup.umpireId,
          approvedBy: qmId,
          status: 'IN_PROGRESS',
          startedAt: now,
        })
        .run();
      tx.insert(matchPlayers)
        .values([
          ...lineup.teamA.map((p) => ({ id: randomUUID(), matchId, playerId: p, team: 'A' as const, createdAt: now })),
          ...lineup.teamB.map((p) => ({ id: randomUUID(), matchId, playerId: p, team: 'B' as const, createdAt: now })),
        ])
        .run();
      tx.update(sessionPlayers)
        .set({ status: 'PLAYING', priorityNext: 0, readySince: null })
        .where(and(eq(sessionPlayers.sessionId, sessionId), inArray(sessionPlayers.playerId, playerIds)))
        .run();
      // Umpire keeps ready_since so the turn check can rank them while they officiate.
      tx.update(sessionPlayers)
        .set({ status: 'UMPIRING' })
        .where(and(eq(sessionPlayers.sessionId, sessionId), eq(sessionPlayers.playerId, lineup.umpireId)))
        .run();
      if (flagged.length)
        tx.update(sessionPlayers)
          .set({ priorityNext: 1 })
          .where(and(eq(sessionPlayers.sessionId, sessionId), inArray(sessionPlayers.playerId, flagged)))
          .run();
      tx.update(courts).set({ status: 'IN_USE' }).where(eq(courts.id, court.id)).run();
    });
  }

  /**
   * Live score sync. The umpire sends the absolute score plus the version it was based on;
   * a mismatched version is rejected as STALE so a retried or out-of-order update can't double-count.
   */
  updateScore(
    sessionId: string,
    actorId: string,
    u: { matchId: string; teamAScore: number; teamBScore: number; baseVersion: number },
  ): { teamAScore: number; teamBScore: number; scoreVersion: number } {
    const s = this.activeSession(sessionId);
    return this.db.transaction((tx) => {
      const m = this.requireLiveMatch(tx, sessionId, u?.matchId);
      this.requireScorer(sessionId, actorId, m);
      if (u.baseVersion !== m.scoreVersion) fail('STALE', 'Score was updated elsewhere');
      if (!isReachable(u.teamAScore, u.teamBScore, rulesOf(s))) fail('BAD_REQUEST', 'That score is not possible under this session\'s rules');
      const next = { teamAScore: u.teamAScore, teamBScore: u.teamBScore, scoreVersion: m.scoreVersion + 1 };
      tx.update(matches).set(next).where(eq(matches.id, m.id)).run();
      tx.insert(scoreEvents)
        .values({ id: randomUUID(), matchId: m.id, actorId, createdAt: this.now(), ...next })
        .run();
      return next;
    });
  }

  /** Atomic match completion (spec §6). */
  submit(sessionId: string, actorId: string, u: { matchId: string; teamAScore: number; teamBScore: number }): void {
    const s = this.activeSession(sessionId);
    const rules = rulesOf(s);
    this.db.transaction((tx) => {
      const m = this.requireLiveMatch(tx, sessionId, u?.matchId);
      this.requireScorer(sessionId, actorId, m);
      const { teamAScore: a, teamBScore: b } = u;
      if (a === b) fail('BAD_REQUEST', 'A match cannot end in a tie');
      if (!isReachable(a, b, rules) || !isWon(a, b, rules))
        fail('BAD_REQUEST', `The match isn't finished yet — first to ${rules.pointsToWin}${rules.winByTwo ? ', win by 2' : ''}`);
      const winner = a > b ? 'A' : 'B';
      const now = this.now();

      tx.update(matches)
        .set({ status: 'COMPLETED', endedAt: now, teamAScore: a, teamBScore: b, scoreVersion: m.scoreVersion + 1 })
        .where(eq(matches.id, m.id))
        .run();
      // Submitted score differs from the last synced one (e.g. final taps sent with the submit): log it too.
      if (a !== m.teamAScore || b !== m.teamBScore)
        tx.insert(scoreEvents)
          .values({ id: randomUUID(), matchId: m.id, scoreVersion: m.scoreVersion + 1, teamAScore: a, teamBScore: b, actorId, createdAt: now })
          .run();
      const lineup = tx.select().from(matchPlayers).where(eq(matchPlayers.matchId, m.id)).all();
      for (const mp of lineup) {
        const won = mp.team === winner;
        tx.update(matchPlayers).set({ isWinner: won ? 1 : 0 }).where(eq(matchPlayers.id, mp.id)).run();
        tx.update(players)
          .set({
            totalWins: sql`${players.totalWins} + ${won ? 1 : 0}`,
            totalLosses: sql`${players.totalLosses} + ${won ? 0 : 1}`,
            totalGamesPlayed: sql`${players.totalGamesPlayed} + 1`,
            currentStreak: won
              ? sql`CASE WHEN ${players.currentStreak} > 0 THEN ${players.currentStreak} + 1 ELSE 1 END`
              : sql`CASE WHEN ${players.currentStreak} < 0 THEN ${players.currentStreak} - 1 ELSE -1 END`,
          })
          .where(eq(players.id, mp.playerId))
          .run();
      }
      this.releaseParticipants(tx, sessionId, m, lineup.map((mp) => mp.playerId));
    });
    this.completeIfExpired(sessionId);
  }

  /** QM cancel (spec §6 Cancelled Matches): counts as played, no win/loss, streak unchanged. */
  cancelMatch(sessionId: string, qmId: string, matchId: string): void {
    this.activeSession(sessionId);
    this.requireQm(sessionId, qmId);
    this.db.transaction((tx) => this.cancelLive(tx, sessionId, this.requireLiveMatch(tx, sessionId, matchId)));
    this.completeIfExpired(sessionId);
  }

  /**
   * Force-terminate from the laptop display (not signed in, so it takes the QM PIN). Ends the
   * session now: running matches are cancelled (counted as played, no win/loss) and it completes.
   */
  forceTerminate(sessionId: string, pin: unknown): { cancelledMatches: number } {
    this.checkPin(this.activeSession(sessionId), pin);
    return this.db.transaction((tx) => {
      const live = tx
        .select()
        .from(matches)
        .where(and(eq(matches.sessionId, sessionId), eq(matches.status, 'IN_PROGRESS')))
        .all();
      for (const m of live) this.cancelLive(tx, sessionId, m);
      tx.update(sessions).set({ status: 'COMPLETED' }).where(eq(sessions.id, sessionId)).run();
      return { cancelledMatches: live.length };
    });
  }

  /** Cancel one running match: counts as played, no win/loss, streak unchanged; everyone rests. */
  private cancelLive(tx: Pick<DB, 'select' | 'update'>, sessionId: string, m: typeof matches.$inferSelect) {
    tx.update(matches).set({ status: 'CANCELLED', endedAt: this.now() }).where(eq(matches.id, m.id)).run();
    const lineupIds = tx
      .select({ playerId: matchPlayers.playerId })
      .from(matchPlayers)
      .where(eq(matchPlayers.matchId, m.id))
      .all()
      .map((r) => r.playerId);
    tx.update(players)
      .set({ totalGamesPlayed: sql`${players.totalGamesPlayed} + 1` })
      .where(inArray(players.id, lineupIds))
      .run();
    this.releaseParticipants(tx, sessionId, m, lineupIds);
  }

  /** Failed QM PIN attempts per session: 5 wrong in a row locks PIN entry for a minute. */
  private pinFailures = new Map<string, { count: number; lockedUntil: number }>();

  private checkPin(s: typeof sessions.$inferSelect, pin: unknown) {
    const now = Date.parse(this.now());
    const f = this.pinFailures.get(s.id) ?? { count: 0, lockedUntil: 0 };
    if (f.lockedUntil > now)
      fail('FORBIDDEN', `Too many wrong PINs — try again in ${Math.ceil((f.lockedUntil - now) / 1000)} s`);
    if (typeof pin === 'string' && verifyPin(pin.trim(), s.qmPinHash)) {
      this.pinFailures.delete(s.id);
      return;
    }
    f.count += 1;
    if (f.count >= 5) {
      f.count = 0;
      f.lockedUntil = now + 60_000;
    }
    this.pinFailures.set(s.id, f);
    fail('FORBIDDEN', 'Wrong QM PIN');
  }

  // ───────────── Snapshot ─────────────

  snapshot(sessionId: string): SessionSnapshot {
    const s = this.db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!s) return fail('NOT_FOUND', 'Session not found');

    const courtRows = this.db
      .select()
      .from(courts)
      .where(eq(courts.sessionId, sessionId))
      .orderBy(courts.courtNumber)
      .all();
    const roster = this.db
      .select({ sp: sessionPlayers, name: players.name })
      .from(sessionPlayers)
      .innerJoin(players, eq(players.id, sessionPlayers.playerId))
      .where(and(eq(sessionPlayers.sessionId, sessionId), ne(sessionPlayers.status, 'LEFT')))
      .orderBy(players.name)
      .all();
    const matchRows = this.db
      .select()
      .from(matches)
      .where(eq(matches.sessionId, sessionId))
      .orderBy(matches.startedAt)
      .all();
    const mpRows = matchRows.length
      ? this.db
          .select()
          .from(matchPlayers)
          .where(inArray(matchPlayers.matchId, matchRows.map((m) => m.id)))
          .all()
      : [];
    const lineupOf = new Map<string, { A: string[]; B: string[] }>();
    for (const mp of mpRows) {
      const l = lineupOf.get(mp.matchId) ?? { A: [], B: [] };
      l[mp.team].push(mp.playerId);
      lineupOf.set(mp.matchId, l);
    }

    const courtViews: CourtView[] = courtRows.map((c) => {
      const m = matchRows.find((x) => x.courtId === c.id && x.status === 'IN_PROGRESS');
      let match: LiveMatch | null = null;
      if (m) {
        const l = lineupOf.get(m.id)!;
        match = {
          id: m.id,
          teamA: l.A as [string, string],
          teamB: l.B as [string, string],
          umpireId: m.umpireId,
          teamAScore: m.teamAScore,
          teamBScore: m.teamBScore,
          scoreVersion: m.scoreVersion,
          startedAt: m.startedAt,
        };
      }
      return { id: c.id, courtNumber: c.courtNumber, status: c.status, match };
    });

    const ready = roster.filter((r) => r.sp.status === 'READY').map((r) => toEntry(r.sp));
    const queue = rankQueue(ready).map((e) => e.playerId);

    // Anti-clique input: teammate pairs from each player's previous 2 matches this session.
    const recentPairs = new Map<string, number>();
    const counted = new Set<string>();
    const top4 = new Set(queue.slice(0, 4));
    const perPlayer = new Map<string, string[]>(); // playerId -> matchIds, newest first
    for (const m of [...matchRows].reverse()) {
      const l = lineupOf.get(m.id);
      if (!l) continue;
      for (const p of [...l.A, ...l.B]) {
        if (!top4.has(p)) continue;
        const list = perPlayer.get(p) ?? [];
        if (list.length < 2) list.push(m.id);
        perPlayer.set(p, list);
      }
    }
    for (const matchId of new Set([...perPlayer.values()].flat())) {
      if (counted.has(matchId)) continue;
      counted.add(matchId);
      const l = lineupOf.get(matchId)!;
      for (const team of [l.A, l.B]) {
        if (team.length === 2) recentPairs.set(pairKey(team[0], team[1]), (recentPairs.get(pairKey(team[0], team[1])) ?? 0) + 1);
      }
    }

    const freeCourt = s.status === 'ACTIVE' && !this.isPastEnd(s) ? courtViews.find((c) => c.status === 'AVAILABLE') : undefined;
    const lineup = freeCourt ? suggestLineup(ready, recentPairs) : null;

    return {
      session: {
        id: s.id,
        name: s.name,
        joinCode: s.joinCode,
        status: s.status,
        pointsToWin: s.pointsToWin,
        winByTwo: s.winByTwo === 1,
        pointCap: s.pointCap,
        endsAt: s.endsAt,
      },
      serverNow: this.now(),
      courts: courtViews,
      roster: roster.map((r) => ({
        playerId: r.sp.playerId,
        name: r.name,
        status: r.sp.status,
        isQm: r.sp.isQm === 1,
        priorityNext: r.sp.priorityNext === 1,
        gamesPlayed: r.sp.gamesPlayed,
        readySince: r.sp.readySince,
      })),
      queue,
      suggestion: lineup && freeCourt ? { ...lineup, courtId: freeCourt.id } : null,
      waitingFor: Math.max(0, 5 - ready.length),
      finishedMatches: matchRows.filter((m) => m.status !== 'IN_PROGRESS').length,
    };
  }

  // ───────────── History ─────────────

  /** Finished (completed + cancelled) matches of a session, newest first. */
  sessionMatches(sessionId: string): MatchSummary[] {
    const rows = this.db
      .select()
      .from(matches)
      .where(and(eq(matches.sessionId, sessionId), ne(matches.status, 'IN_PROGRESS')))
      .orderBy(desc(matches.startedAt))
      .all();
    return this.summarize(rows);
  }

  /** A player's own finished matches across all sessions, newest first (uses the player history index). */
  playerMatches(playerId: string, limit = 30): MatchSummary[] {
    const ids = this.db
      .select({ matchId: matchPlayers.matchId })
      .from(matchPlayers)
      .innerJoin(matches, eq(matches.id, matchPlayers.matchId))
      .where(and(eq(matchPlayers.playerId, playerId), ne(matches.status, 'IN_PROGRESS')))
      .orderBy(desc(matchPlayers.createdAt))
      .limit(Math.min(Math.max(1, limit), 100))
      .all()
      .map((r) => r.matchId);
    if (!ids.length) return [];
    const rows = this.db.select().from(matches).where(inArray(matches.id, ids)).orderBy(desc(matches.startedAt)).all();
    return this.summarize(rows);
  }

  /** One match with its point-by-point score log. */
  matchDetail(matchId: unknown): MatchDetail {
    const m = typeof matchId === 'string' ? this.db.select().from(matches).where(eq(matches.id, matchId)).get() : undefined;
    if (!m) return fail('NOT_FOUND', 'Match not found');
    const events = this.db
      .select({ e: scoreEvents, by: players.name })
      .from(scoreEvents)
      .innerJoin(players, eq(players.id, scoreEvents.actorId))
      .where(eq(scoreEvents.matchId, m.id))
      .orderBy(scoreEvents.scoreVersion)
      .all();
    return {
      ...this.summarize([m])[0],
      events: events.map(({ e, by }) => ({ teamAScore: e.teamAScore, teamBScore: e.teamBScore, at: e.createdAt, by })),
    };
  }

  private summarize(rows: Array<typeof matches.$inferSelect>): MatchSummary[] {
    if (!rows.length) return [];
    const matchIds = rows.map((m) => m.id);
    const lineup = this.db
      .select({ mp: matchPlayers, name: players.name })
      .from(matchPlayers)
      .innerJoin(players, eq(players.id, matchPlayers.playerId))
      .where(inArray(matchPlayers.matchId, matchIds))
      .all();
    const umpires = new Map(
      this.db
        .select({ id: players.id, name: players.name })
        .from(players)
        .where(inArray(players.id, [...new Set(rows.map((m) => m.umpireId))]))
        .all()
        .map((p) => [p.id, p.name]),
    );
    const courtNo = new Map(
      this.db
        .select({ id: courts.id, n: courts.courtNumber })
        .from(courts)
        .where(inArray(courts.id, [...new Set(rows.map((m) => m.courtId))]))
        .all()
        .map((c) => [c.id, c.n]),
    );
    const sessionName = new Map(
      this.db
        .select({ id: sessions.id, name: sessions.name })
        .from(sessions)
        .where(inArray(sessions.id, [...new Set(rows.map((m) => m.sessionId))]))
        .all()
        .map((s) => [s.id, s.name]),
    );
    return rows.map((m) => {
      const team = (t: 'A' | 'B') =>
        lineup.filter((l) => l.mp.matchId === m.id && l.mp.team === t).map((l) => ({ id: l.mp.playerId, name: l.name }));
      return {
        id: m.id,
        sessionName: sessionName.get(m.sessionId) ?? '',
        courtNumber: courtNo.get(m.courtId) ?? 0,
        status: m.status,
        teamA: team('A'),
        teamB: team('B'),
        umpire: { id: m.umpireId, name: umpires.get(m.umpireId) ?? '?' },
        teamAScore: m.teamAScore,
        teamBScore: m.teamBScore,
        winner: m.status === 'COMPLETED' ? (m.teamAScore > m.teamBScore ? 'A' : 'B') : null,
        startedAt: m.startedAt,
        endedAt: m.endedAt,
      };
    });
  }

  // ───────────── Helpers ─────────────

  private sessionPlayer(sessionId: string, playerId: string) {
    return this.db
      .select()
      .from(sessionPlayers)
      .where(and(eq(sessionPlayers.sessionId, sessionId), eq(sessionPlayers.playerId, playerId)))
      .get();
  }

  private requireMember(sessionId: string, playerId: string) {
    const sp = this.sessionPlayer(sessionId, playerId);
    if (!sp || sp.status === 'LEFT') return fail('FORBIDDEN', 'Join the session first');
    return sp;
  }

  private requireQm(sessionId: string, playerId: string) {
    const sp = this.requireMember(sessionId, playerId);
    if (sp.isQm !== 1) fail('FORBIDDEN', 'Only a Queue Master can do that');
    return sp;
  }

  private activeSession(sessionId: string) {
    const s = this.db.select().from(sessions).where(eq(sessions.id, sessionId)).get();
    if (!s) return fail('NOT_FOUND', 'Session not found');
    if (s.status !== 'ACTIVE') fail('BAD_REQUEST', 'This session has ended');
    return s;
  }

  private requireLiveMatch(tx: Pick<DB, 'select'>, sessionId: string, matchId: unknown) {
    const m =
      typeof matchId === 'string'
        ? tx
            .select()
            .from(matches)
            .where(and(eq(matches.id, matchId), eq(matches.sessionId, sessionId)))
            .get()
        : undefined;
    if (!m) return fail('NOT_FOUND', 'Match not found');
    if (m.status !== 'IN_PROGRESS') fail('CONFLICT', 'This match has already ended');
    return m;
  }

  /** The match's umpire scores; a QM may step in (e.g. the umpire's phone died). */
  private requireScorer(sessionId: string, actorId: string, m: typeof matches.$inferSelect) {
    if (m.umpireId === actorId) return;
    if (this.sessionPlayer(sessionId, actorId)?.isQm === 1) return;
    fail('FORBIDDEN', 'Only the umpire can score this match');
  }

  /** Shared tail of completion and cancellation: +1 game for players, everyone RESTING, court freed. */
  private releaseParticipants(
    tx: Pick<DB, 'update'>,
    sessionId: string,
    m: typeof matches.$inferSelect,
    lineupIds: string[],
  ) {
    tx.update(sessionPlayers)
      .set({ gamesPlayed: sql`${sessionPlayers.gamesPlayed} + 1` })
      .where(and(eq(sessionPlayers.sessionId, sessionId), inArray(sessionPlayers.playerId, lineupIds)))
      .run();
    tx.update(sessionPlayers)
      .set({ status: 'RESTING', readySince: null })
      .where(and(eq(sessionPlayers.sessionId, sessionId), inArray(sessionPlayers.playerId, [...lineupIds, m.umpireId])))
      .run();
    tx.update(courts).set({ status: 'AVAILABLE' }).where(eq(courts.id, m.courtId)).run();
  }
}

function rulesOf(s: typeof sessions.$inferSelect): ScoringRules {
  return { pointsToWin: s.pointsToWin, winByTwo: s.winByTwo === 1, pointCap: s.pointCap };
}
