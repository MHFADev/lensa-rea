# INSTRUKSI-EDIT — LensaREA

Untuk AI editor (Gemini/dll) yang mengedit zip project ini. Baca sebelum
mengubah apa pun, isi CHANGELOG-EDIT di bawah setelah selesai.

## Stack (tidak boleh diubah)

- Node.js ≥ 22, ESM (`"type": "module"`), **zero external dependency**
  (hanya `node:*` bawaan, termasuk `node:sqlite`).
- Tes: `node:test` bawaan, `npm test`. Semua tes harus hijau.
- CLI `bin/lensa.mjs`, library `src/`, format di `src/formats/`,
  skill di `skills/lensa-rea/SKILL.md`. Bin ganda: `lensa` + `lensa-rea`.
- Jangan tambah dependency, jangan ganti bahasa/framework, jangan
  pindahkan struktur folder tanpa alasan tertulis di CHANGELOG-EDIT.

## Aturan produk (tidak boleh dilanggar)

1. **Pre-token gate, fail-closed.** REA/agent tidak boleh membaca artefak
   mentah sebelum scan+clean+verify lolos. Clean/verify gagal = berhenti
   (exit 3, `reaPath: null`). Fallback mentah hanya `--allow-raw` eksplisit.
2. **Original tidak pernah diubah.** Semua hasil ke folder out; folder out
   tidak boleh di dalam target.
3. **Jujur soal dukungan format.** Jangan klaim clean untuk format yang
   hanya di-scan (DEX di v1). Batas per format ditulis di README + laporan.
4. **Verifikasi ekuivalensi wajib** sebelum klaim bersih (node --check,
   entri+hash, WebAssembly.validate, digest SQLite, cap ASAR 16 MiB).
5. **Karantina, bukan hapus diam-diam**, untuk kode decoy/tak terjangkau.
   Kode yang dirujuk kode asli tidak dibuang — laporkan sebagai unknown.
6. **Framing produk**: analisis artefak milik sendiri/berizin (audit,
   verifikasi build, interoperabilitas). Jangan pasarkan sebagai alat
   membajak. Jangan menyalin kode ReClarity/BLADE/LASIK/anti-bla/BLA;
   signature dari dokumentasi publik saja.
7. Estimasi token selalu dilabeli heuristik. Jangan klaim angka marketing.
8. Shim tidak mengubah shell profile user; setup hanya menulis saat
   dijalankan eksplisit dan melaporkan perubahan; tidak menimpa skill
   user yang isinya berbeda.

## Kesalahan yang harus dihindari

- Mengembalikan fallback diam-diam ke artefak mentah saat clean gagal.
- Membuang fungsi/entri yang masih dirujuk (rusak ekuivalensi) — cek
  reachability/rujukan dulu, dan buktikan dengan tes output sama.
- Menulis temuan/aksi per-entri flood tanpa agregasi (laporan membengkak,
  membakar token yang justru mau dihemat).
- Mengubah format laporan/summary tanpa memperbarui skill + README.
- Cache: naikkan `schema=` di `cacheKeyFor` bila bentuk report berubah.
- Lupa `node --no-warnings` untuk `node:sqlite` (experimental warning).
- ASAR: offset file relatif terhadap `8 + headerPickleSize`; entri JS yang
  dibersihkan harus membuang `integrity` lama.
- ZIP: rebuild membatalkan signature APK — selalu catat di laporan.

## Checklist sebelum menyerahkan zip kembali

- [ ] `npm test` hijau semua (sebutkan jumlahnya di CHANGELOG-EDIT).
- [ ] `node examples/benchmark.mjs <dir>` jalan; angka di README masih benar
      atau diperbarui dengan angka baru (sebutkan versi REA-nya).
- [ ] `npm pack` + `npx --yes --package <tarball> lensa --version` jalan.
- [ ] README + SKILL.md sinkron dengan perilaku CLI.
- [ ] Tidak ada `node_modules`, fixture besar, atau file cache di zip.
- [ ] CHANGELOG-EDIT di bawah terisi.

## CHANGELOG-EDIT

<!-- Editor berikutnya WAJIB mengisi entri baru di atas entri lama:
     tanggal, ringkasan perubahan, file yang diubah, hasil tes. -->

### 2026-12-20 — v1.0.0 (rilis awal)
- Build awal: scan/clean/verify JS, source map, ASAR, WASM, ZIP/APK,
  SQLite, trailer PNG/JPEG/PDF, DEX scan-saja; gate fail-closed; shim REA;
  MCP stdio; `lensa setup`; budget/focus view; cache hash; skill agent.
- Tes: 19/19 hijau (`node:test`). Benchmark simulasi BLA vs REA 7.2.0
  asli: mentah gagal cap header 16 MiB, bersih sukses (detail README).
