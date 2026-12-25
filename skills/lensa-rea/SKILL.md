---
name: lensa-rea
description: Pre-token gate pendukung REA (Reverse Engineer Anything) melawan hardening anti-agent BLA (Blind LLM Agents). Wajib dipakai SEBELUM membaca/menganalisis artefak (JS bundle, Electron ASAR, WASM, ZIP/APK, SQLite, source map) yang mungkin di-hardening, agar token tidak terbakar decoy/flood dan analisis tidak terkecoh shadow logic. Untuk artefak milik sendiri / yang berizin dianalisis.
---

# LensaREA — Pre-Token Gate untuk REA

REA membongkar artefak; BLA (Blind LLM Agents) meng-hardening artefak agar
agent reverse-engineering membakar token pada decoy, flood, honey source
map, dan shadow logic. LensaREA berdiri di depan REA: **scan → clean →
verify dulu, baru REA/agent membaca salinan bersih.**

## Aturan keras (hemat token, anti-kecoh)

1. **DILARANG membaca artefak mentah** (file asli, entri decoy, folder
   `quarantine/`) sebelum gate lolos. Membaca mentah = token terbakar
   persis seperti yang diinginkan BLA.
2. **Baca `summary.md` hasil clean DULU** (≤ ~2.000 token): verdict,
   temuan BLA, yang dibuang, verifikasi, unknown. Itu konteks awalmu.
3. **Gate fail-closed**: kalau clean/verify gagal, BERHENTI dan laporkan.
   Jangan jatuh ke artefak mentah diam-diam. `--allow-raw` hanya bila user
   eksplisit memintanya, dan sebutkan risikonya (token tidak terlindungi).
4. REA selalu diarahkan ke **salinan bersih** (path dari summary/report),
   bukan original. Original tidak pernah diubah LensaREA.
5. Kode di `quarantine/` adalah decoy/tak terjangkau — jangan jadikan
   dasar kesimpulan tentang logika asli. Bila perlu audit, sebutkan bahwa
   itu karantina, bukan logika produk.
6. Laporkan bukti: skor, ukuran/token mentah vs bersih, verifikasi
   ekuivalensi, dan unknown/batas format. Jangan klaim "kebal BLA".

## Workflow

```bash
# 1. Scan dulu (murah, tanpa membaca isi ke konteks)
lensa scan <artifact>

# 2. Clean + verify, hasilkan summary.md
lensa clean <artifact> --out .lensa-out
#    baca .lensa-out/summary.md

# 3a. REA lewat gate (disarankan)
lensa rea <artifact> -- analyze-javascript-application {file} --detail summary --evidence_output evidence.json

# 3b. Atau pasang shim sekali, lalu pakai rea seperti biasa
lensa shim install   # taruh folder shim di depan PATH sesuai petunjuknya
rea analyze-javascript-application <artifact>

# Budget token ketat: focus view ringkas saja yang masuk konteks
lensa clean <artifact> --out .lensa-out --budget 4000
```

Lewat MCP (bila terdaftar): tools `lensa_scan`, `lensa_clean`,
`lensa_summary` — semuanya mengembalikan teks ringkas, bukan dump mentah.

**Peringatan bypass:** shim hanya mencegat CLI `rea` di PATH. MCP server
REA sendiri TIDAK ter-gate shim — jangan pernah memanggil tool REA MCP
langsung pada path artefak asli. Urutan wajib: `lensa_clean` dulu, lalu
tool REA MCP hanya boleh menerima path salinan bersih dari summary.
Hal yang sama berlaku untuk membaca file dengan tool baca file biasa:
yang boleh dibaca hanya `summary.md`, salinan bersih, dan focus view.

## Format & batas jujur

- **Clean penuh**: JS/TS bundle (decoy/flood/tak-terjangkau dikarantina,
  honey sourceMappingURL dilepas), source map honey (dibuang), ASAR
  (entri shard/decoy dibuang, JS di dalam dibersihkan, header dibangun
  ulang di bawah cap REA 16 MiB), WASM (custom section decoy dibuang),
  ZIP/APK (entri decoy dibuang; signature APK batal — untuk analisis),
  SQLite (tabel honey BLA di-drop + VACUUM), trailer PNG/JPEG/PDF.
- **Scan saja**: DEX (clean tidak diklaim; gate menutup bila terindikasi
  hardening, kecuali `--allow-raw`).
- Kode decoy yang **dirujuk** kode asli tidak dibuang otomatis — dilaporkan
  sebagai unknown untuk review manual.
- Estimasi token adalah heuristik (bytes/4 teks, bytes/3 biner), untuk
  perbandingan dan budget, bukan tagihan pasti.

## Instalasi

```bash
npx lensa-rea setup        # daftarkan skill + tampilkan config MCP
npm install -g lensa-rea   # atau global, bin: lensa / lensa-rea
```
