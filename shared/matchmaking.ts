/**
 * Fair-play matchmaking (spec §5). Pure functions: no DB access, so they are easy to test.
 */

export interface QueueEntry {
  playerId: string;
  gamesPlayed: number;
  /** ISO-8601; for an umpire this is kept from when they were drafted. */
  readySince: string | null;
  priorityNext: boolean;
}

/** priority_next DESC, games_played ASC, ready_since ASC, then playerId for full determinism. */
export function compareQueue(x: QueueEntry, y: QueueEntry): number {
  if (x.priorityNext !== y.priorityNext) return x.priorityNext ? -1 : 1;
  if (x.gamesPlayed !== y.gamesPlayed) return x.gamesPlayed - y.gamesPlayed;
  const rx = x.readySince ?? '';
  const ry = y.readySince ?? '';
  if (rx !== ry) return rx < ry ? -1 : 1;
  return x.playerId < y.playerId ? -1 : x.playerId > y.playerId ? 1 : 0;
}

export function rankQueue<T extends QueueEntry>(entries: T[]): T[] {
  return [...entries].sort(compareQueue);
}

export const PLAYERS_PER_MATCH = 5; // 4 players + 1 umpire

export interface Lineup {
  teamA: [string, string];
  teamB: [string, string];
  umpireId: string;
}

/** Unordered pair key. */
export function pairKey(p: string, q: string): string {
  return p < q ? `${p}|${q}` : `${q}|${p}`;
}

/** The 3 ways to split 4 players into 2v2, in a fixed order (deterministic tie-break). */
export function splits(four: [string, string, string, string]): Array<{ teamA: [string, string]; teamB: [string, string] }> {
  const [a, b, c, d] = four;
  return [
    { teamA: [a, b], teamB: [c, d] },
    { teamA: [a, c], teamB: [b, d] },
    { teamA: [a, d], teamB: [b, c] },
  ];
}

/**
 * Anti-clique mixer: never changes who plays, only picks the 2v2 split.
 * `recentTeammatePairs` counts, per pair, how often they were teammates in either
 * player's previous 2 matches this session. Lowest penalty wins; ties keep fixed order.
 */
export function chooseSplit(
  four: [string, string, string, string],
  recentTeammatePairs: Map<string, number>,
): { teamA: [string, string]; teamB: [string, string] } {
  let best = splits(four)[0];
  let bestPenalty = Infinity;
  for (const s of splits(four)) {
    const penalty =
      (recentTeammatePairs.get(pairKey(...s.teamA)) ?? 0) + (recentTeammatePairs.get(pairKey(...s.teamB)) ?? 0);
    if (penalty < bestPenalty) {
      best = s;
      bestPenalty = penalty;
    }
  }
  return best;
}

/**
 * Suggest the next lineup from READY players. Returns null when fewer than 5 are READY.
 * Top 4 play, 5th umpires.
 */
export function suggestLineup(
  ready: QueueEntry[],
  recentTeammatePairs: Map<string, number>,
): Lineup | null {
  if (ready.length < PLAYERS_PER_MATCH) return null;
  const ranked = rankQueue(ready);
  const four = ranked.slice(0, 4).map((e) => e.playerId) as [string, string, string, string];
  return { ...chooseSplit(four, recentTeammatePairs), umpireId: ranked[4].playerId };
}

/**
 * Umpire turn check (spec §4). When a match is approved, re-rank its 4 players together
 * with every current umpire as if the umpires were still READY. Returns the umpires who
 * would have been in the top 4 — their priority_next should be set.
 */
export function umpiresWhoseTurnCameUp(placedFour: QueueEntry[], currentUmpires: QueueEntry[]): string[] {
  if (currentUmpires.length === 0) return [];
  const umpireIds = new Set(currentUmpires.map((u) => u.playerId));
  return rankQueue([...placedFour, ...currentUmpires])
    .slice(0, 4)
    .filter((e) => umpireIds.has(e.playerId))
    .map((e) => e.playerId);
}
