// The ball simulator: given the state of a match, invent the next delivery.
// Pure apart from the `rng` that is passed in, so tests can use a fixed seed.
import { currentInnings, oversText } from '../../shared/cricket.js';

// Every delivery is one of these scenes. They are the only "facts" that the
// commentary may talk about. `weight` is how often the scene comes up.
const SCENES = [
  { weight: 16, runs: 0, shot: 'defended', zone: 'back to the bowler', length: 'good length' },
  { weight: 9, runs: 0, shot: 'beaten', zone: 'outside off', length: 'good length' },
  { weight: 7, runs: 0, shot: 'driven', zone: 'straight to mid-off', length: 'full' },
  { weight: 14, runs: 1, shot: 'worked', zone: 'midwicket', length: 'good length' },
  { weight: 11, runs: 1, shot: 'pushed', zone: 'long-on', length: 'full' },
  { weight: 8, runs: 1, shot: 'guided', zone: 'third man', length: 'short of a length' },
  { weight: 5, runs: 2, shot: 'clipped', zone: 'deep square leg', length: 'full' },
  { weight: 4, runs: 2, shot: 'driven', zone: 'deep extra cover', length: 'full' },
  { weight: 1, runs: 3, shot: 'driven', zone: 'long-off', length: 'full' },
  { weight: 5, runs: 4, shot: 'driven', zone: 'extra cover', length: 'full' },
  { weight: 4, runs: 4, shot: 'pulled', zone: 'midwicket', length: 'short' },
  { weight: 3, runs: 4, shot: 'cut', zone: 'backward point', length: 'short of a length' },
  { weight: 2, runs: 4, shot: 'swept', zone: 'fine leg', length: 'full' },
  { weight: 3, runs: 6, shot: 'lofted', zone: 'long-on', length: 'full' },
  { weight: 2, runs: 6, shot: 'pulled', zone: 'deep midwicket', length: 'short' },
  { weight: 1, runs: 6, shot: 'lofted', zone: 'extra cover', length: 'full' },
  { weight: 3, extraType: 'wide', extraRuns: 1, shot: 'left alone', zone: 'down leg', length: 'full' },
  { weight: 0.4, extraType: 'wide', extraRuns: 5, shot: 'left alone', zone: 'down leg', length: 'full' },
  { weight: 1, extraType: 'noball', extraRuns: 1, runs: 1, shot: 'pushed', zone: 'long-on', length: 'full' },
  { weight: 1, extraType: 'legbye', extraRuns: 1, shot: 'missed', zone: 'short fine leg', length: 'good length' },
  { weight: 0.6, extraType: 'bye', extraRuns: 1, shot: 'missed', zone: 'behind the keeper', length: 'good length' },
  { weight: 1.6, wicket: 'bowled', shot: 'driven', zone: 'onto the stumps', length: 'full' },
  { weight: 2, wicket: 'caught', shot: 'lofted', zone: 'long-on', length: 'full' },
  { weight: 1.4, wicket: 'caught', shot: 'pulled', zone: 'deep midwicket', length: 'short' },
  { weight: 1, wicket: 'lbw', shot: 'missed', zone: 'in front of the stumps', length: 'full' },
  { weight: 0.4, wicket: 'stumped', shot: 'missed', zone: 'down the pitch', length: 'good length' },
  { weight: 0.6, wicket: 'run out', shot: 'pushed', zone: 'cover', length: 'good length' },
];

/** Names an outcome: "0".."6", "W", "WD", "NB", "LB", "B". Admins can force one. */
export function outcomeOf(scene) {
  if (scene.wicket) return 'W';
  if (scene.extraType) return { wide: 'WD', noball: 'NB', legbye: 'LB', bye: 'B' }[scene.extraType];
  return String(scene.runs);
}
export const OUTCOMES = [...new Set(SCENES.map(outcomeOf))];

function pick(items, rng) {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let roll = rng() * total;
  return items.find((item) => (roll -= item.weight) < 0) ?? items.at(-1);
}

/**
 * Choose who bowls this over: never the previous bowler, never over quota.
 * Preferring whoever has most overs left means we cannot run out of bowlers.
 */
function chooseBowler(inn, totalOvers, rng) {
  const quota = Math.ceil(totalOvers / 5);
  const previous = inn.overs.at(-1)?.bowler;
  const options = [5, 6, 7, 8, 9, 10]
    .filter((pos) => pos !== previous)
    .map((pos) => ({ pos, left: quota - Math.ceil((inn.bowlers[pos]?.balls ?? 0) / 6) }))
    .filter((option) => option.left > 0);
  const most = Math.max(...options.map((option) => option.left));
  return pick(options.filter((o) => o.left === most).map((o) => ({ ...o, weight: 1 })), rng).pos;
}

export function nextBall(state, teams, { rng = Math.random, outcome = null } = {}) {
  const inn = currentInnings(state);
  const batting = teams[inn.battingTeam];
  const bowling = teams[1 - inn.battingTeam];
  const over = Math.floor(inn.legalBalls / 6); // 0-based: over 4 is balls 4.1 to 4.6
  const midOver = inn.overs.at(-1)?.over === over;
  const bowlerPos = midOver ? inn.overs.at(-1).bowler : chooseBowler(inn, state.totalOvers, rng);

  let scenes = SCENES;
  if (outcome) scenes = SCENES.filter((s) => outcomeOf(s) === outcome);
  // On a free hit the batter can only be run out.
  if (state.freeHit) {
    const allowed = scenes.filter((s) => !s.wicket || s.wicket === 'run out');
    scenes = allowed.length ? allowed : scenes;
  }
  const scene = pick(scenes, rng);
  const batRuns = scene.runs ?? 0;
  const extraRuns = scene.extraRuns ?? 0;

  let wicket = null;
  if (scene.wicket) {
    const keeper = 1;
    const fielderPos = scene.wicket === 'stumped' ? keeper
      : ['caught', 'run out'].includes(scene.wicket)
        ? pick([0, 2, 3, 4, 5, 6, 7, 8, 9, 10].filter((p) => p !== bowlerPos).map((pos) => ({ pos, weight: 1 })), rng).pos
        : null;
    wicket = {
      kind: scene.wicket,
      batter: batting.players[inn.striker],
      fielder: fielderPos === null ? null : bowling.players[fielderPos],
    };
  }

  return {
    round: state.round,
    innings: state.innings.length,
    over,
    ball: (inn.legalBalls % 6) + 1, // a wide keeps the number of the ball that must be re-bowled
    label: oversText(inn.legalBalls).replace(/\d$/, (d) => String(Number(d) + 1)),
    battingTeam: inn.battingTeam,
    team: batting.name,
    strikerPos: inn.striker,
    nonStrikerPos: inn.nonStriker,
    bowlerPos,
    batter: batting.players[inn.striker],
    nonStriker: batting.players[inn.nonStriker],
    bowler: bowling.players[bowlerPos],
    runs: batRuns + extraRuns, // everything added to the team total
    batRuns,
    extraRuns,
    extraType: scene.extraType ?? null,
    legal: !['wide', 'noball'].includes(scene.extraType),
    outcome: outcomeOf(scene),
    freeHit: state.freeHit,
    isWicket: Boolean(wicket),
    wicket,
    shot: scene.shot,
    zone: scene.zone,
    length: scene.length,
  };
}

/** Small seeded generator (mulberry32) so tests are repeatable. */
export function seededRng(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
