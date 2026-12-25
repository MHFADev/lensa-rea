#!/usr/bin/env -S node --no-warnings
// LensaREA CLI — pre-token gate pendukung REA: scan -> clean -> verify
// SEBELUM REA/agent menyentuh artefak. Fail-closed: clean gagal = berhenti,
// bukan jatuh ke artefak mentah. Untuk artefak milik sendiri/berizin.
import { existsSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { scanPath, cleanPath, VERSION } from '../src/index.mjs';
import { shimInstall, shimUninstall, shimStatus, shimRun, DEFAULT_SHIM_DIR } from '../src/shim.mjs';
import { runMcpServer } from '../src/mcp.mjs';
import { runSetup, setupReport } from '../src/setup.mjs';
import { fmtBytes } from '../src/util.mjs';
import { estimateTokens } from '../src/tokens.mjs';

const HELP = `LensaREA v${VERSION} — pre-token gate pendukung REA melawan hardening anti-agent (BLA)
Untuk artefak milik sendiri / yang berizin kamu analisis (audit keamanan,
verifikasi build sendiri, interoperabilitas). Original tidak pernah diubah.
Prinsip: REA/agent tidak pernah membaca artefak mentah sebelum scan+clean+
verify lolos. Clean gagal = BERHENTI (fail-closed), kecuali --allow-raw.

Pemakaian:
  lensa scan <file|dir> [--json]
      Skor indikasi BLA 0-100 + temuan berbukti + estimasi token.
  lensa clean <file|dir> --out <dir> [--budget <token>] [--allow-raw] [--no-cache] [--json]
      Salinan bersih siap-REA + summary.md (baca dulu) + report.json/md.
      --budget: salinan bersih di atas budget -> focus view ringkas.
  lensa rea <artifact> [--out <dir>] [--budget <token>] [--allow-raw] -- <args REA...>
      Gate dulu, lalu REA asli pada salinan bersih. {file} diganti path
      bersih; tanpa placeholder ditambahkan sebagai argumen terakhir.
      Contoh: lensa rea app.asar -- analyze-javascript-application {file} --detail summary
  lensa shim install|uninstall|status [--dir <dir>] [--rea-bin <path>]
      Shim "rea" di folder khusus: cegat perintah analisis, bersihkan dulu.
      Shell profile tidak diubah; taruh folder shim di depan PATH sendiri.
  lensa setup
      Daftarkan skill ke agent terdeteksi + snippet config MCP.
  lensa mcp
      MCP server stdio (tools: lensa_scan, lensa_clean, lensa_summary).
  lensa --version | --help
`;

function printScan(report) {
  if (report.kind === 'file') {
    console.log(`${report.target}`);
    console.log(`  format ${report.format} · ${fmtBytes(report.size)} · ~${estimateTokens(report.size, report.format)} token estimasi · skor ${report.score}/100 — ${report.verdict}`);
    for (const f of report.findings) console.log(`  [${f.severity}] ${f.title} — ${f.evidence}`);
    if (!report.findings.length) console.log('  tidak ada temuan');
    return;
  }
  console.log(`${report.target} (direktori, ${report.files.length} file)`);
  console.log(`  skor tertinggi ${report.score}/100 — ${report.verdict} · total ${report.totalFindings} temuan`);
  for (const file of report.files) {
    if (!file.findings.length) continue;
    console.log(`  ${file.path} [${file.format}] skor ${file.score}/100`);
    for (const f of file.findings) console.log(`    [${f.severity}] ${f.title} — ${f.evidence}`);
  }
}

function printClean(report) {
  const s = report.summary;
  console.log(`LensaREA clean: ${s.files} file — ${s.cleaned} dibersihkan, ${s.copied} disalin, ` +
    `${s.dropped} dibuang (honey), ${s.failed} gagal, ${s.scanOnly} scan-saja${report.cacheHit ? ' (cache hit)' : ''}`);
  console.log(`  ukuran ${fmtBytes(s.sizeBefore)} → ${fmtBytes(s.sizeAfter)} · estimasi token ~${s.tokensBefore} → ~${s.tokensAfter} (hemat ~${s.tokensSavedPct}%) · skor tertinggi ${s.maxScore}/100`);
  for (const r of report.results) {
    if (r.status === 'copied' && !r.findings.length) continue;
    console.log(`  [${r.status}] ${r.input} (${r.format}, skor ${r.score}) ${fmtBytes(r.sizeBefore)} → ${r.sizeAfter === null ? '—' : fmtBytes(r.sizeAfter)}`);
    for (const a of r.actions.slice(0, 12)) console.log(`      - ${a}`);
    if (r.actions.length > 12) console.log(`      - …dan ${r.actions.length - 12} aksi lain`);
    for (const n of r.notes) console.log(`      ! ${n}`);
  }
  if (report.focusView) console.log(`  focus view (budget ${report.focusView.budget}): ${report.focusView.path}`);
  console.log(`  summary (baca dulu): ${join(report.outDir, 'summary.md')}`);
  console.log(`  laporan lengkap: ${join(report.outDir, 'report.md')}`);
  console.log(report.gateBlocked
    ? '  GATE DITUTUP (fail-closed): REA tidak boleh membaca artefak mentah. Pakai --allow-raw bila sengaja.'
    : `  path untuk REA: ${report.reaPath}`);
}

function findRea() {
  if (process.env.LENSA_REA_BIN) return process.env.LENSA_REA_BIN;
  const candidates = [join(homedir(), '.local/bin/rea'), 'rea'];
  for (const c of candidates) {
    if (c.includes('/') && !existsSync(c)) continue;
    const r = spawnSync(c, ['--version'], { encoding: 'utf8' });
    if (r.status === 0) return c;
  }
  return null;
}

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '--help' || cmd === '-h') { console.log(HELP); return 0; }
  if (cmd === '--version' || cmd === '-v') { console.log(`lensa ${VERSION} (LensaREA)`); return 0; }
  if (cmd === 'mcp') { runMcpServer(); return new Promise(() => {}); }
  if (cmd === 'setup') { console.log(setupReport(runSetup())); return 0; }
  if (cmd === 'shim-run') {
    const args = rest[0] === '--' ? rest.slice(1) : rest;
    return shimRun(args);
  }
  if (cmd === 'shim') {
    const sub = rest[0];
    let dir = DEFAULT_SHIM_DIR, reaBin = null;
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--dir') dir = resolve(rest[++i]);
      else if (rest[i] === '--rea-bin') reaBin = rest[++i];
    }
    if (sub === 'install') {
      const r = shimInstall({ dir, reaBin });
      console.log(`Shim REA terpasang di ${r.dir} (REA asli: ${r.realRea})`);
      if (!r.inPath) console.log(`Folder shim belum di PATH. Tambahkan sendiri:\n  export PATH="${r.dir}:$PATH"`);
      else console.log('Folder shim sudah di depan PATH sesi ini.');
      return 0;
    }
    if (sub === 'uninstall') {
      const r = shimUninstall({ dir });
      console.log(`Shim dihapus dari ${r.dir} (${r.removed} file). Shell profile tidak disentuh.`);
      return 0;
    }
    if (sub === 'status') {
      const s = shimStatus({ dir });
      console.log(JSON.stringify(s, null, 2));
      return s.installed ? 0 : 1;
    }
    console.error('lensa shim: sub-perintah install|uninstall|status');
    return 2;
  }

  const json = rest.includes('--json');
  const allowRaw = rest.includes('--allow-raw');
  const noCache = rest.includes('--no-cache');
  const positional = [];
  let out = null, budget = null, reaArgs = null;
  for (let i = 0; i < rest.length; i++) {
    if (rest[i] === '--') { reaArgs = rest.slice(i + 1); break; }
    else if (rest[i] === '--out') out = rest[++i];
    else if (rest[i] === '--budget') budget = Number(rest[++i]);
    else if (['--json', '--allow-raw', '--no-cache'].includes(rest[i])) continue;
    else positional.push(rest[i]);
  }
  const target = positional[0];
  if (!target || !existsSync(target)) {
    console.error(`lensa: target tidak ditemukan: ${target ?? '(kosong)'}\n\n${HELP}`);
    return 2;
  }
  const cleanOpts = { allowRaw, budget, cache: !noCache };

  if (cmd === 'scan') {
    const report = await scanPath(target);
    if (json) console.log(JSON.stringify(report, null, 2));
    else printScan(report);
    return 0;
  }
  if (cmd === 'clean') {
    if (!out) { console.error('lensa clean: wajib --out <dir>'); return 2; }
    if (resolve(out) === resolve(target) ||
        (statSync(target).isDirectory() && resolve(out).startsWith(resolve(target) + '/'))) {
      console.error('lensa clean: folder out tidak boleh di dalam/sama dengan target (original tidak boleh diubah)');
      return 2;
    }
    const report = await cleanPath(target, out, cleanOpts);
    if (json) console.log(JSON.stringify(report, null, 2));
    else printClean(report);
    return report.gateBlocked ? 3 : 0;
  }
  if (cmd === 'rea') {
    const reaBin = findRea();
    if (!reaBin) {
      console.error('lensa rea: REA tidak ditemukan (~/.local/bin/rea atau PATH). Pasang morluto/rea dulu, atau set LENSA_REA_BIN.');
      return 2;
    }
    const outDir = out ?? join(process.cwd(), '.lensa-out');
    const report = await cleanPath(target, outDir, cleanOpts);
    printClean(report);
    if (report.gateBlocked || !report.reaPath) {
      console.error('\nGATE DITUTUP (fail-closed): REA TIDAK dijalankan pada artefak mentah agar token tidak terbakar.');
      console.error('Baca summary.md di atas; paksa mentah hanya dengan --allow-raw.');
      return 3;
    }
    let args = reaArgs ?? [];
    // Path asli yang ditulis manual di args REA WAJIB diganti salinan
    // bersih — kalau tidak, gate bocor lewat argumen.
    const origAbs = resolve(target);
    args = args.map((a) => a === origAbs || a === target ? report.reaPath
      : a.replaceAll('{file}', report.reaPath));
    if (!args.includes(report.reaPath)) args = [...args, report.reaPath];
    console.log(`\nMenjalankan REA: ${reaBin} ${args.join(' ')}\n`);
    const r = spawnSync(reaBin, args, { stdio: 'inherit' });
    return r.status ?? 1;
  }
  console.error(`lensa: perintah tidak dikenal: ${cmd}\n\n${HELP}`);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err) => { console.error(`lensa: ${err.message}`); process.exit(1); },
);
