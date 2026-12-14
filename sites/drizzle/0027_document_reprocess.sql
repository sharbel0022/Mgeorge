CREATE TABLE `document_reprocess_items` (
	`owner` text NOT NULL,
	`run_id` text NOT NULL,
	`document_id` text NOT NULL,
	`sha256` text NOT NULL,
	`prior_extraction` text NOT NULL,
	`extraction` text NOT NULL,
	`report` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`owner`, `run_id`, `document_id`)
);
--> statement-breakpoint
CREATE TABLE `document_reprocess_runs` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`status` text NOT NULL,
	`dry_run` integer NOT NULL,
	`snapshot` text NOT NULL,
	`cursor` integer DEFAULT 0 NOT NULL,
	`totals` text DEFAULT '{}' NOT NULL,
	`approved_run_id` text DEFAULT '' NOT NULL,
	`lease` text DEFAULT '' NOT NULL,
	`lease_until` text DEFAULT '' NOT NULL,
	`stop_reason` text DEFAULT '' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE INDEX `reprocess_owner_created` ON `document_reprocess_runs` (`owner`,`created_at`);