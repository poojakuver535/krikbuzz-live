import { useState } from 'react';
import { oversText, runRate } from '../../shared/cricket.js';
import { lastName } from './Board.jsx';

function howOut(out, bowling) {
  if (!out) return 'not out';
  const bowler = lastName(bowling.players[out.bowlerPos]);
  const fielder = out.fielder && lastName(out.fielder);
  return {
    bowled: `b ${bowler}`, lbw: `lbw b ${bowler}`, caught: `c ${fielder} b ${bowler}`,
    stumped: `st ${fielder} b ${bowler}`, 'run out': `run out (${fielder})`,
  }[out.kind];
}

export function Scorecard({ round, teams }) {
  const [picked, setPicked] = useState(null);
  const index = Math.min(picked ?? round.innings.length - 1, round.innings.length - 1);
  const inn = round.innings[index];
  const batting = teams[inn.battingTeam];
  const bowling = teams[1 - inn.battingTeam];
  const { wides, noBalls, byes, legByes } = inn.extras;

  return (
    <div className="scorecard">
      {round.innings.length > 1 && (
        <div className="switch" role="group" aria-label="Innings">
          {round.innings.map((i, n) => (
            <button type="button" key={n} aria-pressed={n === index} onClick={() => setPicked(n)}>{teams[i.battingTeam].name}</button>
          ))}
        </div>
      )}
      <table>
        <caption>{batting.name} batting</caption>
        <thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead>
        <tbody>
          {Object.entries(inn.batters).map(([pos, b]) => (
            <tr key={pos}>
              <th scope="row">{batting.players[pos]}<small>{howOut(b.out, bowling)}</small></th>
              <td className="lead">{b.runs}</td><td>{b.balls}</td><td>{b.fours}</td><td>{b.sixes}</td>
              <td>{b.balls ? ((b.runs * 100) / b.balls).toFixed(0) : '-'}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><th scope="row">Extras<small>{wides} wd, {noBalls} nb, {byes} b, {legByes} lb</small></th><td colSpan={5}>{wides + noBalls + byes + legByes}</td></tr>
          <tr><th scope="row">Total<small>{oversText(inn.legalBalls)} overs, {runRate(inn.runs, inn.legalBalls).toFixed(2)} an over</small></th><td colSpan={5} className="lead">{inn.runs}/{inn.wickets}</td></tr>
        </tfoot>
      </table>
      {Object.keys(inn.bowlers).length > 0 && (
        <table>
          <caption>{bowling.name} bowling</caption>
          <thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead>
          <tbody>
            {Object.entries(inn.bowlers).map(([pos, b]) => (
              <tr key={pos}>
                <th scope="row">{bowling.players[pos]}</th>
                <td>{oversText(b.balls)}</td><td>{b.maidens}</td><td>{b.runs}</td><td className="lead">{b.wickets}</td><td>{runRate(b.runs, b.balls).toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {inn.fallOfWickets.length > 0 && (
        <>
          <h3>Fall of wickets</h3>
          <p className="falls">{inn.fallOfWickets.map((f) => `${f.runs}/${f.wicket} ${lastName(batting.players[f.batterPos])} (${f.overs})`).join(', ')}</p>
        </>
      )}
    </div>
  );
}
