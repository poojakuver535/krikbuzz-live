# Code walkthrough

Read the files in this order. Each has comments that say why, not only what.

1. `shared/cricket.js`: the state of a match and `applyBall`, which folds one ball into it
2. `server/src/simulator.js`: invents the next ball from a list of scenes
3. `server/src/schema.sql`, then `server/src/matches.js`: storage, `bowl` and `predict`
4. `server/src/hub.js`: WebSockets and catching up
5. `server/src/runner.js`, `server/src/bus.js`: who bowls, and how instances talk
6. `server/src/commentary.js`, `ask.js`, `facts.js`, `summary.js`, `moderation.js`: AI and its guardrails
7. `web/src/useMatch.js`, then `web/src/MatchPage.jsx`: the browser side

## Life of one ball

1. `runner.js` on the leader calls `matches.bowl('demo')`.
2. `bowl` opens a transaction and locks the match row with `FOR UPDATE`.
3. `nextBall` invents the delivery and `applyBall` computes the new score.
4. The ball is inserted with `seq = last_seq + 1`, the state is saved, and if the over ended its predictions are scored. Then commit.
5. Only now is the ball published. Nobody can see a ball that is not stored.
6. Every hub sends it to its fans. Commentary, summary and push run afterwards, and nothing waits for them.

## The three questions they will ask

### How does a reconnecting fan get missed balls?

The browser remembers the last `seq` it has and opens `/ws?since=<seq>`. In `hub.js` the fan first **joins the room**, then we load every ball after `since`. Live balls that arrive meanwhile are parked in `fan.waiting` and sent after the old ones. Joining first means no ball falls between "load" and "live". `fan.lastSeq` drops duplicates. Because `seq` has no gaps, a server that sees 12 after 10 knows it missed 11 and reads it from Postgres.

The last 300 balls are in memory, so most reconnects do not touch the database. The browser waits longer after each failed try, with a random part, so fans do not all return at the same instant.

### How do you stop the AI from inventing stats?

By not letting it write them.

- **Ask the match:** the model only picks a topic from a fixed list, such as `top_scorer`. `facts.js` computes the answer from the stored balls. The model's own text is never shown. Unknown topics and players who are not in the match are dropped, and with nothing left we refuse.
- **Commentary:** the model sees only the facts of that ball. `checkLine` then rejects digits, milestones, other players, and a result that does not match, such as "six" for a four. A rejected line leaves the template in place.
- **Innings summary:** code chooses the three highlights. The model may reword them, but `safeRewrite` requires exactly the same numbers and names.

Prompt injection can at worst make it pick the wrong topic. **Known limit:** `checkLine` is a list of patterns. It cannot catch every false adjective, only false results, numbers and names.

### What breaks first at 100,000 fans?

**Sending.** One ball becomes 100,000 socket writes, and Node sends on one thread. At about 1 KB a ball that is 100 MB per ball, or 40 MB a second at one ball every 2.5 s. In order:

1. **Fan-out CPU and bandwidth.** Run many hub instances behind a load balancer (Redis pub/sub is already in place). Shrink the ball message and turn on compression at the edge.
2. **Chat.** It grows with fans times messages. Split it into rooms, or send batches a few times a second.
3. **Everyone reconnecting at once** after a deploy. The random delay and in-memory balls help. The page load (`GET /matches/:id`) should come from a CDN with a one-second cache.
4. **Prediction writes** just before an over. Each takes a shared lock on the match row, which can hold up the next ball. Queue them, or lock by timestamp instead.
5. **Leaderboard.** It sums all predictions after each over. Use a Redis sorted set or a running total.

Bowling itself does not get harder: it is still one insert per ball. These numbers are estimates; the load test has only been run with 50 clients per instance.

## Other likely questions

**How do you stop double predictions?** A `UNIQUE` constraint, not a check in code. Ten identical requests at once give one 201 and nine 409s (see `api.test.js`).

**What if a prediction arrives exactly as the over starts?** `predict` takes `FOR SHARE` on the match row and `bowl` takes `FOR UPDATE`. One waits for the other, so a pick is either clearly before the first ball or rejected.

**What if two servers both run the simulator?** The `leases` row lets only one lead. Even if two overlap for a moment, the row lock keeps `seq` correct.

**What if the leader dies?** Its lease ends after 4 s and another instance continues from the stored state. That one gap is longer than the 3 s limit; a normal shutdown gives up the lease immediately.

**What if Redis goes down?** Each instance keeps serving its own fans. Instances that miss a ball notice the gap when they next hear from the bus, and read from Postgres.

**Why isn't the role in the token?** So a role change works at once. The token says who you are and the database says what you may do. The cost is one query per request.

**Why reuse AI commentary lines?** A ball every 2.5 s is about 34,000 a day, far more than a free key allows. There are 27 kinds of ball, so lines that pass the check are stored without names and filled in with the names of the next similar ball. The cost is some repetition. `COMMENTARY_MODE=live` asks about every ball.

**Why does chat still work if the moderation model is down?** I chose to fall back to the word list rather than stop chat for everyone. The cost is that subtle abuse can get through during an outage.

**Why can fans predict two overs ahead, not one?** An over lasts 15 seconds in the demo. The page offers the next one; the API also accepts the one after it, for slow connections.

## Try these changes before the walkthrough

Making a small change yourself is the quickest way to know the code.

- Add a topic to Ask, such as "best strike rate" (`facts.js`, `ask.js`, one test).
- Change the points from 10 and 3 to something else, and see which tests fail.
- Add a new scene to the simulator, such as an overthrow for five.
