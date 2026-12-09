# Design Document

## Overview

The redesign changes only the Client presentation, adds one server route, and adds client-side comparison. Code language: TypeScript (the workspace's dominant language). Engine and live-check logic are untouched. Before writing `app/api/search-place/route.ts`, the implementer reads `node_modules/next/dist/docs/` for the installed route handler conventions, as `AGENTS.md` requires.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    BA[BoardApp] --> Strip[StepStrip]
    BA --> Map[MapView + fitToPins]
    BA --> CHC[CompareHomesCard]
    BA --> Tabs[Tabs]
    Tabs --> T1[WhatIfTab]
    Tabs --> T2[HomesHelpersTab + PlaceSearch]
    Tabs --> T3[SaveCompareTab]
    T3 -. dynamic import .-> P[persistence]
  end
  T2 -- submit only --> SR[/api/search-place/]
  SR --> N[Nominatim]
```

Key decisions:

- **Single copy source**: `src/client/components/copy.ts` holds every renamed label and the Status_Label map, so components and tests share one source.
- **Pure helpers**: query validation, sanitization, throttling, tab navigation, credential validation, comparison, and bounds are pure functions, so they are property-testable.
- **No new packages**: tabs, throttle, and comparison use plain React and the platform `fetch`/`AbortController`.
- **Lazy persistence**: `SaveCompareTab` and the sign-in control call `import("../../persistence/...")` only after the tab opens or Sign in is selected.

## Components and Interfaces

### Copy and status labels (`copy.ts`)

```ts
export const STATUS_LABEL: Record<EngineStatus, string> = {
  Resilient: "Safe (Backup ready)",
  Fragile: "At Risk (Only 1 helper left)",
  Outside_Limits: "Too Far (Over time limit)",
};
export const RESULT_COLUMNS = ["Home", "Result", "Time left (minutes)", "Only 1 helper?", "What to fix"] as const;
```

`labels.ts` keeps `anchorName`/`homeName`; its direction text is reworded in plain English. Engine status values stay unchanged.

### Step strip

`StepStrip.tsx` renders an ordered list with the three required sentences under the header.

### Tabs (`Tabs.tsx`)

```ts
export type TabId = "whatif" | "homes" | "save";
export function nextTab(current: number, key: string, count: number): number; // ArrowRight/Left wrap, Home/End
```

Each tab has `id`, `aria-selected`, `aria-controls`, and `tabIndex` (0 for selected, -1 otherwise). The panel has `role="tabpanel"` and `aria-labelledby`. Default is `whatif`.

### Homes & Helpers

`HomeCards.tsx` and `HelperCards.tsx` replace the wide lists. Normal view: Name, Type, Max Minutes. Longitude and latitude `CoordinateField` inputs sit in `<details><summary>Edit GPS coordinates</summary>`. Limits come from `src/validation/limits.ts`.

### Search route (`app/api/search-place/route.ts`)

```ts
export interface PlaceResult { label: string; lon: number; lat: number }
export function parseQuery(raw: string | null): string | null;   // trimmed, 2..100 else null
export function sanitizePlaces(upstream: unknown): PlaceResult[]; // <=5, finite ranges, label <=200
export function createThrottle(now: () => number, minGapMs: number): () => boolean;
export function createIpLimiter(now: () => number, max: number, windowMs: number): (ip: string) => boolean;
export async function GET(req: Request): Promise<Response>;
```

Flow: parse query (400 on null) → per-IP limiter (429) → upstream throttle of 1 request per 1000 ms per instance (429) → `fetch` to Nominatim with the fixed User-Agent and `AbortSignal.timeout(6000)` → sanitize → JSON with `Cache-Control: no-store`. Any thrown error or non-OK upstream returns the friendly busy message. The route never calls `console.*` with the query or coordinates. Limiter state is module-level memory and independent of the DynamoDB limiter. CSP is unchanged because the browser only calls the same origin.

### Place search UI (`PlaceSearch.tsx`)

A form with label "Find any area", the required placeholder, and a privacy line ("Your search text is sent to OpenStreetMap."). The component fetches only in the submit handler. Results list shows "+ Add as Home" and "+ Add as Helper". Limit handling uses a pure `addPlace(board, place, kind)` returning `{ board, message? }`.

### Map fit (`MapView.tsx`)

```ts
export function boundsOf(pins: { lon: number; lat: number }[]): [[number, number], [number, number]] | null;
```

A `fitToPins(map, pins)` helper calls `map.fitBounds(bounds, { padding: 48, maxZoom: 13 })` when `typeof map.fitBounds === "function"`. BoardApp triggers it after a place is added, not only on first load. Attribution stays `compact: false`.

### Credentials (`validateCredentials.ts`)

```ts
export function validateCredentials(email: string, password: string): string | null;
```

Bounds match Better Auth defaults in the installed `@aws-amplifygen3/auth-js` (min 8, max 128) and the existing `auth.ts` cap of 128. Messages: invalid email, "Password must be at least 8 characters.", "Password must be at most 128 characters." Errors render in an element with `role="alert"`. Provider errors map to fixed friendly text.

### Compare (`compare.ts`, `CompareCard.tsx`, `CompareHomesCard.tsx`)

```ts
export type MinutesBasis = "sample" | "live" | "none";
export interface BoardSummaryView { homes: number; helpers: number; maxMinutes: number[]; homeNames: string[];
  counts: { safe: number; atRisk: number; tooFar: number } | null; basis: MinutesBasis }
export function summarizeBoard(board: Board, minutes: Minutes | null, basis: MinutesBasis): BoardSummaryView;
```

`summarizeBoard` calls the existing engine `classify`. Saved boards store no minutes, so the saved side uses sample minutes only when the saved board's places match the sample data. Otherwise `counts` is `null` and the card says no travel times were available and compares structure only. The current side uses the current mode's minutes. The basis label is always visible. "Compare" uses `loadBoard()` into separate component state, so the active reducer state is unchanged until "Switch to this board" dispatches the load action. "Close compare" clears the comparison state.

## Data Models

No database or migration change. New client types: `PlaceResult`, `BoardSummaryView`, `MinutesBasis`, `TabId`. Comparison state is `{ name: string; board: Board } | null` in the Save & Compare tab.

## Error Handling

- Search 400: the form shows a short "Type at least 2 letters" message. The route returns `{ error }` with 400.
- Search 429, timeout, or upstream error: show "Place search is busy right now. You can also tap anywhere on the map to place a pin."
- Limit reached: show the limit message and a remove-one-first hint; Board unchanged.
- Auth failure: fixed friendly message; no provider text.
- Missing map methods: skip fit silently.

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Status label mapping is total and distinct

For any Engine status value, `STATUS_LABEL` returns a non-empty label, and for any two different statuses the labels differ.

**Validates: Requirements 1.7**

### Property 2: Query validation boundary

For any string, `parseQuery` returns the trimmed string if and only if its trimmed length is between 2 and 100, and returns null otherwise.

**Validates: Requirements 2.1, 2.2**

### Property 3: Sanitization output is bounded and clean

For any upstream JSON value, `sanitizePlaces` returns at most 5 items, and each item has exactly the keys `label`, `lon`, `lat`, with `label` length at most 200, `lon` finite in [-180, 180], and `lat` finite in [-90, 90].

**Validates: Requirements 2.5, 2.6, 2.7**

### Property 4: Upstream throttle spacing

For any non-decreasing sequence of request times, the times at which the throttle allows an upstream call are at least 1000 ms apart.

**Validates: Requirements 2.11**

### Property 5: Per-IP limiter bound

For any sequence of requests from one IP within one window, the number of allowed requests does not exceed the configured maximum.

**Validates: Requirements 2.12, 2.13**

### Property 6: No query or coordinate logging

For any search query, a route invocation with a mocked upstream makes no `console` call whose arguments contain the query or any returned coordinate.

**Validates: Requirements 2.10**

### Property 7: Adding a place respects limits

For any Board and Place_Result, `addPlace` as Home grows the Home list by exactly 1 when it has fewer than 3 Homes and otherwise returns the Board unchanged with a limit message; the same holds for Helpers with the limit 5.

**Validates: Requirements 3.4, 3.5, 3.6**

### Property 8: Bounds contain all pins

For any non-empty list of pins, `boundsOf` returns a box that contains every pin, and returns null for an empty list.

**Validates: Requirements 3.7**

### Property 9: Tab navigation wraps

For any current tab index and any key among ArrowRight, ArrowLeft, Home, and End, `nextTab` returns an index in [0, count-1] that equals the wrap-around successor, wrap-around predecessor, first, or last index respectively.

**Validates: Requirements 4.3, 4.4**

### Property 10: Credential validation

For any email and password strings, `validateCredentials` returns null if and only if the email is well formed and the password length is between 8 and 128, and any returned message never contains provider error text.

**Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**

### Property 11: Comparison counts are consistent

For any Board and minutes, when `summarizeBoard` returns counts, Safe plus At Risk plus Too Far equals the number of Homes, and when minutes are absent the counts are null with basis "none".

**Validates: Requirements 6.5, 6.6, 6.7**

### Property 12: Compare does not change the active Board

For any active Board and any Saved_Board, starting and closing a comparison leaves the active Board equal to its value before the comparison.

**Validates: Requirements 6.3, 6.9**

## Testing Strategy

- **Property tests** (fast-check, already in the repo): Properties 1-12, at least 100 iterations each, tagged `Feature: careradius-ux-redesign, Property N: <text>`.
- **Unit and component tests**: updated copy assertions, tab ARIA wiring and keyboard use, password rule text and `role="alert"` errors, search UI add flows with mocked `fetch`, map-fit call with a mock map, Compare_Card rendering, Search_Route 400 and timeout cases with mocked `fetch`.
- **Existing guards kept**: jest-axe 0 violations, guest-bundle test, `tests/infra-policy.test.ts`, 360px no-overflow check, and `e2e/smoke.spec.ts` zero-`/api/*` and zero-AWS assertion on load.
- **Not property-tested**: layout balance, deploy, and the Preview check use smoke and e2e tests.
