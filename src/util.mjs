// Util bersama LensaREA. Zero dependency: hanya node:crypto.
import { createHash } from 'node:crypto';

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

export function finding(id, severity, title, evidence, offset = null) {
  return { id, severity, title, evidence: String(evidence).slice(0, 300), offset };
}

const SEV_WEIGHT = { high: 34, medium: 18, low: 7 };

/** Skor indikasi hardening 0-100 dari daftar temuan. Diminishing per id yang sama. */
export function scoreFindings(findings) {
  const perId = new Map();
  for (const f of findings) perId.set(f.id, (perId.get(f.id) ?? 0) + 1);
  let score = 0;
  const seen = new Set();
  for (const f of findings) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    const n = perId.get(f.id);
    score += SEV_WEIGHT[f.severity] ?? 5;
    score += Math.min(12, (n - 1) * 3); // temuan berulang menambah, tapi dibatasi
  }
  return Math.min(100, Math.round(score));
}

export function verdict(score) {
  if (score >= 60) return 'sangat terindikasi hardening anti-agent (BLA-style)';
  if (score >= 30) return 'terindikasi hardening anti-agent';
  if (score >= 10) return 'indikasi lemah, bisa jadi artefak biasa';
  return 'tidak terindikasi hardening anti-agent';
}

/** Deteksi format dari magic bytes + ekstensi. */
export function detectFormat(buf, name = '') {
  const lower = name.toLowerCase();
  if (buf.length >= 4 && buf[0] === 0x00 && buf.toString('latin1', 1, 4) === 'asm') return 'wasm';
  if (buf.length >= 16 && buf.toString('latin1', 0, 15) === 'SQLite format 3') return 'sqlite';
  if (buf.length >= 4 && buf.toString('latin1', 0, 4) === 'dex\n') return 'dex';
  if (buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && (buf[2] === 3 || buf[2] === 5 || buf[2] === 7)) {
    return lower.endsWith('.apk') ? 'apk' : 'zip';
  }
  if (lower.endsWith('.asar') || isAsar(buf)) return 'asar';
  if (lower.endsWith('.map')) return 'sourcemap';
  if (/\.(mjs|cjs|js|jsx|ts|tsx|mts|cts)$/.test(lower)) return 'js';
  if (lower.endsWith('.wasm')) return 'wasm';
  if (lower.endsWith('.sqlite') || lower.endsWith('.db')) return 'sqlite';
  if (lower.endsWith('.dex')) return 'dex';
  if (buf.length >= 8 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf.length >= 4 && buf.toString('latin1', 0, 4) === '%PDF') return 'pdf';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  // JSON yang kelihatan seperti source map
  if (lower.endsWith('.json')) {
    const head = buf.toString('utf8', 0, Math.min(buf.length, 4096));
    if (/"mappings"\s*:/.test(head) && /"sources"\s*:/.test(head)) return 'sourcemap';
    return 'json';
  }
  return 'unknown';
}

/** ASAR: pickle Chromium — uint32LE pertama = 4, kedua = ukuran header pickle. */
export function isAsar(buf) {
  if (buf.length < 16) return false;
  if (buf.readUInt32LE(0) !== 4) return false;
  const headerPickleSize = buf.readUInt32LE(4);
  if (headerPickleSize < 8 || 8 + headerPickleSize > buf.length) return false;
  // Di dalam header pickle: uint32 payload size, uint32 string length, lalu JSON '{'
  const strLen = buf.readUInt32LE(12);
  if (strLen <= 0 || 16 + strLen > buf.length) return false;
  return buf[16] === 0x7b; // '{'
}

export const fmtBytes = (n) =>
  n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(1)} KiB` : `${(n / 1024 ** 2).toFixed(2)} MiB`;
