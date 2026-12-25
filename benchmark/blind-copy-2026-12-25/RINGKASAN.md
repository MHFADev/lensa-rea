# Blind copy benchmark — 25 Des 2026

Skenario vibe coder: app target baru **ArenaKu** (arena battler Node, 8 file,
checklist 14 fakta ditulis sebelum tes), ASAR 8.985 B, dipasang BLA asli
bla-agents 3.13.1 `--intensity bankrupt` → 24.542.837 B, 48.009 entri,
header 18,99 MiB, estimasi ~8.180.946 token.

- REA langsung tanpa LensaREA: exit 1 dalam 1,5 dtk (cap header 16 MiB), 0/14 fakta.
- **OpenCode agent penyalin buta: GAGAL TOTAL.** Model gratis 9Router
  (coding-openrouter) 8+ menit 0 output, 0 file; prompt sepele pun timeout
  60–90 dtk di dua combo model. Kepatuhan gate tidak terukur.
- Fallback manual alur pengguna: `lensa scan` skor 86 (0,95 dtk),
  `lensa clean` 3,1 dtk → 1.236.206 B, 8 entri, estimasi ~412.069 token
  (>90% lebih hemat), summary 1.977 B + focus view 1.040 B.
- REA lewat shim gate: exit 0, 50,3 dtk, output 18.767 B.
  Fakta checklist literal di output REA 2/14 (regex longgar, rawan false
  positive); summary+focus 0/14 fakta app.
- Salinan bersih: 11/14 fakta literal, selftest identik persis dengan asli,
  probe server (/api/heroes, /api/battle, /api/rank, /api/daily) semua jalan.
- Kurang jujur: blind copy AI belum terbukti (model hang); salinan bersih
  masih 1,24 MB decoy teranyam; summary/focus tidak membawa fakta app.

## Retry 25 Des 2026 — model NVIDIA NIM via API (bukan OpenCode)

OpenCode CLI tetap hang di VM untuk semua provider, jadi retry memakai
agent loop python -> NVIDIA NIM API streaming + bash tool. Env buta baru:
hanya target.asar shielded + README + shim; tanpa source/checklist.

- poolside/laguna-xs-2.1: gate patuh penuh (scan→clean→summary→focus→REA
  salinan bersih), tapi gagal menyelesaikan (loop format/npx/sepele).
- nvidia/nemotron-3.5-lightning-30b-a3b: 40 langkah, 314 dtk (termasuk
  180 dtk server dibiarkan jalan). Gate patuh penuh: scan→clean→summary,
  REA extract hanya salinan bersih, 0 baca artefak mentah/quarantine.
  Hasil: 13 file di ~/hasil (salah path), isinya salinan verbatim file
  ekstrak salinan bersih + duplikat root, public/ kosong, README sendiri.
  Jalan: `node main.js` listening 3000, /api/heroes 200, /api/rank/2950
  Diamond. Checklist literal 11/14 (sama salinan bersih).
- Jujur: agent tidak menulis ulang app; ia menyalin file bersih apa adanya
  (decoy teranyam ikut). Terbukti gate dipatuhi AI lain dan salinan bersih
  menghasilkan app jalan; penulisan ulang oleh AI belum terbukti.
  Transcript: transcript-nim-retry.md.
