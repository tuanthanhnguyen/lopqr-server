ALTER TABLE `camera_rooms` ADD COLUMN `last_seen_at` integer;
--> statement-breakpoint
ALTER TABLE `camera_rooms` ADD COLUMN `last_clean_at` integer;
--> statement-breakpoint
ALTER TABLE `camera_rooms` ADD COLUMN `pending_count` integer;
--> statement-breakpoint
ALTER TABLE `camera_rooms` ADD COLUMN `review_count` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `close_cache_flagged` integer DEFAULT 0 NOT NULL;
