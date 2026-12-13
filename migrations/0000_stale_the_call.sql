CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`code` text NOT NULL,
	`title` text NOT NULL,
	`sample` integer DEFAULT 0 NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `real_course_code` ON `courses` (`owner`,`code`) WHERE sample = 0;--> statement-breakpoint
CREATE INDEX `course_owner` ON `courses` (`owner`);--> statement-breakpoint
CREATE TABLE `session_students` (
	`session_id` text NOT NULL,
	`mssv` text NOT NULL,
	`name` text NOT NULL,
	`student_group` text NOT NULL,
	`scanned` integer,
	`received` integer,
	`status` text,
	PRIMARY KEY(`session_id`, `mssv`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`starts` integer NOT NULL,
	`late` integer NOT NULL,
	`closed` integer,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `one_active_session` ON `sessions` (`course_id`) WHERE closed IS NULL;--> statement-breakpoint
CREATE INDEX `sessions_course` ON `sessions` (`course_id`);--> statement-breakpoint
CREATE TABLE `students` (
	`course_id` text NOT NULL,
	`mssv` text NOT NULL,
	`name` text NOT NULL,
	`student_group` text NOT NULL,
	PRIMARY KEY(`course_id`, `mssv`),
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE no action
);
