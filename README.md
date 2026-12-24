# Feuilles de temps · timesheet.technorousseau.com

Remplace Harvest pour TechnoRousseau Inc. : feuille de temps hebdomadaire, clients et projets (taux et titre de poste
par projet), dépenses avec reçus, factures mensuelles ou par période avec TPS/TVQ, factures libres (retainer, forfait), PDF bilingue, exports CSV.
Un seul utilisateur, connexion par mot de passe et code TOTP.

## Stack

- **Astro 7** en mode serveur (Node 22), sans framework front : formulaires HTML simples.
- **SQLite** via `node:sqlite` (intégré à Node, aucune dépendance native). Un fichier dans `$DATA_DIR`.
- **pdfkit** pour les factures PDF (pas de navigateur headless : quelques Mo de RAM).
- Déployé sur le serveur du TCR, derrière son Caddy : voir [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

## Développement

```bash
npm install
npm run user:create   # compte local + code QR TOTP
npm run dev           # http://localhost:4321
npm test              # calculs de facture, taxes, TOTP, parcours complet sur une base temporaire
```

## Ce qui est où

| Fichier | Rôle |
| --- | --- |
| `src/lib/invoice.ts` | Calcul des factures et des taxes (fonctions pures, testées) |
| `src/lib/repo.ts` | Toutes les requêtes SQL |
| `src/lib/db.ts` | Ouverture de la base et migrations |
| `src/lib/auth.ts`, `src/lib/totp.ts` | Mot de passe (scrypt), sessions, codes TOTP |
| `src/lib/pdf.ts` | PDF de facture |
| `src/pages/` | Écrans : `temps`, `depenses`, `factures`, `clients`, `reglages` |

## Taxes

Chaque client a un profil de taxes (Québec : TPS 5 % + TVQ 9,975 % ; Ontario : TVH 13 % ; etc.), modifiable dans
**Réglages**. Chaque taxe s'applique au sous-total taxable et s'arrondit au cent. Une facture garde les taux, les
numéros de TPS/TVQ et les adresses en vigueur à sa création.
