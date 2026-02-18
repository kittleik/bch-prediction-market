# Create Market Modal Refactor with "From API" Option

*Created: February 18, 2026*

## Current State

The Playground page (`pages/Playground.tsx`) has:

- **Two quick-action buttons**: "+ Binary" and "+ Multi", each skipping Step 1 and jumping directly to their respective forms
- **A two-step modal**: Step 1 lets you choose Binary or Multi, Step 2 shows the relevant form
- The `openCreateModal` function accepts `'binary' | 'multi'` and optionally skips Step 1

The backend Coordinator server (`src/coordinator/server.ts`) mounts route modules on a Hono app at port 3002. The main DB module (`src/db/index.ts`) connects to `bchpredict` on MongoDB.

The oracle sports data lives in a **separate** MongoDB instance: `mongodb://10.0.0.114:27027/oracle_sports_db`, with a `matches` collection containing upcoming EPL fixtures.

## Changes

### 1. Backend: Add Sports API routes to the Coordinator

Create a new route file `src/coordinator/routes/sportsApi.ts` that:

- Connects to the oracle_sports_db MongoDB (separate client from the main `bchpredict` DB)
- Exposes `GET /sports-api/matches` -- returns upcoming matches (status: `scheduled`, commenceTime in the future, sorted ascending)
- Optionally accepts `?sportKey=soccer_epl` query param for filtering
- Returns match data shaped for the frontend: `{ eventId, sportKey, sportTitle, homeTeam, awayTeam, commenceTime, status }`

Connection management: create a lightweight helper in `src/coordinator/routes/sportsApi.ts` that lazily connects to `oracle_sports_db` on first request. This keeps it isolated from the main `bchpredict` DB connection in `src/db/index.ts`.

Mount as `app.route('/sports-api', sportsApiRoutes)` in `src/coordinator/server.ts`.

### 2. Frontend: Add API client function

In `src/services/coordinatorApi.ts`, add:

```typescript
export interface SportsMatch {
  eventId: string;
  sportKey: string;
  sportTitle: string;
  homeTeam: string;
  awayTeam: string;
  commenceTime: string;
  status: string;
}

export async function getSportsMatches(sportKey?: string): Promise<SportsMatch[]> {
  const url = sportKey
    ? `${COORDINATOR_URL}/sports-api/matches?sportKey=${sportKey}`
    : `${COORDINATOR_URL}/sports-api/matches`;
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Failed to fetch matches');
  return data.matches;
}
```

### 3. Frontend: Refactor Quick Actions

In `pages/Playground.tsx`, replace the two separate buttons with a single button:

- Change `grid-cols-4` to `grid-cols-3` (3 buttons instead of 4)
- Replace "+ Binary" and "+ Multi" with a single **"+ Create Market"** button that opens the modal at Step 1 (no skip)
- Keep the "Refresh" and "Get tBCH" buttons as-is

### 4. Frontend: Extend the Create Market Modal

**Step 1**: Add a third card option "From API" alongside Binary and Multi.

- Update the `marketType` state from `'binary' | 'multi'` to `'binary' | 'multi' | 'fromApi'`
- Change the Step 1 layout from `grid-cols-2` to `grid-cols-3`
- Add a new card with a globe/database icon (e.g., `Globe` from lucide-react) for "From API", with description "Create from sports data"

**Step 2C: "From API" flow** -- When `createStep === 2 && marketType === 'fromApi'`, render a new view:

1. On mount, fetch matches from `GET /sports-api/matches`
2. Display a list of upcoming matches as selectable cards, each showing:
   - Home team vs Away team
   - Date/time (formatted)
   - League badge (e.g., "EPL")
3. User selects a match
4. On selection, auto-populate a multi-outcome (linked) market creation form:
   - **Group name**: "{homeTeam} vs {awayTeam}"
   - **Outcomes**: Home Win, Draw, Away Win (3-way market)
   - **Category**: "Sports"
   - **Subcategory**: "Football"
   - **Competition**: the `sportKey` (e.g., `soccer_epl`)
   - **Resolution date**: match `commenceTime` + buffer (e.g., +3 hours)
   - **Resolution criteria**: auto-generated text based on the match
5. Show a confirmation/review step, then call `createLinkedMarket()` with the populated data

This flow reuses the existing `createLinkedMarket` API -- no new market creation logic needed.

### 5. Update `openCreateModal` and `resetModal`

- Extend `openCreateModal` signature to accept `'binary' | 'multi' | 'fromApi'`
- Add cleanup for any "From API" state (selected match, fetched matches list) in `resetModal`

## Data Flow

```
User clicks "+ Create Market"
  -> Step 1: Choose type (Binary / Multi / From API)
  -> User selects "From API"
  -> Step 2: Frontend calls GET /sports-api/matches
     -> Coordinator queries oracle_sports_db
     -> Returns upcoming match list
  -> User selects a match
  -> Step 3: Review auto-populated form
  -> User confirms
  -> Frontend calls POST /linked-markets
     -> Coordinator creates 3-way linked market
  -> Market list refreshes
```

## Files Modified

- **New**: `src/coordinator/routes/sportsApi.ts` -- Sports API route with oracle DB connection
- **New**: `docs/claude/create-market-modal-refactor-plan.md` -- This plan document
- **Edit**: `src/coordinator/server.ts` -- Mount the new route
- **Edit**: `src/services/coordinatorApi.ts` -- Add `getSportsMatches()` client function
- **Edit**: `pages/Playground.tsx` -- Refactor quick actions, extend modal with "From API" option
