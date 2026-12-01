# Mise en ligne sur timesheet.technorousseau.com

L'app roule sur le **même serveur EC2 que le TCR** (aucun coût de plus). Le service `timesheet` est déclaré
dans `technorousseau/tcrcyclingclub`, fichier `deploy/docker-compose.yml`, et Caddy y sert le domaine.
Chaque fusion sur `main` ici construit l'image `ghcr.io/technorousseau/timesheet` et met le conteneur à jour par SSM.

## 1. DNS chez GoDaddy (une fois)

GoDaddy > Mes produits > `technorousseau.com` > **DNS** > *Ajouter un nouvel enregistrement* :

| Type | Nom | Valeur | TTL |
| --- | --- | --- | --- |
| A | `timesheet` | `15.223.159.210` | 1 heure |

Ne touche à aucun enregistrement **MX** ni **TXT** existant (courriel). Caddy obtient le certificat HTTPS tout seul
dès que le nom pointe vers le serveur.

## 2. AWS : autoriser ce dépôt à déployer (une fois)

Console AWS > IAM > Rôles > `tcr-github-deploy` > onglet **Relations d'approbation** > *Modifier*.
Dans la condition `token.actions.githubusercontent.com:sub`, ajoute ce dépôt à côté de celui du TCR :

```json
"StringEquals": {
  "token.actions.githubusercontent.com:sub": [
    "repo:technorousseau@530059/tcrcyclingclub@1475605032:environment:production",
    "repo:technorousseau@530059/timesheet@1479836243:environment:production"
  ]
}
```

(Si la valeur actuelle est une seule chaîne, transforme-la en liste comme ci-dessus. GitHub envoie le format à identifiants immuables `propriétaire@ID/dépôt@ID` : 1479836243 est l'ID du dépôt `timesheet`.)

## 3. GitHub : variables du déploiement (une fois)

Dépôt `timesheet` > Settings > **Environments** > *New environment* `production` > *Environment variables* :

- `AWS_DEPLOY_ROLE_ARN` : la même valeur que dans le dépôt du TCR
- `EC2_INSTANCE_ID` : la même valeur que dans le dépôt du TCR

Le job *deploy* tourne à chaque fusion sur `main` ; il reste rouge tant que les étapes 2 et 3 ne sont pas faites.

**Image privée.** Si le dépôt est privé, l'image ghcr.io l'est aussi. Sur le serveur, une fois :
`docker login ghcr.io -u technorousseau` avec un jeton GitHub *classic* qui a seulement `read:packages`.

## 4. Premier démarrage sur le serveur

Console AWS > EC2 > *Connect* > *Session Manager*, puis :

```bash
sudo -iu ubuntu
cd /opt/tcr && git pull && cd deploy
docker compose pull timesheet && docker compose up -d timesheet
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
docker compose exec -it timesheet node scripts/create-user.ts   # ton compte + code QR pour l'app d'authentification
```

Ouvre https://timesheet.technorousseau.com et connecte-toi (utilisateur, mot de passe, code à 6 chiffres).
Pour changer de mot de passe ou de téléphone : relance `create-user.ts` (il remplace le compte et ferme les sessions).

## 5. Sauvegardes

- **Sur le serveur** : l'app fait une copie de la base chaque jour dans le volume (`/data/copies/`, 30 jours gardés).
- **Hors du serveur** (obligatoire avant de fermer Harvest) : copie quotidienne vers S3, voir la section timesheet
  du guide de déploiement du TCR.
- Restaurer : arrêter le conteneur, remplacer `/data/timesheet.db` par une copie, redémarrer.

## Dépannage

| Symptôme | Cause | Correctif |
| --- | --- | --- |
| Certificat HTTPS absent | DNS pas encore propagé | `dig timesheet.technorousseau.com` doit donner `15.223.159.210` ; attendre, puis recharger Caddy |
| « Aucun compte » à la connexion | Utilisateur pas créé | Étape 4, `create-user.ts` |
| « Trop de tentatives » | 8 échecs en 15 min depuis ton IP | Attendre 15 minutes |
| Code refusé alors qu'il est bon | Heure du téléphone décalée | Activer l'heure automatique sur le téléphone |
| Formulaires refusés (403) | En-têtes X-Forwarded absents | Vérifier le bloc `timesheet.technorousseau.com` du Caddyfile |
