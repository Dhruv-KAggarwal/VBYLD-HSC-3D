/**
 * Makes the key pair behind the app's licences. Run once.
 *   node tools/license-keys.mjs https://your-site.example
 * The public half and the address go into lib/account.config.json. The private
 * half is printed once: store it in Vercel as LICENSE_PRIVATE_KEY, nowhere else.
 */
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const site = process.argv[2]?.replace(/\/$/, '');
if (!/^https:\/\/[^/]+$/.test(site || '')) { console.error('Give the address of the site, for example https://skyforge.example'); process.exit(1); }
const file = new URL('../lib/account.config.json', import.meta.url);
const config = JSON.parse(readFileSync(file, 'utf8'));
if (config.publicKey && !process.argv.includes('--replace')) {
  console.error('There is a key already. A new one signs out every installed copy; add --replace if you mean it.');
  process.exit(1);
}
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
writeFileSync(file, `${JSON.stringify({ ...config, site, publicKey: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') }, null, 2)}\n`);
console.log(`LICENSE_PRIVATE_KEY=${privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')}`);
