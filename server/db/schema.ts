import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const players = sqliteTable('players', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** Auto-generated code (e.g. KX7M-42PQ) the player saves to reclaim their profile on another device. */
  recoveryCode: text('recovery_code').notNull().unique(),
  authToken: text('auth_token').notNull().unique(),
  totalWins: integer('total_wins').notNull().default(0),
  totalLosses: integer('total_losses').notNull().default(0),
  totalGamesPlayed: integer('total_games_played').notNull().default(0),
  currentStreak: integer('current_streak').notNull().default(0),
  createdAt: text('created_at').notNull(),
});

export const sessions = sqliteTable('sessions', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  joinCode: text('join_code').notNull().unique(),
  qmPinHash: text('qm_pin_hash').notNull(),
  pointsToWin: integer('points_to_win').notNull().default(21),
  winByTwo: integer('win_by_two').notNull().default(1),
  pointCap: integer('point_cap'),
  status: text('status', { enum: ['ACTIVE', 'COMPLETED'] }).notNull(),
  /**
   * ISO-8601 time the session ends. Past it, no new matches start; the session completes once its
   * running matches finish. NULL (sessions from before this existed) = never auto-ends.
   */
  endsAt: text('ends_at'),
  createdAt: text('created_at').notNull(),
});

export const courts = sqliteTable(
  'courts',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull().references(() => sessions.id),
    courtNumber: integer('court_number').notNull(),
    status: text('status', { enum: ['AVAILABLE', 'IN_USE'] }).notNull(),
  },
  (t) => [uniqueIndex('courts_session_number_uq').on(t.sessionId, t.courtNumber)],
);

export const sessionPlayers = sqliteTable(
  'session_players',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull().references(() => sessions.id),
    playerId: text('player_id').notNull().references(() => players.id),
    /** LEFT = tapped Leave; kept (not deleted) so tonight's games_played survives a rejoin. */
    status: text('status', { enum: ['RESTING', 'READY', 'PLAYING', 'UMPIRING', 'LEFT'] }).notNull(),
    isQm: integer('is_qm').notNull().default(0),
    priorityNext: integer('priority_next').notNull().default(0),
    gamesPlayed: integer('games_played').notNull().default(0),
    readySince: text('ready_since'),
    joinedAt: text('joined_at').notNull(),
  },
  (t) => [uniqueIndex('session_players_session_player_uq').on(t.sessionId, t.playerId)],
);

export const matches = sqliteTable(
  'matches',
  {
    id: text('id').primaryKey(),
    sessionId: text('session_id').notNull().references(() => sessions.id),
    courtId: text('court_id').notNull().references(() => courts.id),
    umpireId: text('umpire_id').notNull().references(() => players.id),
    approvedBy: text('approved_by').notNull().references(() => players.id),
    teamAScore: integer('team_a_score').notNull().default(0),
    teamBScore: integer('team_b_score').notNull().default(0),
    scoreVersion: integer('score_version').notNull().default(0),
    status: text('status', { enum: ['IN_PROGRESS', 'COMPLETED', 'CANCELLED'] }).notNull(),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at'),
  },
  (t) => [index('matches_session_started_idx').on(t.sessionId, t.startedAt)],
);

export const matchPlayers = sqliteTable(
  'match_players',
  {
    id: text('id').primaryKey(),
    matchId: text('match_id').notNull().references(() => matches.id),
    playerId: text('player_id').notNull().references(() => players.id),
    team: text('team', { enum: ['A', 'B'] }).notNull(),
    isWinner: integer('is_winner'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    index('match_players_player_created_idx').on(t.playerId, sql`${t.createdAt} DESC`),
    index('match_players_match_idx').on(t.matchId),
  ],
);

/** Every accepted score change (spec: score log). One row per umpire update, including undos. */
export const scoreEvents = sqliteTable(
  'score_events',
  {
    id: text('id').primaryKey(),
    matchId: text('match_id').notNull().references(() => matches.id),
    /** The match's score_version after this change, so events order exactly as applied. */
    scoreVersion: integer('score_version').notNull(),
    teamAScore: integer('team_a_score').notNull(),
    teamBScore: integer('team_b_score').notNull(),
    actorId: text('actor_id').notNull().references(() => players.id),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('score_events_match_version_uq').on(t.matchId, t.scoreVersion)],
);
