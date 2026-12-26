# FleetFlow Route Optimizer

A stateless Python/FastAPI service that orders a vehicle's delivery stops to shorten its route. The Spring Boot backend calls it when a dispatcher clicks **Optimize** on a delivery run.

## Status

| Item | State |
|---|---|
| Solvers (nearest neighbour, 2-opt, Held–Karp) | Implemented and tested |
| HTTP API (`/health`, `/v1/optimize`), validation, internal token | Implemented and tested; also exercised with a running server and `curl` |
| Tests | 102 passing (`pytest`), lint clean (`ruff`) |
| Dockerfile | Written, **not yet built** (no Docker daemon in the dev environment) |
| Spring Boot client + fallback | Not started (backend blocked on Maven access) |

## Run it

```bash
cd optimizer
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt pytest httpx ruff
.venv/bin/pytest -q
OPTIMIZER_INTERNAL_TOKEN=change-me .venv/bin/uvicorn app.main:app --port 8090
# Swagger UI: http://localhost:8090/docs
```

| Env var | Default | Meaning |
|---|---|---|
| `OPTIMIZER_INTERNAL_TOKEN` | unset | Shared secret expected in `X-Internal-Token`. Unset means no check (dev only; a warning is logged) |
| `OPTIMIZER_MAX_STOPS` | 150 | Request size limit |
| `OPTIMIZER_EXACT_AUTO_THRESHOLD` | 10 | `algorithm=auto` uses the exact solver up to this many stops |
| `OPTIMIZER_TWO_OPT_TIME_LIMIT_S` | 2.0 | Time budget for 2-opt; best route so far is returned if hit |

## API

`POST /v1/optimize`

```json
{
  "start": {"lat": 12.9116, "lng": 77.6473},
  "stops": [{"id": "S1", "lat": 12.9784, "lng": 77.6408}, "..."],
  "returnToStart": false,
  "avgSpeedKph": 25,
  "circuityFactor": 1.3,
  "algorithm": "auto"
}
```

The response contains the stop `order`, `baseline` (the order sent in) and `optimized` totals, `improvement`, per-stop `legs`, the `assumptions` used, and `diagnostics` (compute time, 2-opt passes and moves, whether the time limit was hit). Errors: `422` for invalid input or too many stops (`code: INPUT_TOO_LARGE`), `401` for a missing or wrong internal token.

## How it works

1. **Distance model.** Great-circle (haversine) distance × a circuity factor (default 1.3) to approximate road distance; travel time = distance ÷ an assumed average speed (default 25 km/h).
2. **Choosing a solver** (`algorithm=auto`):
   - **≤ 10 stops → Held–Karp** dynamic programming, which is exact. O(2ⁿ·n²): about 4 ms at 10 stops here, but it doubles with every extra stop, so it's capped at 12.
   - **> 10 stops → heuristic.** Nearest-neighbour builds a greedy route, then 2-opt repeatedly reverses segments to remove "crossing" legs until no single move helps. 2-opt is also run starting from the dispatcher's own order, and the better result wins. This guarantees the suggestion is **never worse than what the dispatcher already had**.

### Measured results

Synthetic instances: uniformly random stops in a Bengaluru-sized box, measured on 2 CPU cores with Python 3.13 (`python -m bench.benchmark`; full output in `bench/results-2026-12-20.md`). Real addresses cluster, so results on real data will differ.

**Quality: how much longer than the true optimum**

| Stops | Route | Instances | NN only (mean) | NN + 2-opt (mean) | p95 | worst | hit the optimum |
|---|---|---|---|---|---|---|---|
| 10 | open | 200 | 10.80% | 1.21% | 6.92% | 19.76% | 72% |
| 10 | closed | 200 | 11.86% | 0.39% | 2.27% | 8.17% | 84% |
| 12 | open | 40 | 9.41% | 1.99% | 7.39% | 10.21% | 50% |
| 12 | closed | 40 | 13.02% | 0.87% | 3.35% | 9.81% | 68% |

**Speed of the heuristic:** median 2 ms at 50 stops, 6 ms at 100, 15 ms at 150 (20 instances each; none hit the time limit).

What this shows: 2-opt removes most of nearest-neighbour's waste. It does noticeably worse on **open** routes (vehicle doesn't return), and has occasional bad outliers (worst case ~20% above optimal). Adding **Or-opt** moves (relocating a stop or a short chain of stops) is the most direct improvement.

### Limitations

- Straight-line × factor isn't road distance. One-way streets, rivers, flyovers and so on aren't modelled.
- No traffic, time windows, vehicle capacity or driver shifts.
- One vehicle per request; assigning stops across vehicles (CVRP) isn't handled.
- The heuristic gives a local optimum with no optimality guarantee above 10 stops.

### Upgrade path

OSRM or another road-network distance matrix → Or-opt moves → Google OR-Tools for time windows, capacity and multiple vehicles.

## Interview notes

- **Why a separate service?** It's a different language and a pure, CPU-bound function with no database. It scales and deploys independently, and the backend degrades gracefully if it's down.
- **Why not OR-Tools straight away?** Implementing NN + 2-opt + an exact solver shows the algorithmic trade-offs, and the exact solver gives a ground truth to *measure* the heuristic against. OR-Tools is the right production next step.
- **Why also start 2-opt from the dispatcher's order?** It makes "optimized ≤ baseline" a guarantee instead of a hope, so the UI never shows a negative saving.
- **Why a time limit?** It puts a bound on latency for the caller. The response says when the limit was hit, so a partial result is never presented as converged.
