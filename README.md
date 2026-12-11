# Othello Dojo

A full-stack Next.js Othello (Reversi) arena combining client-side **ONNX neural inference**, **Minimax alpha-beta search**, **Gemini tactical analysis**, **online 2-player rooms**, and **crash-proof browser-to-MongoDB session recovery** with least-privilege access scoping.

---

## Architecture Overview

```mermaid
flowchart LR
  UI["Next.js App Router UI<br/>(MatchBanner, Board, Modals)"]
  Cache["Browser Cache<br/>(localStorage + sessionStorage)"]
  ONNX["ONNX Runtime Web (WASM)<br/>ResNet-8 CNN V3"]
  Minimax["Alpha-Beta Engine<br/>(Levels 1–5)"]
  Actions["Next.js Server Actions<br/>(gameActions / roomActions)"]
  Mongo[("MongoDB Atlas<br/>games collection + Indexes")]
  Gemini["@google/genai<br/>(Structured JSON Coaching)"]

  UI <--> Cache
  UI --> ONNX
  UI --> Minimax
  UI <--> Actions
  Actions <--> Mongo
  Actions <--> Gemini
```

---

## Key Engineering Highlights

### 1. Crash-Proof Session Recovery & FIFO Sync
Accidental tab closes, refreshes, or mid-flight network interruptions never drop an active match.

- **Dual-Storage Browser Cache (`src/lib/session-cache.ts`):** Every active match writes its `gameId`, mode, difficulties, and `moveHistory` (plus a persistent `othello_dojo_client_id_v1` identity and recent `othello_dojo_my_games_v1` IDs) redundantly to both `localStorage` and `sessionStorage`, surviving tab closures or blocked storage backends.
- **Startup Cache-First Reconciliation (`src/hooks/use-session-recovery.ts`):** On page load, `useSessionRecovery` supports two paths:
  1. `/?gameId=<id>` URL deep-links (automatically joining an `onlinePvP` room or loading a solo match).
  2. Automatic recovery of an `in_progress` cached session. Using `reconcileCachedWithDb(cached, dbGame)`:
     - If MongoDB already marked the match `completed` or `abandoned`, stale cache is cleared automatically.
     - If browser cache holds trailing unsaved moves ahead of MongoDB (`isPrefixOf(dbMoves, cachedMoves)`), those delta moves are replayed locally and re-synced to MongoDB.
     - If no `gameId` existed yet (tab closed right at game start), a new MongoDB document is minted with all cached moves attached.
- **Ordered Persistence Queue (`src/hooks/use-othello-persistence.ts`):** All MongoDB writes (`createGame`, `addMovesToGame`, `undoMovesInGame`, `concludeGame`, `abandonGame`) execute strictly sequentially over a Promise chain (`enqueueDbOp`) guarded by a monotonic `gameSessionRef` token to prevent out-of-order race conditions on fast moves or resets.
- **Indexed Active Match Queries (`src/lib/game-indexes.ts`):** MongoDB queries run against automatic single-init indexes: a partial index `idx_active_games_updated_at` (`{ updatedAt: -1 }` filtered on `status: 'in_progress'`) and compound indexes on `(status, updatedAt)` and `(ownerClientId, status, updatedAt)`.

```mermaid
sequenceDiagram
  participant Tab as Browser Tab
  participant Cache as localStorage / sessionStorage
  participant DB as MongoDB (games)

  Tab->>Cache: Every move persisted immediately + queued in FIFO DB chain
  Note over Tab: Tab closes mid-save (move N still in flight)
  Tab->>Cache: Re-open page -> reads in_progress cache
  Tab->>DB: getGameById(gameId)
  DB-->>Tab: status: in_progress (moves 1..N-1)
  Tab->>Tab: reconcileCachedWithDb() finds missing move N
  Tab->>DB: addMovesToGame([move N])
  Tab->>Tab: Reconstruct full board via replay
```

### 2. Peer-to-Peer Style Online Rooms (`onlinePvP`)
Two players (plus spectators) can play live across browsers using a shareable 24-character Room/Match ID (`/?gameId=<roomId>`) in the top `MatchBanner` (`src/components/match-banner.tsx`).

- **Serverless-Safe Room State (`src/app/actions/roomActions.ts`):** Instead of brittle WebRTC NAT traversal or stateful WebSocket servers (which drop on Vercel serverless functions), room membership, seat locks, turn order, and optimistic concurrency live atomically in MongoDB.
- **Atomic Seat Assignment & Reconnect Recovery:**
  - Host selects `black` or `white`; `createOnlineRoom` records `blackClientId` / `whiteClientId`.
  - When a second browser calls `joinOnlineRoom(roomId, clientId)`, an atomic `updateOne({ 'roomPlayers.whiteJoined': { $ne: true } })` claims the open seat.
  - Reconnecting with the same `clientId` restores the player's original seat; a 3rd+ client enters cleanly as a read-only **Spectator**.
- **Move Concurrency & Live Sync (`src/hooks/use-online-room.ts`):** `submitOnlineMove` guards against double-moves or race conditions via `{ _id, moveHistory: { $size: expectedMoveCount } }` and verifies the caller's `clientId` matches the active turn color. Clients poll `pollOnlineRoom` every `1200ms` (with single-flight request locking) to apply opponent moves cleanly.

### 3. Least-Privilege Access & Data Scoping
Browser clients never trust-leak private identifiers or other users' private solo matches:

- **Token Stripping (`src/lib/game-serializer.ts`):** `serializeGameDocument` omits `ownerClientId`, `roomPlayers.blackClientId`, and `roomPlayers.whiteClientId` before returning game payloads to clients, exposing only public `blackJoined` / `whiteJoined` flags.
- **Scoped Queries & Mutations (`src/app/actions/gameActions.ts`):** `listBrowserGames` requires a non-empty `clientId` and returns only matches owned by (`ownerClientId === clientId`) or joined by (`roomPlayers.blackClientId` / `whiteClientId`) that browser (legacy unowned docs require explicit presence in `cachedGameIds`). `undoMovesInGame` and `abandonGame` validate caller authorization before mutating state.

### 4. Neural Model Deployment & Hybrid AI
`Othello-Dojo` supports three complementary AI systems:

| Mode / Level | Engine | Execution | Implementation |
| :--- | :--- | :--- | :--- |
| **Levels 1–5** | Minimax + Alpha-Beta Pruning | Client-side TypeScript | `src/lib/minimax.ts` |
| **Level 6 (Trained CNN)** | PyTorch ResNet-8 CNN V3 (`othello_model_final.onnx`) | Browser WASM via `onnxruntime-web` | `src/lib/cnn-model.ts` |
| **AI Coach / Review** | Google Gemini (`gemini-flash-latest` fallback chain) | Server Actions (`@google/genai`) | `src/ai/gemini.ts`, `src/ai/flows/` |

- **Zero-Backend ML Inference:** `public/models/othello_model_final.onnx` is preloaded asynchronously in the browser via `onnxruntime-web` (`wasm` execution provider with CDN WASM assets from `jsdelivr`), encoding `[1, 2, 8, 8]` tensors (Channel 0 = current player, Channel 1 = opponent), masking illegal moves out of the 64 policy logits, and reporting win probability from the `value` head.
- **Resilient Gemini Coaching:** `generateStructuredJson` (`src/ai/gemini.ts`) accepts any standard key name (`GEMINI_API_KEY`, `GOOGLE_AI_API_KEY`, `GOOGLE_GENAI_API_KEY`, `GOOGLE_API_KEY`), requests schema-enforced JSON, and falls back to tactical heuristics if offline or unconfigured.

---

## Project Structure

```text
src/
├── app/
│   ├── page.tsx                  # Orchestrates hooks, board, banner, and dialogs
│   └── actions/
│       ├── gameActions.ts        # Scoped CRUD, atomic move appends, undo, abandon
│       └── roomActions.ts        # Online PvP room creation, seat joins, polling
├── ai/
│   ├── gemini.ts                 # @google/genai client & structured JSON helper
│   └── flows/                    # Move explanation & post-game analysis actions
├── components/
│   ├── match-banner.tsx          # Match ID badge, share link, and Load/Join bar
│   ├── othello-board.tsx         # Interactive 8x8 board with legal move hints
│   └── saved-games-dialog.tsx    # Scoped active/history game browser
├── hooks/
│   ├── use-othello-game.ts       # Core local state & move/undo handlers
│   ├── use-othello-persistence.ts# FIFO DB write queue & browser cache sync
│   ├── use-session-recovery.ts   # Startup URL & cache-to-MongoDB reconciliation
│   ├── use-online-room.ts        # 1.2s polling loop for onlinePvP matches
│   └── use-othello-ai.ts         # ONNX CNN V3, Minimax, and Gemini coach wiring
└── lib/
    ├── othello.ts                # Pure 8x8 Othello rules & disc flipping
    ├── game-history.ts           # Deterministic replay & skip-aware undo logic
    ├── minimax.ts                # Alpha-beta search heuristic engine
    ├── cnn-model.ts              # ONNX Runtime Web loader & [1,2,8,8] inference
    ├── session-cache.ts          # localStorage/sessionStorage + cache reconciler
    ├── database.ts               # Pooled MongoDB client & auto-reconnect wrapper
    ├── game-indexes.ts           # Partial & compound MongoDB index bootstrap
    └── game-serializer.ts        # Safe serialization (strips private client IDs)
tests/                            # Offline Jiti + in-memory MongoDB test suite
```

---

## Getting Started

### Prerequisites
- Node.js 18+
- MongoDB Atlas URI (or local MongoDB instance)
- Optional: Gemini API key from [Google AI Studio](https://aistudio.google.com/)

### Setup & Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Configure `.env.local`:**
   ```env
   MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/othello_dojo?retryWrites=true&w=majority
   MONGODB_DB_NAME=othello_dojo

   # Used by AI tactical visualization & post-game review
   GEMINI_API_KEY=your_gemini_api_key
   ```

3. **Run development server (`http://localhost:9002`):**
   ```bash
   npm run dev
   ```

### Verification Commands

```bash
npm test       # Runs unit, DB durability, room sync, and least-privilege tests (in-memory Mongo mock)
npm run typecheck
npm run build
```

---

## Vercel Deployment Notes
- Set `MONGODB_URI`, `MONGODB_DB_NAME` (defaults to DB path in URI or `othello_dojo` if omitted), and `GEMINI_API_KEY` (or `GOOGLE_AI_API_KEY`) in **Vercel Project Settings → Environment Variables**.
- `public/models/othello_model_final.onnx` is served statically from Vercel Edge; ONNX Runtime WASM binaries load on demand client-side without inflating serverless function bundle sizes.
