// The match service: the only code that writes balls, scores and predictions.
import {
  BUCKETS, applyBall, bucketFor, newRound, openOvers, pointsFor, resultText, scoreOf,
} from '../../shared/cricket.js';
import { HttpError } from './errors.js';
import { nextBall } from './simulator.js';
import { TEAMS } from './teams.js';

const toBall = (row) => ({ ...row.data, commentary: row.commentary, commentarySource: row.commentary_source });

export function createMatches({ db, bus, config, commentary }) {
  function toMatch(row) {
    return {
      id: row.id,
      title: row.title,
      status: row.status,
      loops: row.loops,
      teams: row.teams,
      totalOvers: row.total_overs,
      intervalMs: row.interval_ms,
      seq: row.last_seq,
      round: row.state.round,
      score: scoreOf(row.state),
      innings: row.state.innings.map((_, i) => scoreOf(row.state, i + 1)),
      result: resultText(row.state, row.teams),
      openOvers: row.status === 'completed' ? [] : openOvers(row.state, { loops: row.loops }),
    };
  }

  async function row(id) {
    const { rows } = await db.query('SELECT * FROM matches WHERE id = $1', [id]);
    if (!rows[0]) throw new HttpError(404, 'NO_MATCH', 'There is no match with that id.');
    return rows[0];
  }

  /**
   * Bowl one ball. Everything happens in ONE transaction that holds the lock on
   * the match row, so: seq has no gaps or duplicates, even with two servers; the
   * score always equals the sum of the stored balls; an over is scored once only.
   */
  async function bowl(matchId, { outcome = null, onlyIfLive = false } = {}) {
    const events = await db.tx(async (q) => {
      const { rows: [match] } = await q('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
      if (!match) throw new HttpError(404, 'NO_MATCH', 'There is no match with that id.');
      if (onlyIfLive && match.status !== 'live') return null;
      if (match.status === 'completed') throw new HttpError(409, 'COMPLETED', 'This match is over.');

      const before = match.state.finished
        ? newRound(match.state.round + 1, match.total_overs) : match.state;
      const raw = nextBall(before, match.teams, { outcome });
      const { state, overEnded, inningsEnded } = applyBall(before, raw);
      const line = commentary.instant(raw);
      const ball = {
        type: 'ball',
        matchId,
        seq: match.last_seq + 1,
        ts: new Date().toISOString(),
        ...raw,
        score: scoreOf(state, raw.innings),
      };
      const status = state.finished && !match.loops ? 'completed' : match.status;

      await q(
        `INSERT INTO balls (match_id, seq, round, innings, over, data, commentary, commentary_source)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [matchId, ball.seq, ball.round, ball.innings, ball.over, JSON.stringify(ball), line.text, line.source],
      );
      await q('UPDATE matches SET state = $2, last_seq = $3, status = $4 WHERE id = $1',
        [matchId, JSON.stringify(state), ball.seq, status]);

      let scored = 0;
      if (overEnded) scored = await scoreOver(q, matchId, ball, overEnded);
      if (inningsEnded) {
        // The innings closed early: predictions for overs never bowled are void.
        await q(
          `UPDATE predictions SET status = 'void'
           WHERE match_id = $1 AND round = $2 AND innings = $3 AND status = 'open'`,
          [matchId, ball.round, ball.innings],
        );
      }
      return {
        ball: { ...ball, commentary: line.text, commentarySource: line.source },
        overEnded, inningsEnded, finished: state.finished, statusChanged: status !== match.status, scored,
      };
    });
    if (!events) return null;

    // Tell the fans only after the commit: nobody can see a ball that is not stored.
    const { ball } = events;
    await bus.publish(ball);
    if (events.overEnded) {
      await bus.publish({
        type: 'over', matchId, round: ball.round, innings: ball.innings, over: ball.over,
        runs: events.overEnded.runs, wickets: events.overEnded.wickets, bucket: bucketFor(events.overEnded.runs),
      });
    }
    if (events.scored) await bus.publish({ type: 'leaderboard', matchId, leaderboard: await leaderboard(matchId, 10) });
    if (events.statusChanged) await bus.publish({ type: 'status', matchId, status: 'completed' });
    return { ...events, ball };
  }

  async function scoreOver(q, matchId, ball, over) {
    const actual = bucketFor(over.runs);
    const [a, b, c] = BUCKETS.map((bucket) => pointsFor(bucket, actual));
    const { rowCount } = await q(
      `UPDATE predictions SET status = 'scored', actual_runs = $5,
         points = CASE bucket WHEN '0-5' THEN $6::int WHEN '6-10' THEN $7::int ELSE $8::int END
       WHERE match_id = $1 AND round = $2 AND innings = $3 AND over = $4 AND status = 'open'`,
      [matchId, ball.round, ball.innings, ball.over, over.runs, a, b, c],
    );
    return rowCount;
  }

  async function leaderboard(matchId, limit = 50) {
    const { rows } = await db.query(
      `SELECT RANK() OVER (ORDER BY SUM(p.points) DESC)::int AS rank,
              u.id AS "userId", u.name, SUM(p.points)::int AS points,
              COUNT(*)::int AS predictions,
              COUNT(*) FILTER (WHERE p.points = 10)::int AS exact
       FROM predictions p JOIN users u ON u.id = p.user_id
       WHERE p.match_id = $1 AND p.status <> 'void'
       GROUP BY u.id, u.name
       ORDER BY points DESC, exact DESC, predictions, u.id LIMIT $2`,
      [matchId, limit],
    );
    return rows;
  }

  return {
    bowl,
    leaderboard,

    async seed() {
      const add = (id, title, status, loops, teams, overs) => db.query(
        `INSERT INTO matches (id, title, status, loops, teams, total_overs, interval_ms, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
        [id, title, status, loops, JSON.stringify(teams), overs, config.demoIntervalMs, JSON.stringify(newRound(1, overs))],
      );
      await add('demo', 'Always-live demo match', 'live', true, [TEAMS.monsoon, TEAMS.cyclones], config.demoOvers);
      await add('exhibition', 'Exhibition match', 'upcoming', false, [TEAMS.chargers, TEAMS.tuskers], 5);
      // The demo must be live and fast enough whatever an earlier run left behind.
      await db.query(`UPDATE matches SET status = 'live', interval_ms = $1 WHERE id = 'demo'`, [config.demoIntervalMs]);
    },

    async list() {
      const { rows } = await db.query(
        `SELECT * FROM matches
         ORDER BY CASE status WHEN 'live' THEN 0 WHEN 'paused' THEN 1 WHEN 'upcoming' THEN 2 ELSE 3 END, id`,
      );
      return rows.map(toMatch);
    },
    get: async (id) => toMatch(await row(id)),

    /** Every stored ball after seq, oldest first. */
    async ballsSince(matchId, since) {
      const { rows } = await db.query(
        'SELECT data, commentary, commentary_source FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq',
        [matchId, since],
      );
      return rows.map(toBall);
    },
    async ballsOfRound(matchId, round) {
      const { rows } = await db.query(
        'SELECT data, commentary, commentary_source FROM balls WHERE match_id = $1 AND round = $2 ORDER BY seq',
        [matchId, round],
      );
      return rows.map(toBall);
    },
    async lastSeq(matchId) {
      const { rows } = await db.query('SELECT last_seq FROM matches WHERE id = $1', [matchId]);
      return rows[0]?.last_seq ?? null;
    },

    async predict(matchId, user, body) {
      const { innings, over, bucket } = body ?? {};
      if (!BUCKETS.includes(bucket)) throw new HttpError(400, 'BAD_BUCKET', `bucket must be one of ${BUCKETS.join(', ')}.`);
      if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 0) {
        throw new HttpError(400, 'BAD_OVER', 'innings must be 1 or 2, and over a whole number from 0.');
      }
      try {
        return await db.tx(async (q) => {
          // FOR SHARE waits for a ball being bowled right now and blocks the next
          // one until we commit. So "has the over started?" cannot change under us.
          const { rows: [match] } = await q('SELECT * FROM matches WHERE id = $1 FOR SHARE', [matchId]);
          if (!match) throw new HttpError(404, 'NO_MATCH', 'There is no match with that id.');
          const { openOvers: open, score, totalOvers } = toMatch(match);
          if (over >= totalOvers) throw new HttpError(400, 'BAD_OVER', `This match has overs 0 to ${totalOvers - 1}.`, { openOvers: open });
          const slot = open.find((o) => o.innings === innings && o.over === over);
          if (!slot) {
            const past = match.status === 'completed' || innings < score.innings
              || (innings === score.innings && over <= Math.floor(score.legalBalls / 6));
            throw past
              ? new HttpError(409, 'LOCKED', 'That over has already started, so predictions are locked.', { openOvers: open })
              : new HttpError(409, 'NOT_OPEN', 'You can predict only the next two overs.', { openOvers: open });
          }
          const { rows: [saved] } = await q(
            `INSERT INTO predictions (match_id, user_id, round, innings, over, bucket)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, round, innings, over, bucket, status, points`,
            [matchId, user.id, slot.round, innings, over, bucket],
          );
          return saved;
        });
      } catch (error) {
        // The UNIQUE constraint, not a check in code, is what stops double predictions.
        if (error.code === '23505') throw new HttpError(409, 'ALREADY_PREDICTED', 'You have already predicted that over.');
        throw error;
      }
    },

    async myPredictions(matchId, userId) {
      const { rows } = await db.query(
        `SELECT id, round, innings, over, bucket, status, points, actual_runs AS "actualRuns"
         FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY id DESC LIMIT 20`,
        [matchId, userId],
      );
      return rows;
    },
    async myTotal(matchId, userId) {
      const { rows: [me] } = await db.query(
        `SELECT COALESCE(SUM(points), 0)::int AS points, COUNT(*)::int AS predictions
         FROM predictions WHERE match_id = $1 AND user_id = $2 AND status <> 'void'`,
        [matchId, userId],
      );
      return me;
    },

    async setStatus(matchId, status) {
      const match = await row(matchId);
      if (matchId === 'demo' && status !== 'live') throw new HttpError(409, 'DEMO_ALWAYS_LIVE', 'The demo match is always live.');
      if (match.status === 'completed') throw new HttpError(409, 'COMPLETED', 'This match is over. Reset it to play again.');
      await db.query('UPDATE matches SET status = $2 WHERE id = $1', [matchId, status]);
      await bus.publish({ type: 'status', matchId, status });
    },
    /** Play a completed match again as a new round; its old balls are kept. */
    async reset(matchId) {
      const match = await row(matchId);
      if (matchId === 'demo') throw new HttpError(409, 'DEMO_ALWAYS_LIVE', 'The demo match restarts by itself.');
      if (match.status !== 'completed') throw new HttpError(409, 'NOT_COMPLETED', 'Only a completed match can be reset.');
      await db.query(`UPDATE matches SET status = 'upcoming', state = $2 WHERE id = $1 AND status = 'completed'`,
        [matchId, JSON.stringify(newRound(match.state.round + 1, match.total_overs))]);
      await bus.publish({ type: 'status', matchId, status: 'upcoming' });
    },
    async setInterval(matchId, ms) {
      const max = matchId === 'demo' ? 3000 : 10_000;
      if (!Number.isInteger(ms) || ms < 500 || ms > max) throw new HttpError(400, 'BAD_INTERVAL', `intervalMs must be 500 to ${max}.`);
      await row(matchId);
      await db.query('UPDATE matches SET interval_ms = $2 WHERE id = $1', [matchId, ms]);
    },

    /** Drop old demo rounds, or an endless match would fill the disk. */
    prune: (matchId, round) => db.query(
      'DELETE FROM balls WHERE match_id = $1 AND round <= $2', [matchId, round - config.keepRounds]),
  };
}
