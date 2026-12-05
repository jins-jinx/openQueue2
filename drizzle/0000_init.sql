CREATE TABLE `courts` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`court_number` integer NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `courts_session_number_uq` ON `courts` (`session_id`,`court_number`);--> statement-breakpoint
CREATE TABLE `match_players` (
	`id` text PRIMARY KEY NOT NULL,
	`match_id` text NOT NULL,
	`player_id` text NOT NULL,
	`team` text NOT NULL,
	`is_winner` integer,
	`created_at` text NOT NULL,
	FOREIGN KEY (`match_id`) REFERENCES `matches`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `match_players_player_created_idx` ON `match_players` (`player_id`,"created_at" DESC);--> statement-breakpoint
CREATE INDEX `match_players_match_idx` ON `match_players` (`match_id`);--> statement-breakpoint
CREATE TABLE `matches` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`court_id` text NOT NULL,
	`umpire_id` text NOT NULL,
	`approved_by` text NOT NULL,
	`team_a_score` integer DEFAULT 0 NOT NULL,
	`team_b_score` integer DEFAULT 0 NOT NULL,
	`score_version` integer DEFAULT 0 NOT NULL,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`court_id`) REFERENCES `courts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`umpire_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `matches_session_started_idx` ON `matches` (`session_id`,`started_at`);--> statement-breakpoint
CREATE TABLE `players` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`employee_id` text NOT NULL,
	`auth_token` text NOT NULL,
	`total_wins` integer DEFAULT 0 NOT NULL,
	`total_losses` integer DEFAULT 0 NOT NULL,
	`total_games_played` integer DEFAULT 0 NOT NULL,
	`current_streak` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `players_employee_id_unique` ON `players` (`employee_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `players_auth_token_unique` ON `players` (`auth_token`);--> statement-breakpoint
CREATE TABLE `session_players` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`player_id` text NOT NULL,
	`status` text NOT NULL,
	`is_qm` integer DEFAULT 0 NOT NULL,
	`priority_next` integer DEFAULT 0 NOT NULL,
	`games_played` integer DEFAULT 0 NOT NULL,
	`ready_since` text,
	`joined_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`player_id`) REFERENCES `players`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `session_players_session_player_uq` ON `session_players` (`session_id`,`player_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`join_code` text NOT NULL,
	`qm_pin_hash` text NOT NULL,
	`points_to_win` integer DEFAULT 21 NOT NULL,
	`win_by_two` integer DEFAULT 1 NOT NULL,
	`point_cap` integer,
	`status` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sessions_join_code_unique` ON `sessions` (`join_code`);