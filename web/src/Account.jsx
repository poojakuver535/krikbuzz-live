import { useEffect, useRef, useState } from 'react';
import { api, setSession } from './api.js';

export function Account({ user, onLogin }) {
  if (!user) return <button type="button" className="quiet" onClick={onLogin}>Log in</button>;
  return (
    <div className="account">
      <span>{user.name}</span>
      <button type="button" className="quiet" onClick={() => setSession(null)}>Log out</button>
    </div>
  );
}

export function LoginDialog({ open, onClose }) {
  const dialog = useRef(null);
  const [mode, setMode] = useState('login');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';

  // <dialog> gives us the focus trap, Escape and the backdrop
  useEffect(() => {
    if (open) dialog.current.showModal();
    else dialog.current.close();
  }, [open]);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setSession(await api(`/auth/${mode}`, { method: 'POST', body: Object.fromEntries(new FormData(event.target)) }));
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="login-title">
      <form onSubmit={submit}>
        <h2 id="login-title">{signup ? 'Create your account' : 'Log in'}</h2>
        <p>You need an account to predict, chat and ask. Watching is open to everyone.</p>
        {signup && <label>Name<input name="name" autoComplete="nickname" required maxLength={40} /></label>}
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" minLength={6} required autoComplete={signup ? 'new-password' : 'current-password'} /></label>
        {error && <p className="notice bad" role="alert">{error}</p>}
        <button type="submit" className="main-button" disabled={busy}>{signup ? 'Create account' : 'Log in'}</button>
        <div className="dialog-foot">
          <button type="button" className="link" onClick={() => { setMode(signup ? 'login' : 'signup'); setError(null); }}>
            {signup ? 'I already have an account' : 'Create an account'}
          </button>
          <button type="button" className="link" onClick={onClose}>Keep watching</button>
        </div>
      </form>
    </dialog>
  );
}
