CREATE TABLE `anggota_seni` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`pesilat_seni_id` integer NOT NULL,
	`urutan` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`pesilat_seni_id`) REFERENCES `pesilat_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_anggota_seni_created_at" CHECK("anggota_seni"."created_at" IS NULL OR "anggota_seni"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_anggota_seni_updated_at" CHECK("anggota_seni"."updated_at" IS NULL OR "anggota_seni"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_anggota_seni_pesilat_urutan` ON `anggota_seni` (`pesilat_seni_id`,`urutan`);--> statement-breakpoint
CREATE TABLE `eliminasi` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`pertandingan_id` integer NOT NULL,
	`pemenang_a_id` integer NOT NULL,
	`pemenang_b_id` integer NOT NULL,
	FOREIGN KEY (`pertandingan_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`pemenang_a_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`pemenang_b_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_eliminasi_created_at" CHECK("eliminasi"."created_at" IS NULL OR "eliminasi"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_eliminasi_updated_at" CHECK("eliminasi"."updated_at" IS NULL OR "eliminasi"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_eliminasi_pertandingan` ON `eliminasi` (`pertandingan_id`);--> statement-breakpoint
CREATE TABLE `jabatan` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`tournament_id` integer,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_jabatan_created_at" CHECK("jabatan"."created_at" IS NULL OR "jabatan"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_jabatan_updated_at" CHECK("jabatan"."updated_at" IS NULL OR "jabatan"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_jabatan_tournament_nama` ON `jabatan` (`tournament_id`,`nama`);--> statement-breakpoint
CREATE INDEX `ix_jabatan_tournament` ON `jabatan` (`tournament_id`);--> statement-breakpoint
CREATE TABLE `kategori_seni` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`tournament_id` integer NOT NULL,
	`jenis` text NOT NULL,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_kategori_seni_jenis" CHECK("kategori_seni"."jenis" IN ('TUNGGAL', 'GANDA', 'REGU')),
	CONSTRAINT "ck_kategori_seni_created_at" CHECK("kategori_seni"."created_at" IS NULL OR "kategori_seni"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_kategori_seni_updated_at" CHECK("kategori_seni"."updated_at" IS NULL OR "kategori_seni"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_kategori_seni_tournament_nama` ON `kategori_seni` (`tournament_id`,`nama`);--> statement-breakpoint
CREATE INDEX `ix_kategori_seni_tournament` ON `kategori_seni` (`tournament_id`);--> statement-breakpoint
CREATE TABLE `kelas` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`tournament_id` integer NOT NULL,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_kelas_created_at" CHECK("kelas"."created_at" IS NULL OR "kelas"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_kelas_updated_at" CHECK("kelas"."updated_at" IS NULL OR "kelas"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_kelas_tournament_nama` ON `kelas` (`tournament_id`,`nama`);--> statement-breakpoint
CREATE INDEX `ix_kelas_tournament` ON `kelas` (`tournament_id`);--> statement-breakpoint
CREATE TABLE `kontingen` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`tournament_id` integer,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_kontingen_created_at" CHECK("kontingen"."created_at" IS NULL OR "kontingen"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_kontingen_updated_at" CHECK("kontingen"."updated_at" IS NULL OR "kontingen"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_kontingen_tournament_nama` ON `kontingen` (`tournament_id`,`nama`);--> statement-breakpoint
CREATE INDEX `ix_kontingen_tournament` ON `kontingen` (`tournament_id`);--> statement-breakpoint
CREATE TABLE `kualifikasi` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`merah_id` integer,
	`biru_id` integer,
	`pertandingan_id` integer NOT NULL,
	FOREIGN KEY (`merah_id`) REFERENCES `pesilat`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`biru_id`) REFERENCES `pesilat`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`pertandingan_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_kualifikasi_created_at" CHECK("kualifikasi"."created_at" IS NULL OR "kualifikasi"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_kualifikasi_updated_at" CHECK("kualifikasi"."updated_at" IS NULL OR "kualifikasi"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_kualifikasi_pertandingan` ON `kualifikasi` (`pertandingan_id`);--> statement-breakpoint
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
CREATE TABLE `officials` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`kontingen_id` integer,
	`jabatan_id` integer,
	`tournament_id` integer NOT NULL,
	FOREIGN KEY (`kontingen_id`) REFERENCES `kontingen`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`jabatan_id`) REFERENCES `jabatan`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_officials_created_at" CHECK("officials"."created_at" IS NULL OR "officials"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_officials_updated_at" CHECK("officials"."updated_at" IS NULL OR "officials"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_officials_tournament` ON `officials` (`tournament_id`);--> statement-breakpoint
CREATE TABLE `pertandingan` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`version` integer DEFAULT 0 NOT NULL,
	`tanggal_pertandingan` text,
	`skor_merah` integer,
	`skor_biru` integer,
	`pemenang` text,
	`alasan_kemenangan` text,
	`alasan_kemenangan_label` text,
	`status` text DEFAULT 'BELUM_DIMULAI' NOT NULL,
	`tournament_id` integer NOT NULL,
	`kelas_id` integer NOT NULL,
	`ronde` integer NOT NULL,
	`skor_ronde` integer DEFAULT 1 NOT NULL,
	`jenis` text NOT NULL,
	`nomor_gelanggang` integer,
	`nomor_partai` text,
	`undian_id` integer,
	`slot` integer,
	`feeder_a_id` integer,
	`feeder_b_id` integer,
	`peserta_merah_id` integer,
	`peserta_biru_id` integer,
	`hasil_seri` text,
	`data_pertandingan` text,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kelas_id`) REFERENCES `kelas`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`undian_id`) REFERENCES `undian`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`feeder_a_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`feeder_b_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`peserta_merah_id`) REFERENCES `pesilat`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`peserta_biru_id`) REFERENCES `pesilat`(`id`) ON UPDATE cascade ON DELETE set null,
	CONSTRAINT "ck_pertandingan_status" CHECK("pertandingan"."status" IN ('BELUM_DIMULAI', 'BERJALAN', 'SELESAI')),
	CONSTRAINT "ck_pertandingan_jenis" CHECK("pertandingan"."jenis" IN ('KUALIFIKASI', 'ELIMINASI')),
	CONSTRAINT "ck_pertandingan_pemenang" CHECK("pertandingan"."pemenang" IN ('MERAH', 'BIRU', '-')),
	CONSTRAINT "ck_pertandingan_alasan_kemenangan" CHECK("pertandingan"."alasan_kemenangan" IN ('MENANG_ANGKA', 'MENANG_TEKNIK', 'MENANG_MUTLAK', 'MENANG_WMP', 'MENANG_UNDUR_DIRI', 'MENANG_DISKUALIFIKASI', 'MENANG_BYE', 'LAINNYA')),
	CONSTRAINT "ck_pertandingan_ronde" CHECK("pertandingan"."ronde" >= 1),
	CONSTRAINT "ck_pertandingan_skor_ronde" CHECK("pertandingan"."skor_ronde" BETWEEN 1 AND 3),
	CONSTRAINT "ck_pertandingan_tanggal" CHECK("pertandingan"."tanggal_pertandingan" IS NULL OR "pertandingan"."tanggal_pertandingan" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pertandingan_created_at" CHECK("pertandingan"."created_at" IS NULL OR "pertandingan"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pertandingan_updated_at" CHECK("pertandingan"."updated_at" IS NULL OR "pertandingan"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_pertandingan_tournament_kelas_ronde` ON `pertandingan` (`tournament_id`,`kelas_id`,`ronde`);--> statement-breakpoint
CREATE INDEX `ix_pertandingan_tournament_gelanggang` ON `pertandingan` (`tournament_id`,`nomor_gelanggang`,`kelas_id`,`ronde`);--> statement-breakpoint
CREATE INDEX `ix_pertandingan_undian` ON `pertandingan` (`undian_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ux_pertandingan_slot` ON `pertandingan` (`tournament_id`,`kelas_id`,`ronde`,`nomor_partai`) WHERE "pertandingan"."nomor_partai" IS NOT NULL;--> statement-breakpoint
CREATE TABLE `pertandingan_seni` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`version` integer DEFAULT 0 NOT NULL,
	`tanggal_pertandingan` text,
	`skor_akhir` integer,
	`skor_akhir_detail` text,
	`diskualifikasi` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'BELUM_DIMULAI' NOT NULL,
	`tournament_id` integer NOT NULL,
	`kategori_id` integer NOT NULL,
	`nomor_pool` integer,
	`peserta_undian_id` integer,
	`nomor_penampil` text,
	`pesilat_seni_id` integer NOT NULL,
	`is_initialised` integer DEFAULT 0 NOT NULL,
	`data_pertandingan` text,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kategori_id`) REFERENCES `kategori_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`peserta_undian_id`) REFERENCES `peserta_undian`(`id`) ON UPDATE cascade ON DELETE set null,
	FOREIGN KEY (`pesilat_seni_id`) REFERENCES `pesilat_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_pertandingan_seni_status" CHECK("pertandingan_seni"."status" IN ('BELUM_DIMULAI', 'BERJALAN', 'SELESAI')),
	CONSTRAINT "ck_pertandingan_seni_diskualifikasi" CHECK("pertandingan_seni"."diskualifikasi" IN (0, 1)),
	CONSTRAINT "ck_pertandingan_seni_initialised" CHECK("pertandingan_seni"."is_initialised" IN (0, 1)),
	CONSTRAINT "ck_pertandingan_seni_tanggal" CHECK("pertandingan_seni"."tanggal_pertandingan" IS NULL OR "pertandingan_seni"."tanggal_pertandingan" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pertandingan_seni_created_at" CHECK("pertandingan_seni"."created_at" IS NULL OR "pertandingan_seni"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pertandingan_seni_updated_at" CHECK("pertandingan_seni"."updated_at" IS NULL OR "pertandingan_seni"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_pertandingan_seni_slot` ON `pertandingan_seni` (`tournament_id`,`kategori_id`,`pesilat_seni_id`);--> statement-breakpoint
CREATE INDEX `ix_pertandingan_seni_tournament_kategori_pool` ON `pertandingan_seni` (`tournament_id`,`kategori_id`,`nomor_pool`);--> statement-breakpoint
CREATE INDEX `ix_pertandingan_seni_tournament_pool` ON `pertandingan_seni` (`tournament_id`,`nomor_pool`);--> statement-breakpoint
CREATE TABLE `peserta_undian` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`undian_id` integer NOT NULL,
	`pesilat_id` integer,
	`pesilat_seni_id` integer,
	`nomor_undian` integer NOT NULL,
	FOREIGN KEY (`undian_id`) REFERENCES `undian`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`pesilat_id`) REFERENCES `pesilat`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`pesilat_seni_id`) REFERENCES `pesilat_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_peserta_undian_exactly_one_peserta" CHECK(("peserta_undian"."pesilat_id" IS NULL) <> ("peserta_undian"."pesilat_seni_id" IS NULL)),
	CONSTRAINT "ck_peserta_undian_created_at" CHECK("peserta_undian"."created_at" IS NULL OR "peserta_undian"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_peserta_undian_updated_at" CHECK("peserta_undian"."updated_at" IS NULL OR "peserta_undian"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_peserta_undian_nomor` ON `peserta_undian` (`undian_id`,`nomor_undian`);--> statement-breakpoint
CREATE INDEX `ix_peserta_undian_undian` ON `peserta_undian` (`undian_id`);--> statement-breakpoint
CREATE TABLE `pesilat` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`kontingen_id` integer NOT NULL,
	`kelas_id` integer NOT NULL,
	`tournament_id` integer NOT NULL,
	FOREIGN KEY (`kontingen_id`) REFERENCES `kontingen`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kelas_id`) REFERENCES `kelas`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_pesilat_created_at" CHECK("pesilat"."created_at" IS NULL OR "pesilat"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pesilat_updated_at" CHECK("pesilat"."updated_at" IS NULL OR "pesilat"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_pesilat_tournament_kelas` ON `pesilat` (`tournament_id`,`kelas_id`);--> statement-breakpoint
CREATE INDEX `ix_pesilat_kontingen` ON `pesilat` (`kontingen_id`);--> statement-breakpoint
CREATE TABLE `pesilat_seni` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`kategori_seni_id` integer NOT NULL,
	`kontingen_id` integer NOT NULL,
	`tournament_id` integer NOT NULL,
	`nama` text,
	FOREIGN KEY (`kategori_seni_id`) REFERENCES `kategori_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kontingen_id`) REFERENCES `kontingen`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_pesilat_seni_created_at" CHECK("pesilat_seni"."created_at" IS NULL OR "pesilat_seni"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_pesilat_seni_updated_at" CHECK("pesilat_seni"."updated_at" IS NULL OR "pesilat_seni"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_pesilat_seni_tournament_kategori` ON `pesilat_seni` (`tournament_id`,`kategori_seni_id`);--> statement-breakpoint
CREATE INDEX `ix_pesilat_seni_kontingen` ON `pesilat_seni` (`kontingen_id`);--> statement-breakpoint
CREATE TABLE `seni_penilaian` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pertandingan_seni_id` integer NOT NULL,
	`juri_no` integer NOT NULL,
	`kind` text NOT NULL,
	`component` text,
	`value` integer NOT NULL,
	`posisi` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`pertandingan_seni_id`) REFERENCES `pertandingan_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_seni_penilaian_kind" CHECK("seni_penilaian"."kind" IN ('daftar_nilai', 'pengurangan', 'hukuman', 'kemantapan', 'ganda_hukuman', 'ganda_nilai', 'diskualifikasi')),
	CONSTRAINT "ck_seni_penilaian_juri" CHECK("seni_penilaian"."juri_no" BETWEEN 1 AND 5)
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_seni_penilaian_match_juri` ON `seni_penilaian` (`pertandingan_seni_id`,`juri_no`,`kind`,`posisi`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`setting_type` text NOT NULL,
	`setting_value` text,
	CONSTRAINT "ck_settings_created_at" CHECK("settings"."created_at" IS NULL OR "settings"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_settings_updated_at" CHECK("settings"."updated_at" IS NULL OR "settings"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_settings_setting_type` ON `settings` (`setting_type`);--> statement-breakpoint
CREATE TABLE `tanding_penilaian` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pertandingan_id` integer NOT NULL,
	`juri_no` integer NOT NULL,
	`sudut` text NOT NULL,
	`ronde` integer NOT NULL,
	`indikator` text,
	`nilai` integer NOT NULL,
	`nilai_string` text,
	`posisi` integer NOT NULL,
	FOREIGN KEY (`pertandingan_id`) REFERENCES `pertandingan`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_tanding_penilaian_sudut" CHECK("tanding_penilaian"."sudut" IN ('merah', 'biru')),
	CONSTRAINT "ck_tanding_penilaian_indikator" CHECK("tanding_penilaian"."indikator" IS NULL OR "tanding_penilaian"."indikator" IN ('+', '-')),
	CONSTRAINT "ck_tanding_penilaian_juri" CHECK("tanding_penilaian"."juri_no" BETWEEN 1 AND 5),
	CONSTRAINT "ck_tanding_penilaian_ronde" CHECK("tanding_penilaian"."ronde" BETWEEN 1 AND 3)
) STRICT;
--> statement-breakpoint
CREATE INDEX `ix_tanding_penilaian_match_juri` ON `tanding_penilaian` (`pertandingan_id`,`juri_no`,`posisi`);--> statement-breakpoint
CREATE TABLE `tournament` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`nama` text NOT NULL,
	`tempat` text,
	`waktu` text,
	`is_active` integer DEFAULT 0 NOT NULL,
	`logo_1` text,
	`logo_2` text,
	`jadwal_generated` integer DEFAULT 0 NOT NULL,
	`jumlah_gelanggang` integer,
	`jadwal_seni_generated` integer DEFAULT 0 NOT NULL,
	`jumlah_pool` integer,
	CONSTRAINT "ck_tournament_is_active" CHECK("tournament"."is_active" IN (0, 1)),
	CONSTRAINT "ck_tournament_jadwal_generated" CHECK("tournament"."jadwal_generated" IN (0, 1)),
	CONSTRAINT "ck_tournament_jadwal_seni_generated" CHECK("tournament"."jadwal_seni_generated" IN (0, 1)),
	CONSTRAINT "ck_tournament_created_at" CHECK("tournament"."created_at" IS NULL OR "tournament"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_tournament_updated_at" CHECK("tournament"."updated_at" IS NULL OR "tournament"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_tournament_active` ON `tournament` (`is_active`) WHERE "tournament"."is_active" = 1;--> statement-breakpoint
CREATE TABLE `undian` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text,
	`updated_at` text,
	`type` text NOT NULL,
	`tournament_id` integer NOT NULL,
	`kelas_id` integer,
	`kategori_seni_id` integer,
	`draw_count` integer DEFAULT 0 NOT NULL,
	`is_locked` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`tournament_id`) REFERENCES `tournament`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kelas_id`) REFERENCES `kelas`(`id`) ON UPDATE cascade ON DELETE cascade,
	FOREIGN KEY (`kategori_seni_id`) REFERENCES `kategori_seni`(`id`) ON UPDATE cascade ON DELETE cascade,
	CONSTRAINT "ck_undian_is_locked" CHECK("undian"."is_locked" IN (0, 1)),
	CONSTRAINT "ck_undian_type" CHECK("undian"."type" IN ('tanding', 'seni')),
	CONSTRAINT "ck_undian_exactly_one_kategori" CHECK(("undian"."type" = 'tanding' AND "undian"."kelas_id" IS NOT NULL AND "undian"."kategori_seni_id" IS NULL)
        OR ("undian"."type" = 'seni' AND "undian"."kategori_seni_id" IS NOT NULL AND "undian"."kelas_id" IS NULL)),
	CONSTRAINT "ck_undian_created_at" CHECK("undian"."created_at" IS NULL OR "undian"."created_at" GLOB '????-??-?? ??:??:??'),
	CONSTRAINT "ck_undian_updated_at" CHECK("undian"."updated_at" IS NULL OR "undian"."updated_at" GLOB '????-??-?? ??:??:??')
) STRICT;
--> statement-breakpoint
CREATE UNIQUE INDEX `ux_undian_tanding` ON `undian` (`tournament_id`,`kelas_id`) WHERE "undian"."type" = 'tanding';--> statement-breakpoint
CREATE UNIQUE INDEX `ux_undian_seni` ON `undian` (`tournament_id`,`kategori_seni_id`) WHERE "undian"."type" = 'seni';--> statement-breakpoint
CREATE INDEX `ix_undian_tournament` ON `undian` (`tournament_id`);