// Generik: trailer appendage setelah EOF marker format dikenal, dan
// scan DEX (report saja — clean DEX tidak diklaim di v1).
import { finding } from '../util.mjs';
import { scanTextMarkers } from '../signatures.mjs';

/** Posisi akhir logis file menurut formatnya, atau null bila tak dikenal. */
export function logicalEnd(buf, format) {
  if (format === 'png') {
    const idx = buf.lastIndexOf(Buffer.from('IEND'));
    return idx >= 0 ? idx + 8 : null; // 'IEND' + CRC 4 byte
  }
  if (format === 'jpeg') {
    const idx = buf.lastIndexOf(Buffer.from([0xff, 0xd9]));
    return idx >= 0 ? idx + 2 : null;
  }
  if (format === 'pdf') {
    const idx = buf.lastIndexOf(Buffer.from('%%EOF'));
    if (idx < 0) return null;
    let end = idx + 5;
    while (end < buf.length && (buf[end] === 0x0a || buf[end] === 0x0d)) end++;
    return end;
  }
  return null;
}

export function scanGeneric(buf, format) {
  const findings = [];
  const end = logicalEnd(buf, format);
  if (end !== null && end < buf.length) {
    findings.push(finding('trailer-appendage', 'high', `Trailer setelah EOF ${format.toUpperCase()}`,
      `${buf.length - end} byte setelah akhir logis (offset ${end})`, end));
    const trailerText = buf.toString('latin1', end, Math.min(buf.length, end + 256 * 1024));
    findings.push(...scanTextMarkers(trailerText).map((f) => ({
      ...f, evidence: `di trailer: ${f.evidence}`, offset: end + (f.offset ?? 0) })));
  }
  return { findings, logicalEnd: end };
}

export function cleanGeneric(buf, format) {
  const { logicalEnd: end } = scanGeneric(buf, format);
  if (end === null || end >= buf.length) {
    return { data: buf, actions: [], removedBytes: 0, verification: { trailerRemoved: false } };
  }
  return {
    data: buf.subarray(0, end),
    actions: [`potong trailer ${buf.length - end} byte setelah EOF ${format.toUpperCase()}`],
    removedBytes: buf.length - end,
    verification: { trailerRemoved: true, logicalEndPreserved: true },
  };
}

// ---------- DEX: scan + report jujur, tanpa clean ----------
export function scanDex(buf) {
  const findings = [];
  if (buf.length < 112 || buf.toString('latin1', 0, 4) !== 'dex\n') {
    findings.push(finding('dex-parse-error', 'medium', 'Header DEX tidak valid', 'magic dex\\n tidak ditemukan'));
    return { findings };
  }
  const stringIdsSize = buf.readUInt32LE(56);
  const typeIdsSize = buf.readUInt32LE(64);
  const classDefsSize = buf.readUInt32LE(96);
  const fileSize = buf.readUInt32LE(32);
  if (fileSize > 0 && fileSize < buf.length) {
    findings.push(finding('trailer-appendage', 'high', 'Trailer setelah ukuran file DEX di header',
      `${buf.length - fileSize} byte setelah file_size=${fileSize}`, fileSize));
  }
  if (stringIdsSize > 200_000) {
    findings.push(finding('dex-string-flood', 'medium', 'Jumlah string DEX sangat besar (pola flood)',
      `${stringIdsSize} string_ids, ${typeIdsSize} type_ids, ${classDefsSize} class_defs`));
  }
  const text = buf.toString('latin1');
  findings.push(...scanTextMarkers(text));
  findings.push(finding('dex-scan-only', 'low', 'DEX hanya di-scan di v1',
    'clean DEX tidak dilakukan (mengubah DEX tanpa rebuild checksum/signature berbahaya); pakai hasil scan sebagai bukti untuk REA/jadx'));
  return { findings, stats: { stringIdsSize, typeIdsSize, classDefsSize, fileSize } };
}
