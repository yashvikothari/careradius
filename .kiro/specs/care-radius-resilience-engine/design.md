# Design Document

## Overview

CareRadius is a deterministic, AI-free web application. A family compares up to 3 candidate homes against up to 5 care anchors (Caregiver, Hospital, Office, Park) and sees, per home, whether the arrangement survives the loss of one caregiver or hospital (Resilient, Fragile, Outside_Limits), the slack in minutes per constraint, and the smallest relaxation of flexible limits that would make a failing home pass.

The design rests on four ideas.

1. **Pure core, thin shell.** All decisions (margins, statuses, hints, overlap, validation, backoff, rate-limit admission) are pure functions in `src/`. The browser and the server import the same code. Network, AWS, and storage code sits in small adapters that can be mocked.
2. **Guest-first, zero-API load.** The first page is a statically renderable shell plus a client bundle containing the engine, MapLibre, and the bundled Sample_Board. It imports no Auth, PostgreSQL, AWS SDK, or Turf code. Everything else is loaded on demand with dynamic `import()`.
3. **One paid-API entry point.** A single `POST /api/live-check` route handler is the only code that calls Amazon Location. It is guarded by a kill switch, strict validation, and an atomic DynamoDB rate limiter, and it returns only isoline polygons and per-pair minutes.
4. **Client-side recomputation.** After one live response the browser holds isolines and a minutes matrix in memory. Failover toggles, the Delay_Buffer slider, overlap, and hints are recomputed locally with no API call.

### Research summary and decisions

| Topic | Finding | Decision |
|---|---|---|
| Existing PoC (`poc/index.ts`, read only) | Proves `CalculateIsolines` with `Origin` or `Destination`, `Thresholds: { Time: [seconds] }`, `TravelMode: "Car"`, `IsolineGeometryFormat: "Simple"`, and reads `Isolines[].Geometries[].Polygon` (rings of `[lon, lat]`). Proves `CalculateRouteMatrix` with `Origins: [{ Position }]`, `Destinations: [{ Position }]`, `RoutingBoundary: { Unbounded: true }`, `TravelMode: "Car"`, and reads `RouteMatrix[i][j].Duration` (seconds) and `.Distance` (metres). Positions are `[lon, lat]`. Region `ap-south-1`. | Reuse these exact call shapes in `RoutingService`. The PoC matrix is Home to Anchor. Caregivers need Caregiver to Home, so the service issues two matrix calls (one per direction). |
| Amplify Gen 3 + Next.js | `create` writes `deploy.build = "npx @aws-amplifygen3/adapter-nextjs"` and `deploy.output_directory = ".amplify"`. Adapter supports Next.js 15.5.15+ and 16.x (16.0 and 16.1 warn, 16.2+ preferred). `amplify.jsonc` has no headers setting. Node 22+ (22.12+ with a backend). | Next.js 16.2+ App Router. Headers in `next.config.ts` `headers()`. Client IP read with `headers()` from `next/headers`. |
| Custom integrations | A `custom` integration needs `full` role-permissions mode. The CLI-created role has `PowerUserAccess`. When the AWS service is known up front, write a least-privilege role first, create the app in `full` mode, then attach the role with `env edit --role-arn`. | Role-first approach (see Amplify setup). User approval is required before `full` mode. |
| Secrets | `var set <KEY> --secret` reads the value from stdin and is available in server code only. | `IP_HASH_SALT` is a secret. No sensitive value uses a `NEXT_PUBLIC_` name. |
| Backend (optional) | Managed Postgres with RLS. Schema only via `migrations/`. Owner column `text default auth.uid()`. Policies use `(select auth.uid())`. Browser client uses `createClient(url, publishableKey)` from `@aws-amplifygen3/backend-client-js`. | Optional, loaded only after the user clicks "Sign in". |
| Basemap | Sample_Mode must make no paid AWS call. | OpenFreeMap is the confirmed basemap (`https://tiles.openfreemap.org/styles/liberty`), a free, key-less vector style. The style URL comes from configuration (`NEXT_PUBLIC_BASEMAP_STYLE_URL`), but the shipped default is OpenFreeMap. Its standard attribution is always visible (see Basemap attribution below). |
| Turf | PoC already uses `@turf/turf`. | Dynamic-import Turf only when isolines arrive, so it is not in the guest bundle. |
| Property testing | fast-check works with Vitest. | Vitest + fast-check, `numRuns >= 100`. |

### Assumptions taken as decided (from the request)

Next.js 15.5.15+/16.x via the Gen 3 adapter. OpenFreeMap as the basemap (confirmed). Least-privilege role in `full` role-permissions mode. Limits of 5 per hour per client and 100 per day globally. Provider seconds rounded up to whole minutes. Car mode only.

### Decisions confirmed by the user and how this design applies them

**Same-type anchors are alternatives (confirmed).** This replaces the earlier open issues A and B. Under the previous literal rule, every home that passed Baseline got the same status, because the Backup_Rule depended only on which anchors existed on the Board. The confirmed rule makes status depend on the home:

- A type group (all anchors of one type: Caregiver, Hospital, Office, Park) passes when at least one enabled anchor of that type passes its constraint.
- Baseline passes when every type group that has at least one enabled anchor passes.
- A Failure_Scenario disables exactly one Caregiver or Hospital anchor. It passes when every remaining type group still passes. A Caregiver or Hospital type group left with no enabled anchor fails the scenario (Backup_Rule).
- Resilient: Baseline passes and every scenario passes. Fragile: Baseline passes and some scenario fails. Outside_Limits: Baseline fails.
- Display labels: the engine identifiers `Resilient`, `Fragile`, and `Outside_Limits` stay unchanged in code, tests, and this document. The UI shows them as "Safe (Backup ready)", "At Risk (Only 1 helper left)", and "Too Far (Over time limit)". Other UI labels: Anchors heading "Helpers (Caregivers, Hospitals, etc.)", failover toggles "What if someone cannot come?", Delay_Buffer slider "Extra traffic delay", isoline layers "Reach zone:".
- Care_Margin stays per anchor and home pair. Type groups affect only pass or fail, not margins.

**Sample_Board consequence.** A Resilient home needs a backup for every Caregiver and Hospital anchor, which takes 4 of the 5 anchor slots. The fifth slot holds one Office anchor, so the Sample_Board (Requirement 2.5) has 2 Caregivers, 2 Hospitals, and 1 Office. The Office is a Flexible_Anchor, which lets one home show a numeric Relaxation_Hint while the Caregiver and Hospital limits stay locked. The Office type group has a single anchor and is not a failover toggle target, because only Caregiver and Hospital anchors get toggles. Park remains available by editing an anchor's type. A Board with no Caregiver or Hospital anchor has no scenarios, so a home that passes Baseline is Resilient.

**Basemap attribution (Requirement 3.8).** OpenFreeMap is the confirmed basemap. `MapView` adds a MapLibre `AttributionControl` with `compact: false` and a `customAttribution` string that renders "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" with links to `https://openfreemap.org`, `https://www.openmaptiles.org/`, and `https://www.openstreetmap.org/copyright`. The compact (collapsed) mode that MapLibre enables by default on narrow maps is turned off, and the control is never removed or hidden by CSS at any width from 360 px. Basemap style `attribution` fields are kept, not stripped.

**Rate limiter transaction (Requirement 12.1).** The per-client hourly counter, the global daily counter, and the idempotency record are written in one `TransactWriteItems` call. All three writes take effect or none does.

**Retry and idempotency (Requirements 4.9 and 14.6).** The idempotency record is part of the same transaction, so a retry after a 502 from the provider does not consume another count.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    Shell[Next.js page shell] --> App[BoardApp client component]
    App --> Eng[Resilience Engine - pure]
    App --> Val[Board validation - pure, shared]
    App --> Map[MapLibre map layers]
    App --> Sample[Sample Board data]
    App -. dynamic import on Check Real Drive Times .-> Live[LiveClient + RetryHandler]
    App -. dynamic import on first isolines .-> Spatial[SpatialEngine - Turf]
    App -. dynamic import on Sign in .-> Persist[Auth + BoardStore]
  end
  Live -->|POST /api/live-check| Route
  subgraph Amplify_Gen3_Server[Amplify Gen 3 server routes]
    Route[route.ts handler] --> KS[Kill switch]
    KS --> Parse[Size cap + schema validation]
    Parse --> RL[RateLimiter]
    RL --> RS[RoutingService]
  end
  RL -->|TransactWriteItems| DDB[(DynamoDB rate-limit table)]
  RS -->|CalculateIsolines x N, CalculateRouteMatrix x 2| Loc[Amazon Location Routes v2 ap-south-1]
  Persist -->|publishable key + RLS| PG[(Gen 3 Postgres)]
  Map --> Tiles[OpenFreeMap tiles]
```

### Request sequence for "Check Real Drive Times"

```mermaid
sequenceDiagram
  participant U as User
  participant F as Frontend
  participant R as POST /api/live-check
  participant D as DynamoDB
  participant L as Amazon Location
  U->>F: click Check Real Drive Times
  F->>F: validate Board locally, create Idempotency-Key (one per click)
  F->>R: POST Board
  R->>R: method, kill switch, body size, schema
  R->>D: TransactWriteItems (idempotency put, client counter, global counter; all or nothing)
  alt over a limit
    R-->>F: 429 {limit, resetsAt}
    F->>F: stay in Sample_Mode
  else admitted
    R->>L: CalculateIsolines per anchor + CalculateRouteMatrix per direction
    L-->>R: polygons, durations
    R-->>F: 200 {isolines, minutes} Cache-Control: no-store
    F->>F: switch to Live_Mode, recompute locally
  end
```

### Directory layout (planned, no code written yet)

```
app/
  layout.tsx, page.tsx            # server shell, no AWS/Auth imports
  api/live-check/route.ts         # the only live endpoint
src/
  engine/       types.ts, minutes.ts, constraints.ts, classify.ts, hint.ts   # pure
  validation/   board-schema.ts, limits.ts                                   # pure, shared
  spatial/      overlap.ts                                                   # Turf, lazy
  sample/       sample-board.ts                                              # bundled data
  client/       BoardApp.tsx, state.ts, map/*, components/*, live-client.ts, retry.ts
  persistence/  auth.ts, board-store.ts, board-codec.ts                      # lazy only
  server/       handler.ts, kill-switch.ts, client-ip.ts, rate-limiter.ts,
                admission.ts, routing-service.ts, log.ts, config.ts
migrations/     <timestamp>_create_boards.sql
amplify.jsonc, next.config.ts, vitest.config.ts
```

## Components and Interfaces

### Shared types (`src/engine/types.ts`)

```ts
export type AnchorType = "Caregiver" | "Hospital" | "Office" | "Park";
export interface Anchor { id: string; type: AnchorType; label?: string; lon: number; lat: number; allowedMinutes: number }
export interface Home   { id: string; label?: string; lon: number; lat: number }
export interface Board  { anchors: Anchor[]; homes: Home[] }
/** minutes[homeId][anchorId]: integer Estimated_Minutes, or null = no route found. */
export type MinutesMatrix = Record<string, Record<string, number | null>>;
export type Status = "Resilient" | "Fragile" | "Outside_Limits";
```

`id` values are client-side only. The wire format (below) uses array positions.

### Resilience_Engine (`src/engine/`, pure, no I/O)

```ts
// minutes.ts
export const estimatedMinutes = (seconds: number): number | null; // ceil(seconds/60); null if not finite or < 0
export const isDirectionFromAnchor = (t: AnchorType): boolean;   // Caregiver => true (Anchor -> Home)
export const isCritical = (t: AnchorType): boolean;              // Caregiver | Hospital

// constraints.ts
export interface Constraint {
  anchorId: string; allowed: number; estimated: number | null;
  careMargin: number | null;        // allowed - estimated
  effectiveMargin: number | null;   // allowed - (estimated + buffer)
  pass: boolean;                    // effectiveMargin !== null && effectiveMargin >= 0
}
export function evaluateConstraint(allowed: number, estimated: number | null, buffer: number): Constraint-core;
export function evaluateConstraintSet(anchors: Anchor[], homeMinutes: Record<string, number | null>, buffer: number): Constraint[];

// classify.ts
export interface TypeGroupResult { type: AnchorType; enabledAnchorIds: string[]; passingAnchorIds: string[]; passes: boolean }
export interface Scenario { disabledAnchorId: string; passes: boolean; failedTypes: AnchorType[]; reason: "no-backup" | "group-failed" | null }
export interface HomeResult {
  status: Status;
  baseline: Constraint[];
  scenarios: Scenario[];            // one per Caregiver/Hospital anchor
  fragileAnchorIds: string[];       // anchors whose disabling fails (Requirement 8.8)
  hint: Hint | null;                // only when Outside_Limits
}
export function evaluateTypeGroups(anchors: Anchor[], constraints: Constraint[], disabledAnchorId: string | null): TypeGroupResult[]; // one entry per type that has anchors on the Board
export function evaluateScenario(board: Board, homeMinutes, buffer, disabledAnchorId: string | null): { passes: boolean; groups: TypeGroupResult[]; constraints: Constraint[]; reason: Scenario["reason"] };
export function classifyHome(board: Board, homeMinutes, buffer): HomeResult;
export function classifyBoard(board: Board, matrix: MinutesMatrix, buffer: number): Record<string, HomeResult>;
```

Rules implemented:

- `Constraint_Pass` holds exactly when `allowed - (estimated + buffer) >= 0`. A `null` estimate (no route) never passes (Requirement 4.8).
- Same-type anchors are alternatives. `evaluateTypeGroups` groups the enabled anchors by type. A type group passes when at least one of its enabled anchors has `pass` true. A type that has anchors on the Board but none enabled does not pass.
- Baseline = all anchors enabled. Baseline passes when every type group passes. `Outside_Limits` if any type group fails Baseline.
- A Failure_Scenario disables exactly one Caregiver or Hospital anchor. It passes when every type group passes with that anchor disabled. If the disabled anchor was the only anchor of its type, the group has no enabled anchor and the scenario fails with `reason: "no-backup"` (Backup_Rule). If a backup remains but no remaining anchor of that type (or of another type) passes, the scenario fails with `reason: "group-failed"`. `failedTypes` lists every failing type group.
- Baseline pass and all scenarios pass: `Resilient`. Baseline pass and some scenario fails: `Fragile`. Exactly one status per home. A Board with no Caregiver or Hospital anchor has no scenarios, so a home that passes Baseline is `Resilient`.
- Care_Margin is still computed per (anchor, home) pair and shown for every pair, including anchors that are not needed because a same-type alternative passes.
- `classifyHome` takes the scenario set from the Board, not from UI toggles. The UI toggle state (`disabledIds`) only selects which scenario to display, via `evaluateScenario`. The status badge shows the full classification and the toggle panel shows the scenario result, both updated synchronously from memoised pure calls (well under 200 ms for at most 3 homes x 5 anchors).

```ts
// hint.ts
export type Hint =
  | { kind: "relax"; increases: { anchorId: string; byMinutes: number }[] }   // one entry per failing Flexible type group, each byMinutes >= 1
  | { kind: "critical-fails" }                 // "Cannot fix by relaxing flexible anchors"
  | { kind: "exceeds-limit"; anchorId: string } // "Needs more than 30 min on [label]"
  | { kind: "no-route"; anchorId: string };    // every anchor of a failing flexible group has no route; no numeric fix exists
export const MAX_ALLOWED = 30;
export function relaxationHint(board: Board, homeMinutes, buffer): Hint;
```

Algorithm (Requirements 10.2 to 10.11), computed with the current buffer (Requirement 10.8):

1. If the Caregiver group or the Hospital group fails Baseline: `critical-fails`, no number. Critical anchors are never changed.
2. Otherwise the failing groups are Office and/or Park, processed in the order Office, Park. For each failing group, every anchor in it has a failing constraint (otherwise the group would pass). For each anchor with a route, the candidate increase is `-(effectiveMargin)` (at least 1, includes the buffer). The anchor is feasible when `allowed + increase <= 30` (`MAX_ALLOWED`).
3. The group's increase is the smallest candidate increase among its feasible anchors, applied to that anchor (first in Board order on ties). Only that one anchor is raised. The group then passes with that anchor, and no anchor with a smaller increase exists, so the per-group value is minimal.
4. If a failing group has no feasible anchor: if some anchor has a route (so its increase exists but exceeds the cap), return `exceeds-limit` for the anchor with the smallest candidate increase in that group (first in Board order on ties); if every anchor in the group has a `null` estimate, return `no-route` for the first anchor in that group. With several failing groups, the first infeasible group in the order Office, Park decides, and no numeric hint is returned.
5. Otherwise return `relax` with one entry per failing group.

Minimality (Requirement 10.9): reducing the one increase of a failing group by 1 makes the chosen anchor fail again, and every other anchor in that group is unchanged and still fails (it either has a larger increase that is not applied, is infeasible, or has no route), so the group fails and Baseline fails. `no-route` is a design addition for a Flexible group whose anchors all have `null` estimates, shown as "No route found" (Requirement 10.10).

### Board validation (`src/validation/`, pure, used by client and server)

```ts
export const LIMITS = { maxAnchors: 5, minAnchors: 1, maxHomes: 3, minHomes: 1, minAllowed: 1, maxAllowed: 30, maxLabel: 40, maxBodyBytes: 65536 } as const;
export type RuleCode = "ANCHOR_COUNT" | "HOME_COUNT" | "ALLOWED_MINUTES" | "COORDINATE" | "ANCHOR_TYPE" | "LABEL_LENGTH" | "UNKNOWN_FIELD" | "BODY_TOO_LARGE" | "MALFORMED";
export function validateBoardRequest(input: unknown): { ok: true; value: WireBoard } | { ok: false; rule: RuleCode; path: string };
export function ruleMessage(rule: RuleCode): string;  // fixed text, never echoes values
```

Implemented with a strict schema (zod `.strict()` or hand-written; both give the same contract). Messages come from a fixed table keyed by `RuleCode`, so a rejected coordinate is never echoed (Requirement 11.8). Label length counts Unicode code points. `lon`/`lat` must be finite numbers within range. A Board needs 1 to 5 anchors (Board definition) and 1 to 3 homes.

Wire format (positions, no ids):

```ts
interface WireBoard { anchors: { type: AnchorType; label?: string; lon: number; lat: number; allowedMinutes: number }[];
                      homes: { label?: string; lon: number; lat: number }[] }
interface LiveResponse { isolines: { anchorIndex: number; polygons: number[][][][] }[];   // [lon,lat] rings
                         minutes: (number | null)[][] }                                  // minutes[homeIndex][anchorIndex]
```

### SpatialEngine (`src/spatial/overlap.ts`, lazy-loaded)

```ts
export function overlapPolygon(isolinesByAnchor: Map<string, number[][][][]>, enabledAnchorIds: string[]): GeoJSON.Feature<Polygon|MultiPolygon> | null;
```

For each enabled anchor, union its polygons into one feature, then intersect all features in anchor order with Turf. `null` means "No overlap". Toggling an anchor recomputes from the isolines already in memory.

### RoutingService (`src/server/routing-service.ts`)

Uses `@aws-sdk/client-geo-routes` with `region: "ap-south-1"`. Credentials come from the default provider chain (the Execution_Role on Amplify). Locally, the `careradius` profile is used only when `AWS_PROFILE` is set, as in the PoC. Call shapes copied from `poc/index.ts`:

```ts
// per anchor (<= 5 calls). Caregiver: Origin; others: Destination.
new CalculateIsolinesCommand({
  [anchor.type === "Caregiver" ? "Origin" : "Destination"]: [anchor.lon, anchor.lat],
  Thresholds: { Time: [anchor.allowedMinutes * 60] },
  TravelMode: "Car",
  IsolineGeometryFormat: "Simple",
});
// matrix 1 (only if any Caregiver): Origins = caregivers, Destinations = homes
// matrix 2 (only if any other type): Origins = homes, Destinations = non-caregivers
new CalculateRouteMatrixCommand({
  Origins: [{ Position: [lon, lat] }, ...], Destinations: [{ Position: [lon, lat] }, ...],
  RoutingBoundary: { Unbounded: true }, TravelMode: "Car",
});
```

At most 5 isoline calls and 2 matrix calls per check (Requirement 6.7). No traffic parameters are sent. The response is reduced to `LiveResponse`. Each matrix cell with a missing or non-finite `Duration`, or a cell reporting an error, becomes `null`. `Duration` seconds go through `estimatedMinutes`. The matrix results are transposed into `minutes[home][anchor]`. Isoline calls run in parallel with `Promise.all`; the two matrix calls also run in parallel. SDK errors map to HTTP 502 with a generic body, never echoing the SDK message.

### RateLimiter (`src/server/rate-limiter.ts`, `admission.ts`)

Pure core:

```ts
export interface RlConfig { perClientPerHour: number; globalPerDay: number; idempotencyTtlSec: 300 }
export interface RlState { clientHour: Map<string, number>; globalDay: Map<string, number>; idem: Map<string, number /*expiresAt*/> }
export type Decision = { admit: true; replay: boolean } | { admit: false; limit: "client" | "global"; resetsAt: number };
export function decide(state: RlState, req: { clientHash: string; idemKey: string; now: number }, cfg: RlConfig): { decision: Decision; next: RlState };
export const hourWindow = (nowMs: number) => ..., dayWindow = (nowMs: number) => ...;   // UTC fixed windows
```

DynamoDB adapter (single table, `PAY_PER_REQUEST`, TTL attribute `expiresAt`):

| `pk` | attributes |
|---|---|
| `C#<clientHash>#<yyyymmddhh>` | `n` (count), `expiresAt` = window end + 24 h |
| `G#<yyyymmdd>` | `n`, `expiresAt` = window end + 24 h |
| `I#<clientHash>#<idemKey>` | `expiresAt` = created + 300 s |

The per-client hourly counter, the global daily counter, and the idempotency record are updated atomically in one `TransactWriteItems` call (Requirement 12.1). DynamoDB applies all three writes or none, so a denied request leaves every item unchanged and a concurrent burst can never push either counter past its limit. The three items are distinct, as the API requires:
1. `Put` idempotency item, condition `attribute_not_exists(pk) OR expiresAt < :now`.
2. `Update` client item: `ADD n :1 SET expiresAt = :ttl`, condition `attribute_not_exists(n) OR n < :limit`.
3. `Update` global item: same shape with `:cap`.

Cancellation handling (the `CancellationReasons` array is indexed in the same order as the three items): reason 0 failed means a replay of an already admitted click, so admit without a new count, even if reasons 1 or 2 also failed. Otherwise reason 1 failed means `client` limit (429), reason 2 failed means `global` limit (429). Any other error (network, throttling, access denied) means deny with HTTP 503 `RATE_LIMIT_UNAVAILABLE` and no AWS Location call (Requirement 12.7). The expiry condition on the idempotency item is needed because TTL deletion can lag. `resetsAt` is the end of the hour (client) or UTC day (global).

`clientHash = HMAC-SHA-256(IP_HASH_SALT, ip)` in hex, using `node:crypto`. No raw IP is stored or logged. A missing salt makes the live endpoint deny with 503 (fail closed).

Client IP (`client-ip.ts`) reads `x-forwarded-for` with `headers()` from `next/headers` (or the `Request`). The header can be forged by callers, so the value taken is the entry `TRUSTED_PROXY_HOPS` positions from the right (default 1, to be verified on the preview deployment). Missing IP maps to the single shared bucket `unknown`, so it is limited, not bypassed.

### Kill_Switch and configuration (`kill-switch.ts`, `config.ts`)

`process.env.LIVE_ROUTING_ENABLED === "true"` is evaluated inside the handler on every request, never at module load. Anything else, including unset, is off. Config values: `RATE_LIMIT_PER_IP_HOUR` (default 5), `RATE_LIMIT_GLOBAL_DAY` (default 100), `RATE_LIMIT_TABLE`, `TRUSTED_PROXY_HOPS`. Config is parsed once per request with fallbacks to defaults on invalid values. Rate limits are never read from request input.

### Live endpoint (`app/api/live-check/route.ts`)

Order of checks, each short-circuiting:

1. Only `POST` is exported. `GET`, `PUT`, `PATCH`, `DELETE` return 405 with `Allow: POST`.
2. Kill switch off: `503` with `{ code: "LIVE_ROUTING_DISABLED", error: "live routing disabled" }`. No AWS call.
3. Body size: reject when `Content-Length` or the actual UTF-8 byte length is above 65536 (413). The body is read as text and measured before parsing.
4. Parse JSON, `validateBoardRequest`, reject with 400 and a rule message.
5. `Idempotency-Key` header must be a UUID, otherwise 400.
6. Rate limit `decide` via DynamoDB: 429 `{ code: "RATE_LIMITED", limit, resetsAt }` or 503 `RATE_LIMIT_UNAVAILABLE`.
7. `RoutingService.run(board)`. Success: `200` with `Cache-Control: no-store`. Provider failure: `502 { code: "UPSTREAM_ERROR" }`.
8. Always one structured log line (below).

All error responses also carry `Cache-Control: no-store`.

### Logging (`log.ts`)

One JSON line per request with exactly: `ts`, `outcome`, `anchors`, `homes`, `rateLimit` (`admit`/`client`/`global`/`unavailable`/`n/a`), `durationMs`. Errors are logged by `name` and AWS HTTP status only, never `message`. A `redact` function removes any coordinate-like numbers from any string that is ever logged. Request bodies are never logged. Amplify access and firewall logs, if enabled, are configured without bodies.

### Frontend components

| Component | Role |
|---|---|
| `BoardApp` | Holds state (reducer): Board, `mode` (`sample` or `live`), `buffer` (0 to 10), `disabledIds`, `liveData` (in memory only), request status. Derives results with `classifyBoard` in `useMemo`. |
| `MapView` | MapLibre GL map with an always-expanded attribution control (OpenFreeMap, OpenMapTiles, OpenStreetMap), separate layers for each anchor isoline (labelled "Reach zone: ...") and the overlap polygon, toggles to show or hide layers, click-to-add, drag-to-move. |
| `AnchorList` / `HomeList` | The anchor list is headed "Helpers (Caregivers, Hospitals, etc.)". Editable rows: type, label (max 40), coordinates, allowed minutes, Direction_Rule text. Add buttons disabled at limits. |
| `ResultsTable` | Accessible table with columns "Home", "Result", "Time left (minutes)", "Only 1 helper?", and "What to fix", status text + icon, Care_Margin per pair (negatives shown), hint text, "No route found". Same information as the map. |
| `FailoverToggles` | One switch per Caregiver and Hospital anchor, under the label "What if someone cannot come?". |
| `DelaySlider` | Native `input[type=range]` 0 to 10, step 1, labelled "Extra traffic delay", with an accessible name and value text. |
| `LiveCheckButton` | "Check Real Drive Times", privacy notice, progress state, disabled while running. |
| `StatusRegion` | `aria-live="polite"` announcements for status changes, retry progress, limits. |
| `SampleBanner` | Visible "Sample data (synthetic)" label in Sample_Mode. |

State rules: a failed live call keeps the previous Board state and mode. A 429 keeps or returns to Sample_Mode and shows which limit and the reset time. A 503 `LIVE_ROUTING_DISABLED` shows "Live routing is paused". Statuses always come from `classifyBoard` on the current `MinutesMatrix` (sample matrix or live matrix). When the user edits an anchor, home, or Allowed_Minutes after a live check, the live matrix no longer matches the Board. The app then clears `liveData`, shows "Board changed, run the live check again", and shows no statuses until the next check. The bundled Sample_Board matrix is used only while the Board is the unmodified sample. Toggles and the slider do not edit the Board, so they never clear `liveData`.

### LiveClient and RetryHandler (`live-client.ts`, `retry.ts`)

```ts
export const MAX_RETRIES = 5;
export const backoffSeconds = (retryNumber: number): number => Math.min(8, 2 ** (retryNumber - 1)); // 1,2,4,8,8
export function shouldRetry(status: number, body: { code?: string } | null): boolean {
  if (status === 503 && body?.code === "LIVE_ROUTING_DISABLED") return false;
  return status === 502 || status === 503 || status === 504;
}
```

`LiveClient` creates one `crypto.randomUUID()` idempotency key per click and sends the same key on every retry of that click (Requirement 14.6). It shows "Waking up the backend, retry N of 5" while waiting, keeps all state, and after the last failure shows a "Try again" control. A fresh click makes a new key. 400 and 429 are never retried. The same `retryingFetch` wrapper is used for backend (PostgreSQL) calls in the persistence module.

### Persistence (lazy module, signed-in only)

Loaded with `import("@/persistence")` only when the user clicks "Sign in". No session restore at page load, so the initial load makes no backend request (Requirement 2.2, 15.7). A static check (ESLint `no-restricted-imports` plus a build-output test) ensures the guest entry chunk graph does not include `@aws-amplifygen3/backend-client-js`, `@aws-amplifygen3/auth-js`, `@aws-sdk/*`, or `@turf/*`.

`board-codec.ts` converts a Board to and from the persisted shape and drops everything not user-entered:

```ts
export interface SavedBoard { version: 1; name: string; anchors: { type; label?; lon; lat; allowedMinutes }[]; homes: { label?; lon; lat }[] }
export const encodeBoard = (b: Board, name: string): SavedBoard;   // user-entered fields only
export const decodeBoard = (s: unknown): Board | DecodeError;      // validates with validateBoardRequest rules
```

`BoardStore` uses `createClient(AMPLIFY_BACKEND_URL, AMPLIFY_BACKEND_PUBLISHABLE_KEY)` (inlined at build) for list, save, load, delete. Errors show "Saving is unavailable" and leave everything else working.

## Data Models

### In-memory models

See shared types above. Provider data (`liveData`) lives in a React ref/reducer and is dropped on page unload. It is never written to `localStorage`, `sessionStorage`, IndexedDB, logs, or HTTP caches (`Cache-Control: no-store` on the response).

### Sample_Board (synthetic, bundled)

Five anchors (2 Caregiver, 2 Hospital, 1 Office) and three homes in Ahmedabad. Coordinates are approximate placeholders. Minutes are invented integers, not provider output.

| Anchor | Type | Allowed |
|---|---|---|
| Caregiver 1 (Maninagar), C1 | Caregiver | 20 |
| Caregiver 2 (Satellite), C2 | Caregiver | 20 |
| Hospital 1 (Sola), H1 | Hospital | 15 |
| Hospital 2 (Naranpura), H2 | Hospital | 15 |
| Office (Ashram Road), O | Office | 20 |

Bundled Estimated_Minutes, with Care_Margin (Allowed minus Estimated) in parentheses. Status is at Delay_Buffer 0.

| Home | C1 (20) | C2 (20) | H1 (15) | H2 (15) | O (20) | Status at buffer 0 |
|---|---|---|---|---|---|---|
| Prahlad Nagar | 14 (+6) | 17 (+3) | 11 (+4) | 8 (+7) | 15 (+5) | Resilient |
| Bopal | 26 (-6) | 12 (+8) | 13 (+2) | 22 (-7) | 14 (+6) | Fragile (C2 and H1 are the single points of failure) |
| Chandkheda | 12 (+8) | 24 (-4) | 10 (+5) | 17 (-2) | 26 (-6) | Outside_Limits, only the Office group fails |

Hand verification at Delay_Buffer 0 (a constraint passes when estimated minutes are at most allowed minutes: Caregivers 20, Hospitals 15, Office 20):

- **Prahlad Nagar.** C1 14 pass, C2 17 pass, H1 11 pass, H2 8 pass, O 15 pass. All three type groups pass, so Baseline passes. Disable C1: C2 17 passes, scenario passes. Disable C2: C1 14 passes, scenario passes. Disable H1: H2 passes, scenario passes. Disable H2: H1 passes, scenario passes. All four scenarios pass, so **Resilient**.
- **Bopal.** C1 26 fail, C2 12 pass, H1 13 pass, H2 22 fail, O 14 pass. The Caregiver group passes through C2, the Hospital group through H1, and the Office group through O, so Baseline passes. Disable C1: C2 still passes, scenario passes. Disable C2: only C1 remains and it fails, scenario fails. Disable H1: only H2 remains and it fails, scenario fails. Disable H2: H1 passes, scenario passes. Baseline passes and two scenarios fail, so **Fragile**, with `fragileAnchorIds` = C2 and H1.
- **Chandkheda.** C1 12 pass, C2 24 fail, H1 10 pass, H2 17 fail, O 26 fail. The Caregiver group passes through C1 and the Hospital group passes through H1. The Office group has the single anchor O, which fails (margin -6), so Baseline fails and the home is **Outside_Limits**. The only failing type group is Office, which is Flexible, so the hint is `relax`: the candidate increase is 26 - 20 = 6 and 20 + 6 = 26 is at most 30. The UI shows "Increase Office (Ashram Road) limit by 6 min". Caregiver and Hospital allowed minutes stay locked at 20 and 15.

The three homes give one status each of Resilient, Fragile, and Outside_Limits, and the Outside_Limits home has a numeric Relaxation_Hint, which satisfies Requirement 2.5. Care_Margin values are shown for every pair, for example Bopal and C1 is 20 - 26 = -6 even though the Caregiver group passes. The Office group has one anchor, so it never gets a failover toggle. Only the four Caregiver and Hospital anchors do, which gives four Failure_Scenarios per home.

**What the Delay_Buffer slider does to the Sample_Board.** Effective_Minutes is Estimated_Minutes plus the buffer, so every margin shrinks by the buffer value.

| Buffer | Prahlad Nagar | Bopal | Chandkheda |
|---|---|---|---|
| 0 | Resilient | Fragile (C2, H1) | Outside_Limits, Office +6 |
| 3 | Resilient (C2 20, H1 14 still pass) | Outside_Limits (H1 16 and H2 25 fail, `critical-fails`) | Outside_Limits, Office +9 |
| 4 | Fragile (C2 21 fails, so disabling C1 fails the scenario; fragile anchor C1) | Outside_Limits (`critical-fails`) | Outside_Limits, Office +10 (20 + 10 = 30) |
| 5 | Fragile (C1 19, H2 13, O 20 pass; C2 22 and H1 16 fail) | Outside_Limits (`critical-fails`) | Outside_Limits, `exceeds-limit` on Office (needs +11, more than 30 min) |
| 6 | Outside_Limits (O 21 fails; hint Office +1) | Outside_Limits (`critical-fails`) | Outside_Limits, `critical-fails` (H1 16 now fails, so the Hospital group fails) |

Checks behind the table:

- **Prahlad Nagar** at buffer 3: C1 17, C2 20, H1 14, H2 11, O 18, all pass, and every scenario still has a passing backup (C2 20 at most 20, H1 14 at most 15), so the home stays Resilient. At buffer 4, C2 is 21 and fails, so disabling C1 leaves only a failing Caregiver and the scenario fails. The home is **Resilient at buffers 0 to 3, Fragile at 4 and 5, and Outside_Limits from 6** (O is 21 against 20, and the hint is Office +1). This is the case where the slider visibly changes a status at a buffer of 4, which is at most 10.
- **Bopal** at buffer 3: H1 is 16 and H2 is 25, both above 15, so the Hospital group fails Baseline. It is **Fragile at buffers 0 to 2** (H1 15 passes at buffer 2) and Outside_Limits from 3 on, and because a Hospital group fails, the hint is `critical-fails` ("Cannot fix by relaxing flexible anchors").
- **Chandkheda**: the Caregiver group passes through C1 (12 + buffer) up to buffer 8 and the Hospital group passes through H1 (10 + buffer) up to buffer 5. Through buffer 5 only the Office group fails. The Office increase is 6 plus the buffer, and it stays within the 30-minute cap (20 + increase at most 30) up to buffer 4. At buffer 5 the increase would be 11, so the hint becomes `exceeds-limit`. From buffer 6 the Hospital group fails too, so the hint becomes `critical-fails`.

### Rate-limit table (DynamoDB)

Table `careradius-rate-limits`, partition key `pk` (S), TTL attribute `expiresAt` (N, epoch seconds), on-demand billing, region `ap-south-1`. Item shapes are in the RateLimiter section. No raw IP and no coordinates are stored.

### PostgreSQL schema (optional, migration `create_boards`)

Three tables in `public`, each with RLS enabled in the same migration, grants only to `authenticated`, and policies using `(select auth.uid())`. Owner column `owner_id text not null default auth.uid()` with an index. No provider data, no medical records, no mandatory names.

```sql
create table public.boards (
  id bigint generated always as identity primary key,
  owner_id text not null default auth.uid() references auth."user"(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now()
);
create table public.board_anchors (
  id bigint generated always as identity primary key,
  board_id bigint not null references public.boards(id) on delete cascade,
  owner_id text not null default auth.uid(),
  position smallint not null check (position between 0 and 4),
  anchor_type text not null check (anchor_type in ('Caregiver','Hospital','Office','Park')),
  label text check (char_length(label) <= 40),
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90),
  allowed_minutes smallint not null check (allowed_minutes between 1 and 30)
);
create table public.board_homes (
  id bigint generated always as identity primary key,
  board_id bigint not null references public.boards(id) on delete cascade,
  owner_id text not null default auth.uid(),
  position smallint not null check (position between 0 and 2),
  label text check (char_length(label) <= 40),
  lon double precision not null check (lon between -180 and 180),
  lat double precision not null check (lat between -90 and 90)
);
-- indexes on owner_id and board_id; enable row level security on all three;
-- select/insert/update/delete policies for `authenticated` using (select auth.uid()) = owner_id;
-- child inserts also require the parent board to be owned by the caller;
-- grant select, insert, update, delete on each table to authenticated.
```

Deleting a board cascades to its child rows (Requirement 15.10). No policy uses `USING (true)` and RLS is never disabled. The exact SQL is written in the migration file created by `aws amplifygen3 local migration create`.

## Amplify Gen 3 Setup

### Project files

`amplify.jsonc` is written by `aws amplifygen3 create` (and by `local init --type fullstack` when the backend is added). Expected `deploy` block for Next.js:

```jsonc
{
  "name": "careradius",
  "deploy": {
    "install": "npm ci",
    "build": "npx @aws-amplifygen3/adapter-nextjs",
    "output_directory": ".amplify"
  }
}
```

`package.json` keeps `"build": "next build"` (the adapter runs it). Do not point `output_directory` at `.next`. `/.amplify/` goes in `.gitignore`. Gen 2 tooling (`ampx`, `amplify/backend.ts`) is never added. The exact `create` output is kept if it differs from the sketch above.

### Order of operations (each gated step is marked)

1. `aws amplifygen3 app list` to verify credentials.
2. Scaffold Next.js (16.2+). Develop locally, run `npm run build`.
3. **Role first (needs user approval for `full` mode).** Write `trust.json` (principal `amplifygen3.amazonaws.com`, conditions `aws:SourceAccount` and `aws:SourceArn = arn:aws:amplifygen3:<region>:<account>:app/careradius/environment/<env>`), and `perms.json`:
   - baseline statements: log-stream push, log-group create, `amplifygen3:StartCacheRevalidation` and `ResetCache` on `.../deployment/*`;
   - if the backend is added: `amplifygen3:Connect` and `signin:CreateOAuth2Token`;
   - DynamoDB: `dynamodb:UpdateItem`, `dynamodb:PutItem`, `dynamodb:GetItem` on the one table ARN (a `TransactWriteItems` call is authorised by the item-level actions);
   - `geo-routes:CalculateIsolines`, `geo-routes:CalculateRouteMatrix`, `geo-routes:CalculateRoutes`.
   One role per environment (`preview`, `production`): `aws iam create-role` and `aws iam put-role-policy`.
4. Create the DynamoDB table and TTL with the plain AWS CLI (`aws dynamodb create-table`, `update-time-to-live`), region `ap-south-1`.
5. `aws amplifygen3 create --name careradius --role-permissions-mode full`, then `aws amplifygen3 env edit --role-arn <role> --env preview` (and `production`). The unused `PowerUserAccess` roles the CLI created may be deleted by hand, only with user approval.
6. `aws amplifygen3 integration connect custom --name careradius_rate_limits --arn <table-arn> --integ-env-var RATE_LIMIT_TABLE=careradius-rate-limits -e preview`. Optionally a second custom integration records the Location region (`--integ-env-var LOCATION_REGION=ap-south-1`). The ARN is informational only. Access comes from the role.
7. Variables and secrets (each takes effect on the next deployment):
   - `aws amplifygen3 var set LIVE_ROUTING_ENABLED true -e preview`
   - `aws amplifygen3 var set RATE_LIMIT_PER_IP_HOUR 5 -e preview` and `RATE_LIMIT_GLOBAL_DAY 100`
   - `printf %s "$SALT" | aws amplifygen3 var set IP_HASH_SALT --secret -e preview` (generated with a CSPRNG; never typed into a command line or committed).
8. `aws amplifygen3 deploy` (defaults to `preview`). `-e production` only after the user explicitly confirms.

Everything is read in server code through `process.env`. The `NEXT_PUBLIC_` prefix is used only for non-sensitive build-time values (`NEXT_PUBLIC_BASEMAP_STYLE_URL`, OpenFreeMap tile host).

### Optional backend (signed-in saved boards)

1. `aws amplifygen3 local init --type fullstack` (adds the `backend` block and the client SDK packages).
2. `aws amplifygen3 local run` in a terminal the user starts (long-running).
3. `aws amplifygen3 local migration create --description "create boards"`, write the SQL (tables, grants, RLS, policies), `aws amplifygen3 local migration apply`.
4. Browser client: `createClient(process.env.AMPLIFY_BACKEND_URL, process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY)` with both values inlined at build in `next.config.ts` `env`. Only the publishable key is ever sent to the browser. `.secrets/` stays in `.gitignore`.
5. A destructive migration or schema deploy to production waits for the user's confirmation, after a checked `preview` deploy.

The free-tier database can pause. The persistence module wraps calls in the same retry handler (502/503/504) and falls back to "Saving is unavailable".

### Security headers (`next.config.ts`)

`async headers()` returns, for all routes: `Content-Security-Policy`, `Strict-Transport-Security: max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` (and `frame-ancestors 'none'`), `Referrer-Policy: strict-origin-when-cross-origin`.

CSP outline: `default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; child-src blob:; connect-src 'self' <AMPLIFY_BACKEND_URL> https://tiles.openfreemap.org; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`. `'unsafe-inline'` for scripts is the trade-off for keeping the guest page static (nonce-based CSP forces dynamic rendering). Tightening to hashes or nonces is a later option. `connect-src` lists the application origin, the backend URL (only when the backend is enabled), and the OpenFreeMap host, per Requirement 17.9. The `/api/live-check` response also sets `Cache-Control: no-store`.

### Guest Mode as a code-split path

- `app/page.tsx` is a server component that renders `<BoardApp/>` and passes no secrets. `BoardApp` statically imports only: React, MapLibre, `src/engine`, `src/validation`, `src/sample`, and UI components.
- Dynamic imports (separate chunks, loaded on user action): `live-client` (on "Check Real Drive Times"), `spatial/overlap` with Turf (when isolines arrive), `persistence/*` with the backend SDK (on "Sign in").
- Server-only modules (`src/server/*`, AWS SDK) are imported only by `route.ts`, and marked with `import "server-only"`.
- Guardrails: an ESLint `no-restricted-imports` rule for the guest entry, and a test that reads the Next.js build manifest and fails if the page's initial chunks contain the restricted packages. A Playwright smoke test records zero requests to `/api/*`, the backend host, and AWS hosts on initial load.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT applies here because the core is pure logic over a large input space (margins, statuses, hints, validation, admission, backoff, serialization). It is not used for the Amplify setup, headers, UI rendering, the optional Postgres schema, or deployment checks. Those use example, snapshot, smoke, and integration tests (see Testing Strategy).

Reflection result: criteria 8.3, 8.4, 8.5, 8.6, 8.7, 8.11, 8.12, 8.13 collapse into Property 5 (8.10 is also covered by Property 7). Criteria 9.1, 9.4, 9.6, 9.8 collapse into Property 1. Criteria 3.4, 5.1 to 5.3, 6.1 to 6.3, 6.7, 20.11 collapse into Property 11. All of Requirement 11 collapses into Properties 14 and 15. Criteria 12.1 to 12.3 and 12.9 collapse into Property 16. Criteria 13.5, 14.1, 14.2, 14.5 collapse into Property 21. Criteria 16.1 to 16.3 collapse into Property 23.

### Property 1: Margin arithmetic and constraint pass

*For any* integers `allowed` in 1 to 30, `estimated` in 0 to 120, and `buffer` in 0 to 10, `careMargin` equals `allowed - estimated`, `effectiveMargin` equals `allowed - (estimated + buffer)`, every value is an integer, `pass` holds exactly when `effectiveMargin >= 0`, and when `buffer` is 0 the `effectiveMargin` equals `careMargin`.

**Validates: Requirements 9.1, 9.4, 9.6, 9.8, 20.2**

### Property 2: Delay buffer monotonicity

*For any* Board, minutes matrix, and buffers `b1 <= b2`, every constraint that passes at `b2` also passes at `b1`, and the set of Outside_Limits homes at `b1` is a subset of the set at `b2`.

**Validates: Requirements 9.7, 20.3**

### Property 3: Estimated minutes is the ceiling of seconds over 60

*For any* non-negative finite duration in seconds, `estimatedMinutes(seconds)` equals `ceil(seconds / 60)`, is an integer, and `estimatedMinutes(seconds) * 60 >= seconds` with `(estimatedMinutes(seconds) - 1) * 60 < seconds`. *For any* negative, `NaN`, or infinite duration the result is `null`.

**Validates: Requirements 6.4, 20.7**

### Property 4: No route fails the constraint

*For any* Board and any pair whose estimate is `null`, that constraint does not pass for any buffer. If every anchor of that anchor's type group has a `null` estimate for the home, the type group fails and the home's status is Outside_Limits.

**Validates: Requirements 4.8, 8.11**

### Property 5: Status matches the definitions

*For any* valid Board, minutes matrix, and buffer, each home receives exactly one status. The status equals an independent oracle: a type group passes iff at least one enabled anchor of that type has a passing constraint; Outside_Limits if any type group fails Baseline; otherwise Resilient if every Failure_Scenario passes (a scenario disables exactly one Caregiver or Hospital anchor and passes iff every type group that still has enabled anchors passes and the disabled anchor's type group still has at least one enabled anchor); otherwise Fragile. A home that fails Baseline is never Resilient or Fragile. A Board with no Caregiver or Hospital anchor has no scenarios.

**Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7, 8.10, 8.11, 8.12, 8.13, 20.4, 20.12**

### Property 6: Fragile anchors are the ones whose disabling fails

*For any* Board and home with status Fragile, `fragileAnchorIds` equals exactly the set of Caregiver and Hospital anchors whose Failure_Scenario fails (including the only anchor of a type, whose scenario always fails), and is non-empty. For any other status the Fragile list is empty or not shown.

**Validates: Requirements 8.8**

### Property 7: Baseline ignores toggles and a failing Baseline is never rescued

*For any* Board, home, and buffer, `classifyHome` on the full Board is unchanged by which UI toggle is selected, and if Baseline fails the status is Outside_Limits in every case (never Resilient or Fragile), whichever Failure_Scenario is displayed.

**Validates: Requirements 8.10, 20.5**

### Property 8: Engine determinism

*For any* Board, matrix, and buffer, calling `classifyBoard` twice (and on a deep clone of the inputs) returns deeply equal results, and the inputs are not mutated.

**Validates: Requirements 1.3, 20.1**

### Property 9: Relaxation hint minimality

*For any* Board, matrix, and buffer where `relaxationHint` returns `kind: "relax"`, applying every `byMinutes` increase to the matching anchors' Allowed_Minutes (Critical anchors unchanged) makes Baseline pass. There is exactly one increase per failing Flexible type group. Each `byMinutes` is at least 1, equals the negative of that anchor's Effective_Margin, keeps `allowed + byMinutes` at or below 30, and is no larger than the candidate increase of every other feasible anchor in the same type group (the per-group minimum, with ties broken by Board order). Every increased anchor is Flexible. Reducing any single increase by 1 minute makes Baseline fail. The computation uses the current buffer.

**Validates: Requirements 10.3, 10.4, 10.8, 10.9, 20.6, 20.13**

### Property 10: Hint kind follows the failing set

*For any* Board, matrix, and buffer: a hint exists exactly when the status is Outside_Limits; if the Caregiver or Hospital type group fails Baseline the hint kind is `critical-fails`; otherwise, if a failing Flexible type group has no anchor with a route whose `allowed + increase` is at most 30, the kind is `exceeds-limit` (some anchor of that group has a route) or `no-route` (no anchor of that group has a route) and carries no numeric increase, and the first such group in the order Office, Park decides; otherwise the kind is `relax`. The hint never changes a Critical_Anchor's Allowed_Minutes. A Flexible group that passes through at least one anchor contributes no increase.

**Validates: Requirements 10.1, 10.2, 10.6, 10.7, 10.10, 10.11**

### Property 11: Direction rule and request shape

*For any* valid Board, the commands that `RoutingService` sends to a mocked Location client satisfy: one `CalculateIsolines` command per anchor with `Thresholds.Time` equal to `[allowedMinutes * 60]`, `TravelMode` `Car`, `IsolineGeometryFormat` `Simple`, and `Origin` set (and `Destination` absent) for a Caregiver and `Destination` set (and `Origin` absent) for every other type; at most two `CalculateRouteMatrix` commands, one whose origins are exactly the Caregivers and destinations are the homes, and one whose origins are the homes and destinations are the non-Caregiver anchors; no traffic parameters; all positions are `[lon, lat]`; and the returned `minutes` matrix has one entry per (home, anchor) pair.

**Validates: Requirements 3.4, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 6.6, 6.7, 20.11**

### Property 12: Overlap is contained in every enabled isoline and grows when anchors are removed

*For any* set of anchor polygons and enabled subset, every point of the overlap polygon lies within each enabled anchor's polygon (area of the overlap is at most the smallest enabled polygon area, within a small tolerance), and for enabled sets `S` and `T` with `T` a subset of `S`, the overlap for `S` is contained in the overlap for `T`. Disjoint polygons yield `null`.

**Validates: Requirements 5.4, 5.6**

### Property 13: Live response contains only the allowed fields

*For any* mocked provider output, including extra and unexpected fields, the `RoutingService` result has exactly the keys `isolines` and `minutes`, each isoline has only `anchorIndex` and `polygons`, and no other provider field (distance, route legs, summaries, metadata) appears in the serialised response.

**Validates: Requirements 4.4**

### Property 14: Validation accepts a request if and only if it meets every limit

*For any* generated JSON value (valid boards, boards with 0 to 6 anchors, 0 to 5 homes, out-of-range or non-finite numbers, non-integer or out-of-range minutes, unknown anchor types, labels of 0 to 60 characters, extra fields), `validateBoardRequest` returns `ok: true` exactly when the value has 1 to 5 anchors, 1 to 3 homes, integer `allowedMinutes` from 1 to 30, finite coordinates within range, a known type, labels of at most 40 code points, and no unknown fields. Any value whose serialised size exceeds 65536 bytes is rejected.

**Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 20.8**

### Property 15: Rejection messages never echo input

*For any* invalid request, the rejection message is one of the fixed rule messages and contains no coordinate digits or label text from the input.

**Validates: Requirements 11.8**

### Property 16: Admission never exceeds the limits

*For any* sequence of requests (arbitrary client hashes, idempotency keys, and timestamps within a few hours) applied to the admission model with any configuration where the limits are positive, the number of admitted non-replay requests per client per hour window never exceeds `perClientPerHour`, and the number admitted globally per UTC day never exceeds `globalPerDay`. A denied request leaves the client counter, the global counter, and the idempotency record all unchanged (the three writes are one all-or-nothing transaction), and carries `limit` equal to `client` or `global` and a `resetsAt` at the end of the matching window. Limits come only from configuration.

**Validates: Requirements 12.1, 12.2, 12.3, 12.9, 12.8**

### Property 17: Idempotent replay does not consume counts

*For any* sequence in which an idempotency key is replayed any number of times within 300 seconds, the counters increase at most once for that key, and every replay is admitted. After 300 seconds the same key counts again.

**Validates: Requirements 4.9, 14.6**

### Property 18: Client identity is a salted hash

*For any* IP string and salt, `clientHash` is deterministic, is a 64-character lowercase hex string, does not contain the IP, and differs for different salts. No counter key or log line contains the raw IP.

**Validates: Requirements 12.5**

### Property 19: Counter expiry

*For any* timestamp, every counter item written has `expiresAt` greater than its window end and at most 48 hours after the window end, and every idempotency item has `expiresAt` equal to its creation time plus 300 seconds.

**Validates: Requirements 12.6**

### Property 20: Kill switch

*For any* value of `LIVE_ROUTING_ENABLED` other than the exact string `true` (including unset, empty, `TRUE`, `1`, whitespace), the handler returns HTTP 503 with code `LIVE_ROUTING_DISABLED` and makes no DynamoDB or Location call. The switch is re-read on each request.

**Validates: Requirements 13.1, 13.3, 13.4**

### Property 21: Retry policy

*For any* HTTP status and body, `shouldRetry` is true exactly for 502, 504, and for 503 that is not `LIVE_ROUTING_DISABLED`. For any retry number `n` from 1 to 5, the wait equals `min(8, 2^(n-1))` seconds. For any sequence of failing responses a request makes at most 6 attempts (1 plus 5 retries), keeps the same idempotency key, and never retries 400 or 429.

**Validates: Requirements 13.5, 14.1, 14.2, 14.5**

### Property 22: Saved board round trip and field whitelist

*For any* valid Board, `decodeBoard(encodeBoard(board, name))` yields a Board equal to the original (ignoring client-side ids), the encoded value contains only `version`, `name`, and the user-entered anchor and home fields, and decoding any value that fails validation returns an error.

**Validates: Requirements 7.4, 15.9, 20.9**

### Property 23: Logs contain no coordinates

*For any* Board and any thrown error whose message or properties embed the request coordinates, every log line the handler writes contains no coordinate value from the request, and its keys are exactly `ts`, `outcome`, `anchors`, `homes`, `rateLimit`, and `durationMs`.

**Validates: Requirements 16.1, 16.2, 16.3**

### Property 24: UI reducer respects Board limits

*For any* sequence of add, move, remove, and edit actions, including attempts beyond the limits, the resulting Board always has 0 to 5 anchors, 0 to 3 homes, Allowed_Minutes within 1 to 30, valid coordinates, and labels of at most 40 characters; actions that would exceed a limit leave the state unchanged. A Board is submittable only when it also has at least 1 anchor and 1 home.

**Validates: Requirements 3.2, 11.9**

## Error Handling

| Condition | Where | Response | Frontend behaviour |
|---|---|---|---|
| Wrong HTTP method | route | 405, `Allow: POST` | not applicable |
| `LIVE_ROUTING_ENABLED` not `true` | route | 503 `LIVE_ROUTING_DISABLED`, no AWS call | "Live routing is paused", Sample_Mode kept, no retry |
| Body over 64 KB | route | 413 `BODY_TOO_LARGE` | show message |
| Invalid JSON, unknown field, rule violation | route | 400 with rule code and fixed message, no values echoed | show message, keep state |
| Missing or malformed `Idempotency-Key` | route | 400 | show message |
| Per-client or global limit | route | 429 `RATE_LIMITED` with `limit`, `resetsAt` | stay in or return to Sample_Mode, show which limit and when it resets, no retry |
| DynamoDB unreachable, throttled, access denied, missing salt | route | 503 `RATE_LIMIT_UNAVAILABLE`, no Location call | fall back to Sample_Mode with a message. Because this 503 is not `LIVE_ROUTING_DISABLED`, the Retry_Handler retries it up to 5 times, which is safe because the same idempotency key is sent |
| Location SDK error, timeout, throttling | route | 502 `UPSTREAM_ERROR`, generic body | Retry_Handler retries with backoff, keeps state, then offers "Try again" |
| Amplify cold start or backend wake-up | platform | 502, 503, or 504 | same retry behaviour |
| No route for a pair | engine | `null` minutes | "No route found", that constraint fails; the home is Outside_Limits only if no same-type alternative passes |
| Empty overlap | spatial | `null` polygon | "No overlap", statuses still shown |
| Postgres paused or unreachable | persistence | `DB_UNAVAILABLE` or network error | retry, then "Saving is unavailable"; guest features unaffected |
| Invalid or tampered saved board | codec | decode error | show "Could not load board", keep current Board |
| Unexpected exception | route | 500 generic body, redacted log | generic error message |

Rate-limit counters are incremented before the Location calls, so a failed Location call still consumes one count. Replays with the same idempotency key (retries of one click) do not consume another. This favours cost control over fairness to the user.

## Testing Strategy

### Approach

Both unit tests and property tests are used. Property tests cover the universal rules in the Correctness Properties section. Unit and example tests cover specific scenarios, integration points, and edge cases. Property-based testing is not used for infrastructure setup, headers, UI rendering, migrations, or deployment checks.

### Tooling

- Test runner: Vitest. Property-based testing library: fast-check (`@fast-check/vitest` or plain `fc.assert`). Property-based testing is not implemented from scratch.
- Each property is implemented by a single property test with `numRuns` of at least 100.
- Each property test carries a comment tag in the form **Feature: care-radius-resilience-engine, Property N: <property text>**.
- Component tests: Testing Library with `jest-axe` for accessibility checks. Browser smoke tests: Playwright against the local build or a preview URL.
- AWS clients are mocked (for example with `aws-sdk-client-mock`) and an in-memory DynamoDB fake implements `TransactWriteItems` semantics (all-or-nothing, per-item conditions, cancellation reasons by item index). Automated tests make no live AWS calls (Requirement 20.10). Live checks use the `careradius` profile only in manual runs.

### Property test notes

- Generators: `arbBoard` (1 to 5 anchors of any type, 1 to 3 homes, integer minutes), `arbMatrix` (integers 0 to 60 with occasional `null`), `arbBuffer` (0 to 10), `arbInvalidRequest` (mutations of a valid request: counts, ranges, types, labels, unknown fields, `NaN` and `Infinity`).
- Property 5 uses an independent, deliberately naive oracle written in the test, not a copy of the production code. `arbBoard` must produce repeated types (for example 2 Caregivers and 2 Hospitals, 3 Offices) often enough to exercise type groups, and Property 9 needs boards with 2 to 3 Flexible anchors of one type.
- Example tests for the hint cover the cap rule: a group of two Offices where the smaller increase would exceed 30 but the other is feasible returns the feasible one, and a group where neither is feasible returns `exceeds-limit`.
- Property 12 uses generated convex polygons and a tolerance for floating-point area. It imports Turf dynamically, as production does.
- Property 16 and 17 run the pure `decide` model, and an extra example test runs the DynamoDB adapter against the in-memory fake to check that the three transaction items, their conditions, and the cancellation-reason mapping match the model.
- Property 23 captures `console` output.

### Unit and example tests

- Basemap attribution: a component test mounts `MapView` at widths of 360 px and 1280 px (MapLibre mocked where needed) and asserts that the attribution control is present, not compact, not collapsed, and shows "OpenFreeMap", "OpenMapTiles", and "OpenStreetMap" with links to their sites. A Playwright check at 360 px confirms the text is visible without any click.
- Sample_Board: the slider table in Data Models is checked at buffers 0, 3, 4, 5, and 6 (Prahlad Nagar Resilient to Fragile at 4 and Outside_Limits at 6, Bopal Fragile to Outside_Limits at 3, Chandkheda hint +6 at 0 and `exceeds-limit` at 5). Statuses and margins match the table in Data Models; Sample_Mode shows the synthetic label; toggles and slider work with `fetch` replaced by a function that throws.
- Components: Direction_Rule text, status text plus icon, negative margins, hint wording for each hint kind, "No overlap", "No route found", "Live routing is paused", retry banner text, "Try again" control, progress indicator and disabled button, privacy notice, keyboard operation, accessible names, live-region announcements.
- Route handler: all non-POST methods return 405; every response has `Cache-Control: no-store`; kill switch evaluated per request; DynamoDB failure denies; limit fields in a request body are rejected as unknown.
- Headers: `next.config.ts` `headers()` output contains the required headers, and `connect-src` contains only the application origin, the backend URL, and the OpenFreeMap host (`tiles.openfreemap.org`).
- Hygiene: `package.json` has no Bedrock, LLM, or ML packages; `.gitignore` lists `poc/output/`, `.secrets/`, `.env*`, and `/.amplify/`; no `NEXT_PUBLIC_` variable holds a secret; no AWS key patterns in the repository.
- Migration lint: a test scans `migrations/*.sql` and fails if a table lacks `enable row level security`, grants, or policies using `(select auth.uid())`, or if `using (true)` or `disable row level security` appears.

### Integration and smoke tests

- Playwright: initial load records zero requests to `/api/*`, the backend host, DynamoDB, and Location hosts (Requirements 2.2, 18.8). A build-manifest test confirms the guest chunks exclude `@turf/*`, `@aws-sdk/*`, and `@aws-amplifygen3/*`.
- Local stack (`local run`): save, load, and delete a board; check that RLS hides another user's rows and that deleting a board removes its rows.
- Preview deployment runbook (manual, with user confirmation before any production step): initial load makes no AWS calls; a Live Route Check succeeds with `LIVE_ROUTING_ENABLED=true` and returns 503 otherwise; the sixth request in an hour returns 429 and the app falls back to Sample_Mode; the client-IP header position is confirmed for `TRUSTED_PROXY_HOPS`; Amplify access logs do not contain bodies.
- Viewport check at 360 px width and contrast checks for the three status indicators.
