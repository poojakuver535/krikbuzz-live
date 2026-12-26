// Checks the realtime promise against a running server, like the evaluation does:
//   node scripts/load-test.js https://your-app.onrender.com [clients] [seconds]
import { WebSocket } from 'ws';

const [base = 'http://localhost:3000', clientCount = '50', seconds = '30'] = process.argv.slice(2);
const wsUrl = `${base.replace(/^http/, 'ws').replace(/\/$/, '')}/ws?matchId=demo`;
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const problems = [];

function connect(query = '') {
  const client = { balls: [] };
  client.socket = new WebSocket(wsUrl + query);
  client.socket.on('message', (data) => {
    const message = JSON.parse(data);
    if (message.type === 'ball') client.balls.push({ seq: message.seq, sent: Date.parse(message.ts), at: Date.now() });
  });
  client.socket.on('error', (error) => problems.push(`socket: ${error.message}`));
  client.open = new Promise((resolve) => { client.socket.on('open', resolve); client.socket.on('error', resolve); });
  return client;
}

function checkOrder(name, balls, first = balls[0]?.seq) {
  balls.forEach((ball, i) => {
    if (ball.seq !== first + i) problems.push(`${name}: expected seq ${first + i}, got ${ball.seq}`);
  });
}

const clients = Array.from({ length: Number(clientCount) }, () => connect());
await Promise.all(clients.map((client) => client.open));
await wait(1000);
console.log(`${clients.length} clients connected, listening for ${seconds} s...`);

// Half way through, one client drops out for 7 seconds
await wait((Number(seconds) * 1000) / 2);
const dropped = clients.pop();
dropped.socket.close();
const last = dropped.balls.at(-1)?.seq;
await wait(7000);
const back = connect(last === undefined ? '' : `&since=${last}`);
await wait((Number(seconds) * 1000) / 2);
if (last === undefined) problems.push('no ball arrived in the first half');
else checkOrder('reconnected client', back.balls, last + 1);
if (back.balls.length < 2) problems.push('the reconnected client got no replay');

// The first arrival of a ball anywhere is our clock, so a wrong server clock does not matter
const firstSeen = new Map();
for (const { balls } of clients) for (const b of balls) firstSeen.set(b.seq, Math.min(b.at, firstSeen.get(b.seq) ?? Infinity));
const spread = clients.flatMap(({ balls }) => balls.map((b) => b.at - firstSeen.get(b.seq))).toSorted((a, b) => a - b);
const delay = clients.flatMap(({ balls }) => balls.map((b) => b.at - b.sent)).toSorted((a, b) => a - b);
clients.forEach((client, i) => checkOrder(`client ${i}`, client.balls));
const counts = clients.map((client) => client.balls.length);
if (Math.max(...counts) - Math.min(...counts) > 1) problems.push(`clients got different numbers of balls: ${Math.min(...counts)} to ${Math.max(...counts)}`);
const times = [...firstSeen.values()].toSorted((a, b) => a - b);
const gaps = times.slice(1).map((time, i) => time - times[i]);
if (Math.max(...gaps) > 3000) problems.push(`gap of ${Math.max(...gaps)} ms between balls`);
if (spread.at(-1) > 1000) problems.push(`slowest client was ${spread.at(-1)} ms behind the first`);

const p = (values, q) => values[Math.floor((values.length - 1) * q)];
console.log(`balls: ${firstSeen.size}, longest gap between balls: ${Math.max(...gaps)} ms`);
console.log(`bowled to received:        median ${p(delay, 0.5)} ms, p99 ${p(delay, 0.99)} ms, max ${delay.at(-1)} ms`);
console.log(`first client to last:      p99 ${p(spread, 0.99)} ms, max ${spread.at(-1)} ms`);
console.log(`replay after reconnecting: ${back.balls.length} balls from seq ${back.balls[0]?.seq} (last seen ${last})`);
console.log(problems.length ? `FAILED\n- ${[...new Set(problems)].slice(0, 10).join('\n- ')}` : 'PASSED');
process.exit(problems.length ? 1 : 0);
