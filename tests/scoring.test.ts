import { describe, expect, it } from 'vitest';
import { canScore, isReachable, isWon, type ScoringRules } from '../shared/scoring';

const bwf: ScoringRules = { pointsToWin: 21, winByTwo: true, pointCap: 30 };
const to11: ScoringRules = { pointsToWin: 11, winByTwo: false, pointCap: null };
const deuceNoCap: ScoringRules = { pointsToWin: 21, winByTwo: true, pointCap: null };

describe('isWon', () => {
  it('BWF rules', () => {
    expect(isWon(21, 19, bwf)).toBe(true);
    expect(isWon(21, 20, bwf)).toBe(false);
    expect(isWon(22, 20, bwf)).toBe(true);
    expect(isWon(29, 29, bwf)).toBe(false);
    expect(isWon(30, 29, bwf)).toBe(true);
    expect(isWon(20, 21, bwf)).toBe(false);
    expect(isWon(15, 21, bwf)).toBe(true);
  });
  it('sudden death to 11', () => {
    expect(isWon(11, 10, to11)).toBe(true);
    expect(isWon(10, 10, to11)).toBe(false);
  });
  it('deuce with no cap continues indefinitely', () => {
    expect(isWon(30, 29, deuceNoCap)).toBe(false);
    expect(isWon(32, 30, deuceNoCap)).toBe(true);
  });
});

describe('isReachable', () => {
  it('accepts real scores and rejects overshoots', () => {
    expect(isReachable(0, 0, bwf)).toBe(true);
    expect(isReachable(21, 0, bwf)).toBe(true);
    expect(isReachable(22, 0, bwf)).toBe(false);
    expect(isReachable(22, 20, bwf)).toBe(true);
    expect(isReachable(23, 20, bwf)).toBe(false);
    expect(isReachable(30, 29, bwf)).toBe(true);
    expect(isReachable(31, 29, bwf)).toBe(false);
    expect(isReachable(12, 10, to11)).toBe(false);
  });
  it('rejects junk input', () => {
    expect(isReachable(-1, 0, bwf)).toBe(false);
    expect(isReachable(1.5, 0, bwf)).toBe(false);
    expect(isReachable(1e9, 0, deuceNoCap)).toBe(false);
  });
});

describe('canScore', () => {
  it('blocks scoring after the game is won', () => {
    expect(canScore(20, 20, bwf)).toBe(true);
    expect(canScore(22, 20, bwf)).toBe(false);
  });
});
