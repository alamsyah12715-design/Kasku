export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, message: 'Method tidak diizinkan.' });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceKey) {
    return res.status(500).json({
      ok: false,
      message: 'Konfigurasi database online (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY) belum diisi.'
    });
  }

  const headers = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation'
  };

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
      const msg = (data && data.message) || `Database error (${response.status})`;
      throw new Error(msg);
    }
    return data;
  };

  const verifikasiGuru = async (username, password) => {
    const u = String(username || '').trim().toLowerCase();
    const p = String(password || '');
    if (!u || !p) return null;
    const rows = await sbFetch(`guru?username=eq.${encodeURIComponent(u)}&aktif=eq.1&select=*`);
    const guru = Array.isArray(rows) ? rows[0] : null;
    if (!guru || String(guru.password_hash) !== p) return null;
    return guru;
  };

  const verifikasiSiswa = async (username, password) => {
    const u = String(username || '').trim().toLowerCase();
    const p = String(password || '');
    if (!u || !p) return null;
    const rows = await sbFetch(`siswa?username=eq.${encodeURIComponent(u)}&select=*`);
    const siswa = Array.isArray(rows) ? rows[0] : null;
    if (!siswa || String(siswa.password_hash) !== p) return null;
    return siswa;
  };

  try {
    const { action, username, password, payload } = req.body || {};

    /* ==================== PORTAL SISWA ==================== */
    if (action === 'loginSiswa') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) {
        return res.status(200).json({ ok: false, message: 'Username atau password siswa salah.' });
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
      const linkBukti = String((payload && payload.link_bukti) || '').trim();

      if (nominal <= 0) {
        return res.status(200).json({ ok: false, message: 'Nominal setoran harus lebih dari Rp 0.' });
      }
      if (!linkBukti) {
        return res.status(200).json({ ok: false, message: 'Bukti transfer wajib dilampirkan.' });
      }

      await sbFetch('pengajuan_tabungan', {
        method: 'POST',
        body: JSON.stringify({
          id_pengajuan: 'AJU-' + Date.now(),
          nisn: sw.nisn,
          nominal,
          keterangan: keterangan || 'Setor via transfer',
          link_bukti: linkBukti,
          status: 'menunggu'
        })
      });

      return res.status(200).json({
        ok: true,
        message: 'Pengajuan setor berhasil dikirim. Menunggu persetujuan guru.'
      });
    }

    if (action === 'hapusAjuanTertolak') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) return res.status(200).json({ ok: false, message: 'Autentikasi siswa gagal.' });

      const idPengajuan = String((payload && payload.id_pengajuan) || '').trim();
      const deleted = await sbFetch(
        `pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}&nisn=eq.${encodeURIComponent(sw.nisn)}&status=eq.ditolak`,
        { method: 'DELETE' }
      );

      if (!Array.isArray(deleted) || deleted.length === 0) {
        return res.status(200).json({
          ok: false,
          message: 'Hanya ajuan berstatus DITOLAK milik Anda yang dapat dihapus.'
        });
      }

      return res.status(200).json({ ok: true, message: 'Daftar ajuan tertolak berhasil dihapus.' });
    }

    if (action === 'ubahPasswordSiswa') {
      const sw = await verifikasiSiswa(username, password);
      if (!sw) return res.status(200).json({ ok: false, message: 'Password lama tidak sesuai.' });

      const passwordBaru = String((payload && payload.password_baru) || '').trim();
      if (passwordBaru.length < 4) {
        return res.status(200).json({ ok: false, message: 'Password baru minimal 4 karakter.' });
      }
      if (passwordBaru === String(password)) {
        return res.status(200).json({ ok: false, message: 'Password baru tidak boleh sama dengan password lama.' });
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

      const trxMapped = (trxList || []).map((t) => ({
        ...t,
        nama_lengkap: (siswaMap[t.nisn] && siswaMap[t.nisn].nama_lengkap) || '-',
        kelas: (siswaMap[t.nisn] && siswaMap[t.nisn].kelas) || '-'
      }));

      const ajuanMapped = (pengajuanList || []).map((p) => ({
        ...p,
        nama_lengkap: (siswaMap[p.nisn] && siswaMap[p.nisn].nama_lengkap) || '-',
        kelas: (siswaMap[p.nisn] && siswaMap[p.nisn].kelas) || '-'
      }));

      return res.status(200).json({
        ok: true,
        guru: { username: guru.username, nama_lengkap: guru.nama_lengkap },
        siswa: siswaList || [],
        transaksi_tabungan: trxMapped,
        kas_kelas: kasList || [],
        pengajuan_tabungan: ajuanMapped
      });
    }

    if (action === 'prosesPengajuan') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const idPengajuan = String((payload && payload.id_pengajuan) || '').trim();
      const keputusan = String((payload && payload.keputusan) || '').trim();
      const catatanGuru = String((payload && payload.catatan_guru) || '').trim();

      const rows = await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`);
      const ajuan = Array.isArray(rows) ? rows[0] : null;
      if (!ajuan) return res.status(200).json({ ok: false, message: 'Pengajuan tidak ditemukan.' });
      if (ajuan.status !== 'menunggu') {
        return res.status(200).json({ ok: false, message: 'Pengajuan ini sudah diproses.' });
      }

      if (keputusan === 'setujui') {
        const swRows = await sbFetch(`siswa?nisn=eq.${encodeURIComponent(ajuan.nisn)}`);
        const sw = Array.isArray(swRows) ? swRows[0] : null;
        if (!sw) return res.status(200).json({ ok: false, message: 'Akun siswa tidak ditemukan.' });

        const saldoBaru = Number(sw.saldo_tabungan || 0) + Number(ajuan.nominal || 0);
        const today = new Date().toISOString().slice(0, 10);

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

        await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`, {
          method: 'PATCH',
          body: JSON.stringify({
            status: 'disetujui',
            tanggal_proses: new Date().toISOString(),
            catatan_guru: catatanGuru || 'Dana masuk, disetujui'
          })
        });

        return res.status(200).json({ ok: true, message: 'Pengajuan disetujui dan saldo siswa bertambah.' });
      }

      await sbFetch(`pengajuan_tabungan?id_pengajuan=eq.${encodeURIComponent(idPengajuan)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          status: 'ditolak',
          tanggal_proses: new Date().toISOString(),
          catatan_guru: catatanGuru || 'Ditolak / dana belum masuk'
        })
      });

      return res.status(200).json({ ok: true, message: 'Pengajuan transfer telah ditolak.' });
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

      await sbFetch('siswa', {
        method: 'POST',
        body: JSON.stringify({
          nisn,
          username: user,
          password_hash: pass,
          nama_lengkap: nama,
          kelas,
          saldo_tabungan: 0
        })
      });

      return res.status(200).json({ ok: true, message: 'Akun siswa berhasil ditambahkan.' });
    }

    if (action === 'importSiswaBatch') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const rowsInput = Array.isArray(payload && payload.rows) ? payload.rows : [];
      if (!rowsInput.length) {
        return res.status(200).json({ ok: false, message: 'Tidak ada baris siswa untuk diimpor.' });
      }

      const today = new Date().toISOString().slice(0, 10);
      let berhasil = 0;
      let gagal = 0;

      for (let i = 0; i < rowsInput.length; i++) {
        const r = rowsInput[i];
        try {
          const saldoAwal = Math.max(0, Number(r.saldo_awal || 0));
          await sbFetch('siswa', {
            method: 'POST',
            body: JSON.stringify({
              nisn: String(r.nisn).trim(),
              username: String(r.username).trim().toLowerCase(),
              password_hash: String(r.password).trim(),
              nama_lengkap: String(r.nama_lengkap).trim(),
              kelas: String(r.kelas).trim(),
              saldo_tabungan: saldoAwal
            })
          });
          if (saldoAwal > 0) {
            await sbFetch('transaksi_tabungan', {
              method: 'POST',
              body: JSON.stringify({
                id_transaksi: `TRX-${Date.now()}-${i}`,
                tanggal: today,
                nisn: String(r.nisn).trim(),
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
      if (!nisn || passBaru.length < 4) {
        return res.status(200).json({ ok: false, message: 'Password baru minimal 4 karakter.' });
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
      const tanggal = String((payload && payload.tanggal) || new Date().toISOString().slice(0, 10));
      const keterangan = String((payload && payload.keterangan) || '').trim();

      const swRows = await sbFetch(`siswa?nisn=eq.${encodeURIComponent(nisn)}`);
      const sw = Array.isArray(swRows) ? swRows[0] : null;
      if (!sw) return res.status(200).json({ ok: false, message: 'Siswa tidak ditemukan.' });

      const saldoLama = Number(sw.saldo_tabungan || 0);
      const saldoBaru = jenis === 'setor' ? saldoLama + nominal : saldoLama - nominal;
      if (saldoBaru < 0) {
        return res.status(200).json({ ok: false, message: 'Saldo tabungan siswa tidak mencukupi.' });
      }

      await sbFetch(`siswa?nisn=eq.${encodeURIComponent(nisn)}`, {
        method: 'PATCH',
        body: JSON.stringify({ saldo_tabungan: saldoBaru })
      });

      await sbFetch('transaksi_tabungan', {
        method: 'POST',
        body: JSON.stringify({
          id_transaksi: 'TRX-' + Date.now(),
          tanggal,
          nisn,
          jenis,
          nominal,
          keterangan
        })
      });

      return res.status(200).json({ ok: true, message: 'Transaksi tabungan berhasil disimpan.' });
    }

    if (action === 'kasKelas') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

      const jenis = String((payload && payload.jenis) || '').trim();
      const nominal = Number((payload && payload.nominal) || 0);
      const tanggal = String((payload && payload.tanggal) || new Date().toISOString().slice(0, 10));
      const keterangan = String((payload && payload.keterangan) || '').trim();

      await sbFetch('kas_kelas', {
        method: 'POST',
        body: JSON.stringify({
          id_kas: 'KAS-' + Date.now(),
          tanggal,
          jenis,
          nominal,
          keterangan
        })
      });

      return res.status(200).json({ ok: true, message: 'Mutasi kas umum kelas berhasil dicatat.' });
    }

    if (action === 'resetSemuaData') {
      const guru = await verifikasiGuru(username, password);
      if (!guru) return res.status(200).json({ ok: false, message: 'Akses guru tidak sah.' });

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
