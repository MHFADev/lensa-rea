// WASM: parse section, deteksi custom section decoy/flood, buang yang
// bermarker, sisanya byte-identik. Validasi dengan WebAssembly.validate.
import { finding } from '../util.mjs';
import { matchNameMarker, scanTextMarkers, hasGroupAMarker } from '../signatures.mjs';

function readLEB(buf, pos) {
  let result = 0, shift = 0, p = pos;
  for (;;) {
    if (p >= buf.length) throw new Error('LEB128 melewati EOF');
    const byte = buf[p++];
    result += (byte & 0x7f) * 2 ** shift;
    if (!(byte & 0x80)) break;
    shift += 7;
    if (shift > 35) throw new Error('LEB128 terlalu panjang');
  }
  return [result, p];
}

export function parseWasmSections(buf) {
  if (buf.length < 8 || buf.readUInt32LE(0) !== 0x6d736100) throw new Error('bukan file WASM (magic salah)');
  const sections = [];
  let pos = 8;
  while (pos < buf.length) {
    const start = pos;
    const id = buf[pos++];
    const [size, afterSize] = readLEB(buf, pos);
    const bodyStart = afterSize;
    const end = bodyStart + size;
    if (end > buf.length) throw new Error(`section ${id} di offset ${start} melewati EOF (ukuran ${size})`);
    let name = null;
    if (id === 0) {
      const [nameLen, nameStart] = readLEB(buf, bodyStart);
      name = buf.toString('utf8', nameStart, Math.min(end, nameStart + nameLen));
    }
    sections.push({ id, name, start, bodyStart, end, size });
    pos = end;
  }
  return sections;
}

const KNOWN_CUSTOM = new Set(['name', 'producers', 'sourceMappingURL', 'linking', 'reloc.CODE', 'reloc.DATA',
  'target_features', 'component-type', 'dylink', 'dylink.0', 'build_id', 'atomics', 'exception-handling']);

export function scanWasm(buf) {
  const findings = [];
  let sections;
  try { sections = parseWasmSections(buf); }
  catch (e) {
    findings.push(finding('wasm-parse-error', 'medium', 'WASM tidak bisa di-parse penuh', e.message));
    return { findings, sections: [] };
  }
  const custom = sections.filter((s) => s.id === 0);
  for (const s of custom) {
    const marker = s.name ? matchNameMarker(s.name) : null;
    if (marker) {
      findings.push(finding(marker.id, 'high', `Custom section WASM bermarker: "${s.name}"`,
        `offset ${s.start}, ukuran section ${s.size} byte`, s.start));
    } else if (s.name && !KNOWN_CUSTOM.has(s.name) && s.size > 64 * 1024) {
      findings.push(finding('wasm-custom-huge', 'medium', `Custom section WASM tak dikenal berukuran besar: "${s.name}"`,
        `offset ${s.start}, ukuran ${s.size} byte — pola exhaust/flood`, s.start));
    } else if (s.name && !KNOWN_CUSTOM.has(s.name)) {
      findings.push(finding('wasm-custom-unknown', 'low', `Custom section WASM tak dikenal: "${s.name}"`,
        `offset ${s.start}, ukuran ${s.size} byte`, s.start));
    }
    // Marker teks di dalam isi custom section (canary dll)
    const bodyText = buf.toString('latin1', s.bodyStart, Math.min(s.end, s.bodyStart + 256 * 1024));
    for (const f of scanTextMarkers(bodyText)) {
      findings.push({ ...f, evidence: `di custom section "${s.name}": ${f.evidence}`, offset: s.bodyStart + (f.offset ?? 0) });
    }
  }
  if (custom.length > 20) {
    findings.push(finding('wasm-custom-flood', 'medium', 'Flood custom section WASM',
      `${custom.length} custom section (normalnya < 5)`));
  }
  return { findings, sections };
}

export function cleanWasm(buf) {
  const { sections } = scanWasm(buf);
  const actions = [];
  const keep = [buf.subarray(0, 8)];
  let removed = 0;
  for (const s of sections) {
    const marker = s.id === 0 && s.name ? matchNameMarker(s.name) : null;
    const hugeUnknown = s.id === 0 && s.name && !KNOWN_CUSTOM.has(s.name) && s.size > 64 * 1024;
    // Nama section BLA dimundane-kan (pkg.manifest.<hex>), tapi isinya
    // membawa schema/classification unik BLA — itu dasar drop-nya.
    const bodyHasBla = s.id === 0 &&
      hasGroupAMarker(buf.toString('latin1', s.bodyStart, Math.min(s.end, s.bodyStart + 512 * 1024)));
    if (marker || hugeUnknown || bodyHasBla) {
      actions.push(`buang custom section "${s.name}" (${s.end - s.start} byte di offset ${s.start})`);
      removed += s.end - s.start;
    } else {
      keep.push(buf.subarray(s.start, s.end));
    }
  }
  const data = Buffer.concat(keep);
  const valid = WebAssembly.validate(data);
  return { data, actions, removedBytes: removed, verification: { wasmValidate: valid } };
}
