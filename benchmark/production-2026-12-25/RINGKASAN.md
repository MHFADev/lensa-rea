# Tes produksi LensaREA — 25 Des 2026

App: TokoKita full-stack mini (API Node, auth, SQLite, frontend), 8 file,
ASAR 5.777 B. BLA asli bla-agents 3.13.1 `--intensity bankrupt`:
24.546.726 B, 48.009 entri, header 19.819.712 B, estimasi ~8.182.242 token.

- REA 7.2.0 langsung: exit 1 dalam 2,4 dtk (cap header ASAR 16 MiB), 0/14 fakta.
- LensaREA 1.2.3 scan skor 86, clean 3,0 dtk: 1.328.369 B, 8 entri,
  header 824 B, estimasi ~442.790 token (>90% lebih hemat dari shielded),
  summary 1.733 B + focus view otomatis.
- REA lewat gate: exit 0, 51,5 dtk, output 20.268 B, evidence 171.480 B.
  Tapi 0/14 fakta checklist muncul literal di output REA (alias-state limit
  524288 per file; konstanta/endpoint di-encode BLA).
- Salinan bersih literal: 4/14 fakta. Runtime identik persis
  (total=196152 diskon=28800 pajak=17952 ongkir=15000) dan probe server
  salinan bersih (login/checkout/restok) semua jalan.
- Kekurangan jujur: decoy tarpit teranyam di dalam file JS asli hanya
  ~5% terbuang; salinan bersih masih 1,33 MB. Agent wajib baca
  summary + focus view, bukan salinan utuh. Berikutnya: karantina
  klaster decoy iteratif untuk tarpit teranyam.
