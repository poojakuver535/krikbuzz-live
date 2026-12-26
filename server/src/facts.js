// Every fact that "Ask the match" and the innings summary can state. Each number
// here is computed from the stored balls. No language model is involved.
import { currentInnings, oversText, resultText, runRate, scoreOf } from '../../shared/cricket.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const list = (items) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items);

export function createFacts({ state, teams, balls }) {
  const inningsList = state.innings.map((inn, index) => ({
    no: index + 1, inn, batting: teams[inn.battingTeam], bowling: teams[1 - inn.battingTeam],
  }));
  const now = inningsList.at(-1);
  const scope = (no) => (no ? inningsList.filter((i) => i.no === no) : inningsList);

  const batters = (no) => scope(no).flatMap(({ inn, batting }) => Object.entries(inn.batters)
    .map(([pos, b]) => ({ name: batting.players[pos], ...b })));
  const bowlers = (no) => scope(no).flatMap(({ inn, bowling }) => Object.entries(inn.bowlers)
    .map(([pos, b]) => ({ name: bowling.players[pos], ...b })));
  const overs = (no) => scope(no).flatMap(({ no: innings, inn, batting }) => inn.overs.map((o) => ({ ...o, innings, team: batting.name })));

  /** Everyone who shares the highest value, or [] if that value is 0. */
  const leaders = (items, value) => {
    const best = Math.max(0, ...items.map(value));
    return best === 0 ? [] : items.filter((item) => value(item) === best);
  };
  const sum = (items, value) => items.reduce((total, item) => total + value(item), 0);
  const batterText = (b) => `${b.name} has ${plural(b.runs, 'run')} from ${plural(b.balls, 'ball')} (${plural(b.fours, 'four')}, ${b.sixes} ${b.sixes === 1 ? 'six' : 'sixes'})${b.out ? `, out ${b.out.kind}` : ', not out'}.`;
  const bowlerText = (b) => `${b.name} has bowled ${oversText(b.balls)} overs for ${plural(b.runs, 'run')} and ${plural(b.wickets, 'wicket')}${b.balls ? `, an economy of ${runRate(b.runs, b.balls)}` : ''}.`;
  const scoreText = ({ inn, batting }) => `${batting.name}: ${inn.runs}/${inn.wickets} in ${oversText(inn.legalBalls)} overs`;

  const facts = {
    score: () => {
      if (state.finished) return `${inningsList.map(scoreText).join('. ')}. ${resultText(state, teams)}.`;
      const first = now.no === 2 ? ` ${scoreText(inningsList[0])}.` : '';
      return `${scoreText(now)}, a run rate of ${runRate(now.inn.runs, now.inn.legalBalls)}.${first}`;
    },
    target: () => {
      const s = scoreOf(state);
      if (state.finished) return `The match is over. ${resultText(state, teams)}.`;
      if (s.target === null) return `There is no target yet: ${now.batting.name} are still batting first.`;
      return `${now.batting.name} are chasing ${s.target}. They need ${plural(s.need, 'run')} from ${plural(s.ballsLeft, 'ball')}, a required rate of ${s.requiredRate} an over.`;
    },
    run_rate: () => `${now.batting.name} are scoring at ${runRate(now.inn.runs, now.inn.legalBalls)} runs an over (${now.inn.runs} in ${oversText(now.inn.legalBalls)} overs).`,
    top_scorer: ({ innings }) => {
      const top = leaders(batters(innings), (b) => b.runs);
      if (!top.length) return 'No batter has scored a run yet.';
      return top.length === 1 ? `The top scorer${innings ? ` of innings ${innings}` : ' of the match so far'} is ${batterText(top[0]).replace(' has ', ', with ')}`
        : `${list(top.map((b) => b.name))} are level as top scorers with ${plural(top[0].runs, 'run')} each.`;
    },
    top_wicket_taker: ({ innings }) => {
      const top = leaders(bowlers(innings), (b) => b.wickets);
      if (!top.length) return 'No bowler has taken a wicket yet.';
      return top.length === 1 ? `The leading wicket-taker is ${top[0].name}, with ${plural(top[0].wickets, 'wicket')} for ${plural(top[0].runs, 'run')}.`
        : `${list(top.map((b) => b.name))} lead with ${plural(top[0].wickets, 'wicket')} each.`;
    },
    player: ({ player }) => {
      const lines = [
        ...batters().filter((b) => b.name === player).map(batterText),
        ...bowlers().filter((b) => b.name === player).map(bowlerText),
      ];
      return lines.length ? lines.join(' ') : `${player} is in the match but has not batted or bowled yet.`;
    },
    over: ({ over, innings }) => { // `over` counts from 1 here, the way fans say it
      const found = overs(innings ?? now.no).find((o) => o.over === over - 1);
      if (!found) return `Over ${over} of innings ${innings ?? now.no} has not been bowled.`;
      return `Over ${over} of innings ${found.innings} (${found.team}) has gone for ${plural(found.runs, 'run')} and ${plural(found.wickets, 'wicket')}.`;
    },
    best_over: ({ innings }) => {
      const top = leaders(overs(innings), (o) => o.runs);
      if (!top.length) return 'No runs have been scored yet.';
      return `The most expensive over${top.length > 1 ? 's went' : ' went'} for ${plural(top[0].runs, 'run')}: ${list(top.map((o) => `over ${o.over + 1} of innings ${o.innings}`))}.`;
    },
    boundaries: ({ innings }) => {
      const all = batters(innings);
      const sixHitters = leaders(all, (b) => b.sixes);
      const fourHitters = leaders(all, (b) => b.fours);
      const most = (top, n, word) => (top.length ? ` Most ${word}: ${list(top.map((b) => b.name))} (${n}).` : '');
      return `There have been ${plural(sum(all, (b) => b.fours), 'four')} and ${sum(all, (b) => b.sixes)} ${sum(all, (b) => b.sixes) === 1 ? 'six' : 'sixes'}${innings ? ` in innings ${innings}` : ' in the match'}.${most(sixHitters, sixHitters[0]?.sixes, 'sixes')}${most(fourHitters, fourHitters[0]?.fours, 'fours')}`;
    },
    extras: ({ innings }) => scope(innings).map(({ inn, batting }) => {
      const { wides, noBalls, byes, legByes } = inn.extras;
      return `${batting.name} have received ${plural(wides + noBalls + byes + legByes, 'extra')} (${wides} wides, ${noBalls} no-balls, ${byes} byes, ${legByes} leg byes).`;
    }).join(' '),
    last_wicket: () => {
      const ball = balls.findLast((b) => b.wicket);
      if (!ball) return 'No wicket has fallen yet.';
      return `The last wicket was ${ball.wicket.batter}, ${ball.wicket.kind}${ball.wicket.kind === 'run out' ? '' : ` off ${ball.bowler}`}, on ball ${ball.label} of innings ${ball.innings}. The score was ${ball.score.runs}/${ball.score.wickets}.`;
    },
    fall_of_wickets: ({ innings }) => {
      const { inn, batting } = scope(innings).at(-1) ?? now;
      if (!inn.fallOfWickets.length) return `${batting.name} have not lost a wicket.`;
      return `${batting.name} have lost ${plural(inn.wickets, 'wicket')}: ${inn.fallOfWickets.map((f) => `${f.runs}/${f.wicket} (${batting.players[f.batterPos]}, ${f.overs})`).join(', ')}.`;
    },
    last_ball: () => {
      const ball = balls.at(-1);
      const what = ball.wicket ? `a wicket: ${ball.wicket.batter} ${ball.wicket.kind}` : `${plural(ball.runs, 'run')}${ball.extraType ? ` (${ball.extraType})` : ''}`;
      return `Ball ${ball.label}, ${ball.bowler} to ${ball.batter}: ${what}.`;
    },
    at_crease: () => {
      const { inn, batting, bowling } = now;
      if (state.finished) return `The match is over. ${resultText(state, teams)}.`;
      const at = [inn.striker, inn.nonStriker].map((pos) => `${batting.players[pos]} (${inn.batters[pos].runs} off ${inn.batters[pos].balls})`);
      const over = inn.overs.at(-1);
      return `${at.join(' and ')} are batting for ${batting.name}. Their partnership is ${plural(inn.partnership.runs, 'run')} from ${plural(inn.partnership.balls, 'ball')}.${over ? ` The latest over is by ${bowling.players[over.bowler]}.` : ''}`;
    },
    result: () => (state.finished ? `${resultText(state, teams)}.` : `The match is still being played. ${facts.score()}`),
    teams: () => `${teams[0].name} are playing ${teams[1].name}. ${teams[state.innings[0].battingTeam].name} batted first. It is ${state.totalOvers} overs a side.`,
  };

  /** Candidate highlights of one innings, the most notable first. */
  function highlights(no) {
    const { inn, batting } = inningsList[no - 1];
    const [bat] = leaders(batters(no), (b) => b.runs);
    const [bowl] = bowlers(no).toSorted((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const [big] = leaders(overs(no), (o) => o.runs);
    const all = batters(no);
    const fours = sum(all, (b) => b.fours);
    const sixes = sum(all, (b) => b.sixes);
    return {
      headline: `${batting.name} finish on ${inn.runs}/${inn.wickets} from ${oversText(inn.legalBalls)} overs.`,
      highlights: [
        bat ? `${bat.name} top-scored with ${bat.runs} from ${plural(bat.balls, 'ball')}.` : 'No batter scored a run.',
        `${bowl.name} was the pick of the bowlers with ${bowl.wickets}/${bowl.runs} from ${oversText(bowl.balls)} overs.`,
        big && big.runs >= 12 ? `Over ${big.over + 1} was the big one, going for ${big.runs} runs.`
          : `The innings had ${plural(fours, 'four')} and ${sixes} ${sixes === 1 ? 'six' : 'sixes'}.`,
      ],
    };
  }

  return { ...facts, highlights };
}

export const TOPICS = ['score', 'target', 'run_rate', 'top_scorer', 'top_wicket_taker', 'player', 'over',
  'best_over', 'boundaries', 'extras', 'last_wicket', 'fall_of_wickets', 'last_ball', 'at_crease', 'result', 'teams'];
