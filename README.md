# OthelloAI Dojo

> Full-stack Othello (Reversi) platform built with **Next.js 15**, **MongoDB**, **ONNX Runtime Web**, and **Google Gemini** — featuring crash-resilient session recovery, 2-player online rooms, client-side ResNet-8 neural inference, and alpha-beta Minimax opponents.

---

## Core Architecture

```mermaid
flowchart LR
  UI["Next.js App Router UI<br/>(MatchBanner, Board, Modals)"]
  Cache["Browser Cache<br/>localStorage + sessionStorage"]
  ONNX["ONNX Runtime Web (WASM)<br/>othello_model_final.onnx"]
  Actions["Next.js Server Actions<br/>gameActions / roomActions"]
  Mongo["MongoDB<br/>games collection + partial/compound indexes"]
  Gemini["@google/genai<br/>Decision Explainer & Post-Game Coach"]

  UI <--> Cache
  UI --> ONNX
  UI --> Actions
  Actions --> Mongo
  UI --> Gemini
```

---

## 1. Crash-Resilient Session Recovery & Durability

Designed so refreshing or accidentally closing a browser tab mid-game never loses moves or leaves orphaned cache state:

- **Dual Browser Mirror ([`src/lib/session-cache.ts`](src/lib/session-cache.ts)):**
  - Every move mirrors the active match (`gameId`, mode, player colors, difficulty, `moveHistory`, `status`) into both `localStorage` and `sessionStorage` (`othello_dojo_active_session_v1`), falling back automatically if one storage mechanism is blocked or cleared.
  - Maintains a persistent per-browser `clientId` (`othello_dojo_client_id_v1`) and recent match list (`othello_dojo_my_games_v1`).
- **Auto-Recovery & DB Reconciliation on Mount ([`src/hooks/use-session-recovery.ts`](src/hooks/use-session-recovery.ts)):**
  - Supports deep links (`/?gameId=<id>`) or reads the cached in-progress session on page load and queries MongoDB.
  - Runs `reconcileCachedWithDb(cached, dbGame)`:
    - If MongoDB already marked the match `completed` or `abandoned`, stale browser cache is cleared automatically.
    - If the tab closed while trailing move writes were still in flight (`cached.moveHistory` extends `dbGame.moveHistory`), the missing trailing moves are synced back to MongoDB and full state is reconstructed via [`reconstructGameFromMoveHistory`](src/lib/game-history.ts).
- **Ordered Persistence Queue ([`src/hooks/use-othello-persistence.ts`](src/hooks/use-othello-persistence.ts)):**
  - Serializes `createGame`, `addMovesToGame`, `undoMovesInGame`, `abandonGame`, and `concludeGame` through an in-order async promise queue (`enqueueDbOp`) guarded by `gameSessionRef` tokens so rapid moves, undos, and game resets never race out of order.
- **Full History & Turn-Skip Fidelity ([`src/lib/game-history.ts`](src/lib/game-history.ts)):**
  - Forced passes (`move: null`) and compound AI/user undos are stored explicitly in `moveHistory` and synced atomically to MongoDB (`$push: { $each }` / `$slice`).

---

## 2. Online 2-Player Rooms & Synchronization

Play peer-to-peer online matches via shareable Match IDs or deep links without WebRTC NAT/firewall fragility:

- **Room Creation & Atomic Seat Claiming ([`src/app/actions/roomActions.ts`](src/app/actions/roomActions.ts)):**
  - `createOnlineRoom(hostColor, clientId)` initializes an `onlinePvP` document in MongoDB assigning the host's seat (`blackClientId` or `whiteClientId`).
  - `joinOnlineRoom(roomId, clientId)` uses conditional atomic `$set` filters (`{ _id, 'roomPlayers.whiteJoined': { $ne: true } }`) to prevent race conditions when claiming the open seat.
  - Reconnecting with the same `clientId` restores the player's original color seat; a 3rd+ visitor joins cleanly as a read-only spectator (`assignedColor: null`).
- **Optimistic Concurrency & Live Polling ([`src/hooks/use-online-room.ts`](src/hooks/use-online-room.ts)):**
  - `submitOnlineMove(roomId, clientId, expectedMoveCount, moves)` validates seat ownership (`black`/`white` turn matching) and checks `expectedMoveCount === current.moveHistory.length` (with `{ moveHistory: { $size: expectedMoveCount } }`) to reject stale or duplicate submissions.
  - Clients poll `pollOnlineRoom(roomId)` every `1200ms` (with overlap protection) and sync board state & seat status (`RoomPlayers`) in real time.
- **Top Match Banner ([`src/components/match-banner.tsx`](src/components/match-banner.tsx)):**
  - Displays the active MongoDB Match ID, one-click ID copy and shareable URL (`/?gameId=...`), quick Match/Room ID join box, and live Black/White seat connection badges.

---

## 3. MongoDB Indexing & Least-Privilege Access

- **Automated Index Initialization ([`src/lib/game-indexes.ts`](src/lib/game-indexes.ts)):**
  - `ensureGameIndexes` creates indexes once per server lifecycle on the `games` collection:
    - `idx_active_games_updated_at`: partial index `{ updatedAt: -1 }` where `status: 'in_progress'`
    - `idx_games_status_updated_at`: `{ status: 1, updatedAt: -1 }`
    - `idx_games_owner_status_updated_at`: `{ ownerClientId: 1, status: 1, updatedAt: -1 }`
    - `idx_games_updated_at_desc`: `{ updatedAt: -1 }`
- **Least-Privilege Scoping & Token Stripping ([`src/app/actions/gameActions.ts`](src/app/actions/gameActions.ts), [`src/lib/game-serializer.ts`](src/lib/game-serializer.ts)):**
  - `listBrowserGames(clientId, cachedGameIds, filter)` requires a non-empty `clientId` and returns only matches owned by `ownerClientId === clientId` or joined via `roomPlayers.blackClientId` / `whiteClientId` (plus legacy unowned `ownerClientId: null` docs matching browser cache — supplying another player's `gameId` does not grant list access).
  - `undoMovesInGame` and `abandonGame` verify `isAuthorizedForGame` against `clientId`.
  - `serializeGameDocument` strips private client tokens (`ownerClientId`, `roomPlayers.blackClientId`, `roomPlayers.whiteClientId`) from all responses, exposing only `blackJoined` / `whiteJoined` booleans.

---

## 4. Model Deployment & Hybrid AI Architecture

| Level / Engine | Implementation | Runtime |
|---|---|---|
| **Levels 1–5 (Search AI)** | Alpha-beta Minimax (`evaluateBoard` weighing corners `50`, X-squares `-30`, mobility `5`, edges `5`, piece count) | Client CPU ([`src/lib/minimax.ts`](src/lib/minimax.ts)) |
| **Level 6 (ResNet-8 CNN V3)** | Pre-trained 8-block PyTorch ResNet (`[1, 2, 8, 8]` own/opponent tensor -> `policy_logits` & `value`), exported to ONNX | Browser WASM via `onnxruntime-web` ([`public/models/othello_model_final.onnx`](public/models/othello_model_final.onnx), [`src/lib/cnn-model.ts`](src/lib/cnn-model.ts)) |
| **Generative Coaching** | Structured JSON decision explanations & post-game analysis using Google Gemini (`@google/genai`) with Flash model fallback | Next.js Server Actions ([`src/ai/gemini.ts`](src/ai/gemini.ts), [`src/ai/flows/`](src/ai/flows/)) |

- **ONNX Runtime Deployment:** [`src/lib/cnn-model.ts`](src/lib/cnn-model.ts) preloads `/models/othello_model_final.onnx` in the background using the `wasm` execution provider (with CDN WASM path `onnxruntime-web@1.22.0`), encodes `[1, 2, 8, 8]` `float32` tensors under key `board_input`, masks illegal squares out of `policy_logits`, and reports win-probability estimates from the `value` head.

---

## Local Development & Environment Setup

### Prerequisites
- Node.js 18+ and npm
- MongoDB Atlas cluster or local MongoDB instance
- Optional: Gemini API key for Move Decision Visualization and Post-Game Analysis

### Environment Variables (`.env.local`)

```env
# MongoDB (Required)
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/othello_dojo?retryWrites=true&w=majority
MONGODB_DB_NAME=othello_dojo

# Optional Connection Pool Tuning
MONGODB_MAX_POOL_SIZE=10
MONGODB_MIN_POOL_SIZE=1
MONGODB_MAX_IDLE_TIME_MS=30000
MONGODB_CONNECT_TIMEOUT_MS=10000
MONGODB_SOCKET_TIMEOUT_MS=45000

# Gemini Coaching Flows (resolves GEMINI_API_KEY, GOOGLE_AI_API_KEY, GOOGLE_GENAI_API_KEY, or GOOGLE_API_KEY)
GEMINI_API_KEY=your_gemini_api_key
# Optional override (defaults to trying gemini-flash-latest -> gemini-3-flash-preview -> gemini-2.5-flash)
GEMINI_MODEL=gemini-flash-latest
```

### Scripts

```bash
npm install
npm run dev         # Start local Next.js Turbopack dev server on http://localhost:9002
npm test            # Run all unit, DB-action, durability, recovery, and auth tests (node tests/run-tests.mjs)
npm run typecheck   # Run strict TypeScript check (tsc --noEmit)
npm run build       # Create production Next.js build
```
