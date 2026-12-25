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
9. **Annotations MCP wajib lengkap dan jujur** (readOnly/destructive/
   idempotent/openWorld boolean eksplisit per tool, sesuai perilaku
   handler). Scan/summary read-only; clean destructive hanya ke folder
   out + cache; semua openWorld false (tanpa network/kredensial).
   Argumen MCP divalidasi ketat; `allowRaw` hanya boolean eksplisit.
10. Guard "original tidak diubah" hidup di library (`assertOutSafe`),
    bukan hanya CLI: out sama/di dalam target, symlink balik ke target,
    atau menimpa file original harus ditolak untuk semua pemanggil
    (CLI, MCP, library). Inflate ZIP dibatasi ukuran deklarasi central
    directory (anti zip-bomb, fail-closed).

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
- [ ] CHANGELOG.md + SECURITY.md sinkron; badge M8ven unik di README
      tidak diganti badge generik/dobel.
- [ ] Tidak ada `node_modules`, fixture besar, atau file cache di zip.
- [ ] CHANGELOG-EDIT di bawah terisi.

## CHANGELOG-EDIT

<!-- Editor berikutnya WAJIB mengisi entri baru di atas entri lama:
     tanggal, ringkasan perubahan, file yang diubah, hasil tes. -->

### 2026-12-25 — v1.2.3 (lokal, BELUM push/publish, menunggu Hilmi)
- Audit anti-bypass: agent hanya boleh membaca salinan bersih.
  (1) reaPath direktori kini `out/clean/` saja (sebelumnya folder out
  utuh berisi quarantine/ — REA bisa membaca decoy karantina).
  (2) Format tanpa cleaner skor >=30 di-gate seperti DEX, tidak lagi
  disalin mentah. (3) Shim: daftar 17 perintah era REA 6.9 diganti
  gate-semua-perintah berargumen file (REA 7.2 ratusan perintah),
  semua argumen artefak diganti, nilai flag output tidak disentuh.
  (4) summary.md tanpa path quarantine absolut; MCP scan basename +
  instruksi langkah berikutnya. (5) `lensa rea` mengganti path asli
  manual di args. (6) Skill: peringatan REA MCP tidak ter-gate shim.
- Tes 27/27 hijau. Cache schema naik ke 3.

### 2026-12-24 — v1.2.1 (basis edit terbaru)
- Counter BLA 3.13.0: flood entri pindah ke
  `static/media/<hex>/batch-N/catalog-..._<i>.json` (48.000 entri),
  signature lama v1.2.0 lolos -> bersih tetap 23,5 MB. Perbaikan:
  signature path persis baru di `src/signatures.mjs` + detektor generik
  flood entri bernomor berurutan di `src/formats/asar.mjs` (grup
  template >=1.000, hanya bila bukti BLA ada dan prefix tak dirujuk
  kode asli; aset bernomor sah dipertahankan, ada tes regresi).
  JANGAN longgarkan pagar itu: tanpa bukti BLA, flood tidak dibuang.
- Benchmark ulang BLA asli 3.13.0 bankrupt: 23.697.145 B/~7,90 jt token
  est -> bersih 355.242 B, summary ~481, REA exit 0, 6/10 literal
  10/10 probe, runtime identik. Hasil: benchmark/real-bla-results-3.13.0.json,
  watermark benchmark/bla-watch-state.json.
- Klaim publik persen hemat token WAJIB konservatif ">90%" (perintah
  Hilmi 2026-12-24); angka mentah persis, jangan tulis 98/99%.
- Tes: 25/25 hijau. BELUM push/publish (menunggu persetujuan Hilmi).
- Zip basis ini menggantikan LensaREA-v1.2.0.zip.

### 2026-12-24 — v1.2.0
- Rilis trust/hardening untuk M8ven Trust Index (sebelumnya Grade C
  Emerging, satu-satunya temuan kualitas: tool MCP tanpa annotations).
  Perilaku inti scan/clean/verify TIDAK berubah.
- MCP: annotations lengkap+jujur 3 tool (scan/summary readOnly=true,
  destructive=false, idempotent=true, openWorld=false; clean
  readOnly=false, destructive=true karena menimpa folder out+cache,
  idempotent=true, openWorld=false) + title + validasi argumen ketat
  (path string non-kosong, budget finite >0, allowRaw boolean saja,
  argumen asing ditolak).
- Audit keamanan, temuan nyata diperbaiki: (1) guard out-menimpa-original
  dipindah ke library `assertOutSafe` (sebelumnya hanya CLI `clean` yang
  cek, jalur MCP/library bisa menunjuk out ke folder original; termasuk
  symlink balik ke target); (2) inflate ZIP dibatasi ukuran deklarasi
  central directory (anti zip-bomb/header bohong, fail-closed) + data
  entri terpotong ditolak. Network/kredensial: memang tidak ada di
  src/bin; env vars (LENSA_REA_BIN/LENSA_SHIM_DIR/LENSA_ALLOW_RAW/
  LENSA_SHIM_ACTIVE) kini terdokumentasi di README + SECURITY.md.
- Baru: SECURITY.md, CHANGELOG.md, CI `.github/workflows/test.yml`
  (Node 22, push/PR), dependabot github-actions, badge M8ven unik
  Verified Publisher + badge CI di README. Versi 1.2.0 di package.json
  + src/index.mjs VERSION (bin/README memakai VERSION/badge npm).
- Tes: 24/24 hijau (naik dari 20; +annotations, validasi MCP +
  fail-closed via MCP, guard original incl. symlink, cap inflate ZIP).
- BELUM dilakukan (butuh Hilmi): push ke GitHub, publish npm 1.2.0,
  Live Monitored GitHub App M8ven. Grade A butuh reputasi/adopsi,
  bukan kode saja — jangan klaim sebaliknya.
- Zip basis ini menggantikan LensaREA-v1.1.0.zip.

### 2026-12-20 — v1.1.0 
- MBA constant folding: ekspresi `Math.imul` murni-konstan dilipat jadi
  literal via parser statis (TANPA eval); ekspresi bervariabel tidak
  disentuh. Pelepasan ikatan decoy: guard `fn.length >= 0` dan
  `typeof fn === "function"` untuk fungsi terdeklarasi dilipat jadi
  konstanta. Decoy yang benar-benar dipanggil kode asli (side effect
  state) tetap TIDAK dibuang — itu batas jujurnya, jangan dipaksa.
- Artefak BLA asli (bla-agents 3.10.16): bersih 365.630 → 354.601 byte,
  runtime identik `WarungPOS total=Rp74.438 poin=148`.
- Tes: 20/20 hijau. npm `lensa-rea@1.1.0` terpublish + Release v1.1.0.
- Zip basis ini menggantikan LensaREA-v1.0.1.zip (sudah basi: belum ada
  MBA folding, README launch/demo/benchmark-image, CONTRIBUTING).

### 2026-12-20 — v1.0.0 (rilis awal)
- Build awal: scan/clean/verify JS, source map, ASAR, WASM, ZIP/APK,
  SQLite, trailer PNG/JPEG/PDF, DEX scan-saja; gate fail-closed; shim REA;
  MCP stdio; `lensa setup`; budget/focus view; cache hash; skill agent.
- Tes: 19/19 hijau (`node:test`). Benchmark simulasi BLA vs REA 7.2.0
  asli: mentah gagal cap header 16 MiB, bersih sukses (detail README).
