import { useEffect, useState, useSyncExternalStore } from 'react';
import { Account, LoginDialog } from './Account.jsx';
import { api, getSession, onSession } from './api.js';
import { MatchPage } from './MatchPage.jsx';

const readRoute = () => /^#\/match\/([\w-]+)/.exec(location.hash)?.[1] ?? null;

export function App() {
  const [matchId, setMatchId] = useState(readRoute);
  const [loginOpen, setLoginOpen] = useState(false);
  const user = useSyncExternalStore(onSession, getSession)?.user ?? null;

  useEffect(() => {
    const onHash = () => {
      setMatchId(readRoute());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <>
      <a className="skip" href="#main" onClick={(e) => { e.preventDefault(); document.getElementById('main').focus(); }}>Skip to the match</a>
      <header className="top">
        <a className="brand" href="#/">Krikbuzz Live</a>
        <Account user={user} onLogin={() => setLoginOpen(true)} />
      </header>
      <main id="main" tabIndex={-1}>
        {matchId
          ? <MatchPage key={matchId} matchId={matchId} user={user} askLogin={() => setLoginOpen(true)} />
          : <MatchList />}
      </main>
      <LoginDialog open={loginOpen} onClose={() => setLoginOpen(false)} />
    </>
  );
}

const STATUS = { live: 'Live now', paused: 'Paused', upcoming: 'Not started', completed: 'Finished' };

function MatchList() {
  const [matches, setMatches] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const load = () => api('/matches').then((data) => { setMatches(data.matches); setError(null); }, (e) => setError(e.message));
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="list">
      <h1>Matches</h1>
      {error && <p className="notice bad" role="alert">{error}{' '}{!matches && <a href="#/match/demo">Open the last saved scorecard</a>}</p>}
      {!matches && !error && <p className="loading" role="status">Loading matches…</p>}
      {matches?.length === 0 && <p>No matches yet. Check back on match day.</p>}
      <ul>
        {matches?.map((match) => (
          <li key={match.id}>
            <a href={`#/match/${match.id}`} className={`fixture ${match.status}`}>
              <span className="fixture-status">{STATUS[match.status]}</span>
              {match.teams.map((team, i) => {
                const score = match.innings.find((inn) => inn.battingTeam === i);
                return (
                  <span className="fixture-team" key={team.name}>
                    <span>{team.name}</span>
                    <span className="num">{score && match.status !== 'upcoming' ? `${score.runs}/${score.wickets} (${score.overs})` : 'Yet to bat'}</span>
                  </span>
                );
              })}
              <span className="fixture-note">{match.result ?? `${match.title}, ${match.totalOvers} overs a side`}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}
