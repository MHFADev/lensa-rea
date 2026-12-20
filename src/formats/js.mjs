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

// ---------- MBA constant folding ----------
// BLA meng-encode konstanta numerik sebagai ekspresi Math.imul murni
// (tanpa variabel). Ekspresi seperti itu terbukti konstan: nilainya bisa
// dihitung statis dan diganti literalnya tanpa mengubah semantik.
// Parser recursive-descent kecil — TIDAK memakai eval.
function evalConstExpr(src) {
  const tokens = src.match(/Math\.imul|0[xX][0-9a-fA-F]+|\d+(?:\.\d+)?|>>>|>>|<<|[()+\-*/^&|~%,]/g);
  if (!tokens || tokens.join('').replace(/\s/g, '') !== src.replace(/\s/g, '')) return null;
  let pos = 0;
  const peek = () => tokens[pos];
  function parseExpr() { // |
    let v = parseXor();
    while (peek() === '|') { pos++; v = v | parseXor(); }
    return v;
  }
  function parseXor() {
    let v = parseAnd();
    while (peek() === '^') { pos++; v = v ^ parseAnd(); }
    return v;
  }
  function parseAnd() {
    let v = parseShift();
    while (peek() === '&') { pos++; v = v & parseShift(); }
    return v;
  }
  function parseShift() {
    let v = parseAdd();
    while (['<<', '>>', '>>>'].includes(peek())) {
      const op = tokens[pos++];
      const r = parseAdd();
      v = op === '<<' ? v << r : op === '>>' ? v >> r : v >>> r;
    }
    return v;
  }
  function parseAdd() {
    let v = parseMul();
    while (peek() === '+' || peek() === '-') {
      const op = tokens[pos++];
      const r = parseMul();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  function parseMul() {
    let v = parseUnary();
    while (peek() === '*' || peek() === '%' || peek() === '/') {
      const op = tokens[pos++];
      const r = parseUnary();
      v = op === '*' ? v * r : op === '%' ? v % r : v / r;
    }
    return v;
  }
  function parseUnary() {
    if (peek() === '-') { pos++; return -parseUnary(); }
    if (peek() === '~') { pos++; return ~parseUnary(); }
    if (peek() === '+') { pos++; return +parseUnary(); }
    return parsePrimary();
  }
  function parsePrimary() {
    const t = tokens[pos++];
    if (t === '(') { const v = parseExpr(); if (tokens[pos++] !== ')') throw new Error('paren'); return v; }
    if (t === 'Math.imul') {
      if (tokens[pos++] !== '(') throw new Error('imul');
      const a = parseExpr();
      if (tokens[pos++] !== ',') throw new Error('imul,');
      const b = parseExpr();
      if (tokens[pos++] !== ')') throw new Error('imul)');
      return Math.imul(a, b);
    }
    const num = Number(t);
    if (Number.isNaN(num)) throw new Error('num');
    return num;
  }
  try {
    const v = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(v)) return null;
    return v;
  } catch { return null; }
}

/**
 * Lipat ekspresi MBA murni-konstan (mengandung Math.imul, tanpa variabel)
 * menjadi literal nilainya. Mengembalikan {text, folded}.
 */
export function foldMbaConstants(text) {
  let folded = 0;
  let out = '';
  let i = 0;
  const allowed = /[0-9a-fA-FxX.,()+\-*/^&|<>~% \t]/;
  while (i < text.length) {
    const idx = text.indexOf('Math.imul(', i);
    if (idx < 0) { out += text.slice(i); break; }
    // perluas span ke kiri/kanan selama karakter aritmetika konstan
    let start = idx;
    while (start > i && allowed.test(text[start - 1]) && !/[0-9a-fA-FxX.]/.test(text[start - 1])) start--;
    // span kiri hanya operator/kurung; jangan telan identifier
    let end = idx;
    let depth = 0;
    while (end < text.length) {
      const c = text[end];
      if (text.startsWith('Math.imul', end)) { end += 9; continue; }
      if (!allowed.test(c)) break;
      if (c === '(') depth++;
      else if (c === ')') { if (depth === 0) break; depth--; }
      end++;
    }
    const span = text.slice(start, end).trim();
    const value = span.includes('Math.imul') ? evalConstExpr(span) : null;
    if (value === null || !Number.isInteger(value)) {
      out += text.slice(i, idx + 10);
      i = idx + 10;
      continue;
    }
    out += text.slice(i, start) + `(${value})`;
    i = end;
    folded++;
  }
  return { text: out, folded };
}

/**
 * BLA mengikat decoy ke kode asli lewat rantai `decoyFn.length >= 0 && ...`
 * di ekspresi seed, supaya reachability menganggap decoy terjangkau.
 * Untuk fungsi terdeklarasi, `fn.length >= 0` selalu true — menggantinya
 * dengan `true` terbukti tidak mengubah semantik dan melepas ikatannya.
 */
export function stripFunctionLengthGuards(text, fns = listFunctions(text)) {
  let stripped = 0;
  let out = text;
  for (const fn of fns) {
    const re = new RegExp(`\\b${fn.name.replace(/\$/g, '\\$')}\\.length\\s*>=\\s*0\\b`, 'g');
    out = out.replace(re, () => { stripped++; return 'true'; });
  }
  return { text: out, stripped };
}

/**
 * `typeof declaredFn === "function"` selalu true (dan perbandingan tipe
 * lain selalu false) untuk deklarasi fungsi yang terlihat. Melipatnya
 * melepas ikatan tekstual decoy tanpa mengubah semantik.
 */
export function foldTypeofFunctionGuards(text, fns = listFunctions(text)) {
  let folded = 0;
  let out = text;
  for (const fn of fns) {
    const name = fn.name.replace(/\$/g, '\\$');
    const re = new RegExp(`typeof\\s+${name}\\s*(===|!==|==|!=)\\s*["'](function|number|string|object|undefined|boolean|symbol|bigint)["']`, 'g');
    out = out.replace(re, (whole, op, type) => {
      folded++;
      const isFn = type === 'function';
      const eq = op === '===' || op === '==';
      return String(eq ? isFn : !isFn);
    });
  }
  return { text: out, folded };
}

export function cleanJs(text, { quarantineUnreachable = false } = {}) {
  const actions = [];
  const notes = [];
  const quarantined = [];
  if (quarantineUnreachable) {
    const guards = stripFunctionLengthGuards(text);
    if (guards.stripped) {
      text = guards.text;
      actions.push(`lepas ${guards.stripped} ikatan decoy fn.length>=0 (selalu true, semantik sama)`);
    }
    const typeofGuards = foldTypeofFunctionGuards(text);
    if (typeofGuards.folded) {
      text = typeofGuards.text;
      actions.push(`lipat ${typeofGuards.folded} guard typeof fungsi terdeklarasi jadi konstanta`);
    }
  }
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

  if (quarantineUnreachable) {
    const mba = foldMbaConstants(out);
    if (mba.folded) {
      out = mba.text;
      actions.push(`lipat ${mba.folded} ekspresi MBA murni-konstan jadi literal`);
    }
  }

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
