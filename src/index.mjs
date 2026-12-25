// Pipeline inti LensaREA: scan -> clean -> verify -> laporan bukti.
// Original tidak pernah diubah; salinan bersih ditulis ke folder out.
import { readFileSync, writeFileSync, mkdirSync, statSync, readdirSync, existsSync, renameSync, cpSync, realpathSync } from 'node:fs';
import { join, dirname, basename, relative, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { tokenSavings, estimateTokens } from './tokens.mjs';
import { createHash as createHashForCache } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { detectFormat, scoreFindings, verdict, sha256, fmtBytes, finding } from './util.mjs';
import { scanTextMarkers } from './signatures.mjs';
import { scanJs, cleanJs, scanSourceMap, cleanSourceMap } from './formats/js.mjs';
import { scanAsar, cleanAsar } from './formats/asar.mjs';
import { scanWasm, cleanWasm } from './formats/wasm.mjs';
import { scanZip, cleanZip } from './formats/zip.mjs';
import { scanSqlite, cleanSqlite } from './formats/sqlite.mjs';
import { scanGeneric, cleanGeneric, scanDex } from './formats/generic.mjs';

export const VERSION = '1.2.3';

export const FORMAT_LIMITS = {
  js: 'clean: buang fungsi decoy/flood tak terujuk + lepas honey sourceMappingURL; kode decoy yang dirujuk kode asli hanya dilaporkan',
  sourcemap: 'clean: honey map dibuang, map valid dipertahankan',
  asar: 'clean: entri bermarker dibuang, header dibangun ulang kompak; entri unpacked dipertahankan di header',
  wasm: 'clean: custom section bermarker/raksasa tak dikenal dibuang, section lain byte-identik',
  zip: 'clean: entri bermarker/duplikat + trailer dibuang, zip dibangun ulang',
  apk: 'clean: seperti ZIP; signature APK batal — salinan untuk analisis, bukan install',
  sqlite: 'clean: tabel/view/index/trigger bermarker di-drop + VACUUM; isi tabel asli diverifikasi digest',
  dex: 'scan saja di v1 (clean DEX tidak diklaim)',
  png: 'clean: trailer setelah IEND dipotong',
  jpeg: 'clean: trailer setelah EOI terakhir dipotong',
  pdf: 'clean: trailer setelah %%EOF terakhir dipotong',
  json: 'scan marker teks saja',
  unknown: 'scan marker teks saja bila terlihat seperti teks',
};

const SKIP_DIRS = new Set(['node_modules', '.git', '.bla-hardened']);

/** Path kanonis: realpath bila ada, kalau belum ada realpath leluhur terdekat
 * yang ada + sisa path. Menangkal symlink yang menunjuk balik ke target. */
function canonicalPath(p) {
  let cur = resolve(p);
  const rest = [];
  while (!existsSync(cur)) {
    const parent = dirname(cur);
    if (parent === cur) break;
    rest.unshift(basename(cur));
    cur = parent;
  }
  try { cur = realpathSync(cur); } catch { /* pakai resolve apa adanya */ }
  return rest.length ? join(cur, ...rest) : cur;
}

const isInside = (child, parent) => child === parent || child.startsWith(parent + sep);

/**
 * Jaga janji "original tidak pernah diubah" di level library (bukan hanya
 * CLI): folder out tidak boleh sama/di dalam target, dan salinan file
 * tidak boleh menimpa file originalnya sendiri.
 */
export function assertOutSafe(target, outDir) {
  const abs = canonicalPath(target);
  const outAbs = canonicalPath(outDir);
  const st = statSync(abs);
  if (st.isDirectory()) {
    if (isInside(outAbs, abs)) {
      throw new Error('folder out tidak boleh sama/di dalam target (original tidak boleh diubah)');
    }
  } else if (join(outAbs, basename(abs)) === abs || outAbs === abs) {
    throw new Error('folder out akan menimpa file original (original tidak boleh diubah)');
  }
  return { abs, outAbs };
}

function walk(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walk(join(dir, entry.name), base, out);
    } else if (entry.isFile()) {
      out.push(relative(base, join(dir, entry.name)));
      if (out.length > 5000) return out;
    }
  }
  return out;
}

export async function scanBuffer(buf, name, filePath = null) {
  const format = detectFormat(buf, name);
  let findings = [];
  switch (format) {
    case 'js': findings = scanJs(buf.toString('utf8')).findings; break;
    case 'sourcemap': findings = scanSourceMap(buf.toString('utf8')).findings; break;
    case 'asar': findings = scanAsar(buf).findings; break;
    case 'wasm': findings = scanWasm(buf).findings; break;
    case 'zip': findings = scanZip(buf).findings; break;
    case 'apk': findings = scanZip(buf, { isApk: true }).findings; break;
    case 'sqlite':
      findings = filePath ? (await scanSqlite(filePath)).findings
        : [finding('sqlite-needs-path', 'low', 'Scan SQLite butuh path file', '')];
      break;
    case 'dex': findings = scanDex(buf).findings; break;
    case 'png': case 'jpeg': case 'pdf': findings = scanGeneric(buf, format).findings; break;
    default: {
      const head = buf.subarray(0, Math.min(buf.length, 512 * 1024));
      if (!head.includes(0)) findings = scanTextMarkers(head.toString('utf8'));
    }
  }
  const score = scoreFindings(findings);
  return { format, size: buf.length, sha256: sha256(buf), score, verdict: verdict(score), findings };
}

export async function scanPath(target) {
  const abs = resolve(target);
  const st = statSync(abs);
  if (!st.isDirectory()) {
    const buf = readFileSync(abs);
    return { target: abs, kind: 'file', ...(await scanBuffer(buf, basename(abs), abs)) };
  }
  const files = [];
  for (const rel of walk(abs)) {
    const p = join(abs, rel);
    const buf = readFileSync(p);
    files.push({ path: rel, ...(await scanBuffer(buf, rel, p)) });
  }
  const score = files.reduce((m, f) => Math.max(m, f.score), 0);
  return { target: abs, kind: 'directory', files, score, verdict: verdict(score),
    totalFindings: files.reduce((n, f) => n + f.findings.length, 0) };
}

function nodeCheck(file) {
  const r = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  return { ok: r.status === 0, error: r.status === 0 ? null : (r.stderr || '').split('\n').slice(0, 3).join(' ') };
}

/**
 * Clean satu file ke outPath. Mengembalikan hasil lengkap untuk laporan.
 * Gate fail-closed: bila clean/verify gagal (atau format scan-saja yang
 * terindikasi hardening), reaPath = null — REA/agent TIDAK boleh jatuh ke
 * artefak mentah dan membakar token, kecuali opts.allowRaw eksplisit.
 */
export async function cleanFile(inputPath, outPath, opts = {}) {
  if (canonicalPath(outPath) === canonicalPath(inputPath)) {
    throw new Error('outPath sama dengan file original (original tidak boleh diubah)');
  }
  const buf = readFileSync(inputPath);
  const scan = await scanBuffer(buf, basename(inputPath), inputPath);
  const result = {
    input: resolve(inputPath), output: null, format: scan.format,
    sizeBefore: buf.length, sizeAfter: null,
    sha256Before: scan.sha256, sha256After: null,
    score: scan.score, verdict: scan.verdict, findings: scan.findings,
    actions: [], notes: [], verification: {}, status: 'copied',
    limit: FORMAT_LIMITS[scan.format] ?? FORMAT_LIMITS.unknown,
    reaPath: resolve(inputPath),
    gateBlocked: false, quarantine: null, tokens: null,
  };
  const setTokens = () => {
    result.tokens = tokenSavings(result.sizeBefore, result.sizeAfter ?? result.sizeBefore, scan.format);
  };
  const writeQuarantine = (quarantined) => {
    if (!quarantined?.length) return;
    const qDir = opts.quarantineDir ?? join(dirname(outPath), 'quarantine');
    mkdirSync(qDir, { recursive: true });
    const qPath = join(qDir, basename(inputPath) + '.quarantine.txt');
    writeFileSync(qPath,
      '// KARANTINA LensaREA — kode decoy/tak terjangkau. JANGAN diberikan ke agent/REA.\n' +
      quarantined.map((q) => `\n// --- ${q.from ? q.from + ': ' : ''}${q.reason} ---\n${q.code}\n`).join(''));
    result.quarantine = resolve(qPath);
    result.notes.push(`${quarantined.length} potong kode dikarantina di quarantine/ (JANGAN dibaca agent/REA)`);
  };
  mkdirSync(dirname(outPath), { recursive: true });

  const finish = (data, status) => {
    writeFileSync(outPath, data);
    result.output = resolve(outPath);
    result.sizeAfter = data.length;
    result.sha256After = sha256(data);
    result.status = status;
    result.reaPath = resolve(outPath);
    setTokens();
    return result;
  };
  const fail = (reason) => {
    result.status = 'failed';
    if (opts.allowRaw) {
      result.notes.push(`clean GAGAL: ${reason} — --allow-raw aktif, REA membaca original mentah (token tidak terlindungi)`);
      result.reaPath = resolve(inputPath);
    } else {
      result.notes.push(`clean GAGAL: ${reason} — GATE DITUTUP (fail-closed), REA tidak dijalankan pada artefak mentah. Pakai --allow-raw bila memang sengaja.`);
      result.reaPath = null;
      result.gateBlocked = true;
    }
    setTokens();
    if (existsSync(outPath)) {
      const failedPath = outPath + '.lensa-failed';
      renameSync(outPath, failedPath);
      result.output = resolve(failedPath);
    }
    return result;
  };

  try {
    switch (scan.format) {
      case 'js': {
        const { text, actions, notes, quarantined } = cleanJs(buf.toString('utf8'),
          { quarantineUnreachable: scan.score >= 30 });
        result.actions = actions; result.notes = notes;
        writeQuarantine(quarantined);
        const data = Buffer.from(text, 'utf8');
        finish(data, actions.length ? 'cleaned' : 'copied');
        if (/\.(mjs|cjs|js)$/i.test(inputPath)) {
          const check = nodeCheck(outPath);
          result.verification.nodeCheck = check.ok;
          if (!check.ok) return fail(`node --check gagal: ${check.error}`);
        } else {
          result.verification.nodeCheck = 'dilewati (bukan .js/.mjs/.cjs)';
        }
        return result;
      }
      case 'sourcemap': {
        const { text, actions, notes, dropped } = cleanSourceMap(buf.toString('utf8'));
        result.actions = actions; result.notes = notes;
        if (dropped) {
          result.status = 'dropped';
          result.sizeAfter = 0;
          result.verification.honeyMapDropped = true;
          result.reaPath = dirname(resolve(outPath)); // folder salinan bersih, map honey tidak ada di sana
          setTokens();
          return result;
        }
        result.verification.sourceMapValid = true;
        return finish(Buffer.from(text, 'utf8'), 'copied');
      }
      case 'asar': {
        const r = cleanAsar(buf);
        result.actions = r.actions;
        writeQuarantine(r.quarantined);
        result.verification = { ...r.verification, headerBefore: r.headerBefore, headerAfter: r.headerAfter,
          keptEntries: r.keptPaths.length,
          underReaCaps: { asarHeaderUnder16MiB: r.headerAfter < 16 * 1024 * 1024 } };
        finish(r.data, r.actions.length ? 'cleaned' : 'copied');
        if (!r.verification.entryListMatch || !r.verification.entryContentHashMatch) {
          return fail('verifikasi daftar entri/hash isi ASAR tidak cocok');
        }
        return result;
      }
      case 'wasm': {
        const r = cleanWasm(buf);
        result.actions = r.actions;
        result.verification = r.verification;
        finish(r.data, r.actions.length ? 'cleaned' : 'copied');
        if (!r.verification.wasmValidate) return fail('WebAssembly.validate gagal pada salinan bersih');
        return result;
      }
      case 'zip': case 'apk': {
        const r = cleanZip(buf, { isApk: scan.format === 'apk' });
        result.actions = r.actions;
        writeQuarantine(r.quarantined);
        result.verification = { ...r.verification, keptEntries: r.keptPaths.length };
        if (scan.format === 'apk') result.notes.push('signature APK batal pada salinan bersih — untuk analisis saja, bukan install');
        finish(r.data, r.actions.length ? 'cleaned' : 'copied');
        if (!r.verification.entryListMatch || !r.verification.entryContentHashMatch) {
          return fail('verifikasi daftar entri/hash isi ZIP tidak cocok');
        }
        return result;
      }
      case 'sqlite': {
        const r = await cleanSqlite(inputPath, outPath);
        result.actions = r.actions;
        result.verification = r.verification;
        const data = readFileSync(outPath);
        result.output = resolve(outPath);
        result.sizeAfter = data.length;
        result.sha256After = sha256(data);
        result.status = r.actions.length ? 'cleaned' : 'copied';
        result.reaPath = resolve(outPath);
        setTokens();
        if (!r.verification.keptTableDigestMatch) return fail('digest tabel asli SQLite berubah setelah clean');
        return result;
      }
      case 'png': case 'jpeg': case 'pdf': {
        const r = cleanGeneric(buf, scan.format);
        result.actions = r.actions;
        result.verification = r.verification;
        return finish(Buffer.from(r.data), r.actions.length ? 'cleaned' : 'copied');
      }
      case 'dex': {
        result.status = 'scan-only';
        result.sizeAfter = buf.length;
        result.sha256After = scan.sha256;
        if (scan.score >= 30 && !opts.allowRaw) {
          result.gateBlocked = true;
          result.reaPath = null;
          result.notes.push('DEX terindikasi hardening tapi v1 hanya scan — GATE DITUTUP agar token tidak terbakar membaca mentah. Pakai --allow-raw bila sengaja, atau analisis lewat summary.md.');
        } else {
          result.notes.push('DEX hanya di-scan; salinan tidak dibuat, REA membaca original');
        }
        setTokens();
        return result;
      }
      default: {
        if (scan.score >= 30 && !opts.allowRaw) {
          result.status = 'scan-only';
          result.sizeAfter = buf.length;
          result.sha256After = scan.sha256;
          result.gateBlocked = true;
          result.reaPath = null;
          result.notes.push('format tanpa cleaner khusus tapi terindikasi hardening — GATE DITUTUP agar salinan mentah tidak dibaca agent. Pakai --allow-raw bila sengaja.');
          setTokens();
          return result;
        }
        result.notes.push('format tidak punya cleaner khusus — disalin apa adanya (skor rendah)');
        return finish(buf, 'copied');
      }
    }
  } catch (e) {
    return fail(e.message);
  }
}

function cacheKeyFor(abs, st, opts) {
  const h = createHashForCache('sha256');
  if (!st.isDirectory()) h.update(readFileSync(abs));
  else for (const rel of walk(abs)) { h.update(rel); h.update(readFileSync(join(abs, rel))); }
  h.update(`|name=${basename(abs)}|allowRaw=${!!opts.allowRaw}|budget=${opts.budget ?? ''}|v=${VERSION}|schema=3`);
  return h.digest('hex');
}
/**
 * Clean file atau direktori ke outDir. Tulis report.json, report.md, dan
 * summary.md (ringkas, untuk dibaca agent DULU). Gate fail-closed:
 * report.gateBlocked=true dan reaPath=null bila ada clean/verify gagal
 * tanpa --allow-raw. Cache berdasarkan sha256 artefak.
 */
export async function cleanPath(target, outDir, opts = {}) {
  const { abs, outAbs } = assertOutSafe(target, outDir);
  const st = statSync(abs);

  // --- Cache hash: artefak sama tidak diulang, mentah tidak dibaca ulang
  // untuk analisis (hanya di-hash lokal, nol token).
  const cacheRoot = opts.cacheDir ?? join(homedir(), '.cache', 'lensa-rea');
  const useCache = opts.cache !== false;
  let cacheDir = null;
  if (useCache) {
    cacheDir = join(cacheRoot, cacheKeyFor(abs, st, opts));
    if (existsSync(join(cacheDir, 'report.json'))) {
      mkdirSync(outAbs, { recursive: true });
      cpSync(cacheDir, outAbs, { recursive: true });
      const report = JSON.parse(readFileSync(join(outAbs, 'report.json'), 'utf8'));
      const oldTarget = report.target;
      const oldOut = report.outDir;
      const rewrite = (p) => {
        if (typeof p !== 'string') return p;
        if (oldOut && p.startsWith(oldOut)) return outAbs + p.slice(oldOut.length);
        if (p.startsWith(cacheDir)) return outAbs + p.slice(cacheDir.length);
        if (oldTarget && p.startsWith(oldTarget)) return abs + p.slice(oldTarget.length);
        return p;
      };
      report.target = abs;
      report.outDir = outAbs;
      report.cacheHit = true;
      for (const r of report.results) {
        r.input = rewrite(r.input);
        r.output = rewrite(r.output); r.reaPath = rewrite(r.reaPath); r.quarantine = rewrite(r.quarantine);
      }
      report.reaPath = rewrite(report.reaPath);
      if (report.focusView) report.focusView.path = rewrite(report.focusView.path);
      writeFileSync(join(outAbs, 'summary.md'), renderSummaryMd(report));
      writeFileSync(join(outAbs, 'report.md'), renderReportMd(report));
      writeFileSync(join(outAbs, 'report.json'), JSON.stringify(report, null, 2));
      return report;
    }
  }

  mkdirSync(outAbs, { recursive: true });
  const quarantineDir = join(outAbs, 'quarantine');
  // Pohon bersih direktori tinggal di out/clean/ SENDIRI: reaPath tidak
  // boleh menunjuk folder yang juga berisi quarantine/, summary, report —
  // REA yang menganalisis direktori akan membaca decoy karantina.
  const cleanRoot = st.isDirectory() ? join(outAbs, 'clean') : outAbs;
  const results = [];
  if (!st.isDirectory()) {
    results.push(await cleanFile(abs, join(outAbs, basename(abs)), { ...opts, quarantineDir }));
  } else {
    for (const rel of walk(abs)) {
      results.push(await cleanFile(join(abs, rel), join(cleanRoot, rel), { ...opts, quarantineDir }));
    }
  }
  const gateBlocked = results.some((r) => r.gateBlocked);
  const report = {
    tool: 'LensaREA', version: VERSION, generatedAt: new Date().toISOString(),
    target: abs, outDir: outAbs, cacheHit: false,
    allowRaw: !!opts.allowRaw, budget: opts.budget ?? null, gateBlocked,
    summary: {
      files: results.length,
      cleaned: results.filter((r) => r.status === 'cleaned').length,
      copied: results.filter((r) => r.status === 'copied').length,
      dropped: results.filter((r) => r.status === 'dropped').length,
      failed: results.filter((r) => r.status === 'failed').length,
      scanOnly: results.filter((r) => r.status === 'scan-only').length,
      sizeBefore: results.reduce((n, r) => n + r.sizeBefore, 0),
      sizeAfter: results.reduce((n, r) => n + (r.sizeAfter ?? 0), 0),
      maxScore: results.reduce((m, r) => Math.max(m, r.score), 0),
      tokensBefore: results.reduce((n, r) => n + (r.tokens?.tokensBefore ?? 0), 0),
      tokensAfter: results.reduce((n, r) => n + (r.tokens?.tokensAfter ?? 0), 0),
    },
    results,
    focusView: null,
    reaPath: null,
  };
  report.summary.tokensSavedPct = report.summary.tokensBefore > 0
    ? Math.max(0, Math.round((1 - report.summary.tokensAfter / report.summary.tokensBefore) * 100)) : 0;

  // Path yang harus dibaca REA: salinan bersih; null bila gate tertutup.
  report.reaPath = gateBlocked ? null : (st.isDirectory() ? join(outAbs, 'clean') : results[0].reaPath);

  // --- Budget token: salinan bersih masih di atas budget -> focus view.
  if (opts.budget && !gateBlocked && report.summary.tokensAfter > opts.budget) {
    report.focusView = buildFocusView(report, outAbs, opts.budget);
    report.reaPath = report.focusView.path;
  } else if (!gateBlocked && report.summary.tokensAfter > 20000) {
    // Salinan bersih masih besar (decoy teranyam ke kode asli, mis. tarpit
    // BLA multi-file): buat focus view pendamping agar agent tidak membaca
    // salinan bersih utuh ke konteks. reaPath tetap salinan bersih untuk REA.
    report.focusView = buildFocusView(report, outAbs, 4000);
    report.focusView.auto = true;
  }

  writeFileSync(join(outAbs, 'summary.md'), renderSummaryMd(report));
  writeFileSync(join(outAbs, 'report.json'), JSON.stringify(report, null, 2));
  writeFileSync(join(outAbs, 'report.md'), renderReportMd(report));

  if (useCache && cacheDir) {
    try { mkdirSync(cacheDir, { recursive: true }); cpSync(outAbs, cacheDir, { recursive: true }); }
    catch { /* cache gagal bukan kegagalan clean */ }
  }
  return report;
}

/** Focus view: hanya entrypoint/exports/string penting ter-cap + struktur. */
function buildFocusView(report, outAbs, budget) {
  const dir = join(outAbs, 'focus-view');
  mkdirSync(dir, { recursive: true });
  const charCap = Math.max(2000, budget * 4);
  const lines = [
    '# Focus view LensaREA (mode budget)',
    '',
    `Salinan bersih masih ~${report.summary.tokensAfter} token estimasi, di atas budget ${budget}.`,
    'Yang masuk konteks agent hanya ringkasan ini; sisanya dikarantina di folder out (jangan dibaca mentah).',
    '',
  ];
  for (const r of report.results) {
    lines.push(`## ${basename(r.input)} (${r.format}, skor ${r.score}/100, ${r.status})`);
    if (r.format === 'js' && r.output && existsSync(r.output)) {
      const text = readFileSync(r.output, 'utf8').slice(0, 512 * 1024);
      const exports = [...text.matchAll(/export\s+(?:default\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
      const fns = [...text.matchAll(/(?:^|\n)\s*(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(([^)]*)\)/g)]
        .map((m) => `${m[1]}(${m[2]})`);
      const strings = [...text.matchAll(/'([^'\n]{4,80})'|"([^"\n]{4,80})"/g)]
        .map((m) => m[1] ?? m[2]).filter((s) => !s.includes(' ')).slice(0, 40);
      if (exports.length) lines.push(`- exports: ${exports.join(', ')}`);
      if (fns.length) lines.push(`- fungsi terjangkau: ${fns.slice(0, 60).join(', ')}`);
      if (strings.length) lines.push(`- string penting: ${strings.join(' | ')}`);
    }
    if (r.verification?.keptEntries) lines.push(`- entri asli dipertahankan: ${r.verification.keptEntries}`);
    for (const a of r.actions.slice(0, 10)) lines.push(`- dibuang: ${a}`);
    lines.push('');
  }
  let content = lines.join('\n');
  if (content.length > charCap) content = content.slice(0, charCap) + '\n…(dipotong sesuai budget)\n';
  writeFileSync(join(dir, 'FOCUS.md'), content);
  return { path: dir, tokensEstimate: estimateTokens(content.length, 'js'), budget };
}

/** summary.md ringkas (target <= ~2.000 token) — dibaca agent DULU. */
export function renderSummaryMd(report) {
  const s = report.summary;
  const lines = [
    `# Summary LensaREA — ${basename(report.target)}`,
    '',
    `> Agent: baca file ini DULU. DILARANG membaca artefak mentah, folder quarantine/, atau decoy apa pun — itu yang membakar token dan mengecoh analisis.`,
    '',
    `- Verdict: skor hardening tertinggi **${s.maxScore}/100** · gate: **${report.gateBlocked ? 'DITUTUP (fail-closed, REA tidak dijalankan pada mentah)' : 'terbuka, REA membaca salinan bersih'}**`,
    `- Ukuran: ${fmtBytes(s.sizeBefore)} → ${fmtBytes(s.sizeAfter)} · estimasi token: ~${s.tokensBefore} → ~${s.tokensAfter} (**hemat ~${s.tokensSavedPct}%**, heuristik bytes/4 teks, bytes/3 biner)`,
    `- File: ${s.files} (${s.cleaned} dibersihkan, ${s.copied} disalin, ${s.dropped} honey dibuang, ${s.failed} gagal, ${s.scanOnly} scan-saja)${report.cacheHit ? ' · cache hit' : ''}`,
    `- Path untuk REA: ${report.reaPath ?? '(tidak ada — gate tertutup)'}`,
    ...(s.tokensAfter > 20000 && !report.gateBlocked ? [
      `- PERINGATAN: salinan bersih masih ~${s.tokensAfter} token estimasi (decoy teranyam ke kode asli belum semua terbuang). Agent JANGAN membaca salinan bersih utuh; baca summary ini + focus-view/FOCUS.md, dan biarkan REA yang menganalisis salinan bersih. Pakai --budget untuk memaksa focus view sebagai satu-satunya yang masuk konteks.`,
    ] : []),
    '',
  ];
  for (const r of report.results) {
    if (!r.findings.length && r.status === 'copied') continue;
    lines.push(`## ${basename(r.input)} (${r.format}, skor ${r.score}, ${r.status})`);
    for (const f of r.findings.slice(0, 8)) lines.push(`- temuan [${f.severity}] ${f.title}`);
    for (const a of r.actions.slice(0, 8)) lines.push(`- dibuang: ${a}`);
    if (r.actions.length > 8) lines.push(`- …dan ${r.actions.length - 8} aksi lain (lihat report.md)`);
    const v = Object.entries(r.verification).filter(([k]) => k !== 'keptTables');
    if (v.length) lines.push(`- verifikasi: ${v.map(([k, val]) => `${k}=${JSON.stringify(val)}`).join(', ')}`);
    for (const n of r.notes) {
      const safe = n.split(report.target).join(basename(report.target))
        .replace(/\/[^\s]*\/quarantine\/[^\s]*/g, 'quarantine/ (jangan dibaca)');
      lines.push(`- unknown/catatan: ${safe}`);
    }
    lines.push('');
  }
  let content = lines.join('\n');
  const cap = 2000 * 4;
  if (content.length > cap) content = content.slice(0, cap) + '\n…(summary dipotong ~2.000 token; detail di report.md)\n';
  return content;
}

export function renderReportMd(report) {
  const s = report.summary;
  const lines = [
    `# Laporan LensaREA v${report.version}`,
    '',
    `- Target: \`${report.target}\``,
    `- Folder salinan bersih: \`${report.outDir}\``,
    `- Dibuat: ${report.generatedAt}`,
    `- Ringkasan: ${s.files} file — ${s.cleaned} dibersihkan, ${s.copied} disalin, ${s.dropped} dibuang (honey), ${s.failed} gagal, ${s.scanOnly} scan-saja`,
    `- Ukuran total: ${fmtBytes(s.sizeBefore)} → ${fmtBytes(s.sizeAfter)}`,
    `- Estimasi token (heuristik): ~${s.tokensBefore ?? '?'} → ~${s.tokensAfter ?? '?'} (hemat ~${s.tokensSavedPct ?? 0}%)`,
    `- Skor indikasi hardening tertinggi: ${s.maxScore}/100 · gate: ${report.gateBlocked ? 'DITUTUP (fail-closed)' : 'terbuka'}`,
    '',
    '> Original tidak pernah diubah. Salinan bersih hanya untuk artefak milik sendiri / yang berizin dianalisis.',
    '',
  ];
  for (const r of report.results) {
    lines.push(`## ${r.input}`, '');
    lines.push(`- Format: ${r.format} · status: **${r.status}** · skor: ${r.score}/100 (${r.verdict})`);
    lines.push(`- Ukuran: ${fmtBytes(r.sizeBefore)} → ${r.sizeAfter === null ? '—' : fmtBytes(r.sizeAfter)}`);
    lines.push(`- sha256 sebelum: \`${r.sha256Before}\``);
    if (r.sha256After) lines.push(`- sha256 sesudah: \`${r.sha256After}\``);
    lines.push(`- Batas format: ${r.limit}`);
    if (r.findings.length) {
      lines.push('', 'Temuan:');
      for (const f of r.findings) lines.push(`- [${f.severity}] ${f.title} — ${f.evidence}`);
    }
    if (r.actions.length) {
      lines.push('', 'Aksi pembersihan:');
      for (const a of r.actions) lines.push(`- ${a}`);
    }
    if (Object.keys(r.verification).length) {
      lines.push('', `Verifikasi: \`${JSON.stringify(r.verification)}\``);
    }
    for (const n of r.notes) lines.push(`- Catatan: ${n}`);
    lines.push('');
  }
  return lines.join('\n');
}
