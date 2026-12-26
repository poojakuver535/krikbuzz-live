# Krikbuzz Live

A real-time cricket match centre. Every ball reaches every fan over WebSockets, a fan who loses the network gets every missed ball, and the AI cannot invent a number.

**Live link:** https://krikbuzz-live-w7mj.onrender.com

## Test logins

These accounts are only for reviewing the live link. They are public on purpose and are used nowhere else.

| Role | Email | Password |
|---|---|---|
| Fan | `judge.fan@example.com` | `judge-fan-2026` |
| Admin | `judge.admin@example.com` | `judge-admin-2026` |

The admin sees an Admin box on the match page and can call `POST /api/matches/:id/simulate`.

## Feature status

| Requirement | Status | Notes |
|---|---|---|
| M1 Auth and roles | Done | Roles are checked on the server |
| M2 Live feed | Done | Gap-free `seq`, scoreboard and scorecard |
| M3 Realtime | Done | Live link, 50 clients: every ball within 1 s, replay in order |
| M4 Predictions | Done | Locking, 10/3 points, live leaderboard |
| M5 Fan chat | Done | 5 messages per 10 s (429), moderation (422) |
| M6 AI | Done | Commentary for every ball, Ask the match with refusals |
| M7 Product quality | Done | Mobile layout, loading, empty and error states, keyboard and screen-reader basics |
| G1 Redis across 2 instances | Done, tested locally | The live link runs one instance without Redis |
| G2 Innings summary | Done | 3 highlights when an innings ends |
| Bonus: offline scorecard (PWA) | Done | Tested in desktop Chromium |
| Bonus: wicket notifications | Built | Not yet tested on a real phone |
| Bonus: voice Ask | Built | Needs a browser with speech recognition, such as Chrome |

## AI usage log

| Where | Tool | What it did |
|---|---|---|
| Building the app | Claude | Wrote the server, simulator, web app, tests and documents from the problem statement |
| Fixing | Claude | Redis outage delay, disguised abuse in chat, chat scrollbar |
| Deploying | Claude | Guided the GitHub and Render steps, which I carried out |
| Testing the live link | Me | Load test with 50 clients, predictions, chat blocking, Ask, admin |
| Inside the app | Gemini (`gemini-3.5-flash-lite`) | Commentary, topic choice for Ask, chat moderation, rewording the innings summary |

## Run it

Needs Node 22 or newer. No database to install: without `DATABASE_URL` it uses an embedded Postgres.

```bash
npm install
cp .env.example .env     # set ADMIN_EMAIL, ADMIN_PASSWORD and an AI key
npm run build
npm start                # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm test` | Unit, contract, realtime and AI guardrail tests |
| `npm run check:ai` | One real call to each AI provider you configured |
| `npm run loadtest -- https://your-link 50 30` | 50 clients for 30 s: order, delay, reconnect replay |
| `npm run dev` and `npm run dev:web` | Server and web app with reload (http://localhost:5173) |
| `docker compose up --build` | Two instances with Postgres and Redis |

## Deploy on Render

1. Push this folder to a GitHub repository.
2. On Render choose New > Blueprint and pick the repository. `render.yaml` sets up the web service and Postgres.
3. Fill in `ADMIN_EMAIL`, `ADMIN_PASSWORD` and at least one AI key.
4. Run the load test against your live link.

A free Render service sleeps after 15 idle minutes and takes about a minute to wake. The demo match pauses meanwhile and continues from the same ball. Use a paid instance while the link is being judged. Any host that runs a long-lived Node process works too; serverless hosts such as Vercel functions do not, because the WebSocket hub and the simulator must keep running.

More detail is in [ARCHITECTURE.md](ARCHITECTURE.md).

## How it fits together

```
browser ──HTTP──> app.js ──> auth, matches, chat, ask ──> Postgres
   ^                              │ after commit
   └──WebSocket── hub.js <── bus.js (in memory, or Redis) <── runner.js + simulator.js
                                                    └── commentary, summary, push (in the background)
```

`shared/cricket.js` holds the rules of cricket as pure functions. The server and the browser run the same file.

## API

All bodies are JSON. Errors look like `{ "error": "message", "code": "LOCKED" }`.

| Route | Login | Notes |
|---|---|---|
| `GET /api/health` | | `{ "status": "ok" }` |
| `POST /api/auth/signup`, `/api/auth/login` | | `{ token, user }` |
| `GET /api/matches`, `/api/matches/:id` | | One match includes the balls of the current round |
| `GET /api/matches/:id/balls?since=<seq>` | | `{ balls }`, every stored ball after `seq` |
| `POST /api/matches/:id/predictions` | fan | `{ innings, over, bucket }`. 409 if locked, not open yet, or already predicted |
| `GET /api/matches/:id/predictions/me` | fan | Your picks and total |
| `GET /api/matches/:id/leaderboard` | | `{ leaderboard }` |
| `GET`, `POST /api/matches/:id/chat` | fan to post | `{ text }`. 422 blocked, 429 too fast |
| `POST /api/matches/:id/ask` | fan | `{ question }` → `{ answer, refused, topics, via, seq }` |
| `POST /api/matches/:id/simulate` | admin | `{ action: "ball", outcome?: "W" }`, or `start`, `pause`, `reset`, `speed` |
| `WS /ws?matchId=<id>&since=<seq>` | | Messages: `hello`, `ball`, `commentary`, `over`, `leaderboard`, `chat`, `summary`, `viewers`, `status` |

**`over` counts from 0**, like the 4 in "4.3". `match.openOvers` lists the overs you can predict now: the next two that have not started.

## Choices worth knowing

- The demo is 10 overs a side with a ball every 2.5 s, so an innings and its summary come round every few minutes. The simulator knows the main laws: extras, strike rotation, bowling quotas and free hits.
- The balls of the last 10 demo matches are kept and older ones are deleted, because an endless match would fill the disk. Predictions and chat are kept.
- Leaderboard points add up across the demo's repeated matches.
- A prediction for an over that is never bowled (all out, or the chase is won) is void.
- With no AI key, or when the AI is over its limit, the app keeps working on templates, keyword rules and the word list.
- Teams and players are invented.
