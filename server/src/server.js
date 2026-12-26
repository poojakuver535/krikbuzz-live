// Puts the parts together. Tests call this too, with their own config.
import { createServer } from 'node:http';
import { createApp } from './app.js';
import { createAsk } from './ask.js';
import { createAuth } from './auth.js';
import { openBus } from './bus.js';
import { createChat } from './chat.js';
import { createCommentary } from './commentary.js';
import { openDb } from './db.js';
import { createHub } from './hub.js';
import { createLlm } from './llm.js';
import { createMatches } from './matches.js';
import { createModerator } from './moderation.js';
import { createPush } from './push.js';
import { createRunner } from './runner.js';
import { createSummaries } from './summary.js';

export async function startServer(config, { llm = createLlm(config.llmProviders), simulate = true } = {}) {
  const db = await openDb(config);
  const bus = await openBus(config.redisUrl);
  const commentary = createCommentary({ db, bus, llm, mode: config.commentaryMode, gapMs: config.commentaryGapMs });
  const matches = createMatches({ db, bus, config, commentary });
  const auth = createAuth({ db, config });
  const push = await createPush({ db, config });
  const summaries = createSummaries({ db, bus, llm, matches });
  await matches.seed();
  await auth.seedAdmin();
  await commentary.load();

  // Slow extras after a ball. Nothing here can delay or stop the next ball.
  function afterBall({ ball, inningsEnded, finished }) {
    const report = (what) => (error) => console.error(`${what}:`, error.message);
    matches.get(ball.matchId).then((match) => commentary.improve(ball, match.teams)).catch(report('commentary'));
    if (ball.isWicket) push.wicket(ball).catch(report('push'));
    if (inningsEnded) summaries.create(ball.matchId, ball.round, ball.innings).catch(report('summary'));
    if (finished) matches.prune(ball.matchId, ball.round).catch(report('prune'));
  }

  const hub = createHub({ matches, bus });
  const runner = createRunner({ db, matches, afterBall });
  const app = createApp({
    auth, matches, summaries, push, bus, afterBall,
    chat: createChat({ db, bus, matches, moderate: createModerator(llm) }),
    ask: createAsk({ matches, llm }),
    info: () => ({
      ai: llm.status(),
      commentaryMode: config.commentaryMode,
      database: config.databaseUrl ? 'postgres' : 'pglite',
      redis: Boolean(config.redisUrl),
      simulatorLeader: runner.isLeader(),
      connections: hub.connections(),
    }),
  });
  const server = createServer(app);
  server.on('upgrade', hub.upgrade);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(config.port, resolve);
  });
  if (simulate) await runner.start();

  return {
    port: server.address().port,
    db, matches, bus,
    async close() {
      await runner.stop();
      commentary.stop();
      hub.close();
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await bus.close();
      await db.close();
    },
  };
}
