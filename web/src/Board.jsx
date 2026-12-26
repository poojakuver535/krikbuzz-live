import { resultText } from '../../shared/cricket.js';

export const overName = (over) => `Over ${over + 1}`;
export const lastName = (name) => name.split(' ').at(-1);

/** What a scorer writes in the book for one ball. */
export function mark(ball) {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `${ball.runs}wd` : 'wd';
  if (ball.extraType === 'noball') return `${ball.runs}nb`;
  if (ball.extraType === 'bye') return `${ball.runs}b`;
  if (ball.extraType === 'legbye') return `${ball.runs}lb`;
  return String(ball.runs);
}
export const markClass = (ball) => (ball.wicket ? 'wicket' : ball.batRuns >= 4 ? 'boundary' : '');

/** Number plates, as on a hand-worked scoreboard. A plate swings when it is changed. */
function Plates({ value }) {
  return [...String(value)].map((digit, i, all) => (
    <span className="plate" key={`${all.length - i}-${digit}`}>{digit}</span>
  ));
}

export function Board({ match, round, score, balls, viewers, connection }) {
  const inn = round.innings.at(-1);
  const batting = match.teams[inn.battingTeam];
  const bowling = match.teams[1 - inn.battingTeam];
  const last = balls.at(-1);
  const thisOver = last ? balls.filter((b) => b.innings === last.innings && b.over === last.over) : [];
  const bowler = last && last.innings === score.innings ? inn.bowlers[last.bowlerPos] : null;
  const first = score.innings === 2 ? round.innings[0] : null;

  return (
    <section className="board" aria-label="Scoreboard">
      <div className="board-head">
        <h2>{batting.name}</h2>
        <span className={`on-air ${match.status === 'live' && connection === 'live' ? 'is-live' : ''}`}>
          {match.status === 'live' ? (connection === 'live' ? 'Live' : 'Not live') : { upcoming: 'Not started', paused: 'Paused', completed: 'Finished' }[match.status]}
          {viewers > 0 && `, ${viewers} watching`}
        </span>
      </div>
      <div className="plates" role="img" aria-label={`${score.runs} for ${score.wickets} after ${score.overs} overs`}>
        <Plates value={score.runs} />
        <span className="slash">/</span>
        <Plates value={score.wickets} />
        <span className="overs">
          <strong>{score.overs}</strong>
          <span>of {score.totalOvers} overs</span>
        </span>
      </div>
      <p className="chase">
        {round.finished ? resultText(round, match.teams)
          : first ? `${batting.short} need ${score.need} from ${score.ballsLeft} balls. ${bowling.short} made ${first.runs}/${first.wickets}.`
            : `Batting first against ${bowling.name}.`}
      </p>
      <dl className="rates">
        <div><dt>Run rate</dt><dd>{score.runRate.toFixed(2)}</dd></div>
        {score.requiredRate !== null && <div><dt>Required</dt><dd>{score.requiredRate.toFixed(2)}</dd></div>}
        <div><dt>Partnership</dt><dd>{inn.partnership.runs} ({inn.partnership.balls})</dd></div>
      </dl>
      {!round.finished && (
        <div className="crease">
          {[inn.striker, inn.nonStriker].toSorted((a, b) => a - b).map((pos) => (
            <p key={pos} className={pos === inn.striker ? 'striker' : ''}>
              <span>{batting.players[pos]}{pos === inn.striker && <span className="sr-only"> (on strike)</span>}</span>
              <span className="num">{inn.batters[pos].runs} <small>({inn.batters[pos].balls})</small></span>
            </p>
          ))}
          {bowler && (
            <p className="bowler">
              <span>{bowling.players[last.bowlerPos]}</span>
              <span className="num">{bowler.wickets}/{bowler.runs} <small>({Math.floor(bowler.balls / 6)}.{bowler.balls % 6})</small></span>
            </p>
          )}
        </div>
      )}
      {thisOver.length > 0 && (
        <div className="this-over">
          <span>{overName(last.over)}</span>
          <ol aria-label={`Balls in ${overName(last.over)}`}>
            {thisOver.map((ball) => <li key={ball.seq} className={`mark ${markClass(ball)}`}>{mark(ball)}</li>)}
          </ol>
        </div>
      )}
    </section>
  );
}

/**
 * For screen readers: speak only wickets, boundaries and the end of each over.
 * Reading out every ball, every 2.5 seconds, would make the page unusable.
 */
export function Announcer({ balls }) {
  const notable = balls.findLast((b) => b.wicket || b.batRuns >= 4 || (b.legal && b.ball === 6));
  const text = notable && (notable.wicket || notable.batRuns >= 4
    ? `${notable.commentary} ${notable.score.runs} for ${notable.score.wickets}.`
    : `End of ${overName(notable.over)}. ${notable.score.runs} for ${notable.score.wickets}.`);
  return <div className="sr-only" aria-live="polite">{text}</div>;
}
