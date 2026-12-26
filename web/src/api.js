const KEY = 'krikbuzz-session';

/** localStorage can be blocked (private mode), so every use is guarded. */
export const storage = {
  get(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  },
  set(key, value) {
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* the app works without it */ }
  },
};

let session = storage.get(KEY); // { token, user }
const listeners = new Set();
export const getSession = () => session;
export const onSession = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export function setSession(next) {
  session = next;
  storage.set(KEY, next);
  for (const listener of listeners) listener();
}

export async function api(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body ? { 'content-type': 'application/json' } : {}),
        ...(session ? { authorization: `Bearer ${session.token}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error('You are offline. Check your connection and try again.'), { status: 0 });
  }
  const data = await response.json().catch(() => null);
  if (response.ok) return data;
  if (response.status === 401 && session) setSession(null); // the login has expired
  throw Object.assign(new Error(data?.error ?? 'The server did not answer properly. Try again.'), {
    status: response.status, code: data?.code,
  });
}
