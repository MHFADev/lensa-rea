// Estimasi token — HEURISTIK, bukan tokenizer asli. Tujuannya membandingkan
// mentah vs bersih dan menegakkan budget, bukan menagih siapa pun.
// Dasar: teks kode/Inggris rata-rata ~4 karakter per token pada tokenizer
// BPE modern; biner yang terpaksa dibaca agent (base64/hex dump) lebih
// boros, ~3 byte per token. Angka selalu dilabeli "estimasi" di laporan.

const TEXT_FORMATS = new Set(['js', 'sourcemap', 'json', 'unknown']);

export function estimateTokens(bytes, format = 'unknown') {
  if (!bytes) return 0;
  const perToken = TEXT_FORMATS.has(format) ? 4 : 3;
  return Math.ceil(bytes / perToken);
}

export function tokenSavings(beforeBytes, afterBytes, format) {
  const before = estimateTokens(beforeBytes, format);
  const after = estimateTokens(afterBytes ?? beforeBytes, format);
  const savedPct = before > 0 ? Math.max(0, Math.round((1 - after / before) * 100)) : 0;
  return { tokensBefore: before, tokensAfter: after, tokensSavedPct: savedPct };
}
