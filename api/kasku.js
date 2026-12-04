const globalStore = globalThis.__KASKU_DEMO_STORE__ || {
  guru: [
    { username: 'guru.wali', password_hash: 'guru123', nama_lengkap: 'Wali Kelas', aktif: 1 }
  ],
  siswa: [
    {
      nisn: '0081112233',
      username: 'budi.siswa',
      password_hash: 'siswa123',
      nama_lengkap: 'Budi Santoso',
      kelas: 'XI TKJ 1',
      saldo_tabungan: 50000
    }
  ],
  transaksi_tabungan: [
    {
      id_transaksi: 'TRX-1001',
      tanggal: new Date().toISOString().slice(0, 10),
      nisn: '0081112233',
      jenis: 'setor',
      nominal: 50000,
      keterangan: 'Saldo awal demo'
    }
  ],
  kas_kelas: [
    {
      id_kas: 'KAS-1001',
      tanggal: new Date().toISOString().slice(0, 10),
      jenis: 'masuk',
      nominal: 100000,
      keterangan: 'Kas awal kelas (mode uji coba)'
    }
  ],
  pengajuan_tabungan: []
};
globalThis.__KASKU_DEMO_STORE__ = globalStore;

const BUCKET_BUKTI = 'bukti-transfer';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method tidak diizinkan.' });
  }

  const supabaseUrl = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const serviceKey = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const pakaiDatabaseOnline = Boolean(supabaseUrl && serviceKey);

  const headers = pakaiDatabaseOnline
    ? {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      }
    : {};

  const sbFetch = async (path, options = {}) => {
    const response = await fetch(`${supabaseUrl}/rest/v1/${path}`, {
      ...options,
      headers: { ...headers, ...(options.headers || {}) }
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch (_) {
      data = text;
    }
    if (!response.ok) {
      throw new Error((data && data.message) || `Database error (${response.status})`);
    }
    return data;
  };

  const uploadBuktiStorage = async (nisn, linkBukti) => {
    const raw = String(linkBukti || '').trim();
    if (!raw) throw new Error('Bukti transfer wajib dilampirkan.');

    if (!pakaiDatabaseOnline) {
      return raw;
    }

    const match = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
    if (!match) {
      return raw;
    }

    const mimeType = match[1].toLowerCase();
    const ext =
      mimeType.includes('png') ? 'png' :
      mimeType.includes('webp') ? 'webp' :
      mimeType.includes('gif') ? 'gif' : 'jpg';

    const buffer = Buffer.from(match[2], 'base64');
    const safeNisn = String(nisn || 'siswa').replace(/[^a-zA-Z0-9_-]/g, '');
    const objectPath = `${safeNisn}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;

    const uploadRes = await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET_BUKTI}/${objectPath}`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': mimeType,
        'x-upsert': 'true'
      },
      body: buffer
    });

    if (!uploadRes.ok) {
      const errText = await uploadRes.text();
      throw new Error(errText || `Gagal mengunggah bukti ke Storage (${uploadRes.status})`);
    }

    return `${supabaseUrl}/storage/v1/object/public/${BUCKET_BUKTI}/${objectPath}`;
  };

  const hapusBuktiStorage = async (linkBukti) => {
    if (!pakaiDatabaseOnline) return;
    const raw = String(linkBukti || '').trim();
    if (!raw || raw.startsWith('data:')) return;

    const marker = `/storage/v1/object/public/${BUCKET_BUKTI}/`;
    const idx = raw.indexOf(marker);
    if (idx === -1) return;

    const objectPath = decodeURIComponent(raw.slice(idx + marker.length).split('?')[0]);
    if (!objectPath) return;

    const delRes = await fetch(`${supabaseUrl}/storage/v1/object/${BUCKET_BUKTI}/${objectPath}`, {
      method: 'DELETE',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`
      }
    });

    if (!delRes.ok && delRes.status !== 404) {
      const errText = await delRes.text();
      throw new Error(errText || `Gagal menghapus file bukti (${delRes.status})`);
    }
  };

  const verifikasiGuru = async (username, password) => {
    const u = String(username || '').trim().toLowerCase();
    const p = String(password || '').trim();
    if (!u || !p) return null;

    if (!pakaiDatabaseOnline) {
      return (
        globalStore.guru.find(
          (g) =>
            String(g.username || '').trim().toLowerCase() === u &&
            Number(g.aktif) === 1 &&
            String(g.password_hash || '').trim() === p
        ) || null
      );
    }

    const rows = await sbFetch(`guru?username=eq.${encodeURIComponent(u)}&aktif=eq.1&select=*`);
    const guru = Array.isArray(rows) ? rows[0] : null;
    if (!guru || String(guru.password_hash || '').trim() !== p) return null;
    return guru;
  };

  const verifikasiSiswa = async (username, password) => {
    const u = String(username || '').trim().toLowerCase();
    const p = String(password || '').trim();
    if (!u || !p) return null;

    if (!pakaiDatabaseOnline) {
      return (
        globalStore.siswa.find(
          (s) =>
            String(s.username || '').trim().toLowerCase() === u &&
            String(s.password_hash || '').trim() === p
        ) || null
      );
    }

    const rows = await sbFetch(`siswa?username=eq.${encodeURIComponent(u)}&select=*`);
    const siswa = Array.isArray(rows) ? rows[0] : null;
    if (!siswa || String(siswa.password_hash || '').trim() !== p) return null;
    return siswa;
  };

  try {
    const { action, username, password, payload } = req.body || {};
    const today = new Date().toISOString().slice(0, 10);

    /* ==================== PORTAL SISWA ==================== */
    if (action === 'loginSiswa') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) {
        return res.status(200).json({ ok: false, message: 'Username atau password siswa salah.' });
      }

      if (!pakaiDatabaseOnline) {
        return res.status(200).json({
          ok: true,
          mode_demo: true,
          siswa: {
            nisn: sw.nisn,
            username: sw.username,
            nama_lengkap: sw.nama_lengkap,
            kelas: sw.kelas,
            saldo_tabungan: Number(sw.saldo_tabungan || 0)
          },
          riwayat: globalStore.transaksi_tabungan.filter((t) => t.nisn === sw.nisn).slice().reverse(),
          pengajuan: globalStore.pengajuan_tabungan.filter((p) => p.nisn === sw.nisn).slice().reverse()
        });
      }

      const [riwayat, pengajuan] = await Promise.all([
        sbFetch(`transaksi_tabungan?nisn=eq.${encodeURIComponent(sw.nisn)}&order=tanggal.desc,id_transaksi.desc`),
        sbFetch(`pengajuan_tabungan?nisn=eq.${encodeURIComponent(sw.nisn)}&order=tanggal_ajukan.desc`)
      ]);

      return res.status(200).json({
        ok: true,
        siswa: {
          nisn: sw.nisn,
          username: sw.username,
          nama_lengkap: sw.nama_lengkap,
          kelas: sw.kelas,
          saldo_tabungan: Number(sw.saldo_tabungan || 0)
        },
        riwayat: riwayat || [],
        pengajuan: pengajuan || []
      });
    }

    if (action === 'ajukanSetor') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) return res.status(200).json({ ok: false, message: 'Autentikasi siswa gagal.' });

      const nominal = Number((payload && payload.nominal) || 0);
      const keterangan = String((payload && payload.keterangan) || '').trim();
      const rawBukti = String((payload && payload.link_bukti) || '').trim();

      if (nominal <= 0) return res.status(200).json({ ok: false, message: 'Nominal setoran harus lebih dari Rp 0.' });
      if (!rawBukti) return res.status(200).json({ ok: false, message: 'Bukti transfer wajib dilampirkan.' });

      const urlBukti = await uploadBuktiStorage(sw.nisn, rawBukti);

      const itemBaru = {
        id_pengajuan: 'AJU-' + Date.now(),
        tanggal_ajukan: new Date().toISOString(),
        nisn: sw.nisn,
        nominal,
        keterangan: keterangan || 'Setor via transfer',
        link_bukti: urlBukti,
        status: 'menunggu',
        tanggal_proses: null,
        catatan_guru: ''
      };

      if (!pakaiDatabaseOnline) {
        globalStore.pengajuan_tabungan.push(itemBaru);
        return res.status(200).json({ ok: true, message: 'Pengajuan setor terkirim (mode uji coba). Menunggu persetujuan guru.' });
      }

      await sbFetch('pengajuan_tabungan', { method: 'POST', body: JSON.stringify(itemBaru) });
      return res.status(200).json({ ok: true, message: 'Pengajuan setor berhasil dikirim. Menunggu persetujuan guru.' });
    }

    if (action === 'hapusAjuanTertolak') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) return res.status(200).json({ ok: false, message: 'Autentikasi siswa gagal.' });

      const idPengajuan = String((payload && payload.id_pengajuan) || '').trim();

      if (!pakaiDatabaseOnline) {
        const idx = globalStore.pengajuan_tabungan.findIndex(
          (p) => p.id_pengajuan === idPengajuan && p.nisn === sw.nisn && String(p.status).toLowerCase() === 'ditolak'
        );
        if (idx === -1) {
          return res.status(200).json({ ok: false, message: 'Hanya ajuan berstatus DITOLAK milik Anda yang dapat dihapus.' });
        }
        globalStore.pengajuan_tabungan.splice(idx, 1);
        return res.status(200).json({ ok: true, message: 'Daftar ajuan tertolak berhasil dihapus.' });
      }

      const targetRows = await sbFetch(
        `pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}&nisn=eq.${encodeURIComponent(sw.nisn)}&status=eq.ditolak`
      );
      const target = Array.isArray(targetRows) ? targetRows[0] : null;
      if (!target) {
        return res.status(200).json({ ok: false, message: 'Hanya ajuan berstatus DITOLAK milik Anda yang dapat dihapus.' });
      }

      await hapusBuktiStorage(target.link_bukti);
      await sbFetch(
        `pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}&nisn=eq.${encodeURIComponent(sw.nisn)}&status=eq.ditolak`,
        { method: 'DELETE' }
      );
      return res.status(200).json({ ok: true, message: 'Daftar ajuan tertolak berhasil dihapus.' });
    }

    if (action === 'ubahPasswordSiswa') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) return res.status(200).json({ ok: false, message: 'Password lama tidak sesuai.' });

      const passwordBaru = String((payload && payload.password_baru) || '').trim();
      if (passwordBaru.length < 4) return res.status(200).json({ ok: false, message: 'Password baru minimal 4 karakter.' });
      if (passwordBaru === String(password).trim()) {
        return res.status(200).json({ ok: false, message: 'Password baru tidak boleh sama dengan password lama.' });
      }

      if (!pakaiDatabaseOnline) {
        sw.password_hash = passwordBaru;
        return res.status(200).json({ ok: true, message: 'Password akun Anda berhasil diperbarui.' });
      }

      await sbFetch(`siswa?nisn=eq.${encodeURIComponent(sw.nisn)}`, {
        method: 'PATCH',
        body: JSON.stringify({ password_hash: passwordBaru })
      });
      return res.status(200).json({ ok: true, message: 'Password akun Anda berhasil diperbarui.' });
    }

    /* ==================== PANEL GURU ==================== */
    if (action === 'getDataGuru') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Username atau password guru salah.' });

      if (!pakaiDatabaseOnline) {
        const siswaList = globalStore.siswa.slice().sort((a, b) => a.nama_lengkap.localeCompare(b.nama_lengkap));
        const siswaMap = {};
        siswaList.forEach((s) => {
          siswaMap[s.nisn] = { nama_lengkap: s.nama_lengkap, kelas: s.kelas };
        });

        const mapRelasi = (list) =>
          list
            .slice()
            .reverse()
            .map((item) => ({
              ...item,
              nama_lengkap: (siswaMap[item.nisn] && siswaMap[item.nisn].nama_lengkap) || '-',
              kelas: (siswaMap[item.nisn] && siswaMap[item.nisn].kelas) || '-'
            }));

        return res.status(200).json({
          ok: true,
          mode_demo: true,
          guru: { username: guru.username, nama_lengkap: guru.nama_lengkap },
          siswa: siswaList,
          transaksi_tabungan: mapRelasi(globalStore.transaksi_tabungan),
          kas_kelas: globalStore.kas_kelas.slice().reverse(),
          pengajuan_tabungan: mapRelasi(globalStore.pengajuan_tabungan)
        });
      }

      const [siswaList, trxList, kasList, pengajuanList] = await Promise.all([
        sbFetch('siswa?order=nama_lengkap.asc'),
        sbFetch('transaksi_tabungan?order=tanggal.desc,id_transaksi.desc'),
        sbFetch('kas_kelas?order=tanggal.desc,id_kas.desc'),
        sbFetch('pengajuan_tabungan?order=tanggal_ajukan.desc')
      ]);

      const siswaMap = {};
      (siswaList || []).forEach((s) => {
        siswaMap[s.nisn] = { nama_lengkap: s.nama_lengkap, kelas: s.kelas };
      });

      return res.status(200).json({
        ok: true,
        guru: { username: guru.username, nama_lengkap: guru.nama_lengkap },
        siswa: siswaList || [],
        transaksi_tabungan: (trxList || []).map((t) => ({
          ...t,
          nama_lengkap: (siswaMap[t.nisn] && siswaMap[t.nisn].nama_lengkap) || '-',
          kelas: (siswaMap[t.nisn] && siswaMap[t.nisn].kelas) || '-'
        })),
        kas_kelas: kasList || [],
        pengajuan_tabungan: (pengajuanList || []).map((p) => ({
          ...p,
          nama_lengkap: (siswaMap[p.nisn] && siswaMap[p.nisn].nama_lengkap) || '-',
          kelas: (siswaMap[p.nisn] && siswaMap[p.nisn].kelas) || '-'
        }))
      });
    }

    if (action === 'prosesPengajuan') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const idPengajuan = String((payload && payload.id_pengajuan) || '').trim();
      const keputusan = String((payload && payload.keputusan) || '').trim();
      const catatanGuru = String((payload && payload.catatan_guru) || '').trim();

      if (!pakaiDatabaseOnline) {
        const ajuan = globalStore.pengajuan_tabungan.find((p) => p.id_pengajuan === idPengajuan);
        if (!ajuan) return res.status(200).json({ ok: false, message: 'Pengajuan tidak ditemukan.' });
        if (ajuan.status !== 'menunggu') return res.status(200).json({ ok: false, message: 'Pengajuan ini sudah diproses.' });

        if (keputusan === 'setujui') {
          const sw = globalStore.siswa.find((s) => s.nisn === ajuan.nisn);
          if (!sw) return res.status(200).json({ ok: false, message: 'Akun siswa tidak ditemukan.' });
          sw.saldo_tabungan = Number(sw.saldo_tabungan || 0) + Number(ajuan.nominal || 0);
          globalStore.transaksi_tabungan.push({
            id_transaksi: 'TRX-' + Date.now(),
            tanggal: today,
            nisn: sw.nisn,
            jenis: 'setor',
            nominal: Number(ajuan.nominal),
            keterangan: (ajuan.keterangan || 'Setor bukti transfer') + ' (Disetujui guru)'
          });
          ajuan.status = 'disetujui';
          ajuan.tanggal_proses = new Date().toISOString();
          ajuan.catatan_guru = catatanGuru || 'Dana masuk, disetujui';
          ajuan.link_bukti = '';
          return res.status(200).json({ ok: true, message: 'Pengajuan disetujui, saldo bertambah, dan riwayat transaksi tersimpan.' });
        }

        ajuan.status = 'ditolak';
        ajuan.tanggal_proses = new Date().toISOString();
        ajuan.catatan_guru = catatanGuru || 'Ditolak / dana belum masuk';
        ajuan.link_bukti = '';
        return res.status(200).json({ ok: true, message: 'Pengajuan transfer telah ditolak dan file bukti dibersihkan.' });
      }

      const rows = await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`);
      const ajuan = Array.isArray(rows) ? rows[0] : null;
      if (!ajuan) return res.status(200).json({ ok: false, message: 'Pengajuan tidak ditemukan.' });
      if (ajuan.status !== 'menunggu') return res.status(200).json({ ok: false, message: 'Pengajuan ini sudah diproses.' });

      if (keputusan === 'setujui') {
        const swRows = await sbFetch(`siswa?nisn=eq.${encodeURIComponent(ajuan.nisn)}`);
        const sw = Array.isArray(swRows) ? swRows[0] : null;
        if (!sw) return res.status(200).json({ ok: false, message: 'Akun siswa tidak ditemukan.' });

        const saldoBaru = Number(sw.saldo_tabungan || 0) + Number(ajuan.nominal || 0);
        await sbFetch(`siswa?nisn=eq.${encodeURIComponent(sw.nisn)}`, {
          method: 'PATCH',
          body: JSON.stringify({ saldo_tabungan: saldoBaru })
        });
        await sbFetch('transaksi_tabungan', {
          method: 'POST',
          body: JSON.stringify({
            id_transaksi: 'TRX-' + Date.now(),
            tanggal: today,
            nisn: sw.nisn,
            jenis: 'setor',
            nominal: Number(ajuan.nominal),
            keterangan: (ajuan.keterangan || 'Setor bukti transfer') + ' (Disetujui guru)'
          })
        });
        await hapusBuktiStorage(ajuan.link_bukti);
        await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'disetujui',
            tanggal_proses: new Date().toISOString(),
            catatan_guru: catatanGuru || 'Dana masuk, disetujui',
            link_bukti: ''
          })
        });
        return res.status(200).json({ ok: true, message: 'Pengajuan disetujui, file bukti dihapus, dan riwayat transaksi tersimpan.' });
      }

      await hapusBuktiStorage(ajuan.link_bukti);
      await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'ditolak',
          tanggal_proses: new Date().toISOString(),
          catatan_guru: catatanGuru || 'Ditolak / dana belum masuk',
          link_bukti: ''
        })
      });
      return res.status(200).json({ ok: true, message: 'Pengajuan ditolak dan file bukti di Storage telah dihapus.' });
    }

    if (action === 'tambahSiswa') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const nisn = String((payload && payload.nisn) || '').trim();
      const user = String((payload && payload.username) || '').trim().toLowerCase();
      const pass = String((payload && payload.password) || '');
      const nama = String((payload && payload.nama_lengkap) || '').trim();
      const kelas = String((payload && payload.kelas) || '').trim();

      if (!nisn || !user || pass.length < 4 || !nama || !kelas) {
        return res.status(200).json({ ok: false, message: 'Semua kolom wajib diisi (password min. 4 karakter).' });
      }

      const dataSiswa = { nisn, username: user, password_hash: pass, nama_lengkap: nama, kelas, saldo_tabungan: 0 };
      if (!pakaiDatabaseOnline) {
        if (globalStore.siswa.some((s) => s.nisn === nisn || s.username.toLowerCase() === user)) {
          return res.status(200).json({ ok: false, message: 'NISN atau username sudah terdaftar.' });
        }
        globalStore.siswa.push(dataSiswa);
        return res.status(200).json({ ok: true, message: 'Akun siswa berhasil ditambahkan.' });
      }

      await sbFetch('siswa', { method: 'POST', body: JSON.stringify(dataSiswa) });
      return res.status(200).json({ ok: true, message: 'Akun siswa berhasil ditambahkan.' });
    }

    if (action === 'importSiswaBatch') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const rowsInput = Array.isArray(payload && payload.rows) ? payload.rows : [];
      if (!rowsInput.length) return res.status(200).json({ ok: false, message: 'Tidak ada baris siswa untuk diimpor.' });

      let berhasil = 0;
      let gagal = 0;

      for (let i = 0; i < rowsInput.length; i++) {
        const r = rowsInput[i];
        const nisn = String(r.nisn || '').trim();
        const user = String(r.username || '').trim().toLowerCase();
        const pass = String(r.password || '').trim();
        const nama = String(r.nama_lengkap || '').trim();
        const kelas = String(r.kelas || '').trim();
        const saldoAwal = Math.max(0, Number(r.saldo_awal || 0));

        if (!nisn || !user || pass.length < 4 || !nama || !kelas) {
          gagal++;
          continue;
        }

        if (!pakaiDatabaseOnline) {
          if (globalStore.siswa.some((s) => s.nisn === nisn || s.username.toLowerCase() === user)) {
            gagal++;
            continue;
          }
          globalStore.siswa.push({ nisn, username: user, password_hash: pass, nama_lengkap: nama, kelas, saldo_tabungan: saldoAwal });
          if (saldoAwal > 0) {
            globalStore.transaksi_tabungan.push({
              id_transaksi: `TRX-${Date.now()}-${i}`,
              tanggal: today,
              nisn,
              jenis: 'setor',
              nominal: saldoAwal,
              keterangan: 'Saldo awal impor siswa'
            });
          }
          berhasil++;
          continue;
        }

        try {
          await sbFetch('siswa', {
            method: 'POST',
            body: JSON.stringify({ nisn, username: user, password_hash: pass, nama_lengkap: nama, kelas, saldo_tabungan: saldoAwal })
          });
          if (saldoAwal > 0) {
            await sbFetch('transaksi_tabungan', {
              method: 'POST',
              body: JSON.stringify({
                id_transaksi: `TRX-${Date.now()}-${i}`,
                tanggal: today,
                nisn,
                jenis: 'setor',
                nominal: saldoAwal,
                keterangan: 'Saldo awal impor siswa'
              })
            });
          }
          berhasil++;
        } catch (_) {
          gagal++;
        }
      }

      return res.status(200).json({
        ok: berhasil > 0,
        message: `Impor selesai: ${berhasil} siswa ditambahkan, ${gagal} dilewati/gagal.`
      });
    }

    if (action === 'resetPasswordSiswa') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const nisn = String((payload && payload.nisn) || '').trim();
      const passBaru = String((payload && payload.password_baru) || '');
      if (!nisn || passBaru.length < 4) return res.status(200).json({ ok: false, message: 'Password baru minimal 4 karakter.' });

      if (!pakaiDatabaseOnline) {
        const sw = globalStore.siswa.find((s) => s.nisn === nisn);
        if (!sw) return res.status(200).json({ ok: false, message: 'Data siswa tidak ditemukan.' });
        sw.password_hash = passBaru;
        return res.status(200).json({ ok: true, message: 'Password siswa berhasil direset.' });
      }

      await sbFetch(`siswa?nisn=eq.${encodeURIComponent(nisn)}`, {
        method: 'PATCH',
        body: JSON.stringify({ password_hash: passBaru })
      });
      return res.status(200).json({ ok: true, message: 'Password siswa berhasil direset.' });
    }

    if (action === 'transaksiTabungan') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const nisn = String((payload && payload.nisn) || '').trim();
      const jenis = String((payload && payload.jenis) || '').trim();
      const nominal = Number((payload && payload.nominal) || 0);
      const tanggal = String((payload && payload.tanggal) || today);
      const keterangan = String((payload && payload.keterangan) || '').trim();

      if (!pakaiDatabaseOnline) {
        const sw = globalStore.siswa.find((s) => s.nisn === nisn);
        if (!sw) return res.status(200).json({ ok: false, message: 'Siswa tidak ditemukan.' });
        const saldoBaru = jenis === 'setor' ? Number(sw.saldo_tabungan || 0) + nominal : Number(sw.saldo_tabungan || 0) - nominal;
        if (saldoBaru < 0) return res.status(200).json({ ok: false, message: 'Saldo tabungan siswa tidak mencukupi.' });
        sw.saldo_tabungan = saldoBaru;
        globalStore.transaksi_tabungan.push({ id_transaksi: 'TRX-' + Date.now(), tanggal, nisn, jenis, nominal, keterangan });
        return res.status(200).json({ ok: true, message: 'Transaksi tabungan berhasil disimpan.' });
      }

      const swRows = await sbFetch(`siswa?nisn=eq.${encodeURIComponent(nisn)}`);
      const sw = Array.isArray(swRows) ? swRows[0] : null;
      if (!sw) return res.status(200).json({ ok: false, message: 'Siswa tidak ditemukan.' });

      const saldoBaru = jenis === 'setor' ? Number(sw.saldo_tabungan || 0) + nominal : Number(sw.saldo_tabungan || 0) - nominal;
      if (saldoBaru < 0) return res.status(200).json({ ok: false, message: 'Saldo tabungan siswa tidak mencukupi.' });

      await sbFetch(`siswa?nisn=eq.${encodeURIComponent(nisn)}`, {
        method: 'PATCH',
        body: JSON.stringify({ saldo_tabungan: saldoBaru })
      });
      await sbFetch('transaksi_tabungan', {
        method: 'POST',
        body: JSON.stringify({ id_transaksi: 'TRX-' + Date.now(), tanggal, nisn, jenis, nominal, keterangan })
      });
      return res.status(200).json({ ok: true, message: 'Transaksi tabungan berhasil disimpan.' });
    }

    if (action === 'kasKelas') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const jenis = String((payload && payload.jenis) || '').trim();
      const nominal = Number((payload && payload.nominal) || 0);
      const tanggal = String((payload && payload.tanggal) || today);
      const keterangan = String((payload && payload.keterangan) || '').trim();

      const itemKas = { id_kas: 'KAS-' + Date.now(), tanggal, jenis, nominal, keterangan };
      if (!pakaiDatabaseOnline) {
        globalStore.kas_kelas.push(itemKas);
        return res.status(200).json({ ok: true, message: 'Mutasi kas umum kelas berhasil dicatat.' });
      }

      await sbFetch('kas_kelas', { method: 'POST', body: JSON.stringify(itemKas) });
      return res.status(200).json({ ok: true, message: 'Mutasi kas umum kelas berhasil dicatat.' });
    }

    if (action === 'resetSemuaData') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      if (!pakaiDatabaseOnline) {
        globalStore.siswa = [];
        globalStore.transaksi_tabungan = [];
        globalStore.kas_kelas = [];
        globalStore.pengajuan_tabungan = [];
        return res.status(200).json({
          ok: true,
          message: 'Seluruh data siswa, tabungan, kas kelas, dan pengajuan transfer berhasil direset.'
        });
      }

      await sbFetch('pengajuan_tabungan?id_pengajuan=neq._', { method: 'DELETE' });
      await sbFetch('transaksi_tabungan?id_transaksi=neq._', { method: 'DELETE' });
      await sbFetch('kas_kelas?id_kas=neq._', { method: 'DELETE' });
      await sbFetch('siswa?nisn=neq._', { method: 'DELETE' });

      return res.status(200).json({
        ok: true,
        message: 'Seluruh data siswa, tabungan, kas kelas, dan pengajuan transfer berhasil direset.'
      });
    }

    return res.status(400).json({ ok: false, message: 'Aksi API tidak dikenali.' });
  } catch (err) {
    return res.status(500).json({ ok: false, message: 'Kesalahan server: ' + err.message });
  }
}
