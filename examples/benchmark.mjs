// Benchmark ujung-ke-ujung: sample app -> simulasi shield BLA (setia
// dokumentasi, bukan bla-agents asli) -> lensa scan/clean -> REA asli pada
// versi mentah vs versi bersih. Jalankan: node examples/benchmark.mjs [dirKerja]
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { buildSampleAsars, REAL_MAIN } from './simulate-bla.mjs';
import { scanPath, cleanPath } from '../src/index.mjs';
import { parseAsar, readAsarEntry } from '../src/formats/asar.mjs';
import { estimateTokens } from '../src/tokens.mjs';

const work = resolve(process.argv[2] ?? join(process.cwd(), '.lensa-benchmark'));
mkdirSync(work, { recursive: true });
const reaBin = process.env.LENSA_REA_BIN ?? join(homedir(), '.local', 'bin', 'rea');

const { clean, hardened } = buildSampleAsars();
const hardenedPath = join(work, 'app-hardened.asar');
const cleanRefPath = join(work, 'app-original.asar');
writeFileSync(hardenedPath, hardened);
writeFileSync(cleanRefPath, clean);

const scan = await scanPath(hardenedPath);
const report = await cleanPath(hardenedPath, join(work, 'out'), { cache: false });
const r = report.results[0];

// Ekuivalensi runtime: main.js asli vs main.js dari ASAR bersih
const cleanedAsar = readFileSync(r.output);
const parsed = parseAsar(cleanedAsar);
const mainEntry = parsed.entries.find((e) => e.path === 'main.js');
const cleanedMain = readAsarEntry(cleanedAsar, parsed, mainEntry).toString('utf8');
writeFileSync(join(work, 'main-original.js'), REAL_MAIN);
writeFileSync(join(work, 'main-cleaned.js'), cleanedMain);
const runOrig = spawnSync(process.execPath, [join(work, 'main-original.js')], { encoding: 'utf8' });
const runClean = spawnSync(process.execPath, [join(work, 'main-cleaned.js')], { encoding: 'utf8' });

function runRea(label, artifact) {
  const evidence = join(work, `rea-${label}-evidence.json`);
  const args = ['analyze-javascript-application', artifact, '--detail', 'summary'];
  if (!existsSync(evidence)) args.push('--evidence_output', evidence);
  const t0 = Date.now();
  const res = spawnSync(reaBin, args, { encoding: 'utf8', timeout: 180_000, maxBuffer: 64 * 1024 * 1024 });
  const ms = Date.now() - t0;
  const out = (res.stdout ?? '') + (res.stderr ?? '');
  return {
    label, artifact, exitCode: res.status, ms,
    outputBytes: Buffer.byteLength(out),
    outputTokensEst: estimateTokens(Buffer.byteLength(out), 'js'),
    snippet: out.replace(/\s+/g, ' ').slice(0, 400),
  };
}

const reaRaw = runRea('mentah', hardenedPath);
const reaClean = runRea('bersih', r.output);

const result = {
  work,
  hardened: { path: hardenedPath, bytes: hardened.length, tokensEst: estimateTokens(hardened.length, 'asar'),
    headerBytes: parseAsar(hardened).headerPickleSize, entries: parseAsar(hardened).entries.length },
  scan: { score: scan.score, verdict: scan.verdict, findings: scan.findings.map((f) => `[${f.severity}] ${f.title}`) },
  cleaned: { path: r.output, bytes: r.sizeAfter, tokensEst: r.tokens.tokensAfter,
    tokensBefore: r.tokens.tokensBefore, tokensSavedPct: r.tokens.tokensSavedPct,
    headerBytes: r.verification.headerAfter, keptEntries: r.verification.keptEntries,
    underReaCaps: r.verification.underReaCaps, status: r.status },
  runtimeEquivalence: { original: runOrig.stdout.trim(), cleaned: runClean.stdout.trim(),
    same: runOrig.stdout === runClean.stdout && runClean.status === 0 },
  reaRaw, reaClean,
};
writeFileSync(join(work, 'benchmark.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
