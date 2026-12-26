import { WebSocket } from 'ws';
import { startServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';

export const NO_LLM = { enabled: false, status: () => [], json: async () => null };

/** A model that replies with whatever `answer(request)` returns. */
export const fakeLlm = (answer) => ({ enabled: true, status: () => [], json: async (request) => answer(request) });

export async function boot({ env = {}, llm = NO_LLM, simulate = false } = {}) {
  const config = {
    ...loadConfig({
      PGLITE_DIR: 'memory://', PORT: '0', JWT_SECRET: 'test-secret', DEMO_OVERS: '3', DEMO_INTERVAL_MS: '100',
      ADMIN_EMAIL: 'admin@test.dev', ADMIN_PASSWORD: 'admin-pass', ...env,
    }),
    commentaryGapMs: 20,
  };
  const server = await startServer(config, { llm, simulate });
  const base = `http://localhost:${server.port}`;
  async function call(method, path, { token, body } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  let people = 0;
  return {
    ...server,
    call,
    async fan(name = 'Fan') {
      people += 1;
      const { body } = await call('POST', '/api/auth/signup', { body: { email: `fan${people}@test.dev`, password: 'secret1', name } });
      return body.token;
    },
    async admin() {
      return (await call('POST', '/api/auth/login', { body: { email: 'admin@test.dev', password: 'admin-pass' } })).body.token;
    },
    /** Bowl legal balls until the given condition holds. */
    async bowlUntil(done, outcome = '1') {
      for (let i = 0; i < 500; i += 1) {
        const result = await server.matches.bowl('demo', { outcome });
        if (done(result)) return result;
      }
      throw new Error('condition never became true');
    },
    connect(query) {
      return openSocket(`ws://localhost:${server.port}/ws?${query}`);
    },
  };
}

export function openSocket(url) {
  const socket = new WebSocket(url);
  const messages = [];
  const waiting = new Set();
  socket.on('message', (data) => {
    messages.push({ ...JSON.parse(data), receivedAt: Date.now() });
    for (const check of waiting) check();
  });
  return {
    socket,
    messages,
    balls: () => messages.filter((m) => m.type === 'ball'),
    until(condition, ms = 5000) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for a message')), ms);
        const check = () => {
          if (!condition(messages)) return;
          clearTimeout(timer);
          waiting.delete(check);
          resolve();
        };
        waiting.add(check);
        check();
      });
    },
  };
}
