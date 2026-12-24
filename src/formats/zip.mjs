// ZIP/APK: parse central directory, deteksi entri decoy/duplikat/flood,
// rebuild zip valid tanpa entri bermarker. Original tidak diubah.
// Catatan jujur: rebuild APK membatalkan signature APK (v1/v2) — salinan
// bersih ini untuk analisis, bukan untuk di-install.
import zlib from 'node:zlib';
import { finding, sha256, scoreFindings } from '../util.mjs';
import { matchNameMarker } from '../signatures.mjs';
import { scanJs, cleanJs, scanSourceMap } from './js.mjs';

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function parseZip(buf) {
  // Cari End Of Central Directory (toleran komentar sampai 64KiB)
  let eocd = -1;
  const minPos = Math.max(0, buf.length - 22 - 65536);
  for (let i = buf.length - 22; i >= minPos; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('EOCD ZIP tidak ditemukan');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  const entries = [];
  let pos = cdOffset;
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error(`central directory rusak di offset ${pos}`);
    const method = buf.readUInt16LE(pos + 10);
    const dosTime = buf.readUInt16LE(pos + 12);
    const dosDate = buf.readUInt16LE(pos + 14);
    const crc = buf.readUInt32LE(pos + 16);
    const compSize = buf.readUInt32LE(pos + 20);
    const size = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const entryCommentLen = buf.readUInt16LE(pos + 32);
    const externalAttrs = buf.readUInt32LE(pos + 38);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    entries.push({ name, method, crc, compSize, size, dosTime, dosDate, externalAttrs, localOffset, cdOffset: pos });
    pos += 46 + nameLen + extraLen + entryCommentLen;
  }
  return { entries, eocdOffset: eocd, cdOffset, cdSize, archiveEnd: eocd + 22 + commentLen };
}

export function extractEntry(buf, entry) {
  const pos = entry.localOffset;
  if (buf.readUInt32LE(pos) !== 0x04034b50) throw new Error(`local header rusak untuk ${entry.name}`);
  const nameLen = buf.readUInt16LE(pos + 26);
  const extraLen = buf.readUInt16LE(pos + 28);
  const dataStart = pos + 30 + nameLen + extraLen;
  const comp = buf.subarray(dataStart, dataStart + entry.compSize);
  if (comp.length !== entry.compSize) throw new Error(`data entri terpotong untuk ${entry.name}`);
  if (entry.method === 0) {
    if (comp.length !== entry.size) throw new Error(`ukuran entri tidak cocok untuk ${entry.name}`);
    return Buffer.from(comp);
  }
  if (entry.method === 8) {
    // Cap output pada ukuran yang dideklarasikan central directory:
    // entri yang mengembang melewatinya (zip bomb / header bohong)
    // gagal keras -> gate fail-closed, bukan meledakkan memori.
    const data = zlib.inflateRawSync(comp, { maxOutputLength: Math.max(entry.size, 1) });
    if (data.length !== entry.size) throw new Error(`ukuran hasil inflate tidak cocok untuk ${entry.name}`);
    return data;
  }
  throw new Error(`metode kompresi ZIP ${entry.method} tidak didukung (${entry.name})`);
}

export function scanZip(buf, { isApk = false } = {}) {
  const findings = [];
  let parsed;
  try { parsed = parseZip(buf); }
  catch (e) {
    findings.push(finding('zip-parse-error', 'medium', 'ZIP tidak bisa di-parse', e.message));
    return { findings, entries: [], parsed: null };
  }
  const { entries } = parsed;
  const byName = new Map();
  const markerGroups = new Map();
  for (const e of entries) {
    byName.set(e.name, (byName.get(e.name) ?? 0) + 1);
    const marker = matchNameMarker(e.name);
    if (marker) {
      const g = markerGroups.get(marker.id) ?? { marker, count: 0, bytes: 0, examples: [] };
      g.count++; g.bytes += e.size;
      if (g.examples.length < 3) g.examples.push(e.name.slice(0, 90));
      markerGroups.set(marker.id, g);
    }
    if (e.size > 1024 * 1024 && e.compSize > 0 && e.size / e.compSize > 200) {
      findings.push(finding('zip-ballast', 'medium', `Entri ballast/padding terkompresi ekstrem: ${e.name}`,
        `${e.size} byte mengembang dari ${e.compSize} byte (rasio ${(e.size / e.compSize).toFixed(0)}x)`, e.localOffset));
    }
  }
  for (const { marker, count, bytes, examples } of markerGroups.values()) {
    findings.push(finding(marker.id, marker.severity,
      `Entri ${isApk ? 'APK' : 'ZIP'} bermarker (${marker.title})`,
      `${count} entri, total ${bytes} byte; contoh: ${examples.join(' | ')}`));
  }
  for (const [name, n] of byName) {
    if (n > 1) findings.push(finding('zip-duplicate-entry', 'medium', `Entri ZIP duplikat: ${name}`, `${n} entri dengan nama sama`));
  }
  if (entries.length > 5000) {
    findings.push(finding('zip-entry-flood', 'low', 'Jumlah entri ZIP sangat banyak', `${entries.length} entri`));
  }
  if (parsed.archiveEnd < buf.length) {
    findings.push(finding('trailer-appendage', 'high', 'Trailer setelah akhir arsip ZIP',
      `${buf.length - parsed.archiveEnd} byte setelah EOCD (offset ${parsed.archiveEnd})`, parsed.archiveEnd));
  }
  return { findings, entries, parsed };
}

/** Tulis ulang ZIP dari daftar {name, data, dosTime, dosDate, externalAttrs}. */
export function buildZip(items) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const item of items) {
    const nameBuf = Buffer.from(item.name, 'utf8');
    const crc = crc32(item.data);
    let method = 8;
    let comp = item.data.length ? zlib.deflateRawSync(item.data, { level: 9 }) : Buffer.alloc(0);
    if (comp.length >= item.data.length) { method = 0; comp = item.data; }
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(item.dosTime ?? 0, 10);
    local.writeUInt16LE(item.dosDate ?? 0x21, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(item.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, comp);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(item.dosTime ?? 0, 12);
    cd.writeUInt16LE(item.dosDate ?? 0x21, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(comp.length, 20);
    cd.writeUInt32LE(item.data.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(item.externalAttrs ?? 0, 38);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const cdStart = offset;
  const cdBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(items.length, 8);
  eocd.writeUInt16LE(items.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(cdStart, 16);
  return Buffer.concat([...chunks, cdBuf, eocd]);
}

export function cleanZip(buf, { isApk = false } = {}) {
  const { entries, parsed } = scanZip(buf, { isApk });
  if (!parsed) throw new Error('ZIP tidak bisa di-parse, clean dibatalkan');
  const actions = [];
  const quarantined = [];
  const kept = [];
  const seenNames = new Set();
  const dropGroups = new Map();
  const keptHashes = new Map();
  for (const e of entries) {
    if (e.name.endsWith('/')) { kept.push({ ...e, data: Buffer.alloc(0) }); continue; }
    const marker = matchNameMarker(e.name);
    if (marker) {
      const g = dropGroups.get(marker.id) ?? { count: 0, bytes: 0, example: e.name.slice(0, 90) };
      g.count++; g.bytes += e.size;
      dropGroups.set(marker.id, g);
      continue;
    }
    if (seenNames.has(e.name)) {
      actions.push(`buang entri duplikat ${e.name} (kemunculan berikutnya)`);
      continue;
    }
    seenNames.add(e.name);
    let data = extractEntry(buf, e);
    if (crc32(data) !== e.crc) throw new Error(`CRC mismatch pada ${e.name}, clean dibatalkan`);
    if (/\.(mjs|cjs|js)$/i.test(e.name)) {
      const text = data.toString('utf8');
      const entryScore = scoreFindings(scanJs(text).findings);
      if (entryScore >= 10) {
        const cleaned = cleanJs(text, { quarantineUnreachable: entryScore >= 30 });
        if (cleaned.actions.length) {
          actions.push(`bersihkan JS di dalam arsip: ${e.name} (${cleaned.actions.length} aksi, skor ${entryScore})`);
          for (const q of cleaned.quarantined) quarantined.push({ ...q, from: e.name });
          data = Buffer.from(cleaned.text, 'utf8');
        }
      }
    } else if (e.name.endsWith('.map') && scanSourceMap(data.toString('utf8')).honey) {
      actions.push(`buang honey source map di dalam arsip: ${e.name}`);
      continue;
    }
    kept.push({ ...e, data });
    keptHashes.set(e.name, sha256(data));
  }
  for (const [id, g] of dropGroups) {
    actions.push(`buang ${g.count} entri bermarker ${id} (total ${g.bytes} byte; contoh ${g.example})`);
  }
  if (parsed.archiveEnd < buf.length) {
    actions.push(`potong trailer ${buf.length - parsed.archiveEnd} byte setelah EOCD`);
  }
  const data = buildZip(kept);
  // Verifikasi: parse ulang hasil, daftar entri + hash isi harus sama dengan yang dipertahankan
  const reparsed = parseZip(data);
  const okNames = reparsed.entries.length === kept.length &&
    reparsed.entries.every((e, i) => e.name === kept[i].name);
  let okHashes = okNames;
  if (okNames) {
    for (const e of reparsed.entries) {
      if (e.name.endsWith('/')) continue;
      if (sha256(extractEntry(data, e)) !== keptHashes.get(e.name)) { okHashes = false; break; }
    }
  }
  return {
    data, actions, quarantined,
    removedBytes: buf.length - data.length,
    keptPaths: kept.map((k) => k.name),
    verification: { entryListMatch: okNames, entryContentHashMatch: okHashes },
  };
}
