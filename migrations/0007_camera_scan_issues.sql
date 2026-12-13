ALTER TABLE `camera_rooms` ADD COLUMN `review_cleared_at` integer;
--> statement-breakpoint
CREATE TABLE `camera_scan_issues` (
  `id` text PRIMARY KEY NOT NULL,
  `room_id` text NOT NULL,
  `event_id` text,
  `mssv` text,
  `scanned_at_ms` integer,
  `http_status` integer NOT NULL,
  `code` text NOT NULL,
  `error` text NOT NULL,
  `received_at_ms` integer NOT NULL,
  FOREIGN KEY (`room_id`) REFERENCES `camera_rooms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `camera_scan_issues_room_time` ON `camera_scan_issues` (`room_id`, `received_at_ms`);
