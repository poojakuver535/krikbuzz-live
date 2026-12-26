import assert from 'node:assert/strict';
import test, { after, before } from 'node:test';
import { boot } from './helpers.js';

let app;
before(async () => { app = await boot({ simulate: true }); });
after(() => app.close());

test('50 fans each get every ball, in order, within a second', async () => {
  const fans = Array.from({ length: 50 }, () => app.connect('matchId=demo'));
  await Promise.all(fans.map((fan) => fan.until(() => fan.balls().length >= 15)));
  for (const fan of fans) {
    const seqs = fan.balls().map((b) => b.seq);
    seqs.forEach((seq, i) => assert.equal(seq, seqs[0] + i));
    for (const ball of fan.balls()) assert.ok(ball.receivedAt - Date.parse(ball.ts) < 1000);
    fan.socket.terminate();
  }
});

test('a fan who drops out gets every missed ball before the live ones', async () => {
  const fan = app.connect('matchId=demo');
  await fan.until(() => fan.balls().length >= 3);
  fan.socket.terminate();
  const last = fan.balls().at(-1).seq;
  await new Promise((resolve) => { setTimeout(resolve, 800); });

  const back = app.connect(`matchId=demo&since=${last}`);
  await back.until(() => back.balls().length >= 15);
  back.balls().forEach((ball, i) => assert.equal(ball.seq, last + 1 + i));
  back.socket.terminate();
});

test('since=0 replays from the first ball while new balls keep coming', async () => {
  const fans = Array.from({ length: 10 }, () => app.connect('matchId=demo&since=0'));
  const target = (await app.matches.lastSeq('demo')) + 5;
  await Promise.all(fans.map((fan) => fan.until(() => fan.balls().at(-1)?.seq >= target)));
  for (const fan of fans) {
    fan.balls().forEach((ball, i) => assert.equal(ball.seq, i + 1));
    fan.socket.terminate();
  }
});

test('an unknown match closes the socket and a bad since is refused', async () => {
  const lost = app.connect('matchId=nope');
  assert.equal(await new Promise((resolve) => { lost.socket.on('close', resolve); }), 4404);
  const bad = app.connect('matchId=demo&since=abc');
  await new Promise((resolve) => { bad.socket.on('error', resolve); });
});

test('chat reaches the other fans live', async () => {
  const fan = app.connect('matchId=demo');
  await fan.until((messages) => messages.some((m) => m.type === 'hello'));
  await app.call('POST', '/api/matches/demo/chat', { token: await app.fan('Meera'), body: { text: 'come on Mumbai' } });
  await fan.until((messages) => messages.some((m) => m.type === 'chat' && m.message.text === 'come on Mumbai'));
  fan.socket.terminate();
});
