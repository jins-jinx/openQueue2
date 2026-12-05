import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../server/db/client';
import { AppError, Service } from '../server/service';

/** Clock that advances one second per call so ready_since ordering is deterministic. */
let clockMs = 0;
function fakeClock() {
  clockMs = Date.parse('2026-12-10T19:00:00Z');
  return () => new Date((clockMs += 1000)).toISOString();
}
/** Jump the fake clock forward. */
const advance = (ms: number) => {
  clockMs += ms;
};
const ENDS_AT = '2026-12-10T22:00:00.000Z'; // 3 hours after the fake clock starts

let svc: Service;
let qm: string;
let sid: string;
let joinCode: string;
const ids: Record<string, string> = {};

function setup(
  names: string[],
  rules: { pointsToWin: number; winByTwo: boolean; pointCap: number | null } = { pointsToWin: 21, winByTwo: true, pointCap: 30 },
  courts = 1,
) {
  svc = new Service(openDb(':memory:'), fakeClock());
  qm = svc.register('Qm').player.id;
  joinCode = svc.createSession(qm, { name: 'Thursday', qmPin: '1234', courts, endsAt: ENDS_AT, ...rules }).joinCode;
  sid = svc.joinSession(qm, joinCode);
  for (const n of names) {
    ids[n] = svc.register(n).player.id;
    svc.joinSession(ids[n], joinCode);
  }
}

const readyAll = (names: string[]) => names.forEach((n) => svc.setReady(sid, ids[n], true));

function startSuggested() {
  const s = svc.snapshot(sid).suggestion!;
  svc.approve(sid, qm, s);
  return { s, match: svc.snapshot(sid).courts.find((c) => c.id === s.courtId)!.match! };
}

const status = (n: string) => svc.snapshot(sid).roster.find((r) => r.playerId === ids[n])!;

describe('identity', () => {
  beforeEach(() => setup([]));

  it('signs up with a name only and recovers by player code', () => {
    const first = svc.register('Ana');
    expect(first.player.recoveryCode).toMatch(/^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    expect(svc.register('Ana').player.recoveryCode).not.toBe(first.player.recoveryCode); // names needn't be unique

    // Typed sloppily: lower case, no dash, spaces.
    const typed = ` ${first.player.recoveryCode.replace('-', '').toLowerCase()} `;
    const rec = svc.recover(typed);
    expect(rec.player.id).toBe(first.player.id);
    expect(rec.token).not.toBe(first.token);
    expect(() => svc.playerByToken(first.token)).toThrow(AppError); // old device logged out
    expect(svc.playerByToken(rec.token).id).toBe(first.player.id);

    expect(() => svc.recover('ZZZZ-ZZZZ')).toThrow(/No player/);
    expect(() => svc.recover('ABC')).toThrow(/8 letters/);
  });

  it('accepts O/I/L typed for 0/1 in older hex codes', () => {
    const p = svc.register('Old');
    // Simulate a backfilled hex code.
    (svc as unknown as { db: import('../server/db/client').DB }).db.run(
      sql`update players set recovery_code = 'A01B-10C0' where id = ${p.player.id}`,
    );
    expect(svc.recover('aolb-iOcO').player.id).toBe(p.player.id);
  });
});

describe('queue and match lifecycle', () => {
  beforeEach(() => setup(['a', 'b', 'c', 'd', 'e', 'f']));

  it('suggests nothing until 5 players are READY', () => {
    readyAll(['a', 'b', 'c', 'd']);
    let snap = svc.snapshot(sid);
    expect(snap.suggestion).toBeNull();
    expect(snap.waitingFor).toBe(1);
    readyAll(['e']);
    snap = svc.snapshot(sid);
    expect(snap.suggestion).not.toBeNull();
    expect(snap.suggestion!.umpireId).toBe(ids.e);
  });

  it('only a QM can approve, and everyone must still be READY', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const s = svc.snapshot(sid).suggestion!;
    expect(() => svc.approve(sid, ids.a, s)).toThrow(/Queue Master/);
    svc.setReady(sid, ids.b, false);
    expect(() => svc.approve(sid, qm, s)).toThrow(/READY/);
  });

  it('a player can become QM with the PIN', () => {
    expect(() => svc.unlockQm(sid, ids.a, '0000')).toThrow(/Wrong/);
    svc.unlockQm(sid, ids.a, '1234');
    expect(status('a').isQm).toBe(true);
  });

  it('completes a match atomically', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { s, match } = startSuggested();
    expect(status('a').status).toBe('PLAYING');
    expect(status('e').status).toBe('UMPIRING');
    expect(svc.snapshot(sid).courts[0].status).toBe('IN_USE');

    // Umpire scores; a stale version is rejected.
    svc.updateScore(sid, ids.e, { matchId: match.id, teamAScore: 1, teamBScore: 0, baseVersion: 0 });
    expect(() => svc.updateScore(sid, ids.e, { matchId: match.id, teamAScore: 2, teamBScore: 0, baseVersion: 0 })).toThrow(
      expect.objectContaining({ code: 'STALE' }),
    );
    // Non-umpire, non-QM cannot score.
    expect(() => svc.updateScore(sid, ids.f, { matchId: match.id, teamAScore: 2, teamBScore: 0, baseVersion: 1 })).toThrow(
      /umpire/,
    );
    // Unfinished / impossible scores cannot be submitted.
    expect(() => svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 15, teamBScore: 15 })).toThrow(/tie/);
    expect(() => svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 20, teamBScore: 15 })).toThrow(/finished/);
    expect(() => svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 25, teamBScore: 15 })).toThrow(/finished/);

    svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 21, teamBScore: 15 });
    const snap = svc.snapshot(sid);
    expect(snap.courts[0].status).toBe('AVAILABLE');
    for (const p of [...s.teamA, ...s.teamB]) {
      const r = snap.roster.find((x) => x.playerId === p)!;
      expect(r.status).toBe('RESTING');
      expect(r.gamesPlayed).toBe(1);
    }
    expect(status('e').status).toBe('RESTING');
    expect(status('e').gamesPlayed).toBe(0); // umpiring doesn't count

    const winner = svc.me(s.teamA[0]);
    const loser = svc.me(s.teamB[0]);
    expect([winner.totalWins, winner.totalLosses, winner.totalGamesPlayed, winner.currentStreak]).toEqual([1, 0, 1, 1]);
    expect([loser.totalWins, loser.totalLosses, loser.totalGamesPlayed, loser.currentStreak]).toEqual([0, 1, 1, -1]);
  });

  it('cancelled match counts as played with no win/loss', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { s, match } = startSuggested();
    expect(() => svc.cancelMatch(sid, ids.a, match.id)).toThrow(/Queue Master/);
    svc.cancelMatch(sid, qm, match.id);
    const p = svc.me(s.teamA[0]);
    expect([p.totalWins, p.totalLosses, p.totalGamesPlayed, p.currentStreak]).toEqual([0, 0, 1, 0]);
    expect(status('a').gamesPlayed).toBe(1);
    expect(status('e').status).toBe('RESTING');
    expect(svc.snapshot(sid).courts[0].status).toBe('AVAILABLE');
  });

  it('latecomer with 0 games jumps to the front', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { match } = startSuggested();
    svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 21, teamBScore: 10 });
    readyAll(['a', 'b', 'c', 'd']); // 1 game each
    const late = svc.register('late').player.id;
    svc.joinSession(late, joinCode);
    svc.setReady(sid, late, true);
    readyAll(['e']);
    // late and e have 0 games → ahead of a..d (1 game) even though they readied after them.
    expect(svc.snapshot(sid).queue.slice(0, 2)).toEqual([late, ids.e]);
  });
});

describe('umpire turn check', () => {
  it('flags an umpire whose turn came up while officiating, and prioritises them next', () => {
    // 2 courts, 10 players.
    const names = ['a', 'b', 'c', 'd', 'u', 'f', 'g', 'h', 'i', 'j'];
    setup(names, undefined, 2);
    readyAll(['a', 'b', 'c', 'd', 'u']); // u is 5th → umpires court 1
    const first = startSuggested();
    expect(first.s.umpireId).toBe(ids.u);

    // Next match: f..j readied AFTER u, all 0 games. u (0 games, readied earlier) would have been in the top 4.
    readyAll(['f', 'g', 'h', 'i', 'j']);
    startSuggested();
    expect(status('u').priorityNext).toBe(true);

    // After u's match ends, u rests; when u readies again they go first, ahead of 0-game players.
    svc.submit(sid, ids.u, { matchId: first.match.id, teamAScore: 21, teamBScore: 3 });
    expect(status('u').status).toBe('RESTING');
    expect(status('u').priorityNext).toBe(true);
    readyAll(['a', 'b', 'c', 'd']);
    svc.setReady(sid, ids.u, true);
    expect(svc.snapshot(sid).queue[0]).toBe(ids.u);

    // Flag clears once u is placed as a player.
    const s = svc.snapshot(sid).suggestion!;
    expect([...s.teamA, ...s.teamB]).toContain(ids.u);
    svc.approve(sid, qm, s);
    expect(status('u').priorityNext).toBe(false);
  });

  it('does not flag an umpire who would not have made the top 4', () => {
    setup(['a', 'b', 'c', 'd', 'u', 'f', 'g', 'h', 'i', 'j', 'k'], undefined, 2);
    // Round 1: u,a,b,c play; d umpires. Afterwards u has 1 game.
    readyAll(['u', 'a', 'b', 'c', 'd']);
    const r1 = startSuggested();
    expect(r1.s.umpireId).toBe(ids.d);
    svc.submit(sid, ids.d, { matchId: r1.match.id, teamAScore: 21, teamBScore: 0 });

    // Court 1: f,g,h,i (0 games) play; u (1 game) umpires.
    readyAll(['f', 'g', 'h', 'i', 'u']);
    expect(startSuggested().s.umpireId).toBe(ids.u);

    // Court 2: d,j,k,qm (all 0 games) play; a umpires. u has more games than all of them.
    readyAll(['d', 'j', 'k']);
    svc.setReady(sid, qm, true);
    readyAll(['a']);
    const s = svc.snapshot(sid).suggestion!;
    expect(s.umpireId).toBe(ids.a);
    svc.approve(sid, qm, s);
    expect(status('u').priorityNext).toBe(false);
  });
});

describe('anti-clique', () => {
  it('splits up teammates from the previous match', () => {
    setup(['a', 'b', 'c', 'd', 'e']);
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { s, match } = startSuggested();
    expect(s.teamA).toEqual([ids.a, ids.b]);
    svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 21, teamBScore: 0 });
    readyAll(['a', 'b', 'c', 'd']);
    svc.setReady(sid, qm, true);
    const next = svc.snapshot(sid).suggestion!;
    const pairs = [next.teamA, next.teamB].map((t) => [...t].sort().join());
    // qm (0 games) now ranks first, so the four are qm,a,b,c; a and b were teammates last time.
    expect(pairs).not.toContain([ids.a, ids.b].sort().join());
  });
});

describe('leaving', () => {
  beforeEach(() => setup(['a', 'b', 'c', 'd', 'e']));

  it('Leave takes a player off the roster and out of the queue; rejoining keeps tonight’s games', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { match } = startSuggested();
    expect(() => svc.leaveSession(sid, ids.a)).toThrow(/match/); // can't leave mid-match
    svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 21, teamBScore: 0 });

    svc.leaveSession(sid, ids.a);
    let snap = svc.snapshot(sid);
    expect(snap.roster.map((r) => r.playerId)).not.toContain(ids.a);
    expect(snap.roster).toHaveLength(5); // qm + b..e
    expect(() => svc.setReady(sid, ids.a, true)).toThrow(/Join/);

    svc.setReady(sid, ids.b, true);
    svc.leaveSession(sid, ids.b); // leaving while READY removes them from the queue
    expect(svc.snapshot(sid).queue).not.toContain(ids.b);

    svc.joinSession(ids.a, joinCode);
    snap = svc.snapshot(sid);
    const a = snap.roster.find((r) => r.playerId === ids.a)!;
    expect(a.status).toBe('RESTING');
    expect(a.gamesPlayed).toBe(1);
  });
});

describe('history and score log', () => {
  beforeEach(() => setup(['a', 'b', 'c', 'd', 'e'], { pointsToWin: 3, winByTwo: false, pointCap: null }));

  it('logs every accepted score change, including undos, and lists finished matches', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { s, match } = startSuggested();
    const score = (a: number, b: number, v: number) =>
      svc.updateScore(sid, ids.e, { matchId: match.id, teamAScore: a, teamBScore: b, baseVersion: v });
    score(1, 0, 0);
    score(2, 0, 1);
    score(1, 0, 2); // undo
    score(1, 1, 3);
    expect(() => score(9, 9, 0)).toThrow(); // stale: not logged
    expect(svc.sessionMatches(sid)).toHaveLength(0); // still in progress
    // Final points arrive with the submit itself.
    svc.submit(sid, ids.e, { matchId: match.id, teamAScore: 3, teamBScore: 1 });

    const d = svc.matchDetail(match.id);
    expect(d.events.map((e) => `${e.teamAScore}-${e.teamBScore}`)).toEqual(['1-0', '2-0', '1-0', '1-1', '3-1']);
    expect(d.events.every((e) => e.by === 'e')).toBe(true);
    expect(d.winner).toBe('A');
    expect(d.teamA.map((p) => p.id)).toEqual(s.teamA);
    expect(d.umpire.name).toBe('e');
    expect(d.courtNumber).toBe(1);
    expect(d.sessionName).toBe('Thursday');

    expect(svc.snapshot(sid).finishedMatches).toBe(1);
    expect(svc.sessionMatches(sid).map((m) => m.id)).toEqual([match.id]);
  });

  it('player history covers matches played (not umpired), newest first, including cancelled', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const m1 = startSuggested();
    svc.submit(sid, ids.e, { matchId: m1.match.id, teamAScore: 3, teamBScore: 0 });
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const m2 = startSuggested();
    svc.cancelMatch(sid, qm, m2.match.id);

    const aHistory = svc.playerMatches(ids.a);
    expect(aHistory.map((m) => m.id)).toEqual([m2.match.id, m1.match.id]);
    expect(aHistory[0]).toMatchObject({ status: 'CANCELLED', winner: null });
    // e only umpired match 1.
    const eIds = svc.playerMatches(ids.e).map((m) => m.id);
    expect(eIds).not.toContain(m1.match.id);
  });
});

describe('end time and auto-expiry', () => {
  beforeEach(() => setup(['a', 'b', 'c', 'd', 'e']));
  const HOUR = 3600_000;

  it('requires a future end time within 24 hours', () => {
    const base = { name: 'X', qmPin: '1234', courts: 1, pointsToWin: 21, winByTwo: true, pointCap: 30 };
    expect(() => svc.createSession(qm, { ...base, endsAt: undefined })).toThrow(/Choose when/);
    expect(() => svc.createSession(qm, { ...base, endsAt: '2026-12-10T18:00:00Z' })).toThrow(/future/);
    expect(() => svc.createSession(qm, { ...base, endsAt: '2026-12-12T18:00:00Z' })).toThrow(/24 hours/);
    expect(svc.snapshot(sid).session.endsAt).toBe(ENDS_AT);
  });

  it('closes right away at the end time when nothing is running', () => {
    readyAll(['a', 'b']);
    expect(svc.expireDue()).toEqual({ completed: [], closing: [] });
    advance(3 * HOUR);
    expect(svc.expireDue()).toEqual({ completed: [sid], closing: [] });
    expect(svc.snapshot(sid).session.status).toBe('COMPLETED');
  });

  it('lets running matches finish, starts no new ones, then closes after the last one', () => {
    setup(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'], undefined, 2);
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const m1 = startSuggested();
    readyAll(['f', 'g', 'h', 'i', 'j']);
    const lateLineup = svc.snapshot(sid).suggestion!;

    advance(3 * HOUR);
    expect(svc.expireDue()).toEqual({ completed: [], closing: [sid] });
    const snap = svc.snapshot(sid);
    expect(snap.session.status).toBe('ACTIVE');
    expect(snap.suggestion).toBeNull(); // court 2 free, 5 ready, but time's up
    expect(() => svc.approve(sid, qm, lateLineup)).toThrow(/Time’s up/);

    // The running match can still be scored and submitted; that closes the session.
    svc.updateScore(sid, ids.e, { matchId: m1.match.id, teamAScore: 1, teamBScore: 0, baseVersion: 0 });
    svc.submit(sid, ids.e, { matchId: m1.match.id, teamAScore: 21, teamBScore: 5 });
    expect(svc.snapshot(sid).session.status).toBe('COMPLETED');
  });

  it('only a QM can extend; extending lifts time’s up', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    advance(3 * HOUR);
    readyAll([]); // nothing changes
    expect(svc.snapshot(sid).suggestion).toBeNull();
    const later = new Date(clockMs + 30 * 60_000).toISOString();
    expect(() => svc.setEndTime(sid, ids.a, later)).toThrow(/Queue Master/);
    expect(() => svc.setEndTime(sid, qm, new Date(clockMs - 60_000).toISOString())).toThrow(/future/);
    svc.setEndTime(sid, qm, later);
    expect(svc.snapshot(sid).session.endsAt).toBe(later);
    expect(svc.expireDue()).toEqual({ completed: [], closing: [] });
    startSuggested(); // matches can start again
  });

  it('sessions without an end time never auto-close', () => {
    (svc as unknown as { db: import('../server/db/client').DB }).db.run(sql`update sessions set ends_at = null`);
    advance(48 * HOUR);
    expect(svc.expireDue()).toEqual({ completed: [], closing: [] });
    expect(svc.snapshot(sid).suggestion).toBeNull(); // (nobody ready) — but approve isn't blocked:
    readyAll(['a', 'b', 'c', 'd', 'e']);
    startSuggested();
  });
});

describe('force terminate (laptop display)', () => {
  it('needs the QM PIN, cancels running matches (counted as played) and ends the session', () => {
    setup(['a', 'b', 'c', 'd', 'e']);
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { s } = startSuggested();
    expect(() => svc.forceTerminate(sid, '9999')).toThrow(/Wrong/);
    expect(svc.forceTerminate(sid, ' 1234 ')).toEqual({ cancelledMatches: 1 });

    const snap = svc.snapshot(sid);
    expect(snap.session.status).toBe('COMPLETED');
    expect(snap.courts[0].status).toBe('AVAILABLE');
    expect(snap.roster.every((r) => r.status === 'RESTING')).toBe(true);
    const p = svc.me(s.teamA[0]);
    expect([p.totalWins, p.totalLosses, p.totalGamesPlayed]).toEqual([0, 0, 1]);
    expect(svc.sessionMatches(sid)[0].status).toBe('CANCELLED');
    expect(() => svc.forceTerminate(sid, '1234')).toThrow(/ended/);
  });

  it('locks PIN entry for a minute after 5 wrong tries (display and phone share the limit)', () => {
    setup(['a']);
    for (let i = 0; i < 4; i++) expect(() => svc.forceTerminate(sid, '0000')).toThrow(/Wrong/);
    expect(() => svc.unlockQm(sid, ids.a, '0000')).toThrow(/Wrong/); // 5th
    expect(() => svc.forceTerminate(sid, '1234')).toThrow(/Too many/); // even the right PIN
    expect(() => svc.unlockQm(sid, ids.a, '1234')).toThrow(/Too many/);
    advance(61_000);
    svc.unlockQm(sid, ids.a, '1234');
    expect(svc.snapshot(sid).roster.find((r) => r.playerId === ids.a)!.isQm).toBe(true);
  });
});

describe('session admin', () => {
  beforeEach(() => setup(['a', 'b', 'c', 'd', 'e']));

  it('settings validate rules', () => {
    expect(() => svc.updateSettings(sid, qm, { pointsToWin: 21, winByTwo: true, pointCap: 20 })).toThrow(/cap/);
    svc.updateSettings(sid, qm, { pointsToWin: 15, winByTwo: false, pointCap: null });
    expect(svc.snapshot(sid).session).toMatchObject({ pointsToWin: 15, winByTwo: false, pointCap: null });
  });

  it('courts can be added; used courts cannot be removed', () => {
    svc.addCourt(sid, qm);
    const [c1, c2] = svc.snapshot(sid).courts;
    expect(c2.courtNumber).toBe(2);
    readyAll(['a', 'b', 'c', 'd', 'e']);
    startSuggested();
    expect(() => svc.removeCourt(sid, qm, c1.id)).toThrow(/history/);
    svc.removeCourt(sid, qm, c2.id);
    expect(svc.snapshot(sid).courts).toHaveLength(1);
  });

  it('cannot end a session with a live match', () => {
    readyAll(['a', 'b', 'c', 'd', 'e']);
    const { match } = startSuggested();
    expect(() => svc.endSession(sid, qm)).toThrow(/Finish/);
    svc.cancelMatch(sid, qm, match.id);
    svc.endSession(sid, qm);
    expect(svc.snapshot(sid).session.status).toBe('COMPLETED');
    expect(() => svc.setReady(sid, ids.a, true)).toThrow(/ended/);
  });
});
