ALTER TABLE `instructor_accounts` ADD COLUMN `role` text DEFAULT 'instructor' NOT NULL;
--> statement-breakpoint
ALTER TABLE `instructor_accounts` ADD COLUMN `created_at` integer;
