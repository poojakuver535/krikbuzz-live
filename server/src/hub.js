// The WebSocket hub. Every fan of a match is in one room. The promise to each
// fan: every ball after `since`, exactly once, in order, then live.
import { randomUUID } from 'node:crypto';
import { WebSocketServer } from 'ws';

const MAX_BUFFERED = 1024 * 1024; // a fan this far behind is cut off and will reconnect
const RECENT = 300; // balls kept in memory per match, so most reconnects never touch the database

export function createHub({ matches, bus }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const rooms = new Map(); // matchId -> { fans: Set, recent: [{ seq, frame }] }
  const instance = randomUUID();
  const viewers = new Map(); // instance -> { counts, at }

  const roomOf = (matchId) => {
    if (!rooms.has(matchId)) rooms.set(matchId, { fans: new Set(), recent: [] });
    return rooms.get(matchId);
  };

  function send(fan, frame) {
    if (fan.socket.readyState !== fan.socket.OPEN) return;
    if (fan.socket.bufferedAmount > MAX_BUFFERED) fan.socket.terminate();
    else fan.socket.send(frame);
  }

  function sendBall(fan, { seq, frame }) {
    if (seq <= fan.lastSeq) return; // already has it
    fan.lastSeq = seq;
    send(fan, frame);
  }

  async function missedBalls(matchId, room, since) {
    if (room.recent.length && room.recent[0].seq <= since + 1) {
      return room.recent.filter((ball) => ball.seq > since);
    }
    const balls = await matches.ballsSince(matchId, since);
    return balls.map((ball) => ({ seq: ball.seq, frame: JSON.stringify(ball) }));
  }

  /**
   * Send a fan everything they missed. While this runs, live balls are parked in
   * fan.waiting; they go out afterwards, so a live ball never overtakes an old one.
   */
  async function catchUp(matchId, room, fan) {
    fan.waiting = [];
    try {
      for (const ball of await missedBalls(matchId, room, fan.lastSeq)) sendBall(fan, ball);
      for (const ball of fan.waiting) sendBall(fan, ball);
      fan.waiting = null;
    } catch (error) {
      console.error('catch up failed:', error.message);
      fan.socket.close(1011, 'Could not load missed balls'); // the client will retry
    }
  }

  function onBall(event) {
    const room = roomOf(event.matchId);
    const ball = { seq: event.seq, frame: JSON.stringify(event) }; // serialise once, send to everyone
    const newest = room.recent.at(-1)?.seq;
    if (event.seq <= newest) return; // two servers bowled at once and this one arrived late: already sent from the database
    if (newest !== undefined && event.seq !== newest + 1) room.recent = []; // a gap: forget, never guess
    room.recent.push(ball);
    if (room.recent.length > RECENT) room.recent.shift();

    for (const fan of room.fans) {
      if (fan.waiting) fan.waiting.push(ball);
      else if (event.seq > fan.lastSeq + 1) catchUp(event.matchId, room, fan); // this server missed a ball
      else sendBall(fan, ball);
    }
  }

  bus.subscribe((event) => {
    if (event.type === 'presence') return void viewers.set(event.instance, { counts: event.counts, at: Date.now() });
    if (event.type === 'ball') return onBall(event);
    const room = rooms.get(event.matchId);
    if (!room) return;
    const frame = JSON.stringify(event);
    if (event.type === 'commentary') {
      // Keep the replay copy up to date with the better line.
      const cached = room.recent.find((ball) => ball.seq === event.seq);
      if (cached) {
        cached.frame = JSON.stringify({ ...JSON.parse(cached.frame), commentary: event.commentary, commentarySource: event.commentarySource });
      }
    }
    for (const fan of room.fans) send(fan, frame);
  });

  wss.on('connection', async (socket, matchId, since) => {
    socket.alive = true;
    socket.on('pong', () => { socket.alive = true; });
    socket.on('error', () => socket.terminate());
    try {
      const last = await matches.lastSeq(matchId);
      if (last === null) return socket.close(4404, 'No such match');
      if (socket.readyState !== socket.OPEN) return;
      const room = roomOf(matchId);
      // No `since`: start from now. A `since` from the future (an old database): also now.
      const fan = { socket, lastSeq: since === null ? last : Math.min(since, last), waiting: null };
      socket.on('close', () => room.fans.delete(fan));
      send(fan, JSON.stringify({ type: 'hello', matchId, seq: last }));
      room.fans.add(fan); // join first, then catch up: no ball can fall in between
      await catchUp(matchId, room, fan);
    } catch (error) {
      console.error('ws:', error.message);
      socket.close(1011, 'Try again');
    }
  });

  // Find dead connections, for example a phone that lost its network.
  const heartbeat = setInterval(() => {
    for (const socket of wss.clients) {
      if (!socket.alive) socket.terminate();
      else {
        socket.alive = false;
        socket.ping();
      }
    }
  }, 30_000);

  // Every instance shares its viewer counts; every instance shows the sum.
  const presence = setInterval(() => {
    const counts = Object.fromEntries([...rooms].map(([id, room]) => [id, room.fans.size]));
    bus.publish({ type: 'presence', instance, counts });
    for (const [id, seen] of viewers) if (seen.at < Date.now() - 15_000) viewers.delete(id);
    for (const [matchId, room] of rooms) {
      const total = [...viewers.values()].reduce((sum, seen) => sum + (seen.counts[matchId] ?? 0), 0);
      const frame = JSON.stringify({ type: 'viewers', matchId, viewers: Math.max(total, room.fans.size) });
      for (const fan of room.fans) send(fan, frame);
    }
  }, 4000);

  return {
    /** Handles the HTTP "upgrade" request for /ws?matchId=<id>&since=<seq>. */
    upgrade(request, socket, head) {
      const url = new URL(request.url, 'http://localhost');
      const sinceText = url.searchParams.get('since');
      const since = sinceText === null || sinceText === '' ? null : Number(sinceText);
      const valid = url.pathname === '/ws' && (since === null || (Number.isInteger(since) && since >= 0));
      if (!valid) return socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, url.searchParams.get('matchId') ?? '', since);
      });
    },
    connections: () => wss.clients.size,
    close() {
      clearInterval(heartbeat);
      clearInterval(presence);
      for (const socket of wss.clients) socket.close(1001, 'Server restarting');
    },
  };
}
