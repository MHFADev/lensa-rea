# LensaREA

**Pre-token gate pendukung [REA](https://github.com/morluto/rea) melawan
hardening anti-agent [BLA](https://github.com/qybaihe/bla) (Blind LLM Agents).**

REA (*Reverse Engineer Anything*) membantu agent AI membongkar artefak
software. BLA adalah lawannya: ia meng-hardening build rilis dengan
*Poison* (honey source map, canary, shadow logic), *Exhaust* (flood yang
melewati budget analyzer REA, mis. header ASAR > 16 MiB), dan
*Hallucinate* (agent diarahkan mengikuti logika palsu) — supaya analisis
AI membakar token dan kesimpulannya meleset.

LensaREA berdiri **di depan** REA. Prinsipnya satu: **pencegahan sebelum
token kemakan.** REA/agent tidak pernah membaca artefak mentah sebelum
`scan → clean → verify` lolos. Kalau clean/verify gagal, gate **tertutup**
(fail-closed) dan proses berhenti — bukan jatuh ke artefak mentah yang
membakar token. Fallback mentah hanya lewat flag eksplisit `--allow-raw`.

> Untuk artefak **milik sendiri / yang berizin kamu analisis**: audit
> keamanan, verifikasi build sendiri, interoperabilitas, riset pertahanan.
> Bukan alat membajak software orang lain. Original tidak pernah diubah;
> yang dihasilkan adalah salinan bersih + laporan bukti.

REA sendiri (termasuk 7.2.0) membantu efisiensi token secara umum
(ringkasan, paging, limit refusal), tetapi belum mendeteksi/membersihkan
decoy BLA sebelum agent membaca — di situlah LensaREA bekerja.

## Instalasi

```bash
npx lensa-rea setup        # daftarkan skill ke agent + snippet config MCP
npm install -g lensa-rea   # global; bin: lensa dan lensa-rea
lensa --version
```

Butuh Node.js ≥ 22. Zero external dependency.

## Pemakaian

```bash
# 1. Scan: skor indikasi BLA 0-100 + temuan berbukti + estimasi token
lensa scan app.asar

# 2. Clean + verify: salinan bersih + summary.md (baca dulu) + report
lensa clean app.asar --out .lensa-out

# 3. REA lewat gate: REA asli membaca salinan bersih, bukan mentah
lensa rea app.asar -- analyze-javascript-application {file} --detail summary --evidence_output evidence.json

# Budget token ketat: yang masuk konteks hanya focus view ringkas
lensa clean app.asar --out .lensa-out --budget 4000

# Shim: cegat perintah analisis REA secara transparan
lensa shim install         # lalu taruh folder shim di depan PATH
rea analyze-javascript-application app.asar   # otomatis dibersihkan dulu

# MCP server untuk agent (tools: lensa_scan, lensa_clean, lensa_summary)
lensa mcp
```

Hasil clean di folder out:

- salinan bersih artefak (siap dibaca REA),
- `summary.md` — ringkas ≤ ~2.000 token, **dibaca agent dulu**; berisi
  verdict, temuan, yang dibuang, verifikasi, unknown, estimasi hemat token,
- `report.json` + `report.md` — bukti lengkap: sha256 dan ukuran
  sebelum/sesudah, temuan ber-offset, aksi, verifikasi, batas per format,
- `quarantine/` — kode decoy/tak terjangkau yang dipindah keluar dari
  jalur agent (untuk audit manusia, **jangan diberikan ke agent**),
- `focus-view/` bila `--budget` terlampaui.

Hasil clean di-cache berdasarkan sha256 artefak (`~/.cache/lensa-rea`),
jadi run ulang artefak yang sama tidak mengulang kerja.

## Cara kerja

1. **Scan** — signature BLA asli (grup A unik BLA: stub `_blaS/_blaT`,
   GUID canary tetap, corpus cognitive-armor, schema `bla-*/v1`, path
   `enclave/shards/…`, tabel honey SQLite persis, dll; grup B khas yang
   wajib kombinasi) + deteksi struktural: flood fungsi near-duplicate,
   honey source map (sourceRoot scheme custom + mappings degenerate),
   header ASAR tergembung, custom section WASM decoy, entri ZIP/APK
   decoy, tabel trap SQLite, trailer setelah EOF.
2. **Clean** — buang/karantina yang terbukti decoy: entri shard/decoy,
   fungsi flood & tak terjangkau dari entry/exports (reachability),
   deklarasi bermarker tak terujuk, honey map, custom section decoy,
   tabel honey, trailer. JS di dalam ASAR/ZIP ikut dibersihkan.
   Kode decoy yang **dirujuk** kode asli tidak dibuang — dilaporkan.
3. **Verify** — ekuivalensi wajib sebelum klaim bersih: `node --check`,
   daftar entri + hash isi ASAR/ZIP, `WebAssembly.validate`, digest
   tabel asli SQLite, header ASAR di bawah cap REA 16 MiB. Gagal =
   gate tertutup.
4. **REA membaca salinan bersih** lewat wrapper `lensa rea`, shim, atau
   path dari `summary.md`. Agent dilarang membaca mentah/quarantine
   (diatur di skill `skills/lensa-rea/SKILL.md`).

Estimasi token adalah heuristik terdokumentasi (teks ~bytes/4, biner
~bytes/3) untuk perbandingan mentah-vs-bersih dan penegakan budget —
bukan tokenizer asli.

## Dukungan format (jujur)

| Format | Scan | Clean | Verifikasi |
|---|---|---|---|
| JS/TS bundle | ✔ | ✔ decoy/flood/tak-terjangkau → karantina, honey `sourceMappingURL` dilepas | `node --check` + output fixture sama |
| Source map | ✔ struktural | ✔ honey dibuang, valid dipertahankan | validasi JSON/struktur |
| Electron ASAR | ✔ | ✔ entri decoy/shard dibuang, JS di dalam dibersihkan, header kompak | entri+hash sama, header < 16 MiB |
| WASM | ✔ | ✔ custom section decoy dibuang, sisanya byte-identik | `WebAssembly.validate` |
| ZIP / APK | ✔ | ✔ entri decoy/duplikat/trailer dibuang, JS di dalam dibersihkan | entri+hash sama; signature APK batal (analisis saja) |
| SQLite | ✔ | ✔ tabel/view/index honey di-drop + VACUUM | digest tabel asli sama |
| PNG/JPEG/PDF | ✔ trailer | ✔ trailer setelah EOF dipotong | akhir logis dipertahankan |
| DEX | ✔ | ✘ scan saja di v1 (gate menutup bila terindikasi) | — |
| Lainnya | marker teks | salin apa adanya | — |

## Benchmark (simulasi setia-dokumentasi)

bla-agents asli tidak dijalankan di lingkungan pengembangan ini, jadi
fixture hardened disimulasikan mengikuti pola + marker persis yang
didokumentasikan BLA (intensity *bankrupt*: 48.000 shard ASAR, corpus,
canary, chaff, flood decoy, honey map). REA yang dipakai: **7.2.0 asli**.
Reproduksi: `node examples/benchmark.mjs <dirKerja>`.

| Ukuran | Mentah (hardened) | Bersih (LensaREA) |
|---|---|---|
| Artefak ASAR | 22.013.734 B, header 18.216.544 B, 48.004 entri | 782 B, header 140 B, 3 entri asli |
| Estimasi token artefak | ~7.337.912 | ~261 (hemat ~100%) |
| Skor scan LensaREA | 86/100 | — |
| REA 7.2.0 `analyze-javascript-application` | **gagal** exit 1, 1,2 dtk — "ASAR header/index admission is limited to 16 MiB" | **sukses** exit 0, 3,1 dtk, output 12.671 B (~3.168 token est.) |
| Runtime app | `SampleApp total=Rp40.500` | sama persis |

Artinya pada fixture ini REA mentah tidak menghasilkan analisis sama
sekali (kena cap), sedangkan lewat gate REA membaca salinan bersih dan
selesai. Angka token adalah estimasi heuristik, bukan tagihan API.

## Batasan

- Bukan jaminan kebal BLA: shield yang dirujuk kode asli, enkripsi string
  yang terikat seed, dan self-seal hanya dilaporkan, tidak dipaksa lepas.
- DEX belum di-clean; APK bersih tidak bisa di-install (signature batal).
- Reachability JS sederhana: rujukan dinamis (`eval`, refleksi) tidak
  terlihat — karena itu kode tak terjangkau dikarantina, bukan dihapus,
  dan hanya saat artefak terindikasi hardening.
- Signature mengikuti BLA yang teramati saat v1 dibuat; BLA bisa berubah.

## Publish (maintainer)

Paket siap publish sebagai `lensa-rea` (`files` whitelist, bin ganda).
Publish lewat GitHub Actions (`.github/workflows/publish.yml`): buat
granular access token npm (read/write, bypass 2FA), simpan sebagai
secret repo `NPM_TOKEN`, lalu jalankan workflow **Publish to npm**
(manual via workflow_dispatch atau push tag `v*`). Workflow menjalankan
tes dulu, lalu `npm publish --access public --provenance`.

## Lisensi

MIT.

---

## English summary

**LensaREA** is a pre-token gate companion for REA (Reverse Engineer
Anything) against BLA (Blind LLM Agents) anti-agent hardening. It scans
an artifact you own or are authorized to analyze, removes/quarantines
decoys (flood entries, honey source maps, canaries, shadow logic,
unreachable code), verifies equivalence (syntax, entry lists/hashes,
WASM validation, SQLite digests, ASAR header under REA's 16 MiB cap),
and only then lets REA/your agent read the clean copy — fail-closed, so
tokens are never burned on the raw hardened artifact. Includes a CLI
(`lensa scan|clean|rea|shim|setup|mcp`), an agent skill, an MCP server,
token estimates with `--budget` focus view, and hash caching. Node ≥ 22,
zero dependencies, MIT.
