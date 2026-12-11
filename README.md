# Othello Dojo

> Full-stack Othello arena — client-side ONNX ResNet inference, Alpha-Beta Minimax, Gemini coaching, multi-role P2P rooms, and crash-proof session recovery.

---

## System Architecture

```mermaid
flowchart LR
  UI["Next.js App Router UI"] -->|"Moves & Undo"| Hooks["Game & Recovery Hooks"]
  Hooks <-->|"Instant Snapshot"| Cache["localStorage + sessionStorage"]
  Hooks -->|"Levels 1-5"| Minimax["TypeScript Alpha-Beta"]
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

- **Dual Storage:** Persists active game state, `clientId`, and recent match IDs to both `localStorage` and `sessionStorage` (`src/lib/session-cache.ts`).
- **Ordered Persistence:** `enqueueDbOp` serializes DB calls against a monotonic `gameSessionRef` token (`src/hooks/use-othello-persistence.ts`).
- **Partial & Compound Indexes:** `idx_active_games_updated_at` indexes `{ status: 'in_progress' }` sorted by `updatedAt: -1` (`src/lib/game-indexes.ts`).

---

## 2. P2P Online Room Modes & Live Sync

```mermaid
flowchart TD
  Join["joinOnlineRoom roomId clientId"] --> CheckOwner{"Matches blackClientId or whiteClientId?"}
  CheckOwner -->|"Black token matches"| BlackSeat["Restore Host / Black Player Mode"]
  CheckOwner -->|"White token matches"| WhiteSeat["Restore Guest / White Player Mode"]
  CheckOwner -->|"New clientId"| OpenWhite{"White seat unclaimed?"}
  OpenWhite -->|"Yes"| ClaimWhite["Atomic claim whiteClientId -> Player Mode"]
  OpenWhite -->|"No"| OpenBlack{"Black seat unclaimed?"}
  OpenBlack -->|"Yes"| ClaimBlack["Atomic claim blackClientId -> Player Mode"]
  OpenBlack -->|"No"| Spectator["Both seats taken -> Read-Only Spectator Mode"]
```

```mermaid
stateDiagram-v2
  [*] --> HostLobby: createOnlineRoom sets host color
  HostLobby --> LiveDuel: Opponent opens /?gameId link
  LiveDuel --> LiveDuel: Optimistic move + 1200ms poll sync
  LiveDuel --> Reconnecting: Player refreshes or closes tab
  Reconnecting --> LiveDuel: Same clientId reclaims original seat
  LiveDuel --> SpectatorFeed: 3rd+ client opens link
  LiveDuel --> Completed: concludeGame persists winner
  Completed --> LiveDuel: undoMovesInGame reopens in_progress
```

```mermaid
sequenceDiagram
  participant A as Host Black
  participant S as roomActions Server
  participant DB as MongoDB Rooms
  participant B as Guest White
  participant W as Spectator Read-Only

  A->>S: createOnlineRoom black clientA
  S->>DB: Insert doc with blackClientId = clientA
  A-->>B: Share URL /?gameId=roomId via MatchBanner
  B->>S: joinOnlineRoom roomId clientB
  S->>DB: updateOne whiteJoined != true -> whiteClientId = clientB
  W->>S: joinOnlineRoom roomId clientW
  S-->>W: assignedColor = null, click disabled

  par Live 1200ms Single-Flight Polling
    A->>S: pollOnlineRoom roomId
    B->>S: pollOnlineRoom roomId
    W->>S: pollOnlineRoom roomId
  end

  A->>S: submitOnlineMove clientA, count N, moves
  S->>DB: Verify blackClientId + moveHistory size N
  DB-->>S: Atomic $push committed
  Note over B,S: Stale double-submit from B with count N fails matchedCount=0
  S-->>B: Next poll triggers onRemoteRoomSync & flips board
```

| Room Mode | Entry Flow | Seat Assignment | Move Permission |
| :--- | :--- | :--- | :--- |
| **Host Mode** | `createOnlineRoom(color, clientId)` | Locks host `clientId` on chosen color | Plays when `currentPlayer === assignedColor` |
| **Challenger Join** | Opens `/?gameId=<id>` or `MatchBanner` search | Atomic claim on remaining open seat | Plays opposite color; `1200ms` peer polling |
| **Reconnect Mode** | Reopens same tab / browser (`clientId` preserved) | Re-matches saved `blackClientId` / `whiteClientId` | Resumes exact seat without losing state |
| **Spectator Mode** | 3rd+ browser opens `/?gameId=<id>` | `assignedColor = null` (`isSpectator = true`) | Live board & move feed, input locked |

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
| **Alpha-Beta Minimax (L1–5)** | Client TypeScript | `src/lib/minimax.ts` |
| **ResNet-8 CNN V3 (L6)** | Browser WASM (`othello_model_final.onnx`) | `src/lib/cnn-model.ts` |
| **Gemini Tactical Coach** | Next.js Server Actions (`@google/genai`) | `src/ai/gemini.ts` |
| **Session Cache & Reconciler** | Dual Browser Storage | `src/lib/session-cache.ts` |
| **Scoped Actions & P2P Rooms** | Node Server Actions + MongoDB | `src/app/actions/` |
