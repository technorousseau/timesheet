// Authentification d'un seul utilisateur : mot de passe (scrypt) + code TOTP, session par cookie.
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { getDb } from './db.ts';
import { verifyTotp } from './totp.ts';

export const SESSION_COOKIE = 'ts_session';
export const SESSION_DAYS = 14;
const MAX_FAILURES = 8; // par IP, par fenêtre de 15 minutes
const WINDOW_MS = 15 * 60_000;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, saltB64, keyB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT);
  return timingSafeEqual(key, expected);
}

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export function createSession(userId: number): { token: string; expires: Date } {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  getDb().prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(sha256(token), userId, expires.getTime());
  return { token, expires };
}

export interface SessionUser {
  id: number;
  username: string;
}

export function userForToken(token: string | undefined): SessionUser | null {
  if (!token) return null;
  const row = getDb()
    .prepare('SELECT u.id, u.username FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?')
    .get(sha256(token), Date.now()) as SessionUser | undefined;
  return row ?? null;
}

export function endSession(token: string | undefined) {
  if (token) getDb().prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

export function tooManyFailures(ip: string): boolean {
  const d = getDb();
  d.prepare('DELETE FROM login_failures WHERE at < ?').run(Date.now() - WINDOW_MS);
  const { c } = d.prepare('SELECT count(*) AS c FROM login_failures WHERE ip = ?').get(ip) as { c: number };
  return c >= MAX_FAILURES;
}

export function recordFailure(ip: string) {
  getDb().prepare('INSERT INTO login_failures (ip, at) VALUES (?, ?)').run(ip, Date.now());
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  totp_secret: string | null;
}

let dummy: string | null = null;

/** Vérifie mot de passe + TOTP. Même temps de réponse que l'utilisateur existe ou non. */
export function checkCredentials(username: string, password: string, code: string): UserRow | null {
  const user = getDb().prepare('SELECT * FROM users WHERE username = ?').get(username.trim().toLowerCase()) as UserRow | undefined;
  dummy ??= hashPassword(randomBytes(12).toString('hex'));
  const okPassword = verifyPassword(password, user?.password_hash ?? dummy);
  if (!user || !okPassword) return null;
  if (user.totp_secret && !verifyTotp(user.totp_secret, code)) return null;
  return user;
}

export function userCount(): number {
  return (getDb().prepare('SELECT count(*) AS c FROM users').get() as { c: number }).c;
}
