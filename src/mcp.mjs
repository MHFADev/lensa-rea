// MCP server minimal zero-dependency: stdio JSON-RPC (newline-delimited).
// Tools mengembalikan teks ringkas (summary), bukan dump artefak mentah —
// itu inti pre-token gate untuk agent.
//
// Annotations jujur sesuai perilaku handler:
// - lensa_scan / lensa_summary hanya membaca file lokal yang ditunjuk.
// - lensa_clean menulis salinan bersih + laporan ke folder out (dan cache
//   hasil di ~/.cache/lensa-rea), menimpa isi out lama; original tidak
//   pernah diubah dan folder out yang menimpa original ditolak.
// - Tidak ada tool yang mengakses network atau kredensial (openWorldHint
//   false): semua kerja lokal pada path yang diberikan pemanggil.
import { createInterface } from 'node:readline';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { scanPath, cleanPath, renderSummaryMd, VERSION } from './index.mjs';

export const TOOLS = [
  {
    name: 'lensa_scan',
    title: 'Scan artefak untuk hardening BLA',
    description: 'Scan artefak lokal (file/dir) untuk indikasi hardening anti-agent BLA. Hanya membaca, tidak mengubah apa pun, tidak mengakses network. Kembalikan skor + temuan ringkas. Panggil ini SEBELUM membaca artefak apa pun.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, description: 'Path file/direktori artefak lokal yang akan di-scan' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Scan artefak untuk hardening BLA',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'lensa_clean',
    title: 'Bersihkan artefak ke salinan siap-REA',
    description: 'Bersihkan artefak lokal ke salinan siap-REA di folder out (original tidak pernah diubah; folder out yang sama/di dalam target atau menimpa original ditolak), verifikasi ekuivalensi, kembalikan summary ringkas + path salinan bersih. Menulis/menimpa file di folder out dan cache hasil lokal. Gate fail-closed: bila clean/verify gagal, tidak ada path mentah yang diberikan. allowRaw hanya boleh true bila user eksplisit memintanya.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', minLength: 1, description: 'Path file/direktori artefak lokal yang akan dibersihkan' },
        out: { type: 'string', minLength: 1, description: 'Folder output salinan bersih (default: .lensa-out di cwd); tidak boleh sama/di dalam target' },
        budget: { type: 'number', exclusiveMinimum: 0, description: 'Budget token estimasi; salinan di atas budget menjadi focus view' },
        allowRaw: { type: 'boolean', description: 'Izinkan fallback artefak mentah bila gate gagal. Hanya bila user eksplisit meminta; token tidak terlindungi.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Bersihkan artefak ke salinan siap-REA',
      readOnlyHint: false,
      // Menimpa isi folder out lama (salinan/laporan/cache); original aman.
      destructiveHint: true,
      // Argumen sama -> salinan bersih + summary sama (timestamp laporan saja yang segar).
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  {
    name: 'lensa_summary',
    title: 'Baca summary hasil lensa_clean',
    description: 'Baca summary.md hasil lensa_clean sebelumnya dari folder out lokal. Hanya membaca satu file itu, tidak mengubah apa pun, tidak mengakses network.',
    inputSchema: {
      type: 'object',
      properties: {
        out: { type: 'string', minLength: 1, description: 'Folder out hasil lensa_clean yang berisi summary.md' },
      },
      required: ['out'],
      additionalProperties: false,
    },
    annotations: {
      title: 'Baca summary hasil lensa_clean',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
];

function requirePathString(args, key, tool) {
  const v = args?.[key];
  if (typeof v !== 'string' || v.trim() === '') {
    throw new Error(`${tool}: argumen "${key}" wajib string path tidak kosong`);
  }
  return v;
}

function rejectUnknownArgs(args, allowed, tool) {
  for (const key of Object.keys(args ?? {})) {
    if (!allowed.includes(key)) throw new Error(`${tool}: argumen tidak dikenal "${key}"`);
  }
}

export async function callTool(name, args = {}) {
  if (args === null || typeof args !== 'object' || Array.isArray(args)) {
    throw new Error(`${name}: arguments wajib objek`);
  }
  if (name === 'lensa_scan') {
    rejectUnknownArgs(args, ['path'], name);
    const report = await scanPath(requirePathString(args, 'path', name));
    if (report.kind === 'file') {
      const lines = [`${basename(report.target)} [${report.format}] skor ${report.score}/100 — ${report.verdict}`];
      for (const f of report.findings.slice(0, 20)) lines.push(`[${f.severity}] ${f.title} — ${f.evidence}`);
      lines.push('LANGKAH BERIKUTNYA: panggil lensa_clean, baca summary-nya, arahkan REA HANYA ke path salinan bersih dari summary. Jangan baca/analisis file asli ini langsung.');
      return lines.join('\n');
    }
    const lines = [`${basename(report.target)} (direktori) skor tertinggi ${report.score}/100 — ${report.verdict}, ${report.totalFindings} temuan`];
    for (const file of report.files.filter((f) => f.findings.length).slice(0, 30)) {
      lines.push(`${file.path} [${file.format}] skor ${file.score}: ${file.findings.map((f) => f.title).join('; ')}`);
    }
    return lines.join('\n');
  }
  if (name === 'lensa_clean') {
    rejectUnknownArgs(args, ['path', 'out', 'budget', 'allowRaw'], name);
    const target = requirePathString(args, 'path', name);
    if (args.out !== undefined) requirePathString(args, 'out', name);
    if (args.budget !== undefined &&
        (typeof args.budget !== 'number' || !Number.isFinite(args.budget) || args.budget <= 0)) {
      throw new Error('lensa_clean: argumen "budget" wajib angka finite > 0');
    }
    if (args.allowRaw !== undefined && typeof args.allowRaw !== 'boolean') {
      throw new Error('lensa_clean: argumen "allowRaw" wajib boolean');
    }
    const out = resolve(args.out ?? join(process.cwd(), '.lensa-out'));
    const report = await cleanPath(target, out, {
      allowRaw: args.allowRaw === true, budget: args.budget ?? null,
    });
    return renderSummaryMd(report);
  }
  if (name === 'lensa_summary') {
    rejectUnknownArgs(args, ['out'], name);
    const out = requirePathString(args, 'out', name);
    const p = join(resolve(out), 'summary.md');
    if (!existsSync(p)) throw new Error(`summary.md tidak ditemukan di ${out} — jalankan lensa_clean dulu`);
    return readFileSync(p, 'utf8');
  }
  throw new Error(`tool tidak dikenal: ${name}`);
}

export function runMcpServer(input = process.stdin, output = process.stdout) {
  const rl = createInterface({ input });
  const send = (obj) => output.write(JSON.stringify(obj) + '\n');
  let queue = Promise.resolve(); // proses berurutan, respons tidak balapan
  rl.on('line', (line) => { queue = queue.then(() => handle(line)); });
  async function handle(line) {
    if (!line.trim()) return;
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const { id, method, params } = msg;
    try {
      if (method === 'initialize') {
        send({ jsonrpc: '2.0', id, result: {
          protocolVersion: params?.protocolVersion ?? '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'lensa-rea', version: VERSION },
        } });
      } else if (method === 'notifications/initialized' || method?.startsWith('notifications/')) {
        // notifikasi: tanpa respons
      } else if (method === 'tools/list') {
        send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      } else if (method === 'tools/call') {
        const text = await callTool(params?.name, params?.arguments ?? {});
        send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
      } else if (method === 'ping') {
        send({ jsonrpc: '2.0', id, result: {} });
      } else if (id !== undefined) {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `method tidak dikenal: ${method}` } });
      }
    } catch (e) {
      if (id !== undefined) {
        send({ jsonrpc: '2.0', id, result: {
          content: [{ type: 'text', text: `Error: ${e.message}` }], isError: true,
        } });
      }
    }
  }
  return rl;
}
