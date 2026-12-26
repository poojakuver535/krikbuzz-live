// Decides WHO bowls and WHEN. With several server instances exactly one of them
// (the leader) runs the simulator. Leadership is a row in `leases` that must be
// renewed every second; if the leader dies, another instance takes over in ~4 s.
import { randomUUID } from 'node:crypto';

const LEASE_SECONDS = 4;

export function createRunner({ db, matches, afterBall }) {
  const holder = randomUUID();
  const timers = new Map(); // matchId -> timeout of the next ball
  let leader = false;
  let stopped = false;
  let heartbeat;

  async function renewLease() {
    const { rowCount } = await db.query(
      `INSERT INTO leases (name, holder, expires_at)
       VALUES ('simulator', $1, now() + make_interval(secs => $2))
       ON CONFLICT (name) DO UPDATE SET holder = EXCLUDED.holder, expires_at = EXCLUDED.expires_at
       WHERE leases.holder = EXCLUDED.holder OR leases.expires_at < now()
       RETURNING holder`,
      [holder, LEASE_SECONDS],
    );
    return rowCount === 1;
  }

  async function beat() {
    try {
      leader = await renewLease();
      if (leader && !stopped) {
        for (const match of await matches.list()) {
          if (match.status === 'live' && !timers.has(match.id)) schedule(match.id, 0);
        }
      }
    } catch (error) {
      leader = false;
      console.error('runner:', error.message);
    }
    if (!stopped) heartbeat = setTimeout(beat, 1000);
  }

  function schedule(matchId, delay) {
    timers.set(matchId, setTimeout(() => tick(matchId), delay));
  }

  async function tick(matchId) {
    const started = Date.now();
    let interval = 1000;
    try {
      const result = leader && !stopped ? await matches.bowl(matchId, { onlyIfLive: true }) : null;
      if (result) afterBall(result);
      if (!result || result.statusChanged) return void timers.delete(matchId); // beat() restarts it when needed
      interval = (await matches.get(matchId)).intervalMs;
    } catch (error) {
      console.error(`could not bowl in ${matchId}:`, error.message);
    }
    if (stopped) return;
    schedule(matchId, Math.max(0, interval - (Date.now() - started)));
  }

  return {
    start: beat,
    isLeader: () => leader,
    async stop() {
      stopped = true;
      clearTimeout(heartbeat);
      for (const timer of timers.values()) clearTimeout(timer);
      // Hand over at once instead of letting the lease run out.
      await db.query('DELETE FROM leases WHERE holder = $1', [holder]).catch(() => {});
    },
  };
}
