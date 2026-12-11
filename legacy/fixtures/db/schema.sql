CREATE TABLE `adonis_schema` (`id` integer not null primary key autoincrement, `name` varchar(255), `batch` integer, `migration_time` datetime default CURRENT_TIMESTAMP);

CREATE TABLE `anggota_seni` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `pesilat_seni_id` integer, foreign key(`pesilat_seni_id`) references `pesilat_seni`(`id`));

CREATE TABLE `eliminasi` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `pertandingan_id` integer, `pemenang_a_id` integer, `pemenang_b_id` integer, foreign key(`pertandingan_id`) references `pertandingan`(`id`), foreign key(`pemenang_a_id`) references `pertandingan`(`id`), foreign key(`pemenang_b_id`) references `pertandingan`(`id`));

CREATE TABLE `jabatan` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `tournament_id` integer, foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `kategori_seni` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `tournament_id` integer, `jenis` varchar(255), foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `kelas` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `tournament_id` integer, foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `kontingen` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `tournament_id` integer, foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `kualifikasi` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `merah_id` integer, `biru_id` integer, `pertandingan_id` integer, foreign key(`merah_id`) references `pesilat`(`id`), foreign key(`biru_id`) references `pesilat`(`id`), foreign key(`pertandingan_id`) references `pertandingan`(`id`));

CREATE TABLE `officials` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `kontingen_id` integer, `jabatan_id` integer, `tournament_id` integer, foreign key(`kontingen_id`) references `kontingen`(`id`), foreign key(`jabatan_id`) references `jabatan`(`id`), foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `pertandingan` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `tanggal_pertandingan` datetime, `skor_merah` integer, `skor_biru` integer, `pemenang` varchar(255), `alasan_kemenangan` varchar(255), `status` varchar(255), `tournament_id` integer, `kelas_id` integer, `ronde` integer, `data_pertandingan` text, `jenis` varchar(255), `nomor_gelanggang` integer, `nomor_partai` varchar(255), foreign key(`tournament_id`) references `tournament`(`id`), foreign key(`kelas_id`) references `kelas`(`id`));

CREATE TABLE `pertandingan_seni` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `tanggal_pertandingan` datetime, `skor_akhir` varchar(255), `diskualifikasi` boolean default '0', `status` varchar(255), `tournament_id` integer, `kategori_id` integer, `data_pertandingan` text, `nomor_pool` integer, `peserta_undian_id` integer, `nomor_penampil` varchar(255), `pesilat_seni_id` integer, foreign key(`tournament_id`) references `tournament`(`id`), foreign key(`kategori_id`) references `kategori_seni`(`id`), foreign key(`peserta_undian_id`) references `peserta_undian`(`id`), foreign key(`pesilat_seni_id`) references `pesilat_seni`(`id`));

CREATE TABLE `peserta_undian` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `undian_id` integer, `pesilat_id` integer, `pesilat_seni_id` integer, `nomor_undian` integer not null, foreign key(`undian_id`) references `undian`(`id`), foreign key(`pesilat_id`) references `pesilat`(`id`), foreign key(`pesilat_seni_id`) references `pesilat_seni`(`id`));

CREATE TABLE `pesilat` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `kontingen_id` integer, `kelas_id` integer, `tournament_id` integer, foreign key(`kontingen_id`) references `kontingen`(`id`), foreign key(`kelas_id`) references `kelas`(`id`), foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `pesilat_seni` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `kategori_seni_id` integer, `kontingen_id` integer, `tournament_id` integer, `nama` varchar(255), foreign key(`kategori_seni_id`) references `kategori_seni`(`id`), foreign key(`kontingen_id`) references `kontingen`(`id`), foreign key(`tournament_id`) references `tournament`(`id`) on delete CASCADE on update CASCADE);

CREATE TABLE `settings` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `setting_type` varchar(255) not null, `setting_value` text);

CREATE TABLE `tournament` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `nama` varchar(255) not null, `tempat` varchar(255), `waktu` varchar(255), `is_active` boolean not null default '0', `logo_1` text, `logo_2` text, `jadwal_generated` boolean default '0', `jumlah_gelanggang` integer, `jadwal_seni_generated` boolean default '0', `jumlah_pool` integer);

CREATE TABLE `undian` (`id` integer not null primary key autoincrement, `created_at` datetime, `updated_at` datetime, `type` varchar(255), `tournament_id` integer, `kelas_id` integer, `kategori_seni_id` integer, `draw_count` integer not null default '0', `is_locked` boolean default '0', foreign key(`tournament_id`) references `tournament`(`id`), foreign key(`kelas_id`) references `kelas`(`id`), foreign key(`kategori_seni_id`) references `kategori_seni`(`id`));

CREATE TABLE `users` (`id` integer not null primary key autoincrement, `username` varchar(80) not null, `email` varchar(254) not null, `password` varchar(60) not null, `created_at` datetime, `updated_at` datetime);

CREATE UNIQUE INDEX `users_email_unique` on `users` (`email`);

CREATE UNIQUE INDEX `users_username_unique` on `users` (`username`);
