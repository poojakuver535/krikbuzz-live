// The rules of cricket, as pure functions. No I/O, no clock, no randomness.
// The SAME file runs on the server (to update the score) and in the browser
// (to rebuild the scorecard from balls), so the two can never disagree.

export const BUCKETS = ['0-5', '6-10', '11+'];

export function bucketFor(runs) {
  if (runs <= 5) return '0-5';
  return runs <= 10 ? '6-10' : '11+';
}

/** 10 points for the right bucket, 3 for a neighbouring one, otherwise 0. */
export function pointsFor(predicted, actual) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(actual));
  return [10, 3, 0][distance];
}

/** 27 legal balls -> "4.3" (4 complete overs and 3 balls). */
export function oversText(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

/** Runs per over. 4.3 overs is 4.5 for arithmetic, so divide by balls, not by the text. */
export function runRate(runs, legalBalls) {
  return legalBalls === 0 ? 0 : Math.round((runs * 600) / legalBalls) / 100;
}

const newBatter = () => ({ runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
const newBowler = () => ({ balls: 0, runs: 0, wickets: 0, maidens: 0 });

function newInnings(battingTeam) {
  return {
    battingTeam, // index into match.teams
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
    batters: { 0: newBatter(), 1: newBatter() }, // keyed by batting position
    bowlers: {},
    fallOfWickets: [],
    overs: [], // [{ over, runs, wickets, bowler, bowlerRuns }]
    striker: 0,
    nonStriker: 1,
    partnership: { runs: 0, balls: 0 },
    closed: false,
  };
}

/** One "round" is one complete match. The demo plays round after round, forever. */
export function newRound(round, totalOvers) {
  return {
    round,
    totalOvers,
    innings: [newInnings((round + 1) % 2)], // teams take turns to bat first
    freeHit: false,
    finished: false,
    result: null, // { winner: teamIndex | null, text }
  };
}

export const currentInnings = (state) => state.innings.at(-1);

/** Runs the chasing side needs to win, or null in the first innings. */
export const targetOf = (state) => (state.innings.length === 2 ? state.innings[0].runs + 1 : null);

/**
 * Fold one delivery into the state. Returns { state, overEnded, inningsEnded }.
 * overEnded is the finished (or cut short) over, or null.
 */
export function applyBall(previous, ball) {
  const state = structuredClone(previous);
  const inn = currentInnings(state);
  const legal = ball.extraType !== 'wide' && ball.extraType !== 'noball';

  // 1. Team total
  inn.runs += ball.runs;
  if (legal) inn.legalBalls += 1;
  if (ball.extraType === 'wide') inn.extras.wides += ball.extraRuns;
  if (ball.extraType === 'noball') inn.extras.noBalls += ball.extraRuns;
  if (ball.extraType === 'bye') inn.extras.byes += ball.extraRuns;
  if (ball.extraType === 'legbye') inn.extras.legByes += ball.extraRuns;

  // 2. Batter. A wide is not a ball faced; a no-ball is.
  const batter = inn.batters[ball.strikerPos];
  batter.runs += ball.batRuns;
  if (ball.extraType !== 'wide') batter.balls += 1;
  if (ball.batRuns === 4) batter.fours += 1;
  if (ball.batRuns === 6) batter.sixes += 1;
  inn.partnership.runs += ball.runs;
  if (legal) inn.partnership.balls += 1;

  // 3. Bowler. Byes and leg byes are not charged to the bowler; wides and no-balls are.
  const charged = ball.extraType === 'bye' || ball.extraType === 'legbye' ? 0 : ball.runs;
  const bowler = (inn.bowlers[ball.bowlerPos] ??= newBowler());
  bowler.runs += charged;
  if (legal) bowler.balls += 1;

  // 4. Over
  let over = inn.overs.at(-1);
  if (!over || over.over !== ball.over) {
    over = { over: ball.over, runs: 0, wickets: 0, bowler: ball.bowlerPos, bowlerRuns: 0 };
    inn.overs.push(over);
  }
  over.runs += ball.runs;
  over.bowlerRuns += charged;

  // 5. Batters cross on odd runs actually run (a wide here is never run)
  const crossed = ball.extraType === 'wide' ? 0
    : ball.extraType === 'noball' ? ball.batRuns : ball.runs;
  if (crossed % 2 === 1) swapStrike(inn);

  // 6. Wicket. The run-out in our simulator is always the striker, without a run.
  if (ball.wicket) {
    inn.wickets += 1;
    over.wickets += 1;
    if (ball.wicket.kind !== 'run out') bowler.wickets += 1;
    batter.out = { ...ball.wicket, bowlerPos: ball.bowlerPos };
    inn.fallOfWickets.push({
      wicket: inn.wickets, runs: inn.runs, overs: oversText(inn.legalBalls), batterPos: ball.strikerPos,
    });
    inn.partnership = { runs: 0, balls: 0 };
    if (inn.wickets < 10) {
      const next = inn.wickets + 1;
      inn.batters[next] = newBatter();
      inn.striker = next;
    }
  }

  // 7. A no-ball earns a free hit, which lasts until a legal ball is bowled
  if (ball.extraType === 'noball') state.freeHit = true;
  else if (legal) state.freeHit = false;

  // 8. End of over, innings and match
  const overComplete = legal && inn.legalBalls % 6 === 0;
  if (overComplete) {
    if (over.bowlerRuns === 0) bowler.maidens += 1;
    swapStrike(inn);
  }
  const target = targetOf(state);
  const inningsEnded = inn.wickets === 10
    || inn.legalBalls === state.totalOvers * 6
    || (target !== null && inn.runs >= target);

  if (inningsEnded) {
    inn.closed = true;
    state.freeHit = false;
    if (state.innings.length === 1) state.innings.push(newInnings(1 - inn.battingTeam));
    else {
      state.finished = true;
      state.result = resultOf(state);
    }
  }
  return { state, overEnded: overComplete || inningsEnded ? { ...over } : null, inningsEnded };
}

function swapStrike(inn) {
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function resultOf({ innings: [first, second] }) {
  if (second.runs > first.runs) {
    const left = 10 - second.wickets;
    return { winner: second.battingTeam, margin: `${left} wicket${left === 1 ? '' : 's'}` };
  }
  if (second.runs === first.runs) return { winner: null, margin: null };
  const by = first.runs - second.runs;
  return { winner: first.battingTeam, margin: `${by} run${by === 1 ? '' : 's'}` };
}

export const resultText = (state, teams) => (!state.result ? null
  : state.result.winner === null ? 'Match tied'
    : `${teams[state.result.winner].name} won by ${state.result.margin}`);

/** Rebuild a whole round from its stored balls. */
export function replay(balls, totalOvers) {
  if (balls.length === 0) return null;
  let state = newRound(balls[0].round, totalOvers);
  for (const ball of balls) state = applyBall(state, ball).state;
  return state;
}

/**
 * The scoreboard line. Balls carry the score of their OWN innings, so the last
 * ball of innings 1 still shows innings 1 although innings 2 is already open.
 */
export function scoreOf(state, inningsNo = state.innings.length) {
  const inn = state.innings[inningsNo - 1];
  const target = inningsNo === 2 ? targetOf(state) : null;
  const ballsLeft = state.totalOvers * 6 - inn.legalBalls;
  const need = target === null ? null : Math.max(0, target - inn.runs);
  return {
    round: state.round,
    innings: inningsNo,
    battingTeam: inn.battingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: oversText(inn.legalBalls),
    legalBalls: inn.legalBalls,
    totalOvers: state.totalOvers,
    runRate: runRate(inn.runs, inn.legalBalls),
    target,
    need,
    ballsLeft,
    requiredRate: need && ballsLeft ? runRate(need, ballsLeft) : null,
    finished: state.finished,
  };
}

/**
 * The overs a fan may predict right now: the next two that have not started.
 * Near the end of an innings this rolls on to the next innings (or next round).
 */
export function openOvers(state, { loops = true } = {}) {
  const open = [];
  const inn = currentInnings(state);
  const current = Math.floor(inn.legalBalls / 6);
  const started = inn.overs.at(-1)?.over === current;
  let slot = state.finished
    ? { round: state.round, innings: 2, over: state.totalOvers } // rolls over just below
    : { round: state.round, innings: state.innings.length, over: started ? current + 1 : current };
  while (open.length < 2) {
    if (slot.over >= state.totalOvers) {
      if (slot.innings === 1) slot = { ...slot, innings: 2, over: 0 };
      else if (loops) slot = { round: slot.round + 1, innings: 1, over: 0 };
      else break;
    }
    open.push(slot);
    slot = { ...slot, over: slot.over + 1 };
  }
  return open;
}
