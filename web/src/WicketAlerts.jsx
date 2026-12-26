import { useEffect, useState } from 'react';
import { api } from './api.js';

const supported = 'serviceWorker' in navigator && 'PushManager' in window && import.meta.env.PROD;

const toBytes = (base64url) => Uint8Array.from(
  atob(base64url.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));

export function WicketAlerts({ matchId }) {
  const [on, setOn] = useState(false);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!supported) return;
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then((s) => setOn(Boolean(s))).catch(() => {});
  }, []);
  if (!supported) return null;

  async function toggle() {
    setBusy(true);
    setNote(null);
    try {
      const { pushManager } = await navigator.serviceWorker.ready;
      const existing = await pushManager.getSubscription();
      if (on && existing) {
        await api('/push', { method: 'DELETE', body: { endpoint: existing.endpoint } });
        await existing.unsubscribe();
        setOn(false);
        return;
      }
      if (await Notification.requestPermission() !== 'granted') {
        setNote('Notifications are blocked. Allow them for this site in your browser settings.');
        return;
      }
      const { publicKey } = await api('/push/key');
      const subscription = existing ?? await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(publicKey) });
      const { hours } = await api(`/matches/${matchId}/push`, { method: 'POST', body: { subscription } });
      setOn(true);
      setNote(`You will hear about every wicket for ${hours} hours.`);
    } catch {
      setNote('This browser could not turn on notifications.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="alerts">
      <button type="button" className="quiet" disabled={busy} aria-pressed={on} onClick={toggle}>{on ? 'Turn off wicket alerts' : 'Alert me for wickets'}</button>
      <span role="status">{note}</span>
    </div>
  );
}
