DROP INDEX IF EXISTS `one_active_session`;
--> statement-breakpoint
DROP INDEX IF EXISTS `camera_room_label`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `camera_room_label_global` ON `camera_rooms` (LOWER(`label`));
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `room_id` text REFERENCES `camera_rooms`(`id`);
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `closes_at` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `series_id` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `sessions_room_window` ON `sessions` (`room_id`, `starts`, `closes_at`);
--> statement-breakpoint
UPDATE `sessions`
SET `room_id` = (SELECT `room_id` FROM `camera_room_sessions` WHERE `session_id` = `sessions`.`id`)
WHERE `room_id` IS NULL;
--> statement-breakpoint
CREATE TABLE `camera_scan_events_new` (
	`room_id` text NOT NULL,
	`event_id` text NOT NULL,
	`session_id` text NOT NULL,
	`mssv` text NOT NULL,
	`scanned_at_ms` integer NOT NULL,
	`outcome` text NOT NULL,
	`status` text NOT NULL,
	`attendance_scanned_at_ms` integer NOT NULL,
	`received_at_ms` integer NOT NULL,
	PRIMARY KEY(`room_id`, `event_id`),
	FOREIGN KEY (`room_id`) REFERENCES `camera_rooms`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `camera_scan_events_new` (
	`room_id`, `event_id`, `session_id`, `mssv`, `scanned_at_ms`, `outcome`, `status`, `attendance_scanned_at_ms`, `received_at_ms`
)
SELECT
	`room_id`, `event_id`, `session_id`, `mssv`, `scanned_at_ms`, `outcome`, `status`, `attendance_scanned_at_ms`, `received_at_ms`
FROM `camera_scan_events`;
--> statement-breakpoint
DROP TABLE `camera_scan_events`;
--> statement-breakpoint
ALTER TABLE `camera_scan_events_new` RENAME TO `camera_scan_events`;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `camera_scan_events_session` ON `camera_scan_events` (`session_id`);
