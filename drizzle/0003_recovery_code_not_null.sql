PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_players` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`recovery_code` text NOT NULL,
	`auth_token` text NOT NULL,
	`total_wins` integer DEFAULT 0 NOT NULL,
	`total_losses` integer DEFAULT 0 NOT NULL,
	`total_games_played` integer DEFAULT 0 NOT NULL,
	`current_streak` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_players`("id", "name", "recovery_code", "auth_token", "total_wins", "total_losses", "total_games_played", "current_streak", "created_at") SELECT "id", "name", "recovery_code", "auth_token", "total_wins", "total_losses", "total_games_played", "current_streak", "created_at" FROM `players`;--> statement-breakpoint
DROP TABLE `players`;--> statement-breakpoint
ALTER TABLE `__new_players` RENAME TO `players`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `players_recovery_code_unique` ON `players` (`recovery_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `players_auth_token_unique` ON `players` (`auth_token`);