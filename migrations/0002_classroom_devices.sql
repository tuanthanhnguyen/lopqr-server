CREATE TABLE `camera_room_sessions` (
	`session_id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`assigned_at` integer NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`room_id`) REFERENCES `camera_rooms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `camera_sessions_room` ON `camera_room_sessions` (`room_id`);--> statement-breakpoint
CREATE TABLE `camera_rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`label` text NOT NULL,
	`token_hash` text,
	`token_issued` integer,
	`revision` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `camera_rooms_token_hash_unique` ON `camera_rooms` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `camera_room_label` ON `camera_rooms` (`owner`,`label`);--> statement-breakpoint
CREATE TABLE `camera_scan_events` (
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
	FOREIGN KEY (`session_id`) REFERENCES `camera_room_sessions`(`session_id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `session_students` ADD `device_event_id` text;