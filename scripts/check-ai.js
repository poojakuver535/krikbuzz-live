// Is my AI key working? Makes one real call to each configured provider:
//   npm run check:ai
import { loadConfig } from '../server/src/config.js';
import { createLlm } from '../server/src/llm.js';
import { createModerator } from '../server/src/moderation.js';

const { llmProviders } = loadConfig({ ...process.env, NODE_ENV: 'development' });
if (llmProviders.length === 0) console.log('No key found. Put GEMINI_API_KEY or GROQ_API_KEY in .env');
for (const provider of llmProviders) {
  const started = Date.now();
  const verdict = await createModerator(createLlm([provider]))('Tumhare jaise fans ko stadium se nikaal dena chahiye, bewakoof');
  console.log(`${provider.name} (${provider.model}): ${verdict.by === 'ai' ? 'OK' : 'FAILED or too slow'}, ${Date.now() - started} ms`, verdict);
}
