// `lensa setup` — daftarkan skill lensa-rea ke direktori skill agent yang
// terdeteksi, tampilkan snippet config MCP, jelaskan shim. Hanya menulis
// saat dijalankan eksplisit, dan melaporkan setiap perubahan.
import { existsSync, mkdirSync, copyFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILL_SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'lensa-rea', 'SKILL.md');

const CANDIDATES = [
  ['OpenCode', '.config/opencode/skills'],
  ['Agent Skills (~/.agents)', '.agents/skills'],
  ['Claude Code', '.claude/skills'],
  ['Codex', '.codex/skills'],
];

export function runSetup({ home = homedir() } = {}) {
  const actions = [];
  const skillContent = readFileSync(SKILL_SRC, 'utf8');
  let installed = 0;
  for (const [label, rel] of CANDIDATES) {
    const skillsDir = join(home, rel);
    const parentExists = existsSync(dirname(skillsDir)) || existsSync(skillsDir);
    if (!parentExists) {
      actions.push(`lewati ${label} (${rel} tidak terdeteksi)`);
      continue;
    }
    const destDir = join(skillsDir, 'lensa-rea');
    const dest = join(destDir, 'SKILL.md');
    if (existsSync(dest) && readFileSync(dest, 'utf8') !== skillContent) {
      actions.push(`LEWATI ${label}: ${dest} sudah ada dengan isi berbeda — tidak ditimpa`);
      continue;
    }
    mkdirSync(destDir, { recursive: true });
    copyFileSync(SKILL_SRC, dest);
    installed++;
    actions.push(`skill terpasang untuk ${label}: ${dest}`);
  }
  return { actions, installed };
}

export function setupReport(result) {
  const lines = ['LensaREA setup:', ...result.actions.map((a) => `  - ${a}`)];
  if (result.installed === 0) {
    lines.push('  ! Tidak ada direktori skill agent terdeteksi. Buat salah satu, mis. ~/.agents/skills, lalu jalankan lagi.');
  }
  lines.push(
    '',
    'Config MCP (tambahkan ke config MCP agent kamu):',
    JSON.stringify({ mcpServers: { 'lensa-rea': { command: 'npx', args: ['-y', 'lensa-rea', 'mcp'] } } }, null, 2),
    '',
    'Shim REA (opsional, disarankan): cegat perintah analisis REA dan',
    'bersihkan artefak dulu sebelum REA membacanya:',
    '  lensa shim install',
    '  # lalu taruh folder shim di depan PATH sesuai petunjuk yang dicetak',
    '',
    'Mulai: lensa scan <artifact>  →  lensa clean <artifact> --out .lensa-out  →  baca summary.md',
  );
  return lines.join('\n');
}
