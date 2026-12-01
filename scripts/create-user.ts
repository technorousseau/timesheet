// Crée (ou remplace) le compte unique, avec un nouveau secret TOTP.
// Sur le serveur :  docker compose exec -it timesheet node scripts/create-user.ts
// En local :        npm run user:create
import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import QRCode from 'qrcode';
import { getDb } from '../src/lib/db.ts';
import { hashPassword } from '../src/lib/auth.ts';
import { newTotpSecret, otpauthUri, verifyTotp } from '../src/lib/totp.ts';

const rl = createInterface({ input: stdin, output: stdout });
const username = (await rl.question("Nom d'utilisateur (martin) : ")).trim().toLowerCase() || 'martin';
const password = process.env.TS_PASSWORD ?? (await rl.question('Mot de passe (12 caractères minimum) : '));
if (password.length < 12) {
  console.error('Mot de passe trop court.');
  process.exit(1);
}
const secret = newTotpSecret();
const uri = otpauthUri(secret, username);
console.log("\nScanne ce code avec ton app d'authentification (Google Authenticator, 1Password, Authy…) :\n");
console.log(await QRCode.toString(uri, { type: 'terminal', small: true }));
console.log(`Ou entre ce secret à la main : ${secret}\n`);
if (!process.env.TS_TOTP_SKIP_CHECK) {
  const code = await rl.question("Code à 6 chiffres affiché par l'app (pour vérifier) : ");
  if (!verifyTotp(secret, code)) {
    console.error("Code invalide. Rien n'a été enregistré ; recommence.");
    process.exit(1);
  }
}
rl.close();
const db = getDb();
db.exec('DELETE FROM sessions; DELETE FROM users;');
db.prepare('INSERT INTO users (username, password_hash, totp_secret) VALUES (?, ?, ?)').run(username, hashPassword(password), secret);
console.log(`Compte « ${username} » prêt. Les anciennes sessions sont fermées.`);
if (process.env.TS_PRINT_SECRET) console.log(`TOTP_SECRET=${secret}`);
