// HTTP routes. Each one checks who is calling, then hands over to a service.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { HttpError } from './errors.js';
import { OUTCOMES } from './simulator.js';

const webDir = fileURLToPath(new URL('../../web/dist', import.meta.url));

export function createApp({ auth, matches, chat, ask, summaries, push, bus, afterBall, info }) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      'Content-Security-Policy': "default-src 'self'; connect-src 'self' ws: wss:; img-src 'self' data:; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const limit = (name, max, windowMs, keyOf) => async (req, _res, next) => {
    const wait = await bus.limit(`${name}:${keyOf(req)}`, max, windowMs);
    if (wait) {
      const seconds = Math.ceil(wait / 1000);
      throw new HttpError(429, 'TOO_MANY', `Too many requests. Try again in ${seconds} s.`, { retryAfter: seconds });
    }
    next();
  };
  const byIp = (req) => req.ip;
  const byLogin = (req) => `${req.ip}:${String(req.body?.email).toLowerCase().slice(0, 200)}`;
  const byUser = (req) => req.user.id;

  const api = express.Router();
  api.get('/health', (_req, res) => res.json({ status: 'ok' }));
  api.get('/info', (_req, res) => res.json(info()));

  api.post('/auth/signup', limit('signup', 200, 600_000, byIp), async (req, res) => res.status(201).json(await auth.signup(req.body)));
  api.post('/auth/login', limit('login', 10, 60_000, byLogin), async (req, res) => res.json(await auth.login(req.body)));
  api.get('/auth/me', auth.require(), (req, res) => res.json({ user: req.user }));

  api.get('/matches', async (_req, res) => res.json({ matches: await matches.list() }));
  api.get('/matches/:id', async (req, res) => {
    const match = await matches.get(req.params.id);
    // Everything a fresh page needs. The browser then opens /ws?since=<last seq here>.
    const [balls, inningsSummaries] = await Promise.all([
      matches.ballsOfRound(match.id, match.round), summaries.latest(match.id)]);
    res.json({ match, balls, summaries: inningsSummaries });
  });
  api.get('/matches/:id/balls', async (req, res) => {
    const since = Number(req.query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'BAD_SINCE', 'since must be a whole number from 0.');
    await matches.get(req.params.id);
    res.json({ balls: await matches.ballsSince(req.params.id, since) });
  });

  api.post('/matches/:id/predictions', auth.require(), async (req, res) => {
    res.status(201).json({ prediction: await matches.predict(req.params.id, req.user, req.body) });
  });
  api.get('/matches/:id/predictions/me', auth.require(), async (req, res) => {
    const [predictions, total] = await Promise.all([
      matches.myPredictions(req.params.id, req.user.id), matches.myTotal(req.params.id, req.user.id)]);
    res.json({ predictions, total });
  });
  api.get('/matches/:id/leaderboard', async (req, res) => {
    await matches.get(req.params.id);
    res.json({ leaderboard: await matches.leaderboard(req.params.id) });
  });

  api.get('/matches/:id/chat', async (req, res) => {
    await matches.get(req.params.id);
    res.json({ messages: await chat.recent(req.params.id) });
  });
  api.post('/matches/:id/chat', auth.require(), async (req, res) => {
    res.status(201).json({ message: await chat.post(req.params.id, req.user, req.body) });
  });
  api.get('/matches/:id/chat/blocked', auth.require('admin'), async (req, res) => {
    res.json({ messages: await chat.blocked(req.params.id) });
  });

  api.post('/matches/:id/ask', auth.require(), limit('ask', 15, 60_000, byUser), async (req, res) => {
    res.json(await ask(req.params.id, req.body));
  });

  // { action: "ball", outcome?: "W" } bowls one ball now. Other actions: start, pause, reset, speed.
  api.post('/matches/:id/simulate', auth.require('admin'), async (req, res) => {
    const { id } = req.params;
    const { action = 'ball', outcome = null, intervalMs } = req.body ?? {};
    if (action === 'ball') {
      if (outcome !== null && !OUTCOMES.includes(outcome)) {
        throw new HttpError(400, 'BAD_OUTCOME', `outcome must be one of ${OUTCOMES.join(', ')}.`);
      }
      const result = await matches.bowl(id, { outcome });
      afterBall(result);
      return res.json({ ball: result.ball });
    }
    if (action === 'start') await matches.setStatus(id, 'live');
    else if (action === 'pause') await matches.setStatus(id, 'paused');
    else if (action === 'reset') await matches.reset(id);
    else if (action === 'speed') await matches.setInterval(id, intervalMs);
    else throw new HttpError(400, 'BAD_ACTION', 'action must be ball, start, pause, reset or speed.');
    res.json({ match: await matches.get(id) });
  });

  api.get('/push/key', (_req, res) => res.json({ publicKey: push.publicKey }));
  api.post('/matches/:id/push', limit('push', 20, 60_000, byIp), async (req, res) => {
    await matches.get(req.params.id);
    res.status(201).json(await push.subscribe(req.params.id, req.body?.subscription));
  });
  api.delete('/push', async (req, res) => {
    await push.unsubscribe(req.body?.endpoint);
    res.status(204).end();
  });
  api.use(() => { throw new HttpError(404, 'NOT_FOUND', 'There is nothing at this address.'); });
  app.use('/api', api);

  if (existsSync(webDir)) {
    // Files in /assets have a hash in the name, so they can be cached forever.
    app.use('/assets', express.static(`${webDir}/assets`, { immutable: true, maxAge: '1y', fallthrough: false }));
    app.use(express.static(webDir, { maxAge: 0 }));
  }

  // Express recognises an error handler by its four arguments
  app.use((error, _req, res, _next) => {
    if (error instanceof HttpError) {
      if (error.extra.retryAfter) res.set('Retry-After', String(error.extra.retryAfter));
      return res.status(error.status).json({ error: error.message, code: error.code, ...error.extra });
    }
    if (error.status >= 400 && error.status < 500) { // bad JSON, too large, missing file
      return res.status(error.status).json({ error: 'The request is not valid.', code: 'BAD_REQUEST' });
    }
    console.error(error);
    res.status(500).json({ error: 'Something went wrong on our side. Try again.', code: 'SERVER_ERROR' });
  });
  return app;
}
