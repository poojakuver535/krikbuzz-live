import { useState } from 'react';
import { api } from './api.js';

const OUTCOMES = [['0', 'Dot'], ['1', '1'], ['4', 'Four'], ['6', 'Six'], ['W', 'Wicket'], ['WD', 'Wide'], ['NB', 'No-ball']];

/** Only a convenience: the server checks the admin role on every request. */
export function Admin({ match }) {
  const [note, setNote] = useState(null);
  const [blocked, setBlocked] = useState(null);

  async function run(body, done) {
    try {
      await api(`/matches/${match.id}/simulate`, { method: 'POST', body });
      setNote(done);
    } catch (e) {
      setNote(e.message);
    }
  }
  const showBlocked = () => api(`/matches/${match.id}/chat/blocked`).then(({ messages }) => setBlocked(messages), (e) => setNote(e.message));

  return (
    <section className="admin" aria-labelledby="admin-title">
      <h2 id="admin-title">Admin</h2>
      {match.status !== 'completed' && (
        <div role="group" aria-label="Bowl one ball now">
          {OUTCOMES.map(([outcome, label]) => <button type="button" key={outcome} onClick={() => run({ action: 'ball', outcome }, `Bowled: ${label}`)}>{label}</button>)}
        </div>
      )}
      <div role="group" aria-label="Match control">
        {match.id !== 'demo' && match.status !== 'completed' && (match.status === 'live'
          ? <button type="button" onClick={() => run({ action: 'pause' }, 'Paused')}>Pause match</button>
          : <button type="button" onClick={() => run({ action: 'start' }, 'Started')}>Start match</button>)}
        {match.status === 'completed' && <button type="button" onClick={() => run({ action: 'reset' }, 'Ready to play again. Reload the page.')}>Play again</button>}
        <button type="button" onClick={showBlocked}>Show blocked messages</button>
      </div>
      <p role="status">{note}</p>
      {blocked && (blocked.length ? <ul>{blocked.map((m) => <li key={m.id}><strong>{m.name}</strong> {m.text} <small>{m.reason}</small></li>)}</ul> : <p>No message has been blocked.</p>)}
    </section>
  );
}
