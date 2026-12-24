// Electron ASAR: parse header pickle + pohon file, deteksi header
// tergembung/entri decoy/flood, rebuild ASAR kompak yang valid.
// Format: [u32=4][u32 headerPickleSize][u32 payload][u32 jsonLen][JSON][data...]
// Offset file di JSON relatif terhadap 8 + headerPickleSize.
import { finding, sha256, scoreFindings } from '../util.mjs';
import { matchNameMarker } from '../signatures.mjs';
import { scanJs, cleanJs, scanSourceMap } from './js.mjs';

export const ASAR_HEADER_BUDGET = 16 * 1024 * 1024; // batas budget REA yang ditarget BLA

export function parseAsar(buf) {
  if (buf.length < 16 || buf.readUInt32LE(0) !== 4) throw new Error('bukan ASAR (pickle header tidak valid)');
  const headerPickleSize = buf.readUInt32LE(4);
  const jsonLen = buf.readUInt32LE(12);
  if (16 + jsonLen > buf.length) throw new Error('header JSON ASAR melewati EOF');
  const header = JSON.parse(buf.toString('utf8', 16, 16 + jsonLen));
  const dataStart = 8 + headerPickleSize;
  const entries = [];
  const walk = (node, prefix) => {
    if (!node.files) return;
    for (const [name, child] of Object.entries(node.files)) {
      const path = prefix ? `${prefix}/${name}` : name;
      if (child.files) walk(child, path);
      else entries.push({ path, node: child, size: child.size ?? 0,
        offset: child.offset !== undefined ? Number(child.offset) : null,
        unpacked: !!child.unpacked, executable: !!child.executable });
    }
  };
  walk(header, '');
  return { header, headerPickleSize, jsonLen, dataStart, entries };
}

export function readAsarEntry(buf, parsed, entry) {
  if (entry.unpacked || entry.offset === null) return null;
  const start = parsed.dataStart + entry.offset;
  return buf.subarray(start, start + entry.size);
}

export function scanAsar(buf) {
  const findings = [];
  let parsed;
  try { parsed = parseAsar(buf); }
  catch (e) {
    findings.push(finding('asar-parse-error', 'medium', 'ASAR tidak bisa di-parse', e.message));
    return { findings, parsed: null, entries: [] };
  }
  if (parsed.headerPickleSize > ASAR_HEADER_BUDGET) {
    findings.push(finding('asar-header-inflated', 'high', 'Header ASAR tergembung melewati budget analyzer',
      `header ${(parsed.headerPickleSize / 1024 / 1024).toFixed(2)} MiB > 16 MiB (pola Exhaust BLA)`, 4));
  } else if (parsed.headerPickleSize > 1024 * 1024) {
    findings.push(finding('asar-header-large', 'low', 'Header ASAR besar',
      `header ${(parsed.headerPickleSize / 1024 / 1024).toFixed(2)} MiB`, 4));
  }
  if (parsed.entries.length > 20000) {
    findings.push(finding('asar-entry-flood', 'medium', 'Flood entri ASAR', `${parsed.entries.length} entri file`));
  }
  const hashCount = new Map();
  const markerGroups = new Map();
  for (const e of parsed.entries) {
    const marker = matchNameMarker(e.path);
    if (marker) {
      const g = markerGroups.get(marker.id) ?? { marker, count: 0, bytes: 0, examples: [] };
      g.count++; g.bytes += e.size;
      if (g.examples.length < 3) g.examples.push(e.path.slice(0, 90));
      markerGroups.set(marker.id, g);
    }
    if (!e.unpacked && e.size > 0 && e.size <= 4 * 1024 * 1024) {
      const data = readAsarEntry(buf, parsed, e);
      if (data && data.length === e.size) {
        const h = sha256(data);
        hashCount.set(h, (hashCount.get(h) ?? 0) + 1);
      }
    }
  }
  for (const { marker, count, bytes, examples } of markerGroups.values()) {
    findings.push(finding(marker.id, marker.severity, `Entri ASAR bermarker (${marker.title})`,
      `${count} entri, total ${bytes} byte; contoh: ${examples.join(' | ')}`));
  }
  for (const [h, n] of hashCount) {
    if (n >= 8) {
      findings.push(finding('asar-duplicate-flood', 'medium', 'Flood entri ASAR ber-isi identik',
        `${n} entri dengan sha256 sama (${h.slice(0, 12)}…)`));
    }
  }
  return { findings, parsed, entries: parsed.entries };
}

export function buildAsar(keptEntries) {
  // keptEntries: [{path, data|null, node}] — bangun pohon + data berurutan
  const root = { files: {} };
  const dataChunks = [];
  let offset = 0;
  for (const e of keptEntries) {
    const parts = e.path.split('/');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      node.files[part] ??= { files: {} };
      node = node.files[part];
    }
    const leaf = { ...e.node };
    if (e.data) {
      leaf.size = e.data.length;
      leaf.offset = String(offset);
      delete leaf.unpacked;
      dataChunks.push(e.data);
      offset += e.data.length;
    }
    node.files[parts[parts.length - 1]] = leaf;
  }
  const json = Buffer.from(JSON.stringify(root), 'utf8');
  const aligned = Math.ceil(json.length / 4) * 4;
  const headerPickleSize = 8 + aligned;
  const head = Buffer.alloc(8 + headerPickleSize);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(headerPickleSize, 4);
  head.writeUInt32LE(4 + aligned, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, ...dataChunks]);
}

export function cleanAsar(buf) {
  const { parsed } = scanAsar(buf);
  if (!parsed) throw new Error('ASAR tidak bisa di-parse, clean dibatalkan');
  const actions = [];
  const kept = [];
  // Flood isi identik: hitung dulu, entri bermarker/bernama generik berurutan
  // dengan isi sama >=8 dianggap decoy flood; entri asli ber-isi sama tapi
  // nama wajar (mis. index.js di banyak folder) dipertahankan.
  const contents = new Map();
  for (const e of parsed.entries) {
    const data = readAsarEntry(buf, parsed, e);
    contents.set(e.path, data ? Buffer.from(data) : null);
  }
  const quarantined = [];
  const dropGroups = new Map();
  // Flood entri bernomor berurutan (teknik BLA >=3.13: 48.000 entri
  // static/media/.../catalog-..._<i>.json tanpa marker nama lama).
  // Generik tapi berpagar ketat: hanya bila arsip sudah terbukti BLA
  // (header melewati budget analyzer atau ada entri bermarker), grup
  // template >=1.000 entri, dan prefix-nya tidak dirujuk entri lain.
  const templateOf = (p) => p.replace(/\d+/g, '#');
  const templateGroups = new Map();
  for (const e of parsed.entries) {
    const t = templateOf(e.path);
    const g = templateGroups.get(t) ?? [];
    g.push(e);
    templateGroups.set(t, g);
  }
  const blaEvidence = parsed.headerPickleSize > ASAR_HEADER_BUDGET ||
    parsed.entries.some((e) => matchNameMarker(e.path));
  const floodPaths = new Set();
  if (blaEvidence) {
    const otherText = parsed.entries
      .filter((e) => /\.(mjs|cjs|js|json|html)$/i.test(e.path) && e.size <= 4 * 1024 * 1024)
      .map((e) => contents.get(e.path)?.toString('utf8') ?? '')
      .join('\n');
    for (const [t, group] of templateGroups) {
      if (group.length < 1000) continue;
      const prefix = group[0].path.split('/').slice(0, 2).join('/');
      if (prefix && otherText.includes(prefix)) continue;
      for (const e of group) floodPaths.add(e.path);
      actions.push(`buang flood ${group.length} entri bernomor berurutan (template ${t.slice(0, 90)}…)`);
    }
  }
  for (const e of parsed.entries) {
    if (floodPaths.has(e.path)) continue;
    const marker = matchNameMarker(e.path);
    if (marker) {
      const g = dropGroups.get(marker.id) ?? { count: 0, bytes: 0, example: e.path.slice(0, 90) };
      g.count++; g.bytes += e.size;
      dropGroups.set(marker.id, g);
      continue;
    }
    let data = contents.get(e.path);
    const node = { ...e.node };
    // BLA men-shield JS member di dalam ASAR dan mengganti .map jadi honey
    // map — bersihkan isinya juga, bukan hanya daftar entrinya.
    if (data && /\.(mjs|cjs|js)$/i.test(e.path)) {
      const text = data.toString('utf8');
      const entryScore = scoreFindings(scanJs(text).findings);
      if (entryScore >= 10) {
        const cleaned = cleanJs(text, { quarantineUnreachable: entryScore >= 30 });
        if (cleaned.actions.length) {
          actions.push(`bersihkan JS di dalam ASAR: ${e.path} (${cleaned.actions.length} aksi, skor ${entryScore})`);
          for (const q of cleaned.quarantined) quarantined.push({ ...q, from: e.path });
          data = Buffer.from(cleaned.text, 'utf8');
          delete node.integrity; // hash lama tidak lagi cocok; jangan biarkan REA gagal integrity
        }
      }
    } else if (data && e.path.endsWith('.map')) {
      if (scanSourceMap(data.toString('utf8')).honey) {
        actions.push(`buang honey source map di dalam ASAR: ${e.path}`);
        continue;
      }
    }
    kept.push({ path: e.path, data, node });
  }
  for (const [id, g] of dropGroups) {
    actions.push(`buang ${g.count} entri bermarker ${id} (total ${g.bytes} byte; contoh ${g.example})`);
  }
  if (parsed.headerPickleSize > 1024 * 1024) {
    actions.push(`header ASAR dibangun ulang kompak (dari ${(parsed.headerPickleSize / 1024 / 1024).toFixed(2)} MiB)`);
  }
  const data = buildAsar(kept);
  // Verifikasi: parse ulang, daftar entri + hash isi sama dengan yang dipertahankan
  const reparsed = parseAsar(data);
  const okNames = reparsed.entries.length === kept.length &&
    reparsed.entries.every((e) => kept.some((k) => k.path === e.path));
  let okHashes = okNames;
  if (okNames) {
    for (const e of reparsed.entries) {
      const orig = kept.find((k) => k.path === e.path);
      const cleaned = readAsarEntry(data, reparsed, e);
      if ((orig.data === null) !== (cleaned === null)) { okHashes = false; break; }
      if (orig.data && sha256(orig.data) !== sha256(cleaned)) { okHashes = false; break; }
    }
  }
  return {
    data, actions, quarantined,
    removedBytes: buf.length - data.length,
    keptPaths: kept.map((k) => k.path),
    headerBefore: parsed.headerPickleSize,
    headerAfter: reparsed.headerPickleSize,
    verification: { entryListMatch: okNames, entryContentHashMatch: okHashes },
  };
}
