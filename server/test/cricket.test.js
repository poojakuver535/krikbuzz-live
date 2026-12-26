import assert from 'node:assert/strict';
import test from 'node:test';
import { applyBall, bucketFor, newRound, openOvers, oversText, pointsFor, replay, runRate, scoreOf } from '../../shared/cricket.js';
import { nextBall, seededRng } from '../src/simulator.js';
import { TEAMS } from '../src/teams.js';

const teams = [TEAMS.monsoon, TEAMS.cyclones];

function play(state, outcomes, rng = seededRng(1)) {
  const balls = [];
  for (const outcome of outcomes) {
    const ball = nextBall(state, teams, { rng, outcome });
    balls.push(ball);
    state = applyBall(state, ball).state;
  }
  return { state, balls };
}

test('buckets and points', () => {
  assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketFor), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  assert.equal(pointsFor('6-10', '6-10'), 10);
  assert.equal(pointsFor('0-5', '6-10'), 3);
  assert.equal(pointsFor('11+', '6-10'), 3);
  assert.equal(pointsFor('0-5', '11+'), 0);
});

test('overs count legal balls and run rate uses balls, not the decimal', () => {
  assert.equal(oversText(27), '4.3');
  assert.equal(runRate(27, 27), 6);
  assert.equal(runRate(0, 0), 0);
});

test('wides and no-balls add runs but not balls', () => {
  const { state } = play(newRound(1, 5), ['1', 'WD', 'NB', '4']);
  const score = scoreOf(state);
  assert.equal(score.overs, '0.2');
  assert.ok(score.runs >= 1 + 1 + 2 + 4); // the wide may be worth 5
  assert.equal(score.wickets, 0);
});

test('strike changes on odd runs and at the end of an over', () => {
  assert.equal(play(newRound(1, 5), ['1']).state.innings[0].striker, 1);
  assert.equal(play(newRound(1, 5), ['2']).state.innings[0].striker, 0);
  assert.equal(play(newRound(1, 5), ['0', '0', '0', '0', '0', '0']).state.innings[0].striker, 1);
  assert.equal(play(newRound(1, 5), ['0', '0', '0', '0', '0', '1']).state.innings[0].striker, 0);
});

test('a batter can only be run out on a free hit', () => {
  for (let seed = 0; seed < 50; seed += 1) {
    const { balls } = play(newRound(1, 5), ['NB', 'W'], seededRng(seed));
    assert.equal(balls[1].wicket.kind, 'run out');
  }
});

test('an innings ends after 10 wickets', () => {
  const { state } = play(newRound(1, 5), Array(10).fill('W'));
  assert.equal(state.innings.length, 2);
  assert.equal(state.innings[0].wickets, 10);
  assert.equal(state.innings[0].closed, true);
});

test('the chase ends on the winning run, in the middle of an over', () => {
  const first = play(newRound(1, 2), Array(12).fill('0')).state; // target is 1
  const ball = nextBall(first, teams, { outcome: '6' });
  const { state, overEnded } = applyBall(first, ball);
  assert.equal(state.finished, true);
  assert.equal(state.result.margin, '10 wickets');
  assert.equal(overEnded.runs, 6);
});

test('equal scores are a tie', () => {
  const { state } = play(newRound(1, 2), Array(24).fill('0'));
  assert.equal(state.finished, true);
  assert.equal(state.result.winner, null);
});

test('open overs are the next two, and roll on to the next innings and round', () => {
  const start = newRound(1, 2);
  assert.deepEqual(openOvers(start).map((o) => [o.innings, o.over]), [[1, 0], [1, 1]]);
  const { state } = play(start, ['0']);
  assert.deepEqual(openOvers(state).map((o) => [o.innings, o.over]), [[1, 1], [2, 0]]);
  const end = play(start, Array(24).fill('0')).state;
  assert.deepEqual(openOvers(end).map((o) => [o.round, o.innings, o.over]), [[2, 1, 0], [2, 1, 1]]);
  assert.deepEqual(openOvers(end, { loops: false }), []);
});

test('300 random matches obey the laws and can be rebuilt from their balls', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const rng = seededRng(seed);
    const totalOvers = [2, 5, 10, 20][seed % 4];
    let state = newRound(seed, totalOvers);
    const balls = [];
    while (!state.finished) {
      const ball = nextBall(state, teams, { rng });
      balls.push(ball);
      state = applyBall(state, ball).state;
    }
    assert.deepEqual(replay(balls, totalOvers), state);
    for (const inn of state.innings) {
      const extras = Object.values(inn.extras).reduce((a, b) => a + b, 0);
      const batters = Object.values(inn.batters);
      const bowlers = Object.values(inn.bowlers);
      const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);
      assert.equal(sum(batters, 'runs') + extras, inn.runs);
      assert.equal(sum(inn.overs, 'runs'), inn.runs);
      assert.equal(sum(bowlers, 'balls'), inn.legalBalls);
      assert.equal(sum(bowlers, 'runs') + inn.extras.byes + inn.extras.legByes, inn.runs);
      assert.ok(inn.wickets <= 10 && inn.legalBalls <= totalOvers * 6);
      assert.ok(bowlers.every((b) => b.balls <= Math.ceil(totalOvers / 5) * 6), 'bowling quota');
      inn.overs.forEach((over, i) => {
        assert.equal(over.over, i);
        assert.notEqual(over.bowler, inn.overs[i - 1]?.bowler, 'nobody bowls two overs in a row');
      });
    }
  }
});
