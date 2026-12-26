// Contract tests: the routes, status codes and shapes promised in the brief.
import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boot } from './helpers.js';

let app;
before(async () => { app = await boot(); });
after(() => app.close());

test('health', async () => {
  assert.deepEqual(await app.call('GET', '/api/health'), { status: 200, body: { status: 'ok' } });
});

test('sign-up and login return a token and user; roles cannot be chosen', async () => {
  const body = { email: 'Asha@Test.dev', password: 'secret1', name: 'Asha', role: 'admin' };
  const signup = await app.call('POST', '/api/auth/signup', { body });
  assert.equal(signup.status, 201);
  assert.ok(signup.body.token);
  assert.equal(signup.body.user.role, 'fan');
  assert.equal(signup.body.user.password_hash, undefined);
  assert.equal((await app.call('POST', '/api/auth/signup', { body })).status, 409);
  assert.equal((await app.call('POST', '/api/auth/login', { body: { email: 'asha@test.dev', password: 'secret1' } })).status, 200);
  assert.equal((await app.call('POST', '/api/auth/login', { body: { email: 'asha@test.dev', password: 'wrong' } })).status, 401);
  assert.equal((await app.call('POST', '/api/auth/signup', { body: { email: 'x', password: 'secret1', name: 'X' } })).status, 400);
});

test('simulate is for admins only', async () => {
  const path = '/api/matches/demo/simulate';
  assert.equal((await app.call('POST', path)).status, 401);
  assert.equal((await app.call('POST', path, { token: await app.fan() })).status, 403);
  assert.equal((await app.call('POST', path, { token: 'nonsense' })).status, 401);
  const { status, body } = await app.call('POST', path, { token: await app.admin(), body: { outcome: '4' } });
  assert.equal(status, 200);
  assert.equal(body.ball.batRuns, 4);
  assert.equal((await app.call('POST', path, { token: await app.admin(), body: { action: 'pause' } })).status, 409);
});

test('balls after seq: every one, in order, with increasing seq', async () => {
  for (let i = 0; i < 5; i += 1) await app.matches.bowl('demo');
  const { body: { balls } } = await app.call('GET', '/api/matches/demo/balls?since=2');
  const last = await app.matches.lastSeq('demo');
  assert.deepEqual(balls.map((b) => b.seq), Array.from({ length: last - 2 }, (_, i) => i + 3));
  assert.ok(balls.every((b) => b.type === 'ball' && b.commentary.length > 0));
  assert.equal((await app.call('GET', '/api/matches/demo/balls?since=-1')).status, 400);
  assert.equal((await app.call('GET', '/api/matches/nope/balls?since=0')).status, 404);
});

test('balls bowled at the same moment still get gap-free numbers', async () => {
  const from = await app.matches.lastSeq('demo');
  const results = await Promise.all(Array.from({ length: 10 }, () => app.matches.bowl('demo')));
  const seqs = results.map((r) => r.ball.seq).toSorted((a, b) => a - b);
  assert.deepEqual(seqs, Array.from({ length: 10 }, (_, i) => from + 1 + i));
});

test('predictions: open, once only, locked, scored, on the leaderboard', async () => {
  const path = '/api/matches/demo/predictions';
  const [right, near, wrong] = [await app.fan('Right'), await app.fan('Near'), await app.fan('Wrong')];
  // Go to the start of a match, so there is room for the next over
  await app.bowlUntil((r) => r.finished, '0');
  await app.matches.bowl('demo', { outcome: '0' });
  const { body: { match } } = await app.call('GET', '/api/matches/demo');
  const { innings, over } = match.openOvers[0];
  assert.deepEqual([innings, over], [1, 1]);

  assert.equal((await app.call('POST', path, { body: { innings, over, bucket: '6-10' } })).status, 401);
  assert.equal((await app.call('POST', path, { token: right, body: { innings, over, bucket: '7' } })).status, 400);
  assert.equal((await app.call('POST', path, { token: right, body: { innings, over: 99, bucket: '6-10' } })).status, 400);
  assert.equal((await app.call('POST', path, { token: right, body: { innings, over: 0, bucket: '6-10' } })).status, 409);

  // Ten identical requests at once: exactly one may succeed
  const tries = await Promise.all(Array.from({ length: 10 }, () => app.call('POST', path, { token: right, body: { innings, over, bucket: '6-10' } })));
  assert.deepEqual(tries.map((t) => t.status).toSorted(), [201, ...Array(9).fill(409)]);
  assert.equal((await app.call('POST', path, { token: near, body: { innings, over, bucket: '0-5' } })).status, 201);
  assert.equal((await app.call('POST', path, { token: wrong, body: { innings, over: over + 1, bucket: '11+' } })).status, 201);

  await app.bowlUntil((r) => r.overEnded, '0'); // finish over 0
  await app.matches.bowl('demo', { outcome: '2' }); // over 1 starts...
  const late = await app.call('POST', path, { token: wrong, body: { innings, over, bucket: '6-10' } });
  assert.equal(late.status, 409);
  assert.equal(late.body.code, 'LOCKED');
  await app.bowlUntil((r) => r.overEnded, '1'); // ...and goes for 2 + 5 = 7

  const { body: { leaderboard } } = await app.call('GET', '/api/matches/demo/leaderboard');
  const points = Object.fromEntries(leaderboard.map((r) => [r.name, r.points]));
  assert.deepEqual(points, { Right: 10, Near: 3, Wrong: 0 });
  assert.equal(leaderboard[0].rank, 1);
  const mine = await app.call('GET', `${path}/me`, { token: right });
  assert.equal(mine.body.predictions[0].actualRuns, 7);
  assert.equal(mine.body.total.points, 10);
});

test('predictions for overs that are never bowled are void', async () => {
  await app.bowlUntil((r) => r.finished, '0');
  await app.matches.bowl('demo', { outcome: 'W' });
  const token = await app.fan('Unlucky');
  await app.call('POST', '/api/matches/demo/predictions', { token, body: { innings: 1, over: 2, bucket: '0-5' } });
  await app.bowlUntil((r) => r.inningsEnded, 'W'); // all out in the second over
  const { body } = await app.call('GET', '/api/matches/demo/predictions/me', { token });
  assert.equal(body.predictions[0].status, 'void');
});

test('chat: login, abuse gives 422, the sixth message in 10 s gives 429', async () => {
  const path = '/api/matches/demo/chat';
  assert.equal((await app.call('POST', path, { body: { text: 'hi' } })).status, 401);
  const token = await app.fan();
  assert.equal((await app.call('POST', path, { token, body: { text: '   ' } })).status, 400);
  assert.equal((await app.call('POST', path, { token, body: { text: 'you are a f.u.c.k.i.n.g idiot' } })).status, 422);
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await app.call('POST', path, { token, body: { text: `what a shot ${i}` } })).status);
  assert.deepEqual(statuses, [201, 201, 201, 201, 429]);
  const { body: { messages } } = await app.call('GET', path);
  assert.ok(messages.every((m) => m.text.startsWith('what a shot')));
  assert.equal((await app.call('GET', `${path}/blocked`, { token })).status, 403);
});

test('bad JSON is a 400 and unknown routes are a 404', async () => {
  const response = await fetch(`http://localhost:${app.port}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{oops' });
  assert.equal(response.status, 400);
  assert.equal((await app.call('GET', '/api/nothing')).status, 404);
});

test('push accepts only real push services', async () => {
  const keys = { p256dh: 'x', auth: 'y' };
  const send = (endpoint) => app.call('POST', '/api/matches/demo/push', { body: { subscription: { endpoint, keys } } });
  assert.equal((await send('https://localhost/admin')).status, 400);
  assert.equal((await send('https://evilfcm.googleapis.com.example.org/x')).status, 400);
  assert.equal((await send('https://fcm.googleapis.com/fcm/send/abc')).status, 201);
});
