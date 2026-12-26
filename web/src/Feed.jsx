import { useState } from 'react';
import { mark, markClass, overName } from './Board.jsx';

const PAGE = 30;

export function Feed({ balls, match, summaries, previousResult }) {
  const [shown, setShown] = useState(PAGE);
  if (balls.length === 0) {
    return (
      <p className="empty">
        {match.status === 'upcoming' ? 'This match has not started. Every ball will appear here as it is bowled.' : 'Waiting for the first ball.'}
        {' '}<a href="#/match/demo">Watch the live demo match</a>
      </p>
    );
  }
  const latest = balls.toReversed().slice(0, shown);
  const current = balls.at(-1);

  return (
    <div className="feed">
      {summaries.filter((s) => s.round === current.round).map((s) => <Summary key={`${s.round}-${s.innings}`} summary={s} />)}
      <ol>
        {latest.map((ball, i) => {
          const older = balls[balls.length - 2 - i];
          const startsOver = !older || older.over !== ball.over || older.innings !== ball.innings;
          return (
            <li key={ball.seq}>
              <div className="delivery">
                <span className={`mark ${markClass(ball)}`}>{mark(ball)}</span>
                <span className="label num">{ball.label}</span>
                <div>
                  <p className="who">{ball.bowler} to {ball.batter}{ball.freeHit && ', free hit'}</p>
                  <p>{ball.commentary}</p>
                </div>
              </div>
              {startsOver && (
                <p className="over-line">
                  {overName(ball.over)}, {ball.team}
                  {older && older.innings === ball.innings && ` from ${older.score.runs}/${older.score.wickets}`}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {balls.length > shown && <button type="button" className="more" onClick={() => setShown(shown + PAGE)}>Show earlier balls</button>}
      {previousResult && <p className="over-line">Previous match: {previousResult}.</p>}
    </div>
  );
}

function Summary({ summary }) {
  return (
    <section className="summary">
      <h3>{summary.headline}</h3>
      <ul>{summary.highlights.map((text) => <li key={text}>{text}</li>)}</ul>
      <p className="source">{summary.source === 'ai' ? 'Innings summary written by AI from the scorecard' : 'Innings summary from the scorecard'}</p>
    </section>
  );
}

