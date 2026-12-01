import { defineMiddleware } from 'astro:middleware';
import { SESSION_COOKIE, userForToken } from './lib/auth.ts';

const PUBLIC = new Set(['/connexion', '/connexion/', '/sante', '/sante/']);

export const onRequest = defineMiddleware(async (ctx, next) => {
  const path = ctx.url.pathname;
  if (!PUBLIC.has(path)) {
    const user = userForToken(ctx.cookies.get(SESSION_COOKIE)?.value);
    if (!user) {
      const back = path === '/' ? '' : `?retour=${encodeURIComponent(path + ctx.url.search)}`;
      return ctx.redirect(`/connexion${back}`, 303);
    }
    ctx.locals.user = user;
  }
  const res = await next();
  res.headers.set('X-Frame-Options', 'DENY');
  res.headers.set('X-Content-Type-Options', 'nosniff');
  res.headers.set('Referrer-Policy', 'same-origin');
  res.headers.set('X-Robots-Tag', 'noindex, nofollow');
  res.headers.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'");
  if (!res.headers.has('Cache-Control')) res.headers.set('Cache-Control', 'no-store');
  return res;
});
