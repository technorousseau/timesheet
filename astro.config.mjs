// @ts-check
import { defineConfig } from 'astro/config';
import node from '@astrojs/node';

// Application 100 % serveur (rien de statique) derrière Caddy.
// allowedDomains : faire confiance à X-Forwarded-* pour ce domaine seulement,
// sinon le contrôle d'origine des formulaires (anti-CSRF) refuse les POST.
export default defineConfig({
  site: 'https://timesheet.technorousseau.com',
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  security: {
    checkOrigin: true,
    allowedDomains: [{ hostname: 'timesheet.technorousseau.com', protocol: 'https' }],
  },
  vite: { ssr: { external: ['node:sqlite'] } },
  devToolbar: { enabled: false },
});
