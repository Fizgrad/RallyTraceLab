CREATE TABLE `pair_rooms` (
	`room` text PRIMARY KEY NOT NULL,
	`host` text NOT NULL,
	`client` text,
	`offer` text NOT NULL,
	`answer` text,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pair_expiry` ON `pair_rooms` (`expires`);