// MCP server minimal zero-dependency: stdio JSON-RPC (newline-delimited).
// Tools mengembalikan teks ringkas (summary), bukan dump artefak mentah —
// itu inti pre-token gate untuk agent.
import { createInterface } from 'node:readline';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { scanPath, cleanPath, renderSummaryMd, VERSION } from './index.mjs';

const TOOLS = [
  {
    name: 'lensa_scan',
    description: 'Scan artefak (file/dir) untuk indikasi hardening anti-agent BLA. Kembalikan skor + temuan ringkas. Panggil ini SEBELUM membaca artefak apa pun.',
    inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  },
  {
    name: 'lensa_clean',
    description: 'Bersihkan artefak ke salinan siap-REA (original tidak diubah), verifikasi ekuivalensi, kembalikan summary ringkas + path salinan bersih. Gate fail-closed: bila gagal, tidak ada path mentah yang diberikan.',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string' }, out: { type: 'string' },
        budget: { type: 'number' }, allowRaw: { type: 'boolean' },
      },
      required: ['path'],
    },
  },
  {
    name: 'lensa_summary',
    description: 'Baca summary.md hasil lensa_clean sebelumnya (folder out).',
    inputSchema: { type: 'object', properties: { out: { type: 'string' } }, required: ['out'] },
  },
];

async function callTool(name, args = {}) {
  if (name === 'lensa_scan') {
    const report = await scanPath(args.path);
    if (report.kind === 'file') {
      const lines = [`${report.target} [${report.format}] skor ${report.score}/100 — ${report.verdict}`];
      for (const f of report.findings.slice(0, 20)) lines.push(`[${f.severity}] ${f.title} — ${f.evidence}`);
      return lines.join('\n');
    }
    const lines = [`${report.target} (direktori) skor tertinggi ${report.score}/100 — ${report.verdict}, ${report.totalFindings} temuan`];
    for (const file of report.files.filter((f) => f.findings.length).slice(0, 30)) {
      lines.push(`${file.path} [${file.format}] skor ${file.score}: ${file.findings.map((f) => f.title).join('; ')}`);
    }
    return lines.join('\n');
  }
  if (name === 'lensa_clean') {
    const out = resolve(args.out ?? join(process.cwd(), '.lensa-out'));
    const report = await cleanPath(args.path, out, {
      allowRaw: !!args.allowRaw, budget: args.budget ?? null,
    });
    return renderSummaryMd(report);
  }
  if (name === 'lensa_summary') {
    const p = join(resolve(args.out), 'summary.md');
    if (!existsSync(p)) throw new Error(`summary.md tidak ditemukan di ${args.out} — jalankan lensa_clean dulu`);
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
        const text = await callTool(params.name, params.arguments ?? {});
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
