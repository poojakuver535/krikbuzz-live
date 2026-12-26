import { loadConfig } from './config.js';
import { startServer } from './server.js';

const config = loadConfig();
const server = await startServer(config);
console.log(`Krikbuzz Live on http://localhost:${server.port}`);
console.log(`  database: ${config.databaseUrl ? 'Postgres' : 'PGlite (local files)'}, redis: ${config.redisUrl ? 'yes' : 'no'}, `
  + `AI: ${config.llmProviders.map((p) => p.model).join(', ') || 'no key, using rules and templates'}`);
if (!config.admin) console.log('  no admin account: set ADMIN_EMAIL and ADMIN_PASSWORD to create one');

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    setTimeout(() => process.exit(1), 5000).unref();
    await server.close().catch(() => {});
    process.exit(0);
  });
}
