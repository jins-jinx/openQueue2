import { describe, expect, it } from 'vitest';
import { chooseSplit, pairKey, rankQueue, suggestLineup, umpiresWhoseTurnCameUp, type QueueEntry } from '../shared/matchmaking';

const e = (playerId: string, gamesPlayed: number, readySince: string, priorityNext = false): QueueEntry => ({
  playerId,
  gamesPlayed,
  readySince,
  priorityNext,
});

describe('rankQueue', () => {
  it('orders by priority_next, then games_played, then ready_since', () => {
    const ranked = rankQueue([
      e('early-veteran', 3, '2026-01-01T19:00:00Z'),
      e('latecomer', 0, '2026-01-01T20:30:00Z'),
      e('waiting-long', 2, '2026-01-01T19:05:00Z'),
      e('waiting-short', 2, '2026-01-01T19:10:00Z'),
      e('ex-umpire', 5, '2026-01-01T21:00:00Z', true),
    ]);
    expect(ranked.map((r) => r.playerId)).toEqual(['ex-umpire', 'latecomer', 'waiting-long', 'waiting-short', 'early-veteran']);
  });
});

describe('suggestLineup', () => {
  it('needs 5 READY players', () => {
    const four = ['a', 'b', 'c', 'd'].map((id, i) => e(id, 0, `2026-01-01T19:0${i}:00Z`));
    expect(suggestLineup(four, new Map())).toBeNull();
  });

  it('top 4 play and the 5th umpires', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map((id, i) => e(id, 0, `2026-01-01T19:0${i}:00Z`));
    const l = suggestLineup(five, new Map())!;
    expect(new Set([...l.teamA, ...l.teamB])).toEqual(new Set(['a', 'b', 'c', 'd']));
    expect(l.umpireId).toBe('e');
  });
});

describe('chooseSplit (anti-clique)', () => {
  it('never changes who plays, only avoids repeat teammates', () => {
    const recent = new Map([[pairKey('a', 'b'), 1]]);
    const s = chooseSplit(['a', 'b', 'c', 'd'], recent);
    expect(s).toEqual({ teamA: ['a', 'c'], teamB: ['b', 'd'] });
  });

  it('picks the least-repeated split when every split has history', () => {
    const recent = new Map([
      [pairKey('a', 'b'), 2],
      [pairKey('a', 'c'), 1],
      [pairKey('a', 'd'), 1],
      [pairKey('b', 'c'), 1],
    ]);
    // splits: ab|cd = 2, ac|bd = 1, ad|bc = 2
    expect(chooseSplit(['a', 'b', 'c', 'd'], recent)).toEqual({ teamA: ['a', 'c'], teamB: ['b', 'd'] });
  });

  it('is deterministic with no history', () => {
    expect(chooseSplit(['a', 'b', 'c', 'd'], new Map())).toEqual({ teamA: ['a', 'b'], teamB: ['c', 'd'] });
  });
});

describe('umpiresWhoseTurnCameUp', () => {
  const placed = [
    e('p1', 1, '2026-01-01T19:10:00Z'),
    e('p2', 1, '2026-01-01T19:11:00Z'),
    e('p3', 1, '2026-01-01T19:12:00Z'),
    e('p4', 2, '2026-01-01T19:00:00Z'),
  ];

  it('flags an umpire who would have made the top 4', () => {
    expect(umpiresWhoseTurnCameUp(placed, [e('ump', 1, '2026-01-01T19:05:00Z')])).toEqual(['ump']);
  });

  it('does not flag an umpire who would not have made it', () => {
    expect(umpiresWhoseTurnCameUp(placed, [e('ump', 2, '2026-01-01T19:30:00Z')])).toEqual([]);
  });

  it('handles several umpires', () => {
    expect(
      umpiresWhoseTurnCameUp(placed, [e('u1', 0, '2026-01-01T19:30:00Z'), e('u2', 3, '2026-01-01T18:00:00Z')]),
    ).toEqual(['u1']);
  });
});
