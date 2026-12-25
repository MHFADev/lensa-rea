// Shim REA: mencegat perintah analisis REA yang membawa path artefak,
// membersihkannya dulu (pre-token gate), lalu menjalankan REA asli pada
// salinan bersih. Perintah lain diteruskan apa adanya. Shell profile user
// tidak diubah — user menaruh folder shim di depan PATH sendiri.
import { existsSync, mkdirSync, writeFileSync, readFileSync, rmSync, chmodSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cleanPath } from './index.mjs';

export const DEFAULT_SHIM_DIR = join(homedir(), '.local', 'share', 'lensa-rea', 'shim');
const LENSA_BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'lensa.mjs');

// REA 7.2 punya ratusan perintah; daftar putih lama (era 6.9) bocor:
// perintah inspect-*/compare-*/extract-* baru lolos tanpa gate. Strategi
// dibalik: SEMUA perintah di-gate bila membawa argumen path file/dir yang
// ada, kecuali perintah non-artefak di bawah. Nilai flag output tidak
// pernah diganti (REA menulis ke sana, bukan membaca artefak).
export const PASSTHROUGH_COMMANDS = new Set([
  '--help', '-h', '--version', '-v', 'help', 'doctor', 'config',
  'capabilities', 'guidance', 'guided-workflows', 'mcp',
  'list-adb-devices', 'list-browser-targets', 'list-electron-targets',
  'list-frida-devices', 'list-frida-processes', 'list-jeb-units',
  'list-cutter-sessions', 'list-javascript-runtime-targets',
  'discover-webmcp-tools', 'inspect-adb-client', 'inspect-apktool-client',
  'inspect-jeb-client',
]);
// Kompatibilitas: nama lama tetap diekspor untuk pemakai eksternal.
export const ANALYSIS_COMMANDS = new Set([
  'analyze', 'analyze-javascript-application', 'analyze-web-bundle', 'inspect',
  'inspect-artifact', 'inspect-android-package', 'inspect-android-class',
  'inspect-android-method', 'inspect-apk-signature', 'audit-release-exposure',
  'extract-artifact', 'decompile', 'decompile-all', 'compare-artifacts',
  'decode-android-resources', 'identify-flutter-build', 'function',
]);
const OUTPUT_FLAGS = new Set([
  '--evidence_output', '--evidence-output', '--output', '-o', '--out',
  '--output-dir', '--output_dir', '--export', '--save', '--write',
]);

/** Temukan semua argumen yang menunjuk file/dir ada (positional, nilai
 * flag, dan bentuk --flag=path), kecuali nilai flag output. */
export function findArtifactArgs(rest) {
  const found = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (OUTPUT_FLAGS.has(a)) { i++; continue; }
    const eq = a.match(/^(--[\w-]+)=(.+)$/);
    if (eq) {
      if (!OUTPUT_FLAGS.has(eq[1]) && existsSync(eq[2])) {
        found.push({ index: i, path: resolve(eq[2]), flag: eq[1] });
      }
      continue;
    }
    if (!a.startsWith('-') && existsSync(a)) {
      found.push({ index: i, path: resolve(a), flag: null });
    }
  }
  return found;
}

export function resolveRealRea({ reaBin, shimDir } = {}) {
  const candidates = [];
  if (reaBin) candidates.push(reaBin);
  if (process.env.LENSA_REA_BIN) candidates.push(process.env.LENSA_REA_BIN);
  candidates.push(join(homedir(), '.local', 'bin', 'rea'));
  for (const dir of (process.env.PATH ?? '').split(':')) {
    if (dir && resolve(dir) !== resolve(shimDir ?? DEFAULT_SHIM_DIR)) candidates.push(join(dir, 'rea'));
  }
  for (const c of candidates) {
    if (c && existsSync(c) && resolve(dirname(c)) !== resolve(shimDir ?? DEFAULT_SHIM_DIR)) return resolve(c);
  }
  return null;
}

export function shimInstall({ dir = DEFAULT_SHIM_DIR, reaBin } = {}) {
  const realRea = resolveRealRea({ reaBin, shimDir: dir });
  if (!realRea) throw new Error('REA asli tidak ditemukan (~/.local/bin/rea atau PATH); pasang morluto/rea dulu atau beri --rea-bin');
  mkdirSync(dir, { recursive: true });
  const config = { realRea, lensaBin: LENSA_BIN, installedAt: new Date().toISOString() };
  writeFileSync(join(dir, 'shim.json'), JSON.stringify(config, null, 2));
  const script = `#!/bin/sh\n# Shim LensaREA — pre-token gate sebelum REA membaca artefak.\nexec node "${LENSA_BIN}" shim-run -- "$@"\n`;
  writeFileSync(join(dir, 'rea'), script);
  chmodSync(join(dir, 'rea'), 0o755);
  return { dir, realRea, inPath: (process.env.PATH ?? '').split(':').map((p) => resolve(p || '.')).includes(resolve(dir)) };
}

export function shimStatus({ dir = DEFAULT_SHIM_DIR } = {}) {
  const scriptPath = join(dir, 'rea');
  const configPath = join(dir, 'shim.json');
  if (!existsSync(scriptPath) || !existsSync(configPath)) return { installed: false, dir };
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  return {
    installed: true, dir, realRea: config.realRea,
    realReaExists: existsSync(config.realRea),
    inPath: (process.env.PATH ?? '').split(':').map((p) => resolve(p || '.')).includes(resolve(dir)),
    pathHint: `export PATH="${dir}:$PATH"`,
  };
}

export function shimUninstall({ dir = DEFAULT_SHIM_DIR } = {}) {
  let removed = 0;
  for (const f of ['rea', 'shim.json']) {
    const p = join(dir, f);
    if (existsSync(p)) { rmSync(p); removed++; }
  }
  return { dir, removed };
}

/** Jalankan shim: args = argumen REA asli. Mengembalikan exit code. */
export async function shimRun(args, { dir = process.env.LENSA_SHIM_DIR ?? DEFAULT_SHIM_DIR } = {}) {
  const configPath = join(dir, 'shim.json');
  if (!existsSync(configPath)) {
    console.error(`lensa shim: konfigurasi tidak ditemukan di ${dir} — jalankan "lensa shim install" dulu`);
    return 2;
  }
  const { realRea } = JSON.parse(readFileSync(configPath, 'utf8'));
  if (process.env.LENSA_SHIM_ACTIVE === '1') {
    // Anti-rekursi: shim tidak boleh mencegat dirinya sendiri.
    return spawnSync(realRea, args, { stdio: 'inherit' }).status ?? 1;
  }
  const [command, ...rest] = args;
  const artifacts = (!command || PASSTHROUGH_COMMANDS.has(command))
    ? [] : findArtifactArgs(rest);
  if (!artifacts.length) {
    return spawnSync(realRea, args, {
      stdio: 'inherit', env: { ...process.env, LENSA_SHIM_ACTIVE: '1' },
    }).status ?? 1;
  }
  const allowRaw = process.env.LENSA_ALLOW_RAW === '1';
  const newArgs = [command, ...rest];
  const cleaned = new Map(); // path asli -> path bersih (artefak sama sekali clean)
  for (const art of artifacts) {
    if (!cleaned.has(art.path)) {
      const key = createHash('sha256').update(art.path).digest('hex').slice(0, 12);
      const outDir = join(homedir(), '.cache', 'lensa-rea', 'shim', `${basename(art.path)}-${key}`);
      const report = await cleanPath(art.path, outDir, { allowRaw });
      console.error(`[lensa shim] ${basename(art.path)}: skor hardening ${report.summary.maxScore}/100, estimasi token ~${report.summary.tokensBefore} → ~${report.summary.tokensAfter} (hemat ~${report.summary.tokensSavedPct}%)`);
      console.error(`[lensa shim] summary: ${join(outDir, 'summary.md')}`);
      if (report.gateBlocked || !report.reaPath) {
        console.error('[lensa shim] GATE DITUTUP (fail-closed): clean/verify gagal, REA TIDAK dijalankan pada artefak mentah agar token tidak terbakar.');
        console.error('[lensa shim] Lihat summary.md di atas. Paksa mentah hanya dengan LENSA_ALLOW_RAW=1.');
        return 3;
      }
      cleaned.set(art.path, report.reaPath);
    }
    const clean = cleaned.get(art.path);
    newArgs[1 + art.index] = art.flag ? `${art.flag}=${clean}` : clean;
    console.error(`[lensa shim] REA membaca salinan bersih: ${clean}`);
  }
  return spawnSync(realRea, newArgs, {
    stdio: 'inherit', env: { ...process.env, LENSA_SHIM_ACTIVE: '1' },
  }).status ?? 1;
}
