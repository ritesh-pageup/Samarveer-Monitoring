// Prints the start-up configuration check (as production) for an env file, without values:
//   node --env-file=../admin-web/.env.production.local scripts/check-config.mjs [admin-web|consumer]
import { checkEnv } from '../src/config.js';

const role = process.argv[2] || 'admin-web';
const { errors, warnings } = checkEnv(role, { ...process.env, NODE_ENV: 'production' });
for (const w of warnings) console.log(`[WARN] ${w}`);
for (const e of errors) console.log(`[ERROR] ${e}`);
console.log(errors.length ? `${role}: would REFUSE to start` : `${role}: configuration OK`);
process.exitCode = errors.length ? 1 : 0;
