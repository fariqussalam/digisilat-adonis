CREATE TABLE `match_timer` (
	`match_type` text NOT NULL,
	`pertandingan_id` integer NOT NULL,
	`mode` text NOT NULL,
	`running` integer DEFAULT 0 NOT NULL,
	`started_at` integer DEFAULT 0 NOT NULL,
	`duration_seconds` integer DEFAULT 0 NOT NULL,
	`updated_at` text NOT NULL,
	PRIMARY KEY(`match_type`, `pertandingan_id`),
	CONSTRAINT "ck_match_timer_match_type" CHECK("match_timer"."match_type" IN ('tanding', 'seni')),
	CONSTRAINT "ck_match_timer_mode" CHECK("match_timer"."mode" IN ('countdown', 'countup')),
	CONSTRAINT "ck_match_timer_running" CHECK("match_timer"."running" IN (0, 1)),
	CONSTRAINT "ck_match_timer_started_at" CHECK("match_timer"."started_at" >= 0),
	CONSTRAINT "ck_match_timer_duration" CHECK("match_timer"."duration_seconds" >= 0)
) STRICT;
--> statement-breakpoint
ALTER TABLE `pertandingan` ADD `version` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `pertandingan_seni` ADD `version` integer DEFAULT 0 NOT NULL;