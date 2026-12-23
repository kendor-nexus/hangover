import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.ts';
import { readConfig } from './config.ts';
import { bootstrapAdmin, inviteUrl, replaceAdminInvite } from './core/auth.ts';
import { openDatabase } from './db/database.ts';
import { migrate } from './db/migrate.ts';
import { externalServices } from './external/index.ts';

const config = readConfig(process.env);
// server/src/main.ts and the bundle server/dist/main.js both sit two levels below the root.
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

mkdirSync(config.dataDir, { recursive: true });
const db = openDatabase(path.join(config.dataDir, 'hangover.db'));
const applied = migrate(db);

// `node server/dist/main.js admin-link`: a new link for the administrator, printed only here and
// never in the log of the container (docs/06-cicd.md, Restoring administrator access).
if (process.argv[2] === 'admin-link') {
  const admin = replaceAdminInvite(db, new Date());
  db.close();
  if (!admin) {
    console.error('No administrator in the database; the first start creates him.');
    process.exit(1);
  }
  console.log(
    `New invitation link for ${admin.name}; his devices are signed out, ${admin.keys} keys deleted:`,
  );
  console.log(inviteUrl(config.baseUrl, admin.token));
  process.exit(0);
}

const app = await buildApp({
  version: config.version,
  db,
  baseUrl: config.baseUrl,
  timeZone: config.timeZone,
  webRoot,
  filesDir: path.join(config.dataDir, 'files'),
  backupDir: path.join(config.dataDir, 'backups'),
  external: externalServices(config.externalServices, config),
  jobs: true,
  logger: true,
});
app.log.info(
  { version: config.version, dataDir: config.dataDir, external: config.externalServices, applied },
  'database ready',
);
if (!existsSync(webRoot)) {
  app.log.warn({ webRoot }, 'no built UI, serving /api only');
}
// First start only: the way in for the administrator (docs/06-cicd.md, Fresh installation).
const adminToken = bootstrapAdmin(db, new Date());
if (adminToken) {
  app.log.info(
    { inviteUrl: inviteUrl(config.baseUrl, adminToken) },
    'invitation link for the administrator',
  );
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void app.close().finally(() => db.close());
  });
}

await app.listen({ host: config.host, port: config.port });
