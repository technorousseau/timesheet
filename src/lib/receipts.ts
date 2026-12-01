import { randomUUID } from 'node:crypto';
import { writeFile, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { RECEIPTS_DIR } from './db.ts';

const TYPES: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/webp': 'webp',
};
export const MIME_BY_EXT: Record<string, string> = Object.fromEntries(Object.entries(TYPES).map(([m, e]) => [e, m]));
const MAX_BYTES = 15 * 1024 * 1024;

/** Enregistre un reçu téléversé. Retourne null si aucun fichier, ou un message d'erreur. */
export async function saveReceipt(file: FormDataEntryValue | null): Promise<{ file: string; name: string } | null | string> {
  if (!file || typeof file === 'string' || file.size === 0) return null;
  const ext = TYPES[file.type];
  if (!ext) return 'Reçu : PDF, JPG, PNG, HEIC ou WEBP seulement.';
  if (file.size > MAX_BYTES) return 'Reçu trop lourd (15 Mo maximum).';
  const name = `${randomUUID()}.${ext}`;
  await writeFile(join(RECEIPTS_DIR, name), Buffer.from(await file.arrayBuffer()));
  return { file: name, name: file.name.slice(0, 200) };
}

export async function readReceipt(name: string): Promise<{ body: Buffer; type: string } | null> {
  if (!/^[0-9a-f-]{36}\.[a-z]{3,4}$/.test(name)) return null;
  try {
    const body = await readFile(join(RECEIPTS_DIR, name));
    return { body, type: MIME_BY_EXT[name.split('.').pop()!] ?? 'application/octet-stream' };
  } catch {
    return null;
  }
}

export async function dropReceipt(name: string | null) {
  if (name && /^[0-9a-f-]{36}\.[a-z]{3,4}$/.test(name)) await unlink(join(RECEIPTS_DIR, name)).catch(() => {});
}
