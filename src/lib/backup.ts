// Copie de sécurité locale de la base, chaque nuit : $DATA_DIR/copies/timesheet-AAAA-MM-JJ.db (30 dernières gardées).
// VACUUM INTO produit une copie cohérente même pendant que l'app écrit.
// La copie hors serveur (S3) est faite par le serveur, voir docs/DEPLOIEMENT.md.
import { mkdirSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

const KEEP = 30;

export function backupNow(db: DatabaseSync, dataDir: string, day: string): string {
  const dir = join(dataDir, 'copies');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `timesheet-${day}.db`);
  if (!existsSync(file)) db.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  const all = readdirSync(dir).filter((f) => /^timesheet-\d{4}-\d{2}-\d{2}\.db$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) unlinkSync(join(dir, old));
  return file;
}

let scheduled = false;

export function scheduleBackups(db: DatabaseSync, dataDir: string) {
  if (scheduled || process.env.BACKUPS === 'off') return;
  scheduled = true;
  const run = () => {
    try {
      backupNow(db, dataDir, new Date().toISOString().slice(0, 10));
    } catch (e) {
      console.error('[copie] échec', e);
    }
  };
  setTimeout(run, 60_000).unref();
  setInterval(run, 6 * 3_600_000).unref(); // toutes les 6 h ; une seule copie par jour
}
