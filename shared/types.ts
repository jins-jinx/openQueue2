import type { Lineup } from './matchmaking';

export type PlayerStatus = 'RESTING' | 'READY' | 'PLAYING' | 'UMPIRING' | 'LEFT';

export interface Me {
  id: string;
  name: string;
  /** Shown to the player so they can reclaim their profile on another device. */
  recoveryCode: string;
  totalWins: number;
  totalLosses: number;
  totalGamesPlayed: number;
  currentStreak: number;
}

export interface AuthResult {
  token: string;
  player: Me;
}

export interface RosterEntry {
  playerId: string;
  name: string;
  status: PlayerStatus;
  isQm: boolean;
  priorityNext: boolean;
  gamesPlayed: number;
  readySince: string | null;
}

export interface LiveMatch {
  id: string;
  teamA: [string, string];
  teamB: [string, string];
  umpireId: string;
  teamAScore: number;
  teamBScore: number;
  scoreVersion: number;
  startedAt: string;
}

export interface CourtView {
  id: string;
  courtNumber: number;
  status: 'AVAILABLE' | 'IN_USE';
  match: LiveMatch | null;
}

export interface Suggestion extends Lineup {
  courtId: string;
}

export interface PlayerRef {
  id: string;
  name: string;
}

/** A match as shown in history lists. */
export interface MatchSummary {
  id: string;
  sessionName: string;
  courtNumber: number;
  status: 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
  teamA: PlayerRef[];
  teamB: PlayerRef[];
  umpire: PlayerRef;
  teamAScore: number;
  teamBScore: number;
  /** null for cancelled or unfinished matches. */
  winner: 'A' | 'B' | null;
  startedAt: string;
  endedAt: string | null;
}

/** One accepted score change, in the order applied. */
export interface ScoreEventView {
  teamAScore: number;
  teamBScore: number;
  at: string;
  by: string;
}

export interface MatchDetail extends MatchSummary {
  events: ScoreEventView[];
}

export interface SessionSnapshot {
  session: {
    id: string;
    name: string;
    joinCode: string;
    status: 'ACTIVE' | 'COMPLETED';
    pointsToWin: number;
    winByTwo: boolean;
    pointCap: number | null;
    /** ISO-8601; null = no end time set. Past it: "time's up", no new matches. */
    endsAt: string | null;
  };
  /** Server clock when this snapshot was made, so phones with a wrong clock count down correctly. */
  serverNow: string;
  courts: CourtView[];
  roster: RosterEntry[];
  /** READY players in priority order. */
  queue: string[];
  /** Next lineup awaiting QM approval; null when no court is free or fewer than 5 are READY. */
  suggestion: Suggestion | null;
  /** How many more READY players are needed before a match can be suggested (0 if enough). */
  waitingFor: number;
  /** Count of completed + cancelled matches; clients refetch history when it changes. */
  finishedMatches: number;
}

/** Socket acknowledgement shape. */
export type Ack<T = void> = { ok: true; data?: T } | { ok: false; error: string };

export interface ClientToServerEvents {
  'session:join': (joinCode: string, ack: (r: Ack<SessionSnapshot>) => void) => void;
  'player:ready': (ready: boolean, ack: (r: Ack) => void) => void;
  'profile:rename': (name: string, ack: (r: Ack<Me>) => void) => void;
  'session:leave': (ack: (r: Ack) => void) => void;
  'qm:unlock': (pin: string, ack: (r: Ack) => void) => void;
  'qm:approve': (lineup: Suggestion, ack: (r: Ack) => void) => void;
  'qm:cancelMatch': (matchId: string, ack: (r: Ack) => void) => void;
  'qm:settings': (
    s: { pointsToWin: number; winByTwo: boolean; pointCap: number | null },
    ack: (r: Ack) => void,
  ) => void;
  'qm:addCourt': (ack: (r: Ack) => void) => void;
  'qm:endTime': (endsAt: string, ack: (r: Ack) => void) => void;
  'qm:removeCourt': (courtId: string, ack: (r: Ack) => void) => void;
  'qm:endSession': (ack: (r: Ack) => void) => void;
  'umpire:score': (
    u: { matchId: string; teamAScore: number; teamBScore: number; baseVersion: number },
    ack: (r: Ack<{ teamAScore: number; teamBScore: number; scoreVersion: number }>) => void,
  ) => void;
  'umpire:submit': (
    u: { matchId: string; teamAScore: number; teamBScore: number },
    ack: (r: Ack) => void,
  ) => void;
}

export interface ServerToClientEvents {
  state: (s: SessionSnapshot) => void;
  /** Sent when the join code in the handshake was rejected. */
  joinError: (message: string) => void;
}
