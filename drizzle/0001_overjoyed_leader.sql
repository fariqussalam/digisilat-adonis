DROP INDEX `ix_pertandingan_tournament_gelanggang`;--> statement-breakpoint
CREATE INDEX `ix_pertandingan_tournament_gelanggang` ON `pertandingan` (`tournament_id`,`nomor_gelanggang`,`kelas_id`,`ronde`);--> statement-breakpoint
CREATE INDEX `ix_pertandingan_seni_tournament_pool` ON `pertandingan_seni` (`tournament_id`,`nomor_pool`);