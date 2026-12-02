create table if not exists guru (
  id bigserial primary key,
  username text unique not null,
  password_hash text not null,
  nama_lengkap text not null,
  aktif integer not null default 1
);

create table if not exists siswa (
  nisn text primary key,
  username text unique not null,
  password_hash text not null,
  nama_lengkap text not null,
  kelas text not null,
  saldo_tabungan bigint not null default 0
);

create table if not exists transaksi_tabungan (
  id_transaksi text primary key,
  tanggal date not null,
  nisn text not null references siswa(nisn) on delete cascade,
  jenis text not null check (jenis in ('setor', 'tarik')),
  nominal bigint not null check (nominal > 0),
  keterangan text
);

create table if not exists kas_kelas (
  id_kas text primary key,
  tanggal date not null,
  jenis text not null check (jenis in ('masuk', 'keluar')),
  nominal bigint not null check (nominal > 0),
  keterangan text not null
);

create table if not exists pengajuan_tabungan (
  id_pengajuan text primary key,
  tanggal_ajukan timestamptz not null default now(),
  nisn text not null references siswa(nisn) on delete cascade,
  nominal bigint not null check (nominal > 0),
  keterangan text,
  link_bukti text not null,
  status text not null default 'menunggu' check (status in ('menunggu', 'disetujui', 'ditolak')),
  tanggal_proses timestamptz,
  catatan_guru text
);

-- Akun awal contoh (silakan ganti password setelah uji coba)
insert into guru (username, password_hash, nama_lengkap, aktif)
values ('guru.wali', 'guru123', 'Wali Kelas', 1)
on conflict (username) do nothing;

insert into siswa (nisn, username, password_hash, nama_lengkap, kelas, saldo_tabungan)
values ('0081112233', 'budi.siswa', 'siswa123', 'Budi Santoso', 'XI TKJ 1', 50000)
on conflict (nisn) do nothing;