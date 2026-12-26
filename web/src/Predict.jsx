import { useCallback, useEffect, useState } from 'react';
import { BUCKETS } from '../../shared/cricket.js';
import { api } from './api.js';
import { overName } from './Board.jsx';

const same = (a, b) => a.round === b.round && a.innings === b.innings && a.over === b.over;

export function Predict({ match, score, slot, user, askLogin, lastOver }) {
  const [mine, setMine] = useState({ predictions: [], total: null });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const path = `/matches/${match.id}/predictions`;

  const load = useCallback(() => {
    if (!user) return setMine({ predictions: [], total: null });
    return api(`${path}/me`).then(setMine).catch(() => {});
  }, [path, user]);
  useEffect(() => { load(); }, [load]);

  // An over has ended: fetch our result, but only if we had a prediction on it
  useEffect(() => {
    if (lastOver && mine.predictions.some((p) => p.status === 'open' && p.round === lastOver.round)) load();
  }, [lastOver]);
  useEffect(() => setError(null), [slot?.over, slot?.innings]);

  async function choose(bucket) {
    if (!user) return askLogin();
    setBusy(true);
    setError(null);
    try {
      const { prediction } = await api(path, { method: 'POST', body: { innings: slot.innings, over: slot.over, bucket } });
      setMine((m) => ({ ...m, predictions: [prediction, ...m.predictions] }));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!slot) return null;
  const pick = mine.predictions.find((p) => same(p, slot));
  const settled = mine.predictions.find((p) => p.status !== 'open');
  const ballsToGo = 6 - (score.legalBalls % 6);
  const between = score.legalBalls % 6 === 0;

  return (
    <section className="predict" aria-labelledby="predict-title">
      <div className="predict-head">
        <h2 id="predict-title">Runs in {overName(slot.over).toLowerCase()}{slot.innings !== score.innings ? ' of the next innings' : ''}?</h2>
        <span>{between && slot.innings === score.innings && slot.over === score.legalBalls / 6 ? 'Locks with the next ball' : `Locks in ${ballsToGo} ball${ballsToGo === 1 ? '' : 's'}`}</span>
      </div>
      <div className="buckets">
        {BUCKETS.map((bucket) => (
          <button type="button" key={bucket} disabled={busy || Boolean(pick)} aria-pressed={pick?.bucket === bucket} onClick={() => choose(bucket)}>
            {bucket}
          </button>
        ))}
      </div>
      <p className="predict-foot" role="status">
        {error ?? (pick ? `You picked ${pick.bucket}. 10 points if right, 3 if one away.`
          : settled ? resultLine(settled) : '10 points for the right answer, 3 if you are one away.')}
        {mine.total && <strong> {mine.total.points} points so far</strong>}
      </p>
    </section>
  );
}

function resultLine(p) {
  if (p.status === 'void') return `${overName(p.over)} was never bowled, so that pick does not count.`;
  return `${overName(p.over)} went for ${p.actualRuns}. You picked ${p.bucket}: ${p.points} points.`;
}

export function Leaders({ leaderboard, user }) {
  if (!leaderboard) return <p className="loading" role="status">Loading the leaderboard…</p>;
  if (leaderboard.length === 0) return <p className="empty">Nobody has predicted yet. Pick the runs for the next over and take the lead.</p>;
  return (
    <table className="leaders">
      <caption>Prediction leaders</caption>
      <thead><tr><th scope="col">Rank</th><th scope="col">Fan</th><th scope="col">Exact</th><th scope="col">Points</th></tr></thead>
      <tbody>
        {leaderboard.map((row) => (
          <tr key={row.userId} className={row.userId === user?.id ? 'me' : ''}>
            <td>{row.rank}</td><th scope="row">{row.name}{row.userId === user?.id && ' (you)'}</th>
            <td>{row.exact} of {row.predictions}</td><td className="lead">{row.points}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
