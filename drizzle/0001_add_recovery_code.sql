ALTER TABLE `players` ADD `recovery_code` text;--> statement-breakpoint
CREATE UNIQUE INDEX `players_recovery_code_unique` ON `players` (`recovery_code`);--> statement-breakpoint
-- Backfill: give every existing player a code in the same XXXX-XXXX shape the app generates.
-- (randomblob is evaluated per row here; inside an uncorrelated subquery it would run once.)
UPDATE `players` SET `recovery_code` = upper(hex(randomblob(2))) || '-' || upper(hex(randomblob(2)))
WHERE `recovery_code` IS NULL;
