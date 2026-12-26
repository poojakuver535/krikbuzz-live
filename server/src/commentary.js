// One line of commentary for every ball, without ever delaying the ball.
//
//   1. The ball goes out at once with a line that is ready NOW: a stored AI line
//      for this kind of ball if we have enough of them, otherwise a template.
//   2. In the background, balls without an AI line are sent to the model in small
//      batches. A line that passes the checks replaces the template on every
//      screen (a "commentary" event) and is stored with its names removed, so it
//      can be reused with the names of a later ball.
//
// There are only ~27 kinds of ball, so the AI calls soon become rare and a free
// API key is enough. COMMENTARY_MODE=live asks the model about every ball instead.

const BATCH = 6;
const GAP_MS = 6000; // at most one AI call in this time
const MAX_QUEUE = 24; // if the model is slow, forget the oldest balls: they have templates
const ENOUGH = 4; // stored lines per kind of ball before we stop asking

const surname = (name) => name.split(' ').at(-1);

export const sceneOf = (ball) => [ball.outcome, ball.extraRuns, ball.wicket?.kind ?? '-', ball.shot, ball.zone].join('|');

/** The facts, and the only facts, that the model gets to see. */
export function factsOf(ball) {
  return {
    bowler: surname(ball.bowler),
    batter: surname(ball.batter),
    length: ball.length,
    shot: ball.shot,
    zone: ball.zone,
    result: resultOf(ball),
    ...(ball.wicket?.fielder ? { fielder: surname(ball.wicket.fielder) } : {}),
  };
}

function resultOf(ball) {
  if (ball.wicket) return `OUT, ${ball.wicket.kind}`;
  if (ball.extraType === 'wide') return ball.extraRuns === 5 ? 'wide that runs to the boundary' : 'wide';
  if (ball.extraType === 'noball') return 'no-ball, and the batters take a single';
  if (ball.extraType) return ball.extraType === 'bye' ? 'a bye' : 'a leg bye';
  return ['no run', 'a single', 'two runs', 'three runs', 'FOUR', '', 'SIX'][ball.batRuns];
}

export function templateLine(ball) {
  const { bowler, batter, zone, length, fielder } = factsOf(ball);
  if (ball.wicket) {
    return {
      bowled: `Bowled him! ${bowler} goes full and crashes it into the stumps. ${batter} has to go.`,
      caught: `Caught! ${batter} finds ${fielder} at ${zone}, and ${bowler} has the wicket.`,
      lbw: `That is plumb! ${bowler} traps ${batter} in front of the stumps.`,
      stumped: `Stumped! ${batter} is beaten down the pitch and ${fielder} whips off the bails.`,
      'run out': `Run out! ${fielder} is quick to the ball and ${batter} is short.`,
    }[ball.wicket.kind];
  }
  if (ball.extraType === 'wide') return ball.extraRuns === 5 ? `Far too wide from ${bowler}, and it runs down leg to the boundary.` : `${bowler} strays down leg. Wide.`;
  if (ball.extraType === 'noball') return `${bowler} oversteps. No-ball, and ${batter} takes a single to ${zone}.`;
  if (ball.extraType) return `${batter} misses, and they steal ${ball.extraType === 'bye' ? 'a bye' : 'a leg bye'} ${ball.zone === 'behind the keeper' ? '' : 'to '}${zone}.`;
  if (ball.shot === 'beaten') return `Beaten! ${bowler} slides it past ${batter} outside off.`;
  if (ball.shot === 'defended') return `${batter} gets forward to ${bowler} and defends ${zone}.`;
  if (ball.batRuns === 0) return `${batter} drives ${bowler} ${zone}. No run.`;
  if (ball.batRuns === 6) return `SIX! ${batter} has ${ball.shot} ${bowler} over ${zone}.`;
  if (ball.batRuns === 4) return `FOUR! ${ball.shot[0].toUpperCase()}${ball.shot.slice(1)} through ${zone} by ${batter}.`;
  return `${length[0].toUpperCase()}${length.slice(1)} from ${bowler}, ${ball.shot} to ${zone} for ${['', 'a single', 'two', 'three'][ball.batRuns]}.`;
}

/**
 * The guardrail. Returns the line with {batter}/{bowler}/{fielder} in place of the
 * names, or null if it says anything that the ball data does not.
 */
export function checkLine(line, ball, allNames = []) {
  if (typeof line !== 'string') return null;
  let text = line.trim();
  if (text.length < 12 || text.length > 160 || /[{}<>\n]/.test(text)) return null;

  const facts = factsOf(ball);
  for (const role of ['batter', 'bowler', 'fielder']) {
    if (facts[role]) text = text.replaceAll(new RegExp(`\\b${facts[role]}\\b`, 'g'), `{${role}}`);
  }
  const has = (pattern) => pattern.test(text);
  if (allNames.some((name) => name.split(' ').some((part) => new RegExp(`\\b${part}\\b`, 'i').test(text)))) return null; // some other player
  if (has(/\d/)) return null; // scores and totals are the scoreboard's job
  if (has(/\b(fifty|half-century|century|hundred|hat-?trick|record|career|season|tournament|partnership|target|chase|milestone|innings|maiden|earlier|again|another|last ball|next ball)\b/i)) return null;

  const four = ball.batRuns === 4 || ball.extraRuns === 5;
  const six = ball.batRuns === 6;
  if (four && !has(/\b(four|boundary|rope|fence)\b/i)) return null; // the result must be clear
  if (six && !has(/\b(six|maximum)\b/i)) return null;
  if (!four && has(/\b(four|boundary)\b/i)) return null;
  if (!six && has(/\b(six|maximum)\b/i)) return null;
  if ((four && has(/\bsix\b/i)) || (six && has(/\bfour\b/i))) return null;
  if (ball.batRuns !== 1 && has(/\bsingle\b/i)) return null;
  if (ball.batRuns !== 2 && has(/\b(two|couple|brace)\b/i)) return null;
  if (ball.batRuns !== 3 && has(/\bthree\b/i)) return null;
  if (ball.extraType !== 'wide' && has(/\bwide\b/i)) return null;
  if (ball.extraType !== 'noball' && has(/\bno[- ]ball\b/i)) return null;
  if (ball.wicket) {
    const word = { bowled: /bowled|stumps|castled|timber/i, caught: /caught|catch|holds|taken/i, lbw: /lbw|plumb|trap|in front/i, stumped: /stump/i, 'run out': /run out|short of/i };
    if (!has(word[ball.wicket.kind])) return null;
  } else if (has(/\b(out|gone|wicket|dismiss\w*|bowled|caught|lbw|stumped|departs)\b/i)) return null;
  return text;
}

export const fillLine = (line, ball) => line.replace(/\{(batter|bowler|fielder)\}/g, (_, role) => factsOf(ball)[role]);

const SYSTEM = `You are a cricket commentator. For each ball in the JSON array, write ONE lively line of 6 to 18 words.
Use only the facts of that ball: bowler, batter, length, shot, zone, result, fielder. Always make the result clear.
Never mention scores, totals, milestones, other players, the match situation, or earlier balls. Never use digits.
Reply with JSON: {"lines":[{"seq":<seq>,"text":"<line>"}]}`;

export function createCommentary({ db, bus, llm, mode = 'bank', gapMs = GAP_MS }) {
  const bank = new Map(); // scene -> [line with placeholders]
  let queue = [];
  let timer = null;

  function remember(scene, line) {
    const lines = bank.get(scene) ?? [];
    if (lines.includes(line)) return;
    bank.set(scene, [...lines, line].slice(-20));
  }

  async function flush() {
    timer = null;
    const batch = queue.splice(0, BATCH);
    try {
      const reply = await llm.json({
        system: SYSTEM,
        user: JSON.stringify(batch.map(({ ball }) => ({ seq: ball.seq, ...factsOf(ball) }))),
        maxTokens: 1200,
        timeoutMs: 12_000,
      });
      const lines = Array.isArray(reply?.lines) ? reply.lines : [];
      for (const { ball, names } of batch) {
        const line = checkLine(lines.find((l) => l?.seq === ball.seq)?.text, ball, names);
        if (line) await accept(ball, line);
      }
    } catch (error) {
      console.error('commentary:', error.message);
    }
    if (queue.length) wake();
  }

  async function accept(ball, line) {
    const scene = sceneOf(ball);
    const commentary = fillLine(line, ball);
    remember(scene, line);
    await db.query('INSERT INTO commentary_bank (scene, line) VALUES ($1, $2) ON CONFLICT DO NOTHING', [scene, line]);
    await db.query(`UPDATE balls SET commentary = $3, commentary_source = 'ai' WHERE match_id = $1 AND seq = $2`, [ball.matchId, ball.seq, commentary]);
    await bus.publish({ type: 'commentary', matchId: ball.matchId, seq: ball.seq, commentary, commentarySource: 'ai' });
  }

  function wake() {
    timer ??= setTimeout(flush, gapMs);
  }

  return {
    async load() {
      const { rows } = await db.query('SELECT scene, line FROM commentary_bank');
      for (const { scene, line } of rows) remember(scene, line);
    },

    /** Synchronous on purpose: this runs inside the ball's transaction. */
    instant(ball) {
      const lines = bank.get(sceneOf(ball)) ?? [];
      if (mode === 'bank' && lines.length >= ENOUGH) {
        return { text: fillLine(lines[Math.floor(Math.random() * lines.length)], ball), source: 'ai-reused' };
      }
      return { text: templateLine(ball), source: 'template' };
    },

    /** Fire and forget: nobody waits for this. */
    improve(ball, teams) {
      if (!llm.enabled || ball.commentarySource !== 'template') return;
      const names = teams.flatMap((team) => team.players)
        .filter((name) => ![ball.batter, ball.bowler, ball.wicket?.fielder].includes(name));
      queue.push({ ball, names });
      queue = queue.slice(-MAX_QUEUE);
      wake();
    },
    stop: () => clearTimeout(timer),
  };
}
