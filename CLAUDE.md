# Consignes pour ce dépôt

- Application à un seul utilisateur (Martin, TechnoRousseau Inc.), en français du Québec. Factures bilingues FR/EN.
- **Argent en cents entiers, jamais en nombres à virgule.** Taux de taxe en cent-millièmes (5 % = 5000, 9,975 % = 9975). Heures en minutes.
- Le calcul de facture vit dans `src/lib/invoice.ts` (fonctions pures). La facture 2026-029 (85 h × 175 $ = 17 102,53 $) est le cas de test de référence : il doit toujours passer.
- Une facture émise est figée : lignes, taux, émetteur et client sont copiés dans la facture. Ne jamais recalculer une facture émise à partir des réglages actuels.
- Schéma : ajouter une migration à la fin de `MIGRATIONS` dans `src/lib/db.ts` ; ne jamais modifier une migration existante.
- Aucune donnée réelle (clients, montants, jetons Harvest) dans Git.
- Tests : `npm test` (node:test) et `npx astro check`.
