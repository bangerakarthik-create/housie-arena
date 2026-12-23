# Housie Arena

A real-time, private multiplayer Housie (Tambola) web application for up to **30 players per room** — host included. The server is the single authority for rooms, tickets, called numbers, prize validation and results. The browser only renders state and sends commands.

- **Frontend:** React 18 + TypeScript + Vite + Tailwind CSS + Zustand + TanStack Query + Socket.IO client + Lucide icons
- **Backend:** Node.js + TypeScript + Express + Socket.IO + Zod + Pino + Prisma
- **Database:** PostgreSQL (all game state persists across restarts)
- **Tests:** Vitest unit tests, 30-player integration tests over real sockets, and a 40-client load test

> **Live deployment:** <https://housie-arena.onrender.com> — one Render web service (Oregon, Node) serving the API, Socket.IO and the built React client, backed by Render PostgreSQL. Deployed from this repository with the `render.yaml` Blueprint. Free Render services sleep after idle time, so the first visit can take about a minute. The same steps are in [Deployment](#deployment); `Dockerfile` and a Vercel option are also prepared.

---

## Features

| Area | What is implemented |
|---|---|
| Rooms | Private rooms with unique 6-character codes (`32^6` space, DB uniqueness + collision retry), max 30 players, host is also a player |
| Join | Room code + nickname, validation (room exists, lobby open, capacity, nickname format/uniqueness), signed player token session |
| Lobby | Player list with connection/ready state, host badge, copy-code, ready toggle, host kick/mute, prize & calling configuration, live chat |
| Tickets | Server-side generator: 3×9, 15 numbers, 5 per row, ≥1 per column, column ranges, ascending in column, no duplicates. Every ticket is validated before use. One fresh ticket per player per round |
| Numbers | 1–90, cryptographic random, no repeats, exact announcement sequence + timestamps persisted and broadcast |
| Calling modes | Manual (`Call next number`), automatic (5 / 8 / 10 s), server-side timers, live switching, pause/resume, auto-pause when the host disconnects (resumes on host return) |
| Marking | Manual tap to mark / unmark, optimistic UI, persisted in database, restored after refresh/reconnect. Never used for prize validation |
| Prizes | Early Five, Top / Middle / Bottom Line, Four Corners, Full House, Second Full House. Host can rename, enable, set max winners, allow sharing on the same announcement, mark as mandatory |
| Claims | Server re-validates ticket + official called sequence, rejects with explicit reason codes, duplicate prevention (partial unique index + row lock), shared winners on the same announcement, first valid claim wins single-winner prizes |
| Rounds | Host starts next round (fresh tickets, prizes, number sequence) or ends round early; automatic completion when all mandatory prizes are awarded; `EXHAUSTED` state after all 90 numbers |
| Results | Round results and final game results (winners, announcement numbers, sequence, durations, unawarded prizes, player stats, number history) |
| Chat | Room-scoped real-time chat, system and winner messages, length limit, sanitisation, per-player rate limit, host mute |
| History & export | Completed games saved in PostgreSQL; history page lists games for this browser's session tokens; full / summary / per-round JSON downloads (`housie-arena.export` v1) |
| Reconnection | Socket.IO state recovery + application-level versioned resync (`game:sync-request`), idempotency keys for number calls, claims and chat, DB-backed state recovery after server restart |
| Security | Hashed session tokens, host/player authorisation, room isolation, Zod validation, parameterised ORM queries, CORS + WebSocket origin checks, rate limits, no secrets in exports/logs |
| UX | Minimal premium light theme, responsive mobile layout with bottom tabs (Ticket / Numbers / Chat / Host), synthesised sound effects with mute, reduced-motion support, toasts |

### Rules & assumptions

- **Room code** is the only invite secret; player session tokens are random 256-bit values stored hashed (SHA-256) in PostgreSQL and kept in browser `localStorage`. They are never placed in URLs or exports.
- **Host is a normal player**: `PLAYER-001`, role `HOST`, receives a ticket, marks, claims and can win. Host commands are authorised separately from playing actions.
- **Four Corners** = leftmost + rightmost number of the top row and leftmost + rightmost number of the bottom row (always present on a valid ticket).
- **Early Five** = the 5th called ticket number; its `completedAtSeq` is the announcement on which the 5th number was called.
- **Shared winners**: when enabled, multiple players may win if they complete the prize on the *same announcement*, up to `maxWinners`. Single-winner prizes go to the first valid claim processed by the server. Claims are always validated against the current called numbers, regardless of the player's marks.
- **Second Full House** is only available after Full House is awarded and cannot be won by the Full House winner. It is *mandatory by default* (together with Full House), otherwise a round would auto-complete on Full House and leave no time for it. Disable it or uncheck "required" to change this.
- **Auto-completion** fires when every enabled + mandatory prize has a winner. If no prize is mandatory, the host ends the round manually.
- **Disconnects**: seats are reserved; tickets and marks stay. Host disconnect during automatic calling pauses the round (`HOST_DISCONNECTED`) and resumes automatically when the same host session reconnects. After a server restart, active games reload from PostgreSQL when a player reconnects; auto-calling restarts when the host reconnects.
- **Single backend instance**: active rooms are cached in memory and written through to PostgreSQL. A restart replays state from the database; horizontal scaling would need a shared socket adapter and shared timer ownership.

---

## Architecture

```
Browser (React SPA)
  │  Socket.IO (commands with acks + server events)   REST (history, JSON exports)
  ▼                                                    ▼
Express + Socket.IO gateway (server/src/realtime, http)
  │  auth, Zod validation, per-socket rate limits, room/player channels
  ▼
RoomService (server/src/service/roomService.ts)  ← single authoritative game engine
  │  per-room mutex, in-memory runtime cache, timers (auto calling)
  │  pure game modules: tickets, numbers, prizes
  ▼
Prisma → PostgreSQL (games, players, rounds, tickets, called_numbers,
                      prizes, prize_claims, chat_messages, game_events)
```

Key properties:

- **Server authority:** numbers are picked server-side; prize claims are evaluated with `evaluatePrize(ticket, official called sequence)`; the client's hints/marks never decide outcomes.
- **Versioned state:** every state mutation increments `game.stateVersion`. Broadcasts carry it; clients request a full resync when they detect a gap or after reconnecting. Private data (`myTicket`, `you`) is only sent to the owning player's channel.
- **Incremental live events:** `number:announced` and `prize:awarded` are broadcast as deltas; chat is a separate event stream and store slice so chat traffic does not re-render the ticket or board. Full state snapshots are sent on join and resync.
- **Idempotency:** number calls and claims accept `idempotencyKey` (stored on `game_events` / unique claims) so retries do not announce twice or double-claim.
- **Database safety for claims:** a transaction with `SELECT … FOR UPDATE` on the prize row plus the partial unique index `PrizeClaim_won_unique` guarantees one win per player/prize/round.

### Project structure

```
├── shared/                 @housie/shared — event protocol, domain types, constants, defaults
├── server/
│   ├── prisma/             schema.prisma + SQL migrations (incl. partial unique index)
│   ├── scripts/
│   │   ├── dev-db.ts       local persistent PostgreSQL via embedded binaries (dev only)
│   │   └── loadtest.ts     40-client Socket.IO load test → reports/loadtest-report.json
│   └── src/
│       ├── game/           tickets.ts, numbers.ts, prizes.ts, config.ts (pure logic + Zod)
│       ├── service/        roomService.ts (authoritative engine), errors.ts
│       ├── realtime/       socket.ts (handlers/acks), broadcaster.ts, rateLimit.ts
│       ├── http/           api.ts (history/exports), export.ts (versioned export builder)
│       ├── server.ts       Express + Socket.IO factory (also used by tests)
│       ├── index.ts        production entry point
│       ├── env.ts, logger.ts
│       └── __tests__/      tickets, numbers, prizes unit tests + multiplayer.test.ts
├── web/                    React client (Vite)
│   ├── src/pages/          Home, Play (routes by game state), Lobby, LiveGame, RoundResults, FinalResults, History, HistoryDetail
│   ├── src/components/     TicketCard, NumberBoard, CurrentNumber, PrizeProgress, ChatPanel, PlayerList, PrizeConfigEditor, FinalResultsView, …
│   ├── src/store/          gameStore.ts (socket + state machine), uiStore.ts (toasts, sound)
│   └── src/lib/            api, session, hints, sound, format, results
├── reports/                load test report + UI screenshots (generated, git-ignored)
├── render.yaml             Render Blueprint (web service + managed PostgreSQL)
├── Dockerfile              single-container image
├── .env.example            all environment variables
└── README.md
```

### Database schema (PostgreSQL, Prisma)

| Table | Purpose / key constraints |
|---|---|
| `Game` | room `code` (unique), status (`LOBBY/IN_PROGRESS/COMPLETED`), host player id, JSON config, `stateVersion`, event/chat sequence counters, timestamps |
| `Player` | per-game identity `label` (`PLAYER-001`), nickname, role, `tokenHash` (unique), ready/connected/muted/removed flags; unique `(gameId, label)` |
| `Round` | `roundNumber`, status (`ACTIVE/PAUSED/EXHAUSTED/COMPLETED`), pause/end reasons, call mode + interval, timestamps; unique `(gameId, roundNumber)` |
| `Ticket` | one per `(roundId, playerId)`; `grid` JSON (3×9), `marks` int[] |
| `CalledNumber` | `(roundId, number)` unique, `(roundId, sequence)` unique, timestamp |
| `Prize` | one per `(roundId, type)`; name, enabled, maxWinners, sharedWinners, mandatory, `winningSeq`, `awardedAt` |
| `PrizeClaim` | WON/REJECTED audit rows, `completedAtSeq`, `reason`, optional unique `idempotencyKey`; partial unique index: one WON per `(roundId, prizeId, playerId)` |
| `ChatMessage` | per-game `sequence`, category (`PLAYER_MESSAGE/SYSTEM_MESSAGE/WINNER_ANNOUNCEMENT`), nickname, content, timestamp |
| `GameEvent` | append-only event log (`ROOM_CREATED`, `PLAYER_JOINED`, `NUMBER_CALLED`, `PRIZE_AWARDED`, `CLAIM_REJECTED`, `ROUND_COMPLETED`, …) with per-game sequence and optional unique idempotency key |

Indexes cover game status/date, players by game/nickname, rounds by game, tickets by player, claims by round/prize/player, chat by game/date, events by game/type.

---

## Local development

Requirements: Node.js ≥ 20, npm ≥ 10. PostgreSQL is needed; this repo ships a dev helper that starts a real PostgreSQL server from embedded binaries.

```bash
npm install
npm run build:shared

# 1) Start PostgreSQL (persistent data in .pgdata, port 5433)
cp .env.example server/.env          # DATABASE_URL=postgresql://housie:housie@localhost:5433/housie
npm run db:dev                       # keep running in a terminal

# 2) Create/migrate schema (uses server/.env)
npm run db:migrate

# 3a) Run API + Socket.IO on :3000
npm run dev:server
# 3b) In another terminal: Vite dev server on :5173 (proxies /api, /socket.io, /health, /ready)
npm run dev:web
```

Open `http://localhost:5173`. Create a room in one browser, join with the code from another browser/incognito window.

Production-style single process (API + built frontend on one port):

```bash
npm run build
SERVE_WEB=true PORT=3000 DATABASE_URL=postgresql://… npm run start
# open http://localhost:3000  (health: /health, readiness: /ready)
```

### Environment variables

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | — (required) | PostgreSQL connection string |
| `PORT` | `3000` | HTTP + WebSocket port |
| `NODE_ENV` | `development` | — |
| `LOG_LEVEL` | `info` | Pino level (`silent`, `info`, `debug`, …) |
| `CORS_ORIGIN` | `*` | Comma-separated allowed browser origins. Set to your frontend URL(s) in production |
| `SERVE_WEB` | `false` | `true` serves `web/dist` from the API server (single-service deployment) |
| `WEB_DIST` | `../web/dist` | Optional override for the built client path |
| `AUTO_PAUSE_ON_HOST_DISCONNECT` | `true` | Pause automatic calling when the host drops |
| `VITE_API_URL` (build-time, `web/`) | empty | Backend origin when frontend is hosted separately (Vercel) |

Never commit `.env` files. In production set variables in the hosting dashboard.

---

## Testing

```bash
npm test          # vitest: unit + full multiplayer integration (embedded PostgreSQL)
# against a running server:
cd server && LOAD_URL=http://127.0.0.1:3000 npm run test:load
```

### Automated test results (executed)

- **Unit** (`tickets.test.ts`, `numbers.test.ts`, `prizes.test.ts`) — 30 tests: 2000 generated tickets validated, structural rules, invalid-ticket rejection cases, column mapping, number uniqueness/exhaustion/permutations, Early Five, all three lines, Four Corners, Full House, progress helper.
- **Integration / multiplayer** (`multiplayer.test.ts`, 11 tests): boots the real server against a throwaway PostgreSQL and drives it with real `socket.io-client` connections. Covers: room creation, 29 joins (30 total) + 31st rejected (`ROOM_FULL`), validation and forbidden host actions, config validation, game start and valid unique tickets for all 30 including the host, 20 identical number broadcasts, idempotent retry, marking/unmarking persistence and privacy, invalid/duplicate/shared-winner/closed prize claims, 90-number exhaustion, Full House → Second Full House → auto-completion, chat sanitisation/rate limit/mute/room isolation, round 2 with fresh tickets, player reconnect with ticket + marks restored, auto calling, host-disconnect pause + auto-resume on reconnect, manual pause/resume, host end round, end game, authorised exports (full/round/summary, no tokens), cross-room authorisation, history endpoint, DB row counts, and **server restart recovery from PostgreSQL**.
- **Result:** `41 passed (41)` — see `reports/` and the final report for the run output.

### Load test results (executed)

Two runs were made. **Local:** development VM (Linux x86_64, Node v24.22.1), server on `127.0.0.1:3000`, PostgreSQL on localhost, clients on the same VM. **Hosted:** the live Render deployment `https://housie-arena.onrender.com`, clients from this VM over the internet. Run with `LOAD_URL=<url> npm run test:load`; raw output in `reports/loadtest-report.json` (last run = hosted).

Workload: Room A 30 players (host + 29), Room B 10 players; 60 manual number calls; 30×3 chat messages; 30×7 simultaneous prize claims (210); reconnect burst of all 40 clients; export check.

| Metric | Result |
|---|---|
| Number announcement delivery (host emit → client receive, 1800 samples) | avg **8.5 ms**, p50 8 ms, **p95 12 ms**, p99 13 ms, max 14 ms |
| Chat delivery (90 samples) | avg 3.8 ms, p95 6 ms, p99 9 ms |
| Reconnect burst (40 clients, state restored incl. ticket) | p50 492 ms, p95 565 ms, max 571 ms, **0 failures** |
| Lost number deliveries | **0** |
| Duplicate numbers / differing sequences | **0 / none** (all 30 sequences identical) |
| Room B leaked events | **0** |
| Prize claims | 7 won, 203 rejected (all valid rejections), 0 unexpected; no max-winner or duplicate-winner violations |
| Commands (408) | **0 failed** (error rate 0%) |
| Export after game | OK — 1 round, 60 called numbers, 30 tickets |
| Server RSS memory | 234 MB → 236 MB |

### Hosted run (live Render service, clients on the internet)

| Metric | Local run | Hosted run |
|---|---|---|
| Number delivery p50 / p95 / p99 (1800 samples) | 8 / 12 / 13 ms | 26 / **66** / 78 ms |
| Chat delivery p95 (90 samples) | 6 ms | 55 ms |
| Reconnect burst p95 (40 clients), failures | 565 ms, 0 | 1761 ms, 0 |
| Lost deliveries / duplicate numbers / room leaks | 0 / 0 / 0 | 0 / 0 / 0 |
| Claims (won / rejected / unexpected) | 7 / 203 / 0 | 5 / 205 / 0 |
| Commands failed | 0 of 408 | 0 of 408 |
| Export after game | OK | OK (1 round, 60 numbers, 30 tickets) |
| Server RSS memory | 236 MB | 119 MB |
| Join 30 players to room A | 590 ms | 3575 ms |

All targets (p95 < 500 ms delivery, no lost events, no duplicate numbers, no invalid awards, all reconnects OK) were met in both runs. The hosted run used a free Render instance with a 0.1 CPU share.

---

## Deployment

### Option A (recommended): one service on Render + Render PostgreSQL

Everything (API, Socket.IO, web client, PostgreSQL) runs from this repository.

1. Push this repository to GitHub/GitLab.
2. Render Dashboard → **New → Blueprint** → select the repo. Render reads `render.yaml` and creates:
   - `housie-arena-db` (PostgreSQL) and injects `DATABASE_URL`.
   - `housie-arena` web service with build command:
     `npm ci --include=dev && npx prisma generate … && npm run build && npx prisma migrate deploy …`
     (`--include=dev` is needed because `NODE_ENV=production` makes npm skip build tools such as TypeScript, Vite and the Prisma CLI)
     and start command `npm run start`, health check `/health`, `SERVE_WEB=true`.
3. After the first deploy, open the service URL (`https://<name>.onrender.com`). Set `CORS_ORIGIN` to that exact origin (or your custom domain) and redeploy. HTTPS is terminated by Render; WebSockets work on the same origin.
4. Verify: `GET /health` → `{"status":"ok"…}`, `GET /ready` → `{"status":"ready","database":"up"}`, create a room, join from a second device, play, reconnect, download JSON.

> Free Render web services sleep after idle time and free PostgreSQL databases expire; choose paid plans for a permanent server. No code changes are needed.

### Option B: Docker (any container host with PostgreSQL)

```bash
docker build -t housie-arena .
docker run -e DATABASE_URL=postgresql://user:pass@host:5432/housie -p 3000:3000 housie-arena
```

Migrations run at container start. Put the container behind an HTTPS reverse proxy or a host that provides TLS.

### Option C: Vercel frontend + separate backend

1. Deploy `server` to Render as a Node web service with build `npm ci --include=dev && npx prisma generate --schema server/prisma/schema.prisma && npm run build:shared && npm run build:server && npx prisma migrate deploy --schema server/prisma/schema.prisma`, start `npm run start -w @housie/server`, `SERVE_WEB=false`, `CORS_ORIGIN=https://<your-vercel-app>`.
2. Deploy `web` on Vercel with **Root Directory `web`**, build `npm run build`, output `dist`, environment variable `VITE_API_URL=https://<backend-host>`.
3. `web/vercel.json` adds the SPA rewrite.

### Manual deployment checklist

1. Provision PostgreSQL and copy its URL → `DATABASE_URL`.
2. Set production env vars (`NODE_ENV=production`, `CORS_ORIGIN`, `SERVE_WEB`, `LOG_LEVEL`).
3. Build: `npm ci --include=dev && npx prisma generate --schema server/prisma/schema.prisma && npm run build`.
4. Migrate: `npx prisma migrate deploy --schema server/prisma/schema.prisma`.
5. Start: `npm run start`.
6. Check `/health` and `/ready`; verify DB connectivity in logs.
7. Test room creation, second player join, number calling (manual + auto), claim, chat, reconnect, JSON export.
8. Keep only one backend instance.

**Remaining manual action:** create a hosting account (Render or equivalent), connect the repository and apply the blueprint. That requires credentials not available in this environment.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `DATABASE_URL is not set` | Create `server/.env` (local) or set the env var in hosting |
| `/ready` returns 503 | Database unreachable; check `DATABASE_URL`, DB firewall/SSL settings, and that the DB is awake |
| `npm run db:dev` fails with `lock file "postmaster.pid" already exists` or `lock file "/tmp/.s.PGSQL.5433.lock" already exists` | Previous dev DB process died without cleanup. Remove `.pgdata/postmaster.pid` and `/tmp/.s.PGSQL.5433*`, then start again |
| Prisma error `relation "Game" does not exist` | Run migrations: `npm run db:migrate` |
| Browser console shows CORS error | Add the frontend origin to `CORS_ORIGIN` on the backend (comma-separated, no trailing slash) |
| Socket connects then disconnects with 400/403 | Origin not allowed by `CORS_ORIGIN`, or a proxy blocks WebSockets (use a host that supports WebSocket upgrades) |
| “We couldn't restore your seat” | Session token expired/removed or room ended; return home and join again with the room code |
| Host reconnects but auto calling does not resume | Round was paused by the host manually (`HOST`), not by disconnect — press Resume. If paused by disconnect, it resumes automatically on the host's reconnect |
| Chat input disabled | You were muted by the host |
| A player reloads and sees “Restoring your seat…” | Normal for a moment while the socket reconnects and syncs; if it persists, check server logs and `/ready` |
| 31st player gets “This room is full” | Rooms allow 30 players including the host |
| Claim rejected with “won on announcement N” | Shared winners only apply to players completing the prize on the same announcement as the first winner |
| Expo/export download 403 | The export endpoint requires the player token of that game; open history from the browser that played |

---

## JSON export format

`GET /api/games/:gameId/export?scope=full|summary` and `GET /api/games/:gameId/rounds/:roundNumber/export` (header `Authorization: Bearer <player token>`; the browser's Download buttons call these). Format:

```json
{
  "format": "housie-arena.export",
  "formatVersion": 1,
  "scope": "full",
  "exportedAt": "…",
  "game_id": "…", "room_code": "AB12CD", "status": "completed", "host_id": "…",
  "game_started_at": "…", "game_ended_at": "…", "game_duration_ms": 0,
  "players": [{ "playerId": "…", "label": "PLAYER-001", "nickname": "…", "role": "HOST", "roundsPlayed": 2, "prizesWon": 1 }],
  "rounds": [{
    "roundId": "…", "roundNumber": 1, "status": "COMPLETED", "endReason": "AUTO",
    "startedAt": "…", "endedAt": "…", "durationMs": 0,
    "calledNumbers": [{ "number": 42, "sequence": 1, "calledAt": "…" }],
    "tickets": [{ "ticketId": "…", "playerId": "…", "nickname": "…", "grid": [[…3×9…]], "numbers": [15 numbers], "markedNumbers": [3] }],
    "prizes": [{ "prizeId": "…", "type": "FULL_HOUSE", "name": "Full House", "maxWinners": 1, "sharedWinners": false, "mandatory": true, "winningSeq": 90, "winners": [{ "nickname": "…", "completedAtSeq": 90 }] }],
    "claims": [{ "claimId": "…", "prizeType": "FULL_HOUSE", "nickname": "…", "status": "WON", "reason": null, "completedAtSeq": 90 }],
    "results": { "winners": [], "unawardedPrizes": [], "totalNumbersCalled": 90, "totalParticipants": 30 }
  }],
  "final_results": { "totalRounds": 1, "playerStats": [], "numberHistory": [] }
}
```

`summary` omits ticket grids and claim rows; `round` returns one round. Exports never contain session tokens, token hashes or secrets.

---

## Continuous checks

```bash
npm run build        # shared + server + web (tsc + vite build)
npm test             # 41 tests incl. 30-player multiplayer integration
cd server && LOAD_URL=http://127.0.0.1:3000 npm run test:load
```
