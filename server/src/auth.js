import { randomBytes, scrypt as scryptCallback, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import { HttpError } from './errors.js';

const scrypt = promisify(scryptCallback);

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await scrypt(password, salt, 32);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function passwordMatches(password, stored) {
  const [salt, hash] = stored.split(':').map((part) => Buffer.from(part, 'hex'));
  return timingSafeEqual(await scrypt(password, salt, 32), hash);
}

const publicUser = ({ id, email, name, role }) => ({ id, email, name, role });

function readCredentials(body) {
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) {
    throw new HttpError(400, 'BAD_EMAIL', 'Enter a valid email address.');
  }
  if (password.length > 200) throw new HttpError(400, 'BAD_PASSWORD', 'That password is too long.');
  return { email, password };
}

export function createAuth({ db, config }) {
  const session = (user) => ({
    // The token says only WHO you are. The role is read from the database on
    // every request, so a role change takes effect immediately.
    token: jwt.sign({}, config.jwtSecret, { subject: String(user.id), expiresIn: '7d', algorithm: 'HS256' }),
    user: publicUser(user),
  });
  const decoyHash = hashPassword('decoy');

  return {
    async signup(body) {
      const { email, password } = readCredentials(body);
      const name = typeof body?.name === 'string' ? body.name.trim() : '';
      if (name.length < 1 || name.length > 40) throw new HttpError(400, 'BAD_NAME', 'Enter a name of 1 to 40 characters.');
      if (password.length < 6) throw new HttpError(400, 'BAD_PASSWORD', 'Use at least 6 characters for the password.');
      // Any "role" in the body is ignored: sign-up always creates a fan.
      const { rows } = await db.query(
        `INSERT INTO users (email, name, password_hash) VALUES ($1, $2, $3)
         ON CONFLICT (email) DO NOTHING RETURNING *`,
        [email, name, await hashPassword(password)],
      );
      if (!rows[0]) throw new HttpError(409, 'EMAIL_TAKEN', 'That email already has an account. Log in instead.');
      return session(rows[0]);
    },

    async login(body) {
      const { email, password } = readCredentials(body);
      const { rows: [user] } = await db.query('SELECT * FROM users WHERE email = $1', [email]);
      // Always do the hash work, so timing does not reveal which emails exist.
      const ok = await passwordMatches(password, user?.password_hash ?? await decoyHash);
      if (!user || !ok) throw new HttpError(401, 'BAD_LOGIN', 'Wrong email or password.');
      return session(user);
    },

    /** Express middleware. role: undefined for any logged-in user, or 'admin'. */
    require: (role) => async (req, _res, next) => {
      const token = /^Bearer (.+)$/i.exec(req.get('authorization') ?? '')?.[1];
      let userId;
      try {
        userId = Number(jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] }).sub);
      } catch {
        throw new HttpError(401, 'LOGIN_REQUIRED', 'Log in to do that.');
      }
      const { rows: [user] } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
      if (!user) throw new HttpError(401, 'LOGIN_REQUIRED', 'Log in to do that.');
      if (role && user.role !== role) throw new HttpError(403, 'FORBIDDEN', 'Only an admin can do that.');
      req.user = publicUser(user);
      next();
    },

    /** Create the admin from ADMIN_EMAIL / ADMIN_PASSWORD, or update its password. */
    async seedAdmin() {
      if (!config.admin) return;
      await db.query(
        `INSERT INTO users (email, name, password_hash, role) VALUES ($1, 'Admin', $2, 'admin')
         ON CONFLICT (email) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash`,
        [config.admin.email.trim().toLowerCase(), await hashPassword(config.admin.password)],
      );
    },
  };
}
