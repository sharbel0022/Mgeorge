ALTER TABLE `backup_runs` ADD `copy_scan_cursor` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `backup_runs` ADD `verification_scan_cursor` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `backup_runs` ADD `file_errors` text DEFAULT '{}' NOT NULL;