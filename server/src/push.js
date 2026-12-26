// Web push for wickets. The VAPID key pair is created once and kept in the database.
import * as webpush from 'web-push';
import { HttpError } from './errors.js';

const HOURS = 3; // the demo never ends, so a subscription must

// The server calls the subscription URL, so allow only the browsers' push services.
const PUSH_HOSTS = /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/;

function checkSubscription(subscription) {
  let url = null;
  try {
    url = new URL(subscription.endpoint);
  } catch { /* handled below */ }
  const ok = url?.protocol === 'https:' && PUSH_HOSTS.test(url.hostname)
    && typeof subscription.keys?.p256dh === 'string' && typeof subscription.keys?.auth === 'string';
  if (!ok) throw new HttpError(400, 'BAD_SUBSCRIPTION', 'That is not a valid push subscription.');
}

export async function createPush({ db, config }) {
  await db.query(`INSERT INTO settings (key, value) VALUES ('vapid', $1) ON CONFLICT DO NOTHING`,
    [JSON.stringify(webpush.generateVAPIDKeys())]);
  const { rows: [{ value: keys }] } = await db.query(`SELECT value FROM settings WHERE key = 'vapid'`);
  const vapidDetails = { subject: config.pushContact, ...keys };

  return {
    publicKey: keys.publicKey,
    async subscribe(matchId, subscription) {
      checkSubscription(subscription ?? {});
      await db.query(
        `INSERT INTO push_subscriptions (endpoint, match_id, subscription, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(hours => $4))
         ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id,
           subscription = EXCLUDED.subscription, expires_at = EXCLUDED.expires_at`,
        [subscription.endpoint, matchId, JSON.stringify(subscription), HOURS],
      );
      return { hours: HOURS };
    },
    unsubscribe: (endpoint) => db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [String(endpoint)]),

    async wicket(ball) {
      await db.query('DELETE FROM push_subscriptions WHERE expires_at < now()');
      const { rows } = await db.query('SELECT endpoint, subscription FROM push_subscriptions WHERE match_id = $1', [ball.matchId]);
      const payload = JSON.stringify({
        title: `Wicket! ${ball.wicket.batter} ${ball.wicket.kind}`,
        body: `${ball.team} ${ball.score.runs}/${ball.score.wickets} (${ball.score.overs} overs)`,
        url: `/#/match/${ball.matchId}`,
        tag: `wicket-${ball.matchId}`, // a new wicket replaces the old notification
      });
      await Promise.allSettled(rows.map(async ({ endpoint, subscription }) => {
        try {
          await webpush.sendNotification(subscription, payload, { vapidDetails, TTL: 60, timeout: 5000 });
        } catch (error) {
          if ([404, 410].includes(error.statusCode)) await this.unsubscribe(endpoint); // the browser cancelled it
        }
      }));
    },
  };
}
