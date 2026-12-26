# Architecture

Krikbuzz Live is one Node.js service that serves the web app, the HTTP API and the WebSocket hub. Postgres stores everything. Redis is optional and is needed only when more than one instance runs.

**Live:** https://krikbuzz-live-w7mj.onrender.com

```
Browser (React)
   |  HTTP                         ^  WebSocket /ws?matchId=&since=
   v                               |
app.js --> auth / matches / chat / ask        hub.js (one room per match)
              |                               ^
              v                               |
          Postgres --- after commit ---> bus.js (in memory, or Redis pub/sub)
              ^
              |
          runner.js --> simulator.js      background: commentary, summary, push
          (one leader)
```

## Parts

| Part | File | Job |
|---|---|---|
| Rules of cricket | `shared/cricket.js` | Pure functions, used by both the server and the browser |
| Simulator | `server/src/simulator.js` | Invents the next ball |
| Runner | `server/src/runner.js` | Bowls every 2.5 s. A lease in Postgres allows one leader only |
| Matches | `server/src/matches.js` | Saves balls, locks and scores predictions, leaderboard |
| Hub | `server/src/hub.js` | Sends each ball to every fan and replays missed balls |
| Bus | `server/src/bus.js` | Carries events between instances, and rate limits |
| AI | `llm.js`, `commentary.js`, `ask.js`, `facts.js`, `summary.js`, `moderation.js` | Model calls and their guardrails |
| Web app | `web/src/` | Mobile-first React app, PWA and service worker |

## Data model

| Table | Holds | Important rule |
|---|---|---|
| `users` | Email, password hash (scrypt), role | Role is `fan` or `admin` |
| `matches` | Teams, status, current state, `last_seq` | Locking this row keeps `seq` free of gaps |
| `balls` | One row per delivery | Primary key `(match_id, seq)` |
| `predictions` | One pick per fan per over | `UNIQUE (match_id, round, innings, over, user_id)` |
| `chat_messages` | Visible and blocked messages | |
| `summaries` | Innings summary with 3 highlights | |
| `commentary_bank` | Checked AI lines without names | |
| `push_subscriptions`, `leases`, `settings` | Notifications, simulator leader, push keys | |

## How a ball reaches fans

1. The leader locks the match row and works out the next ball.
2. In one transaction it saves the ball, the new score, and the points for a finished over.
3. After the commit, the ball is published on the bus. Nobody sees a ball that is not stored.
4. Every hub sends it to its fans. AI work starts afterwards and never delays a ball.

## Reconnecting

The browser remembers its last `seq` and reconnects with `?since=<seq>`. The hub adds the fan to the room first, holds new balls back, sends the missed ones, then the held ones. So balls arrive in order, with no gaps or duplicates.

## Predictions

A prediction takes a shared lock on the match row, and a ball takes an exclusive one. A pick is therefore either saved before the over starts or rejected with 409. The unique constraint stops double predictions.

## AI and guardrails

- **Commentary:** the model sees only the facts of one ball. A line is rejected if it contains digits, other players, or the wrong result. A template covers any ball without an AI line.
- **Ask the match:** the model only chooses topics from a fixed list. Code calculates the answer from stored balls. If nothing fits, the app refuses.
- **Chat:** a word list blocks obvious abuse, then the model checks the rest. Blocked messages return 422.
- **Innings summary:** code picks the 3 highlights. Reworded text must keep the same numbers and names.
- **No model available:** the app continues with templates, keyword rules and the word list.

## Security

- Passwords are hashed with scrypt. Tokens are signed JWTs that hold only the user id.
- The role is read from the database on every protected request, so the server decides who is an admin.
- Login, sign-up, chat and Ask are rate limited.
- Secrets are environment variables and are not in this repository.

## Trade-offs and limits

- Only the balls of the last 10 demo matches are kept, because an endless match would fill the disk.
- AI lines are reused for similar balls so that a free API key is enough. The cost is some repetition.
- The live link runs one instance. Two instances with Redis were tested locally.
- At 100,000 fans, sending messages breaks first: one ball becomes 100,000 socket writes. The next step is more hub instances behind a load balancer, with smaller messages.
