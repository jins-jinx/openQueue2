/** Per-session scoring rules (spec §6 `sessions`, §7 UMPIRING). */
export interface ScoringRules {
  pointsToWin: number;
  winByTwo: boolean;
  /** Hard cap when winByTwo is on; null = no cap. */
  pointCap: number | null;
}

/** Sanity bound on any single team's score (also bounds the reachability check). */
export const MAX_SCORE = 99;

/** True once one side has met the session's winning condition. */
export function isWon(a: number, b: number, r: ScoringRules): boolean {
  const hi = Math.max(a, b);
  const lo = Math.min(a, b);
  if (hi === lo) return false;
  if (r.winByTwo && r.pointCap != null && hi >= r.pointCap) return true;
  if (hi < r.pointsToWin) return false;
  return r.winByTwo ? hi - lo >= 2 : true;
}

/**
 * True if a game could actually be at this score: some sequence of single points
 * reaches it without passing through a finished game first. Rejects nonsense like
 * 25–10 in a game to 21.
 */
export function isReachable(a: number, b: number, r: ScoringRules): boolean {
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return false;
  if (a > MAX_SCORE || b > MAX_SCORE) return false;
  const memo = new Map<number, boolean>();
  const key = (x: number, y: number) => x * 100_000 + y;
  // Iterative DP over the grid; scores are small so this is cheap.
  for (let x = 0; x <= a; x++) {
    for (let y = 0; y <= b; y++) {
      let ok: boolean;
      if (x === 0 && y === 0) ok = true;
      else
        ok =
          (x > 0 && memo.get(key(x - 1, y))! && !isWon(x - 1, y, r)) ||
          (y > 0 && memo.get(key(x, y - 1))! && !isWon(x, y - 1, r));
      memo.set(key(x, y), ok);
    }
  }
  return memo.get(key(a, b))!;
}

/** True if a point may still be added to this score. */
export function canScore(a: number, b: number, r: ScoringRules): boolean {
  return !isWon(a, b, r) && a < MAX_SCORE && b < MAX_SCORE;
}
