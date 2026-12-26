import { HttpError } from './errors.js';

const MAX_MESSAGES = 5;
const WINDOW_MS = 10_000;

export function createChat({ db, bus, matches, moderate }) {
  return {
    async post(matchId, user, body) {
      const text = typeof body?.text === 'string' ? body.text.trim() : '';
      if (!text || text.length > 280) throw new HttpError(400, 'BAD_TEXT', 'Write a message of 1 to 280 characters.');
      await matches.get(matchId); // 404 for an unknown match

      // Counted before moderation: blocked messages also use up the allowance,
      // and nobody can run up our AI bill by flooding.
      const wait = await bus.limit(`chat:${matchId}:${user.id}`, MAX_MESSAGES, WINDOW_MS);
      if (wait) {
        const seconds = Math.ceil(wait / 1000);
        throw new HttpError(429, 'TOO_FAST', `You can send 5 messages every 10 seconds. Try again in ${seconds} s.`, { retryAfter: seconds });
      }
      const verdict = await moderate(text);
      const { rows: [saved] } = await db.query(
        `INSERT INTO chat_messages (match_id, user_id, text, status, reason) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, created_at AS "createdAt"`,
        [matchId, user.id, text, verdict.allow ? 'visible' : 'blocked', verdict.allow ? null : `${verdict.category} (${verdict.by})`],
      );
      if (!verdict.allow) {
        throw new HttpError(422, 'BLOCKED', 'That message was blocked. Keep it about the cricket and respectful.', { category: verdict.category });
      }
      const message = { ...saved, userId: user.id, name: user.name, text };
      await bus.publish({ type: 'chat', matchId, message });
      return message;
    },

    async recent(matchId) {
      const { rows } = await db.query(
        `SELECT c.id, c.text, c.created_at AS "createdAt", u.id AS "userId", u.name
         FROM chat_messages c JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1 AND c.status = 'visible' ORDER BY c.id DESC LIMIT 50`,
        [matchId],
      );
      return rows.reverse();
    },
    async blocked(matchId) {
      const { rows } = await db.query(
        `SELECT c.id, c.text, c.reason, c.created_at AS "createdAt", u.name
         FROM chat_messages c JOIN users u ON u.id = c.user_id
         WHERE c.match_id = $1 AND c.status = 'blocked' ORDER BY c.id DESC LIMIT 50`,
        [matchId],
      );
      return rows;
    },
  };
}
