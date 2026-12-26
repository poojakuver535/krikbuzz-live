import { useMemo, useState } from 'react';
import { newRound, openOvers, replay, resultText, scoreOf } from '../../shared/cricket.js';
import { Admin } from './Admin.jsx';
import { Ask } from './Ask.jsx';
import { Announcer, Board } from './Board.jsx';
import { Chat } from './Chat.jsx';
import { Feed } from './Feed.jsx';
import { Leaders, Predict } from './Predict.jsx';
import { Scorecard } from './Scorecard.jsx';
import { Tabs } from './Tabs.jsx';
import { useMatch } from './useMatch.js';
import { WicketAlerts } from './WicketAlerts.jsx';

const CONNECTION = {
  connecting: 'Connecting to the live feed…',
  reconnecting: 'Connection lost. Reconnecting; you will get every ball you missed.',
  offline: 'You are offline. The match will catch up when you are back.',
};

export function MatchPage({ matchId, user, askLogin }) {
  const [live, dispatch] = useMatch(matchId);
  const [tab, setTab] = useState('feed');
  const { match, balls, error, connection } = live;

  // The whole scorecard is rebuilt from the balls, with the server's own rules
  const round = useMemo(
    () => match && (replay(balls, match.totalOvers) ?? newRound(match.round, match.totalOvers)),
    [match, balls],
  );
  const previousResult = useMemo(
    () => live.previousRound && resultText(replay(live.previousRound, match.totalOvers), match.teams),
    [live.previousRound, match],
  );

  if (error && !match) {
    return (
      <div className="list">
        <h1>This match did not load</h1>
        <p className="notice bad" role="alert">{error}</p>
        <a href="#/">See all matches</a>
      </div>
    );
  }
  if (!match) return <div className="board board-loading" role="status">Loading the match…</div>;

  const score = scoreOf(round);
  const slots = match.status === 'completed' ? [] : openOvers(round, { loops: match.loops });
  const tabs = [
    { id: 'feed', label: 'Balls', panel: <Feed balls={balls} match={match} summaries={live.summaries} previousResult={previousResult} /> },
    { id: 'card', label: 'Scorecard', panel: <Scorecard round={round} teams={match.teams} /> },
    { id: 'chat', label: 'Chat', panel: <Chat matchId={match.id} user={user} askLogin={askLogin} messages={live.chat} onSent={(message) => dispatch({ type: 'chat', message })} /> },
    { id: 'ask', label: 'Ask', panel: <Ask matchId={match.id} user={user} askLogin={askLogin} /> },
    { id: 'leaders', label: 'Leaders', panel: <Leaders leaderboard={live.leaderboard} user={user} /> },
  ];

  return (
    <div className="match">
      <h1 className="sr-only">{match.teams[0].name} v {match.teams[1].name}</h1>
      {connection !== 'live' && (
        <p className="connection" role="status">
          {live.savedAt ? `You are offline. This scorecard was saved at ${new Date(live.savedAt).toLocaleTimeString('en-IN', { timeStyle: 'short' })}.` : CONNECTION[connection]}
        </p>
      )}
      <div className="stand">
        <Board match={match} round={round} score={score} balls={balls} viewers={live.viewers} connection={connection} />
        <Predict match={match} score={score} slot={slots[0]} user={user} askLogin={askLogin} lastOver={live.lastOver} />
        <WicketAlerts matchId={match.id} />
        {user?.role === 'admin' && <Admin match={match} />}
      </div>
      <Tabs tabs={tabs} selected={tab} onSelect={setTab} />
      <Announcer balls={balls} />
    </div>
  );
}
