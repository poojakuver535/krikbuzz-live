import { randomBytes } from 'node:crypto';

const production = process.env.NODE_ENV === 'production';

function jwtSecret(env) {
  if (env.JWT_SECRET) return env.JWT_SECRET;
  if (production) throw new Error('JWT_SECRET must be set in production');
  return randomBytes(32).toString('hex'); // dev only: logins end when the server restarts
}

export function loadConfig(env = process.env) {
  const demoOvers = Number(env.DEMO_OVERS ?? 10);
  const demoIntervalMs = Number(env.DEMO_INTERVAL_MS ?? 2500);
  if (!(Number.isInteger(demoOvers) && demoOvers >= 2 && demoOvers <= 50)) throw new Error('DEMO_OVERS must be 2 to 50');
  if (!(demoIntervalMs >= 100 && demoIntervalMs <= 3000)) throw new Error('DEMO_INTERVAL_MS must be 100 to 3000');
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL || null, // null: embedded Postgres (PGlite)
    databaseSsl: env.DATABASE_SSL === 'true',
    pgliteDir: env.PGLITE_DIR ?? '.data/pglite',
    redisUrl: env.REDIS_URL || null,
    jwtSecret: jwtSecret(env),
    admin: env.ADMIN_EMAIL && env.ADMIN_PASSWORD
      ? { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } : null,
    demoOvers,
    demoIntervalMs,
    keepRounds: Number(env.KEEP_ROUNDS ?? 10),
    commentaryMode: env.COMMENTARY_MODE === 'live' ? 'live' : 'bank',
    pushContact: env.PUSH_CONTACT ?? 'mailto:admin@example.com',
    llmProviders: llmProviders(env),
  };
}

/** Any OpenAI-compatible service works. They are tried in this order. */
function llmProviders(env) {
  const providers = [];
  if (env.GEMINI_API_KEY) {
    providers.push({
      name: 'gemini',
      url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      key: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL ?? 'gemini-3.5-flash-lite',
      reasoningEffort: env.GEMINI_REASONING ?? 'minimal',
    });
  }
  if (env.GROQ_API_KEY) {
    providers.push({
      name: 'groq',
      url: 'https://api.groq.com/openai/v1/chat/completions',
      key: env.GROQ_API_KEY,
      model: env.GROQ_MODEL ?? 'openai/gpt-oss-20b',
      reasoningEffort: env.GROQ_REASONING ?? 'low',
    });
  }
  if (env.LLM_URL && env.LLM_API_KEY && env.LLM_MODEL) {
    providers.push({ name: 'custom', url: env.LLM_URL, key: env.LLM_API_KEY, model: env.LLM_MODEL });
  }
  return providers;
}
