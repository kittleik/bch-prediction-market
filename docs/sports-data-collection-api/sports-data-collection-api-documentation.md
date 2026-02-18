# Oracle Sports Database MVP -- Project Report

*Generated: February 17, 2026*

---

## 1. What This Project Does

This is a **Node.js data pipeline** that powers a BCH (Bitcoin Cash) prediction market oracle. It continuously fetches English Premier League (EPL) soccer match data from [The Odds API](https://the-odds-api.com/), stores it in MongoDB, and makes match results available for oracle-based settlement of prediction market bets.

In simple terms: **sports data in → structured database out → oracle can settle bets**.

The prediction market works like this:
1. Users bet on match outcomes (home win, away win, or draw)
2. This service tracks match schedules and final results
3. An oracle reads the results from the database and settles bets on the BCH network

---

## 2. Architecture Overview

```
┌──────────────────────────────┐
│       The Odds API           │
│  (External data source)      │
│  - /v4/sports                │
│  - /v4/sports/{key}/events   │
│  - /v4/sports/{key}/scores   │
└──────────────┬───────────────┘
               │  HTTP (axios)
               ▼
┌──────────────────────────────┐
│      Sync Service            │
│  (src/services/)             │
│  - oddsApi.js  → API client  │
│  - syncService.js → orchestr.│
└──────────────┬───────────────┘
               │  MongoDB driver
               ▼
┌──────────────────────────────┐
│      MongoDB                 │
│  Database: oracle_sports_db  │
│  ┌────────┐ ┌────────┐      │
│  │leagues │ │matches │      │
│  └────────┘ └────────┘      │
│  ┌──────────┐                │
│  │sync_logs │                │
│  └──────────┘                │
└──────────────┬───────────────┘
               │
        ┌──────┴──────┐
        ▼             ▼
  BCH Oracle    Prediction Market
  (settles)      (displays matches)
```

---

## 3. File-by-File Breakdown

### Project Root

| File | Purpose |
|------|---------|
| `package.json` | Project config. Dependencies: `mongodb`, `axios`, `node-cron`, `dotenv` |
| `.env` | Environment variables (API key, MongoDB URI, sport key) |
| `.gitignore` | Excludes `node_modules/`, `.env`, `*.log`, `data/` |
| `README.md` | User-facing documentation |
| `PLAN_MVP_SPORTS_DATABASE.md` | Original design/planning document |

### `src/` -- Application Source Code

#### `src/index.js` -- Entry Point

The main entry point that handles two execution modes:

- **`--sync-now`**: Connects to MongoDB, runs a one-time full sync (league + events + scores), then exits.
- **`--cron`**: Connects to MongoDB, runs an initial full sync, then starts cron jobs that run continuously.

Without arguments, it prints usage instructions.

**Key detail:** The process registers a `SIGINT` handler in cron mode to gracefully close the MongoDB connection on Ctrl+C.

#### `src/config/database.js` -- MongoDB Connection

Manages a singleton MongoDB connection using the native `mongodb` driver. Exposes four functions:

| Function | What it does |
|----------|-------------|
| `connect()` | Creates `MongoClient`, connects, returns `db` instance. Reuses existing connection if already connected. |
| `getDb()` | Returns the active `db` instance. Throws if not connected. |
| `getCollection(name)` | Shorthand for `getDb().collection(name)`. |
| `close()` | Closes the connection and resets the singleton. |

The MongoDB URI defaults to `mongodb://localhost:27017/oracle_sports_db` but is configured via the `MONGODB_URI` environment variable (currently set to `mongodb://10.0.0.114:27027/oracle_sports_db`).

#### `src/services/oddsApi.js` -- API Client

Wraps The Odds API using an `axios` instance with the base URL and API key pre-configured. Three data-fetching functions:

| Function | API Endpoint | Cost | Returns |
|----------|-------------|------|---------|
| `getSports()` | `GET /v4/sports` | **Free** | All available sports/leagues |
| `getEvents(sportKey)` | `GET /v4/sports/{sportKey}/events` | **Free** | Upcoming matches for a league |
| `getScores(sportKey, daysFrom)` | `GET /v4/sports/{sportKey}/scores?daysFrom=N` | **1 request** | Match scores (up to 3 days back) |
| `getSport(sportKey)` | Uses `getSports()` internally | **Free** | Single sport metadata |

Each function returns `{ data, remainingRequests, usedRequests }` -- the quota info comes from the `x-requests-remaining` and `x-requests-used` response headers.

**Note on costs:** During live testing, the events endpoint cost **0 requests** (free), while the scores endpoint cost **2 requests** per call. The free tier allows **500 requests/month**.

#### `src/models/league.js` -- League Model

Manages the `leagues` MongoDB collection. Stores metadata about tracked sports/leagues.

**Schema:**
```javascript
{
  key: "soccer_epl",           // Unique identifier from API
  group: "Soccer",             // Sport category
  title: "EPL",                // Short name
  description: "English Premier League",
  active: true,                // Whether the oracle is tracking this
  createdAt: Date,
  updatedAt: Date
}
```

**Indexes:** `key` (unique), `active`

**Key functions:** `upsertLeague()` (insert-or-update by key), `findByKey()`, `findActive()`

#### `src/models/match.js` -- Match Model (Core)

This is the **most important model** -- it stores all match data that the oracle uses for settlement.

**Schema:**
```javascript
{
  eventId: "4fa7538be1341f8e01bbc1103fecf02f",  // API's unique ID
  sportKey: "soccer_epl",
  sportTitle: "EPL",
  homeTeam: "Liverpool",
  awayTeam: "Brighton and Hove Albion",
  commenceTime: ISODate("2026-02-21T15:00:00Z"),
  status: "scheduled",        // scheduled | in_progress | completed | cancelled
  completed: false,
  homeScore: null,             // Populated when match completes
  awayScore: null,
  result: null,                // home_win | away_win | draw (null until completed)
  lastApiUpdate: null,
  createdAt: Date,
  updatedAt: Date
}
```

**Indexes (7 total):**
- `eventId` (unique) -- fast lookup by API event ID
- `sportKey` -- filter by league
- `status` -- query by match state
- `commenceTime` -- sort by date
- `completed` -- quick filter for settled matches
- `{ sportKey, commenceTime }` -- league schedule queries
- `{ sportKey, status }` -- league status queries

**Key functions:**

| Function | Purpose |
|----------|---------|
| `upsertFromEvent(eventData)` | Creates/updates match from events API response. New matches get status `scheduled`. |
| `updateFromScores(scoreData)` | Updates match with score data. Parses the scores array, determines result via `determineResult()`. Only writes scores/status when `completed === true`. |
| `determineResult(home, away)` | Pure logic: returns `home_win`, `away_win`, or `draw` based on score comparison. |
| `findUpcoming(sportKey, limit)` | Matches with status `scheduled` and future `commenceTime`, sorted ascending. |
| `findCompleted(sportKey, daysBack, limit)` | Completed matches within N days, sorted descending. |
| `findNeedingScoreUpdate(sportKey)` | Matches past their start time but not yet completed -- candidates for score polling. |
| `getResultForOracle(eventId)` | Returns a minimal projection (eventId, teams, scores, result, completed) for oracle settlement. |

**Score parsing logic (important):** The API returns scores as an array of `{ name, score }` objects where `name` is the team name. The `updateFromScores()` function matches each score entry to `home_team` or `away_team` to correctly assign `homeScore` and `awayScore`.

#### `src/models/syncLog.js` -- Sync Log Model

Tracks every sync operation for monitoring and debugging.

**Schema:**
```javascript
{
  syncType: "events",          // events | scores
  sportKey: "soccer_epl",
  status: "success",           // success | error
  matchesProcessed: 21,
  errorMessage: null,          // Error message if status is "error"
  apiRequestsUsed: 1,
  syncedAt: Date
}
```

**Indexes:** `syncedAt` (descending), `sportKey`, `{ sportKey, syncType, syncedAt }`

#### `src/services/syncService.js` -- Sync Orchestrator

Coordinates the entire data sync pipeline. Four functions that chain together:

1. **`syncLeague(sportKey)`** -- Fetches sport metadata via `getSport()`, upserts into `leagues` collection.
2. **`syncEvents(sportKey)`** -- Fetches upcoming matches via `getEvents()`, upserts each into `matches`. Logs result to `sync_logs`.
3. **`syncScores(sportKey, daysFrom)`** -- Fetches scores via `getScores()`, ensures each match exists (upsert), then updates with score data. Logs result to `sync_logs`.
4. **`fullSync(sportKey)`** -- Runs all three in sequence: league → events → scores. Prints a summary.

**Error handling:** Each function catches errors independently and logs them to `sync_logs` with status `error`. A failure in one step doesn't prevent subsequent steps from running.

#### `src/jobs/syncJobs.js` -- Cron Scheduler

Uses `node-cron` to schedule recurring syncs:

| Job | Cron Expression | Frequency | What it does |
|-----|----------------|-----------|-------------|
| Events | `0 */6 * * *` | Every 6 hours (00:00, 06:00, 12:00, 18:00) | `syncEvents()` |
| Scores | `*/30 * * * *` | Every 30 minutes | `syncScores()` |

The events sync runs less frequently because new matches are announced well in advance. The scores sync runs more often to catch completed match results quickly.

### `scripts/` -- Setup & Testing

#### `scripts/setupDatabase.js`

One-time database initialization script (`npm run setup`):
1. Connects to MongoDB
2. Checks for existing collections
3. Creates `leagues`, `matches`, `sync_logs` if missing
4. Creates all indexes for each collection

#### `scripts/testQueries.js`

Verification script (`npm run test:queries`) that runs 6 test queries:
1. League info lookup
2. Upcoming matches (next 5)
3. Completed matches (last 7 days)
4. Match count grouped by status (aggregation pipeline)
5. Recent sync logs (last 5)
6. Oracle settlement query for the most recent completed match

---

## 4. How Everything Connects

### Startup Sequence (Cron Mode)

```
npm run start
  → node src/index.js --cron
    → connect() to MongoDB
    → fullSync("soccer_epl")
      → syncLeague()    -- fetches sport metadata, writes to `leagues`
      → syncEvents()    -- fetches upcoming matches, writes to `matches`
      → syncScores()    -- fetches scores, updates `matches` with results
    → startScheduledJobs()
      → cron: syncEvents() every 6 hours
      → cron: syncScores() every 30 minutes
    → keeps running until SIGINT (Ctrl+C)
```

### Data Flow for a Single Match

```
1. UPCOMING:  The Odds API /events returns match
              → upsertFromEvent() creates document with status: "scheduled"

2. KICKOFF:   Match starts (commenceTime passes)
              → findNeedingScoreUpdate() would find it

3. IN PROGRESS: The Odds API /scores returns match with completed: false
                → updateFromScores() sets completed: false (no score update)

4. COMPLETED: The Odds API /scores returns match with completed: true
              → updateFromScores() parses scores array
              → determineResult() calculates: home_win / away_win / draw
              → Updates document: status: "completed", homeScore, awayScore, result

5. SETTLEMENT: Oracle calls getResultForOracle(eventId)
               → Returns: { eventId, homeTeam, awayTeam, homeScore, awayScore, result, completed }
               → BCH smart contract uses this to settle bets
```

### Dependency Graph

```
index.js
├── config/database.js          (MongoDB connection)
├── services/syncService.js     (orchestration)
│   ├── services/oddsApi.js     (HTTP client → The Odds API)
│   ├── models/league.js        (→ leagues collection)
│   ├── models/match.js         (→ matches collection)
│   └── models/syncLog.js       (→ sync_logs collection)
└── jobs/syncJobs.js            (cron scheduling)
    └── services/syncService.js

scripts/setupDatabase.js
├── config/database.js
├── models/league.js
├── models/match.js
└── models/syncLog.js

scripts/testQueries.js
├── config/database.js
├── models/match.js
├── models/league.js
└── models/syncLog.js
```

---

## 5. The Odds API -- Live Data Analysis

### 5.1 Sports Endpoint (`/v4/sports`)

**Cost:** Free (0 requests)

Returns **80 active sports/leagues** across categories:

| Category | Count | Examples |
|----------|-------|---------|
| Soccer | 46 | EPL, La Liga, Bundesliga, Serie A, Champions League, World Cup 2026 |
| Basketball | 7 | NBA, NCAAB, Euroleague, NBL |
| American Football | 2 | NCAAF, NFL Super Bowl Winner |
| Baseball | 2 | NCAA Baseball, MLB World Series |
| Ice Hockey | 4 | NHL, SHL, Champions Hockey League |
| MMA | 1 | UFC/MMA |
| Tennis | 7 | Australian Open, French Open, US Open, Wimbledon |
| Other | 11+ | Boxing, Cricket, Golf, Rugby, etc. |

Each sport object contains:
```json
{
  "key": "soccer_epl",
  "group": "Soccer",
  "title": "EPL",
  "description": "English Premier League",
  "active": true,
  "has_outrights": false
}
```

The `has_outrights` field indicates whether the sport supports outright/futures markets (e.g., "who will win the league"). EPL has `false` -- only match-level events.

### 5.2 Events Endpoint (`/v4/sports/soccer_epl/events`)

**Cost:** Free (0 requests)

Returns **21 upcoming EPL matches** (as of February 17, 2026):

| Date | Time (UTC) | Home | Away |
|------|-----------|------|------|
| Feb 18 | 20:00 | Wolverhampton Wanderers | Arsenal |
| Feb 21 | 15:00 | Aston Villa | Leeds United |
| Feb 21 | 15:00 | Brentford | Brighton and Hove Albion |
| Feb 21 | 15:00 | Chelsea | Burnley |
| Feb 21 | 17:30 | West Ham United | Bournemouth |
| Feb 21 | 20:00 | Manchester City | Newcastle United |
| Feb 22 | 14:00 | Crystal Palace | Wolverhampton Wanderers |
| Feb 22 | 14:00 | Sunderland | Fulham |
| Feb 22 | 14:00 | Nottingham Forest | Liverpool |
| Feb 22 | 16:30 | Tottenham Hotspur | Arsenal |
| Feb 23 | 20:00 | Everton | Manchester United |
| Feb 27 | 20:00 | Wolverhampton Wanderers | Aston Villa |
| Feb 28 | 12:30 | Bournemouth | Sunderland |
| Feb 28 | 15:00 | Burnley | Brentford |
| Feb 28 | 15:00 | Newcastle United | Everton |
| Feb 28 | 15:00 | Liverpool | West Ham United |
| Feb 28 | 17:30 | Leeds United | Manchester City |
| Mar 1 | 14:00 | Brighton and Hove Albion | Nottingham Forest |
| Mar 1 | 14:00 | Manchester United | Crystal Palace |
| Mar 1 | 14:00 | Fulham | Tottenham Hotspur |
| Mar 1 | 16:30 | Arsenal | Chelsea |

Each event object:
```json
{
  "id": "5b648e6c89d56257cb38abb4a76cee72",
  "sport_key": "soccer_epl",
  "sport_title": "EPL",
  "commence_time": "2026-02-18T20:00:00Z",
  "home_team": "Wolverhampton Wanderers",
  "away_team": "Arsenal"
}
```

**Key observations:**
- Event IDs are 32-character hex strings (likely MD5 hashes)
- The API returns matches spanning ~2 weeks into the future
- Times are in UTC; the 3 PM Saturday kickoffs are the traditional EPL slot
- **20 EPL teams** are visible in the current fixture list: Arsenal, Aston Villa, Bournemouth, Brentford, Brighton, Burnley, Chelsea, Crystal Palace, Everton, Fulham, Leeds United, Liverpool, Manchester City, Manchester United, Newcastle, Nottingham Forest, Sunderland, Tottenham, West Ham, Wolverhampton

### 5.3 Scores Endpoint (`/v4/sports/soccer_epl/scores?daysFrom=3`)

**Cost:** 2 requests per call

Returns the same 21 matches but with additional score fields:
```json
{
  "id": "5b648e6c89d56257cb38abb4a76cee72",
  "sport_key": "soccer_epl",
  "sport_title": "EPL",
  "commence_time": "2026-02-18T20:00:00Z",
  "completed": false,
  "home_team": "Wolverhampton Wanderers",
  "away_team": "Arsenal",
  "scores": null,
  "last_update": null
}
```

**Current state:** All 21 matches show `completed: false` and `scores: null` because no EPL matches have finished in the last 3 days. The next match is tomorrow (Feb 18).

**When a match completes**, the response would look like:
```json
{
  "id": "f76065e501bbcb2a542d14cb90f3501e",
  "sport_key": "soccer_epl",
  "sport_title": "EPL",
  "commence_time": "2025-12-08T20:00:00Z",
  "completed": true,
  "home_team": "Wolverhampton Wanderers",
  "away_team": "Manchester United",
  "scores": [
    { "name": "Manchester United", "score": "4" },
    { "name": "Wolverhampton Wanderers", "score": "1" }
  ],
  "last_update": "2025-12-09T02:51:50Z"
}
```

**Important nuances:**
- Scores are returned as **strings** (not numbers) -- the code parses them with `parseInt()`
- The `scores` array order does **not** correspond to home/away -- each entry has the team `name` which must be matched against `home_team`/`away_team`
- `last_update` is the timestamp of the most recent score update from the API

### 5.4 API Quota

| Metric | Value |
|--------|-------|
| Free tier | 500 requests/month |
| After our testing | 498 remaining |
| Events endpoint | Free (0 cost) |
| Scores endpoint | ~2 requests per call |

**Monthly estimate for this MVP:**
- Events sync (every 6h): ~4/day × 30 = 120 requests
- Scores sync (every 30min): ~48/day × 30 × 2 = **2,880 requests** (exceeds free tier!)

**Note:** The README estimates ~1,560/month, but live testing shows scores cost 2 requests per call, not 1. The free tier (500 requests) is insufficient for the 30-minute scores schedule. Either the sync frequency should be reduced or a paid plan is needed.

---

## 6. MongoDB Schema Design

### Collections Summary

| Collection | Documents | Purpose | Key Query Patterns |
|------------|-----------|---------|-------------------|
| `leagues` | 1 (EPL only in MVP) | League metadata | Lookup by key, filter active |
| `matches` | ~21+ (grows over season) | Match schedules & results | By status, by date range, by eventId |
| `sync_logs` | Grows with each sync | Audit trail | Recent logs, last successful sync |

### Index Strategy

**`matches` collection (7 indexes)** -- heavily indexed because it's the primary query target:

```
eventId_1         (unique)  → Oracle settlement lookups
sportKey_1                  → Filter by league
status_1                    → "Give me all scheduled matches"
commenceTime_1              → Sort by date
completed_1                 → "Give me all completed matches"
sportKey_1_commenceTime_1   → "Next EPL matches sorted by date"
sportKey_1_status_1         → "All scheduled EPL matches"
```

### Document Lifecycle

```
               upsertFromEvent()          updateFromScores()
                    │                           │
                    ▼                           ▼
┌──────────────────────────────────────────────────────────┐
│  status: "scheduled"  →  (commenceTime passes)  →       │
│  completed: false        status stays "scheduled"        │
│  scores: null            until API confirms              │
│  result: null                                            │
│                       →  status: "completed"             │
│                          completed: true                 │
│                          homeScore: 2                    │
│                          awayScore: 1                    │
│                          result: "home_win"              │
└──────────────────────────────────────────────────────────┘
```

---

## 7. NPM Scripts

| Command | What it does |
|---------|-------------|
| `npm run setup` | Creates MongoDB collections and indexes |
| `npm run sync` | One-time full sync (league + events + scores) |
| `npm run start` | Continuous service with cron scheduling |
| `npm run test:queries` | Runs 6 verification queries against the database |

---

## 8. Environment Configuration

```env
MONGODB_URI=mongodb://10.0.0.114:27027/oracle_sports_db   # Remote MongoDB instance
ODDS_API_KEY=4a2679f21cb7edc697fab061cd01c212              # The Odds API key
ODDS_API_BASE_URL=https://api.the-odds-api.com/v4          # API base URL
SYNC_SPORT_KEY=soccer_epl                                  # League to sync
```

---

## 9. Current Limitations & Observations

| Area | Limitation | Impact |
|------|-----------|--------|
| **Single league** | Only EPL is synced | Adding more leagues is straightforward -- change `SYNC_SPORT_KEY` or loop over multiple |
| **No live scores** | Scores only update every 30 min | Not suitable for in-play betting; fine for match-winner markets |
| **No odds data** | Only events and results, no betting lines | The API supports odds endpoints but they aren't used |
| **API quota** | Free tier is 500/month; scores cost 2 requests/call | 30-min score polling exceeds free tier; needs paid plan or reduced frequency |
| **No REST API** | Data only accessible via MongoDB queries | Phase 3 in the plan calls for HTTP endpoints but they aren't implemented yet |
| **No retry logic** | API failures are logged but not retried | A transient network error means that sync cycle is missed |
| **Match status gaps** | No `in_progress` detection | The code only transitions from `scheduled` → `completed`; in-progress state isn't tracked |
| **Graceful degradation** | `fullSync()` steps are independent | A league sync failure won't prevent events/scores sync |

---

## 10. Data Files

The `data/` folder contains raw API responses captured on February 17, 2026:

| File | Size | Contents |
|------|------|----------|
| `sports.json` | 17 KB | All 80 available sports from `/v4/sports` |
| `epl_events.json` | 5.2 KB | 21 upcoming EPL matches from `/v4/sports/soccer_epl/events` |
| `epl_scores.json` | 6.8 KB | 21 EPL scores from `/v4/sports/soccer_epl/scores?daysFrom=3` |

These files are gitignored and serve as reference snapshots of the API's data structure.
