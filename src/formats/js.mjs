// JS/TS bundle + source map: deteksi decoy bermarker, flood fungsi
// near-duplicate, opaque predicate, honey sourceMappingURL; clean hanya
// membuang yang terbukti tidak dirujuk kode lain (aman secara semantik),
// sisanya dilaporkan. Verifikasi node --check dilakukan pemanggil.
import { createHash } from 'node:crypto';
import { finding } from '../util.mjs';
import { matchNameMarker, scanTextMarkers, TEXT_MARKERS, hasGroupAMarker } from '../signatures.mjs';

/** Cari akhir blok kurung kurawal mulai dari index '{', hormati string/komentar/template. */
export function matchBrace(text, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < text.length; i++) {
    const c = text[i], next = text[i + 1];
    if (c === '/' && next === '/') { const e = text.indexOf('\n', i); i = e < 0 ? text.length : e; continue; }
    if (c === '/' && next === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? text.length : e + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      i++;
      while (i < text.length && text[i] !== c) { if (text[i] === '\\') i++; i++; }
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** Daftar deklarasi fungsi top-level-ish: {name, start, end, body}. */
export function listFunctions(text) {
  const fns = [];
  const re = /(?:^|[\n;{}])\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const openIdx = text.indexOf('{', m.index + m[0].length - 1);
    const closeIdx = matchBrace(text, openIdx);
    if (closeIdx < 0) continue;
    const start = text.indexOf('function', m.index);
    fns.push({ name: m[1], start, end: closeIdx + 1, body: text.slice(openIdx, closeIdx + 1) });
    re.lastIndex = closeIdx + 1;
  }
  return fns;
}

function normalizeBody(body) {
  return body
    .replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, 'S')
    .replace(/\b\d+(?:\.\d+)?\b/g, 'N')
    .replace(/\s+/g, '');
}

function floodGroups(fns) {
  const byHash = new Map();
  for (const fn of fns) {
    const h = createHash('sha256').update(normalizeBody(fn.body)).digest('hex');
    if (!byHash.has(h)) byHash.set(h, []);
    byHash.get(h).push(fn);
  }
  return [...byHash.values()].filter((g) => g.length >= 8);
}

function isReferenced(text, fn) {
  const outside = text.slice(0, fn.start) + text.slice(fn.end);
  return new RegExp(`\\b${fn.name.replace(/\$/g, '\\$')}\\b`).test(outside);
}

export function scanJs(text) {
  const findings = scanTextMarkers(text);
  const fns = listFunctions(text);
  for (const group of floodGroups(fns)) {
    findings.push(finding('js-function-flood', 'high', 'Flood fungsi near-duplicate',
      `${group.length} fungsi berbodi nyaris identik (contoh: ${group.slice(0, 3).map((f) => f.name).join(', ')})`,
      group[0].start));
  }
  const decoyFns = fns.filter((f) => matchNameMarker(f.name));
  if (decoyFns.length) {
    findings.push(finding('js-decoy-functions', 'high', 'Fungsi bernama decoy/honey/shadow',
      `${decoyFns.length} fungsi: ${decoyFns.slice(0, 5).map((f) => f.name).join(', ')}`, decoyFns[0].start));
  }
  const sm = text.match(/\/\/[#@]\s*sourceMappingURL=(\S+)/);
  if (sm) {
    const url = sm[1];
    if (url.startsWith('data:')) {
      const decoded = safeDecodeDataUri(url);
      const honey = decoded && TEXT_MARKERS.some((mk) => mk.re.test(decoded));
      findings.push(finding(honey ? 'honey-sourcemap-inline' : 'sourcemap-inline',
        honey ? 'high' : 'low',
        honey ? 'Inline source map bermarker honey/decoy' : 'Inline source map (data URI)',
        `sourceMappingURL data URI sepanjang ${url.length} karakter`, sm.index));
    } else if (matchNameMarker(url)) {
      findings.push(finding('honey-sourcemap-ref', 'high', 'sourceMappingURL menunjuk map bermarker',
        url, sm.index));
    }
  }
  // String/array raksasa satu baris: pola ballast
  for (const line of text.split('\n')) {
    if (line.length > 200_000) {
      findings.push(finding('js-ballast-line', 'medium', 'Baris ballast sangat panjang',
        `satu baris ${line.length} karakter`, text.indexOf(line)));
      break;
    }
  }
  return { findings, functions: fns };
}

function safeDecodeDataUri(url) {
  try {
    const comma = url.indexOf(',');
    const meta = url.slice(0, comma), data = url.slice(comma + 1);
    return meta.includes('base64') ? Buffer.from(data, 'base64').toString('utf8') : decodeURIComponent(data);
  } catch { return null; }
}

/**
 * Reachability sederhana dari entry/exports: root = fungsi yang dirujuk
 * kode top-level atau diekspor; lalu transitif lewat badan fungsi yang
 * terjangkau. Mengembalikan Set nama fungsi yang terjangkau.
 * Batas jujur: rujukan dinamis (eval, string, refleksi) tidak terlihat —
 * karena itu kode tak terjangkau dikarantina (bisa diaudit), bukan dihapus
 * permanen, dan hanya saat artefak terindikasi hardening.
 */
export function reachableFunctions(text, fns = listFunctions(text)) {
  const byName = new Map(fns.map((f) => [f.name, f]));
  let topLevel = text;
  for (const fn of [...fns].sort((a, b) => b.start - a.start)) {
    topLevel = topLevel.slice(0, fn.start) + topLevel.slice(fn.end);
  }
  const reachable = new Set();
  const queue = [];
  const mark = (name) => { if (byName.has(name) && !reachable.has(name)) { reachable.add(name); queue.push(name); } };
  for (const fn of fns) {
    const before = text.slice(Math.max(0, fn.start - 24), fn.start);
    if (/export\s+(?:default\s+)?$/.test(before)) mark(fn.name);
    else if (new RegExp(`\\b${fn.name.replace(/\$/g, '\\$')}\\b`).test(topLevel)) mark(fn.name);
  }
  while (queue.length) {
    const fn = byName.get(queue.shift());
    for (const other of fns) {
      if (!reachable.has(other.name) &&
          new RegExp(`\\b${other.name.replace(/\$/g, '\\$')}\\b`).test(fn.body)) mark(other.name);
    }
  }
  return reachable;
}

export function cleanJs(text, { quarantineUnreachable = false } = {}) {
  const actions = [];
  const notes = [];
  const quarantined = [];
  const fns = listFunctions(text);
  const remove = new Map(); // start -> {end, reason, name}
  const reachable = quarantineUnreachable ? reachableFunctions(text, fns) : null;

  for (const fn of fns) {
    if (matchNameMarker(fn.name)) {
      if (!isReferenced(text, fn)) remove.set(fn.start, { end: fn.end, name: fn.name, reason: `karantina fungsi decoy tak terujuk ${fn.name}` });
      else notes.push(`fungsi bermarker ${fn.name} dirujuk kode lain — tidak dibuang (perlu review manual)`);
    }
  }
  for (const group of floodGroups(fns)) {
    let keptOne = false;
    for (const fn of group) {
      if (remove.has(fn.start)) continue;
      if (isReferenced(text, fn)) { keptOne = true; continue; }
      if (!keptOne && !quarantineUnreachable) { keptOne = true; continue; } // sisakan satu contoh
      remove.set(fn.start, { end: fn.end, name: fn.name, reason: `karantina flood near-duplicate ${fn.name} (grup ${group.length} fungsi)` });
    }
  }
  if (quarantineUnreachable) {
    for (const fn of fns) {
      if (remove.has(fn.start) || reachable.has(fn.name)) continue;
      remove.set(fn.start, { end: fn.end, name: fn.name, reason: `karantina fungsi tak terjangkau dari entry/exports: ${fn.name}` });
    }
  }

  // Deklarasi top-level berisi marker unik BLA (corpus, chaff table, canary
  // honeypot) yang tidak dirujuk kode lain -> karantina. Yang dirujuk
  // (mis. tabel decoder _blaT) dipertahankan demi ekuivalensi runtime.
  if (quarantineUnreachable) {
    const declRe = /(?:^|\n)[ \t]*(?:export\s+)?(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=/g;
    let dm;
    while ((dm = declRe.exec(text)) !== null) {
      const name = dm[1];
      const start = text.indexOf(dm[0].trimStart().startsWith('export') ? 'export' : dm[0].match(/var|let|const/)[0], dm.index);
      // cari akhir statement: ';' pada kedalaman kurung 0
      let depth = 0, end = -1;
      for (let i = dm.index + dm[0].length; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') {
          i++;
          while (i < text.length && text[i] !== c) { if (text[i] === '\\') i++; i++; }
          continue;
        }
        if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) depth--;
        else if (c === ';' && depth === 0) { end = i + 1; break; }
      }
      if (end < 0) continue;
      const stmt = text.slice(start, end);
      if (!hasGroupAMarker(stmt)) continue;
      if ([...remove.keys()].some((s) => s >= start && s < end)) continue;
      const outside = text.slice(0, start) + text.slice(end);
      if (new RegExp(`\\b${name.replace(/\$/g, '\\$')}\\b`).test(outside)) {
        notes.push(`deklarasi bermarker BLA ${name} dirujuk kode lain — dipertahankan`);
        continue;
      }
      remove.set(start, { end, name, reason: `karantina deklarasi bermarker BLA tak terujuk ${name}` });
    }
  }

  let out = text;
  const spans = [...remove.entries()].sort((a, b) => b[0] - a[0]);
  for (const [start, { end, reason, name }] of spans) {
    quarantined.push({ name, code: text.slice(start, end), reason });
    out = out.slice(0, start) + out.slice(end);
    actions.push(reason);
  }
  quarantined.reverse();

  // Honey sourceMappingURL
  out = out.replace(/\/\/[#@]\s*sourceMappingURL=(\S+)\s*$/m, (whole, url) => {
    if (url.startsWith('data:')) {
      const decoded = safeDecodeDataUri(url);
      if (decoded && TEXT_MARKERS.some((mk) => mk.re.test(decoded))) {
        actions.push('lepas inline honey sourceMappingURL');
        return '';
      }
      return whole;
    }
    if (matchNameMarker(url)) {
      actions.push(`lepas sourceMappingURL bermarker (${url})`);
      return '';
    }
    return whole;
  });

  return { text: out, actions, notes, quarantined, removedBytes: text.length - out.length };
}

// ---------- Source map ----------
export function scanSourceMap(text) {
  const findings = [];
  let map;
  try { map = JSON.parse(text); }
  catch (e) {
    findings.push(finding('sourcemap-invalid', 'medium', 'Source map bukan JSON valid', e.message));
    return { findings, map: null, honey: false };
  }
  if (typeof map.mappings !== 'string' || !Array.isArray(map.sources)) {
    findings.push(finding('sourcemap-invalid', 'medium', 'Source map tidak punya mappings/sources yang valid', ''));
    return { findings, map, honey: false };
  }
  let honey = false;
  // Recognizer struktural honey map BLA: sourceRoot scheme custom
  // (enclave://, tee://, sgx://, ...) + sources vocab TEE + mappings degenerate.
  const rootScheme = typeof map.sourceRoot === 'string'
    ? map.sourceRoot.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1]?.toLowerCase() : null;
  const KNOWN_SCHEMES = new Set(['http', 'https', 'file', 'webpack', 'vite', 'parcel', 'turbopack', 'rspack', 'rollup', 'esbuild']);
  const teeSources = map.sources.filter((s) => typeof s === 'string' &&
    /(?:enclave|tee|sgx|nitro|vsock|tpm2|hsm|sealed|ring0|pcr0|attestation)/i.test(s)).length;
  const degenerate = /^AAAA(?:;AA[AC]A)*;?$/.test(map.mappings.trim());
  if (rootScheme && !KNOWN_SCHEMES.has(rootScheme) && teeSources >= 2 && degenerate) {
    honey = true;
    findings.push(finding('honey-sourcemap-structural', 'high', 'Honey source map struktural (pola BLA)',
      `sourceRoot scheme "${rootScheme}://", ${teeSources} sources vocab TEE, mappings degenerate AAAA;AACA;…`));
  }
  for (const src of map.sources) {
    const marker = typeof src === 'string' ? matchNameMarker(src) : null;
    if (marker) {
      honey = true;
      findings.push(finding('honey-sourcemap-source', 'high', 'Source map menunjuk sumber bermarker decoy', src));
    }
  }
  if (Array.isArray(map.sourcesContent)) {
    map.sourcesContent.forEach((content, i) => {
      if (typeof content === 'string' && TEXT_MARKERS.some((mk) => mk.re.test(content))) {
        honey = true;
        findings.push(finding('honey-sourcemap-content', 'high', 'sourcesContent bermarker honey/decoy',
          `sources[${i}] = ${map.sources[i] ?? '?'}`));
      }
    });
  }
  if (Array.isArray(map.names) && map.names.length > 1000) {
    const uniq = new Set(map.names).size;
    if (uniq / map.names.length < 0.2) {
      honey = true;
      findings.push(finding('sourcemap-names-flood', 'medium', 'Flood nama duplikat di source map',
        `${map.names.length} names, hanya ${uniq} unik`));
    }
  }
  if (map.mappings.length > 8 * 1024 * 1024) {
    findings.push(finding('sourcemap-mappings-huge', 'medium', 'mappings source map sangat besar',
      `${(map.mappings.length / 1024 / 1024).toFixed(1)} MiB karakter`));
  }
  return { findings, map, honey };
}

export function cleanSourceMap(text) {
  const { map, honey, findings } = scanSourceMap(text);
  if (!map) return { text: null, actions: ['buang source map tidak valid'], notes: [], dropped: true };
  if (honey) {
    return { text: null, dropped: true, notes: [],
      actions: [`buang honey source map (${findings.filter((f) => f.severity === 'high').length} temuan high)`] };
  }
  return { text, dropped: false, actions: [], notes: ['source map valid dan tidak bermarker — dipertahankan apa adanya'] };
}
