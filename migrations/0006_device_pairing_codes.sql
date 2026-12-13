CREATE TABLE `camera_pairing_codes` (
  `code_hash` text PRIMARY KEY NOT NULL,
  `room_id` text NOT NULL,
  `config_json` text,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `consumed_at` integer,
  FOREIGN KEY (`room_id`) REFERENCES `camera_rooms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `camera_pairing_codes_room` ON `camera_pairing_codes` (`room_id`);
--> statement-breakpoint
CREATE INDEX `camera_pairing_codes_expires` ON `camera_pairing_codes` (`expires_at`);
