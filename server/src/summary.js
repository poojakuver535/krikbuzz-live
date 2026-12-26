// The innings summary (G2). We choose the headline and the 3 highlights from
// computed facts; the model may only reword them. A reworded sentence is used
// only if it contains exactly the same numbers and the same player name.
import { replay } from '../../shared/cricket.js';
import { createFacts } from './facts.js';

const SYSTEM = `You rewrite cricket facts as punchy sentences for fans. Keep every number, as digits, and every name exactly.
Add no number, name, comparison or fact. At most 22 words each.
Input: {"headline":"...","highlights":["...","...","..."]}. Reply with JSON of the same shape.`;

const NUMBER_WORDS = /\b(one|two|three|five|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred|half-century|century|duck|double|triple)\b/i;
const numbers = (text) => (text.match(/\d+(\.\d+)?/g) ?? []).toSorted().join();

export function safeRewrite(original, rewritten, names) {
  const ok = typeof rewritten === 'string' && rewritten.length <= 220
    && numbers(rewritten) === numbers(original)
    && !NUMBER_WORDS.test(rewritten)
    && names.every((name) => original.includes(name) === rewritten.includes(name));
  return ok ? rewritten.trim() : null;
}

export function createSummaries({ db, bus, llm, matches }) {
  return {
    async create(matchId, round, innings) {
      const [{ teams }, balls] = [await matches.get(matchId), await matches.ballsOfRound(matchId, round)];
      const upTo = balls.filter((ball) => ball.innings <= innings);
      const facts = createFacts({ state: replay(upTo, upTo[0].score.totalOvers), teams, balls: upTo });
      const plain = facts.highlights(innings);
      const reply = await llm.json({ system: SYSTEM, user: JSON.stringify(plain), maxTokens: 600, timeoutMs: 8000 });

      const names = [...teams.map((team) => team.name), ...teams.flatMap((team) => team.players)];
      const headline = safeRewrite(plain.headline, reply?.headline, names);
      const highlights = plain.highlights.map((text, i) => safeRewrite(text, reply?.highlights?.[i], names));
      const data = {
        round,
        innings,
        team: teams[upTo.findLast((ball) => ball.innings === innings).battingTeam].name,
        headline: headline ?? plain.headline,
        highlights: highlights.map((text, i) => text ?? plain.highlights[i]),
        source: headline || highlights.some(Boolean) ? 'ai' : 'template',
      };
      await db.query(
        'INSERT INTO summaries (match_id, round, innings, data) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
        [matchId, round, innings, JSON.stringify(data)],
      );
      await bus.publish({ type: 'summary', matchId, summary: data });
      return data;
    },
    async latest(matchId) {
      const { rows } = await db.query(
        'SELECT data FROM summaries WHERE match_id = $1 ORDER BY round DESC, innings DESC LIMIT 2', [matchId]);
      return rows.map((row) => row.data);
    },
  };
}
