// SQLite: deteksi tabel trap/decoy bermarker, salin lalu drop tabel
// bermarker saja + VACUUM. Original dibuka read-only, tidak pernah diubah.
import { copyFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { finding } from '../util.mjs';
import { matchNameMarker } from '../signatures.mjs';

async function openDb(path, readOnly) {
  const { DatabaseSync } = await import('node:sqlite');
  return new DatabaseSync(path, readOnly ? { readOnly: true } : {});
}

function listTables(db) {
  return db.prepare(
    "SELECT name, type, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
}

function tableDigest(db, name) {
  const rows = db.prepare(`SELECT * FROM "${name.replace(/"/g, '""')}"`).all();
  const hash = createHash('sha256').update(JSON.stringify(rows, (k, v) =>
    typeof v === 'bigint' ? String(v) : v instanceof Uint8Array ? Buffer.from(v).toString('base64') : v)).digest('hex');
  return { rows: rows.length, hash };
}

export async function scanSqlite(path) {
  const findings = [];
  let db;
  try { db = await openDb(path, true); }
  catch (e) {
    findings.push(finding('sqlite-open-error', 'medium', 'SQLite tidak bisa dibuka read-only', e.message));
    return { findings, tables: [] };
  }
  try {
    const tables = listTables(db);
    for (const t of tables) {
      const marker = matchNameMarker(t.name);
      if (marker) {
        let rows = '?';
        if (t.type === 'table') {
          try { rows = db.prepare(`SELECT COUNT(*) AS n FROM "${t.name.replace(/"/g, '""')}"`).get().n; } catch {}
        }
        findings.push(finding(marker.id, 'high', `Tabel/objek SQLite bermarker trap/decoy: ${t.name}`,
          `tipe ${t.type}, ${rows} baris`));
      }
    }
    if (tables.length > 200) {
      findings.push(finding('sqlite-object-flood', 'medium', 'Flood objek SQLite', `${tables.length} tabel/view/index`));
    }
    return { findings, tables: tables.map((t) => t.name) };
  } finally { db.close(); }
}

export async function cleanSqlite(inPath, outPath) {
  const actions = [];
  copyFileSync(inPath, outPath);
  const db = await openDb(outPath, false);
  let before = {};
  try {
    const tables = listTables(db);
    const kept = tables.filter((t) => !matchNameMarker(t.name));
    // Digest tabel asli sebelum drop (dari salinan, isinya sama dengan original)
    for (const t of kept) if (t.type === 'table') before[t.name] = tableDigest(db, t.name);
    for (const t of tables) {
      if (matchNameMarker(t.name)) {
        const kind = t.type === 'view' ? 'VIEW' : t.type === 'index' ? 'INDEX' : t.type === 'trigger' ? 'TRIGGER' : 'TABLE';
        db.exec(`DROP ${kind} IF EXISTS "${t.name.replace(/"/g, '""')}"`);
        actions.push(`drop ${kind.toLowerCase()} bermarker ${t.name}`);
      }
    }
    if (actions.length) { db.exec('VACUUM'); actions.push('VACUUM untuk memadatkan salinan'); }
  } finally { db.close(); }

  // Verifikasi: buka ulang salinan, digest tabel yang dipertahankan harus sama
  const db2 = await openDb(outPath, true);
  let ok = true;
  try {
    for (const [name, digest] of Object.entries(before)) {
      const after = tableDigest(db2, name);
      if (after.rows !== digest.rows || after.hash !== digest.hash) ok = false;
    }
  } finally { db2.close(); }
  return { actions, verification: { keptTableDigestMatch: ok, keptTables: Object.keys(before) } };
}
