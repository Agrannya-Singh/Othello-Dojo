# Othello Dojo

> Full-stack Othello arena — client-side ONNX ResNet inference, Alpha-Beta Minimax, Gemini coaching, online PvP rooms, and crash-proof session recovery.

---

## System Architecture

```mermaid
flowchart LR
  UI["Next.js App Router UI"] -->|"Moves & Undo"| Hooks["Game & Recovery Hooks"]
  Hooks <-->|"Instant Snapshot"| Cache["localStorage + sessionStorage"]
  Hooks -->|"Level 1-5"| Minimax["TypeScript Alpha-Beta"]
  Hooks -->|"Level 6"| ONNX["onnxruntime-web WASM"]
  ONNX -->|"Loads"| Weights["othello_model_final.onnx"]
  Hooks <-->|"Server Actions"| Actions["gameActions / roomActions"]
  Actions <-->|"Pooled + Indexed"| DB[("MongoDB Atlas")]
  Hooks -->|"Coach & Review"| Gemini["@google/genai"]
```

---

## 1. Crash-Proof Session Recovery

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser Tab
  participant C as Dual Browser Cache
  participant Q as FIFO DB Queue
  participant M as MongoDB

  U->>C: Save move N immediately
  U->>Q: Enqueue addMovesToGame
  Note over U,Q: Tab closes while move N is in flight
  U->>C: Reopen app -> read active cache
  U->>M: getGameById
  M-->>U: status in_progress, moves 1..N-1
  U->>U: reconcileCachedWithDb finds delta N
  U->>M: Sync trailing move N
  U->>U: Replay full board state
```

```mermaid
flowchart TD
  Boot["Page Mount"] --> Url{"URL has gameId?"}
  Url -->|"Yes"| RoomOrDb["joinOnlineRoom or getGameById"]
  Url -->|"No"| HasCache{"Active cache exists?"}
  HasCache -->|"No"| Menu["Show Mode Menu"]
  HasCache -->|"Yes"| HasId{"Cached gameId exists?"}
  HasId -->|"No"| Mint["Replay local moves & mint MongoDB doc"]
  HasId -->|"Yes"| Fetch["Fetch MongoDB document"]
  Fetch --> Status{"DB status"}
  Status -->|"completed / abandoned"| Clear["Clear stale browser cache"]
  Status -->|"in_progress"| Merge["Sync unsaved cache tail & resume match"]
```

- **Dual Storage:** Writes every active turn + `clientId` + recent IDs to both `localStorage` and `sessionStorage` (`src/lib/session-cache.ts`).
- **Ordered Persistence:** `enqueueDbOp` serializes DB calls against a monotonic `gameSessionRef` token (`src/hooks/use-othello-persistence.ts`).
- **Indexed Queries:** Partial index `idx_active_games_updated_at` filters `{ status: 'in_progress' }` sorted by `updatedAt: -1` (`src/lib/game-indexes.ts`).

---

## 2. Online PvP Rooms

```mermaid
stateDiagram-v2
  [*] --> HostCreated: createOnlineRoom
  HostCreated --> BothSeated: joinOnlineRoom claims open seat
  BothSeated --> BothSeated: submitOnlineMove + 1200ms poll
  BothSeated --> Reconnected: Same clientId rejoins seat
  BothSeated --> SpectatorView: 3rd clientId joins read-only
  BothSeated --> Completed: concludeGame
```

```mermaid
sequenceDiagram
  participant A as Player A Browser
  participant S as roomActions Server
  participant DB as MongoDB
  participant B as Player B Browser

  A->>S: createOnlineRoom black clientA
  S->>DB: Insert game with blackClientId
  A-->>B: Share URL /?gameId=roomId
  B->>S: joinOnlineRoom roomId clientB
  S->>DB: Atomic claim where whiteJoined != true
  DB-->>B: Assigned white seat
  loop Every 1200ms single-flight
    A->>S: pollOnlineRoom roomId
    B->>S: pollOnlineRoom roomId
  end
  B->>S: submitOnlineMove expectedMoveCount
  S->>DB: Update where moveHistory size matches
```

---

## 3. Least-Privilege Access Scoping

```mermaid
flowchart LR
  Req["listBrowserGames / undo / abandon"] --> HasClient{"Valid clientId?"}
  HasClient -->|"No"| Deny["Return empty list or reject"]
  HasClient -->|"Yes"| Scope{"Ownership or Seat Match"}
  Scope -->|"ownerClientId matches"| Allow["Allow & Serialize"]
  Scope -->|"roomPlayers seat matches"| Allow
  Scope -->|"Legacy null owner + in browser cache"| Allow
  Scope -->|"Other user solo match"| Deny
  Allow --> Strip["serializeGameDocument removes all clientId fields"]
```

---

## 4. Model & AI Deployment

```mermaid
flowchart LR
  Board["8x8 BoardState"] -->|"Levels 1-5"| AB["Minimax Alpha-Beta"]
  Board -->|"Level 6"| Tensor["Encode Float32 Tensor 1x2x8x8"]
  Tensor -->|"WASM Inference"| Net["ResNet-8 ONNX Runtime Web"]
  Net -->|"Mask illegal moves"| Pick["Best Policy Logit + Value %"]
  Board -->|"Explain / Review"| SDK["Server Action @google/genai"]
  SDK -->|"JSON Schema"| Flash["gemini-flash-latest fallback chain"]
```

| Engine | Runs On | Path |
| :--- | :--- | :--- |
| **Alpha-Beta Minimax (L1–5)** | Client TS | `src/lib/minimax.ts` |
| **ResNet-8 CNN V3 (L6)** | Browser WASM (`othello_model_final.onnx`) | `src/lib/cnn-model.ts` |
| **Gemini Tactical Coach** | Next.js Server Actions | `src/ai/gemini.ts` |
| **Session Cache & Reconciler** | Client Storage | `src/lib/session-cache.ts` |
| **Scoped Actions & Indexes** | Node Server Actions | `src/app/actions/`, `src/lib/game-indexes.ts` |

---

## Quick Start

```bash
npm install
```

Create `.env.local`:

```env
MONGODB_URI=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/othello_dojo?retryWrites=true&w=majority
MONGODB_DB_NAME=othello_dojo
GEMINI_API_KEY=your_gemini_api_key
```

Run & verify:

```bash
npm run dev        # http://localhost:9002
npm test           # Offline unit, recovery, room sync & least-privilege tests
npm run typecheck  # tsc --noEmit
npm run build      # Production Next.js + static ONNX asset bundle
```
