import type { APIRoute } from 'astro';
import { getDb } from '../lib/db.ts';

// Vérification de santé pour Docker : la base répond.
export const GET: APIRoute = () => {
  getDb().prepare('SELECT 1').get();
  return new Response('ok', { headers: { 'Content-Type': 'text/plain' } });
};
