# CareRadius architecture

This document describes how CareRadius is built, where each responsibility lives in the code, and why. Every path below exists in this repository.

## 1. System boundaries and data flows

CareRadius is one Next.js app (App Router) deployed on AWS Amplify Gen 3 in `ap-south-1`. It has four flows. Only the first runs on page load.

### 1.1 Guest Sample Mode (browser only)

- `app/page.tsx` renders `src/client/BoardApp.tsx`, which starts from the bundled synthetic board in `src/sample/sample-board.ts` (5 helpers and 3 homes in Ahmedabad, with invented drive-time minutes).
- `src/engine/` classifies every home. It is pure TypeScript with no I/O:
  - `constraints.ts`: a helper is on time when `estimated + traffic delay <= allowed minutes`. A missing route never passes.
  - `groups.ts`: helpers of the same type are alternatives. A type group passes when at least one enabled helper of that type is on time.
  - `classify.ts`: **Resilient** ("Safe") when every type group passes and still passes with any single Caregiver or Hospital removed; **Fragile** ("At Risk") when it passes now but some single removal breaks it; **Outside_Limits** ("Too Far") when it fails now.
  - `hint.ts`: for "Too Far" homes, the smallest limit increase that would fix it, or a note that no limit change helps.
  - `minutes.ts`: drive seconds become minutes with `ceil(seconds / 60)`. Caregiver routes run helper to home; all other types run home to helper.
- What-if controls (`FailoverToggles.tsx`, `DelaySlider.tsx`, the scenario buttons in `BoardApp.tsx`) only change client state and re-run the engine. They make no network request.
- `e2e/smoke.spec.ts` loads the page in a real browser and fails if any request goes to `/api/*`, the Amplify backend host, DynamoDB, Amazon Location or any `amazonaws.com` host.

### 1.2 Live check: `POST /api/live-check`

Triggered only by "Check Real Drive Times" (or the compare card's live-check buttons). `app/api/live-check/route.ts` calls `handleLiveCheck` in `src/server/handler.ts`, which runs these steps in order and stops at the first failure:

1. **Kill switch** (`kill-switch.ts`): 503 `LIVE_ROUTING_DISABLED` unless `LIVE_ROUTING_ENABLED` is exactly `true`. No AWS call is made.
2. **Body size**: 413 above 64 KiB, checked against `Content-Length` and the actual byte length.
3. **Validation** (`src/validation/board-schema.ts`): 1 to 5 helpers, 1 to 3 homes, valid types, coordinates in range, 1 to 30 max minutes, labels up to 40 characters. Error messages never echo input.
4. **Idempotency key**: the `Idempotency-Key` header must be a UUID. The client sends one key per click and reuses it on retries.
5. **Client identity** (`client-ip.ts`): the entry `TRUSTED_PROXY_HOPS` from the right of `x-forwarded-for` (default 1) is HMAC-SHA-256 hashed with `IP_HASH_SALT`. A missing salt fails closed with 503.
6. **Admission** (`admission.ts`, model in `rate-limiter.ts`): one DynamoDB `TransactWriteItems` on table `careradius-rate-limits`:
   - `I#<hash>#<key>`: idempotency record, 5-minute TTL. A repeat of the same key is admitted without counting again.
   - `C#<hash>#<yyyymmddhh>`: per-client hourly counter, conditional `ADD` below `RATE_LIMIT_PER_IP_HOUR`.
   - `G#<yyyymmdd>`: global daily counter, conditional `ADD` below `RATE_LIMIT_GLOBAL_DAY`.
   - Cancellation reasons map to 429 with `limit` (`client` or `global`) and `resetsAt`. Any other DynamoDB failure is 503 `RATE_LIMIT_UNAVAILABLE`.
7. **Routing** (`routing-service.ts`): Amazon Location Service Geo-Routes in `ap-south-1`, one `CalculateIsolines` per helper (threshold = that helper's max minutes, car; origin for Caregivers, destination for other types) and at most two `CalculateRouteMatrix` calls (Caregivers to homes, homes to other helpers), all in parallel. Only `isolines` and `minutes` are returned (`Cache-Control: no-store`). Provider errors become 502 `UPSTREAM_ERROR` without the SDK message.

Back in the browser, `src/client/live-client.ts` retries 502, 503 and 504 up to 5 times (backoff 1, 2, 4, 8, 8 s; never for `LIVE_ROUTING_DISABLED`). `state.ts` keeps the response in memory, the same engine classifies the homes, and `src/spatial/overlap.ts` (Turf, loaded on demand) computes the "Safest overlap (all helpers reach)" polygon on the client. If the board was edited while the check ran, the result is discarded.

### 1.3 Area search: `GET /api/search-place`

Triggered only when the user submits the "Find any area" form. `app/api/search-place/route.ts` delegates to `src/server/search-place/index.ts`:

1. `q` is trimmed and must be 2 to 100 characters (400 otherwise).
2. Optional `viewbox=west,south,east,north` must be 4 finite numbers in lon/lat range with non-zero area. Valid values are rounded to 4 decimals; anything else is ignored.
3. A per-client limit (10 requests per minute) and a global throttle (1 upstream request per second) run in memory per server instance and return 429 with a friendly message.
4. Nominatim is called with a fixed `User-Agent`, a 6-second timeout, `limit=5`, and the `viewbox` without `bounded=1`.
5. The response is sanitized to at most 5 `{ label, lon, lat }` items with `Cache-Control: no-store`. Timeouts and upstream errors return 503 with the same friendly message. Nothing is logged.

In the browser, `PlaceSearch.tsx` sends the current map bounds (or the board area padded by 0.25 degrees), shows the full address with a Haversine distance badge from `src/client/geo.ts`, and adds a place with a short 2-part label. `addPlace` and `inferHelperType` in `src/client/state.ts` pick Hospital (20 min), Office (30 min) or Caregiver (20 min) from the place name.

### 1.4 Persistence: sign-in and saved boards

- Optional. The "Save & Compare" tab loads `SavedBoardsPanel.tsx` through `React.lazy`, and that panel loads `src/persistence/*` through dynamic `import()`. The guest bundle never contains it (`tests/guest-bundle.test.ts`; the ESLint rule in `eslint.config.mjs` forbids static imports from the client).
- `src/persistence/auth.ts` uses the Amplify Gen 3 auth client (`@aws-amplifygen3/auth-js`) for email and password sign-in. Passwords must be 8 to 128 characters, checked in the browser before any request (`src/client/components/credentials.ts`).
- `src/persistence/board-store.ts` reads and writes three tables from `migrations/20261209110621_create_boards.sql`: `boards`, `board_anchors`, `board_homes`. It never sends `owner_id`; the column defaults to `auth.uid()`.
- `src/persistence/board-codec.ts` stores places and limits only. Drive times and reach zones are never saved.
- Compare (`src/client/components/CompareCard.tsx`, logic in `src/client/compare.ts`) renders in the main column. Saved-board live times are held in component state only.

## 2. Architecture decision records

### ADR-01: Zero-AWS-on-load Sample Mode

- **Context:** The audience is families and reviewers who open a link once. Paid routing calls on every page view would cost money for anonymous traffic and slow the first view.
- **Decision:** Ship a synthetic sample board with precomputed minutes and score it in the browser with the same engine used for live data. Live routing is a deliberate click.
- **Trade-off / guardrail:** Sample times are invented and labelled "Synthetic sample data". `e2e/smoke.spec.ts` asserts zero `/api/*` and AWS requests on load; `tests/guest-bundle.test.ts` asserts the built `/` page chunks contain no `@aws-sdk/*`, `@aws-amplifygen3/*` or `@turf/*` code; the ESLint `no-restricted-imports` rule blocks static imports of server, persistence and Turf code from `src/client/`.

### ADR-02: Server-side proxy with DynamoDB atomic rate limiting

- **Context:** Geo-Routes calls are billed per request and need AWS credentials. Abuse from one client, or a spike from many, must not run up cost.
- **Decision:** The browser calls only same-origin API routes. The server uses the Amplify compute role, never browser credentials. Each live check is admitted by one conditional DynamoDB transaction that updates a per-client hourly counter and a global daily counter, plus a 5-minute idempotency record so retries of one click count once. Client IPs are HMAC-SHA-256 hashed with `IP_HASH_SALT`; raw IPs are never stored.
- **Trade-off / guardrail:** One extra DynamoDB write per admitted call. The limiter fails closed: a missing salt or any DynamoDB error returns 503 rather than calling Geo-Routes. Limits come from `RATE_LIMIT_PER_IP_HOUR` and `RATE_LIMIT_GLOBAL_DAY` (code defaults 5 and 100; preview and production run 20 and 200). The client position in `x-forwarded-for` (`TRUSTED_PROXY_HOPS`, default 1) was checked against forged headers on preview but not yet confirmed from a second network. Property tests: `tests/server/rate-limiter.admission.property.test.ts`, `rate-limiter.expiry.property.test.ts`, `rate-limiter.idempotent.property.test.ts`, `client-hash.property.test.ts`.

### ADR-03: Ephemeral in-memory live comparisons (no route caching in Postgres)

- **Context:** Users want to compare a current board with a saved one using live drive times. Storing provider route results would mean persisting Amazon Location output.
- **Decision:** Saved boards store only places, types and limits (`board-codec.ts`). Live minutes and polygons are kept in React state for the current tab. In Compare, a saved board at the same places (rounded coordinates and same helper types) reuses the current board's live matrix through `reuseMinutes` in `src/client/compare.ts`, so no extra call is made. Otherwise the user can click "Check live times for this saved board", and the result stays in the compare card's state.
- **Trade-off / guardrail:** Reloading the page loses live times and a new check is needed. Max-minute limits do not block reuse because they do not change drive times.

### ADR-04: Postgres row-level security for saved boards

- **Context:** Saved boards are per user. A bug in application code must not expose one user's boards to another.
- **Decision:** `migrations/20261209110621_create_boards.sql` enables RLS on all three tables, revokes everything from `anon` and `public`, grants only to `authenticated`, and keys every policy on `(select auth.uid()) = owner_id`. Inserts and updates of anchors and homes also require the parent board to belong to the caller. `owner_id` defaults to `auth.uid()` and is never sent by the client.
- **Trade-off / guardrail:** `tests/migration-lint.test.ts` statically checks the SQL (RLS on every table, `(select auth.uid())` in every policy, no `anon` or `public` grants, no secrets). It does not execute the policies against a database. The Amplify `aws amplifygen3 db lint` check has not been run on the deployed environments (see the security notes in [DEPLOYMENT.md](DEPLOYMENT.md)).

### ADR-05: Viewport-biased OpenStreetMap search without hard bounding

- **Context:** A place name like "Bopal" can match several cities. Strict bounding to the map view would hide results in other cities the user may want.
- **Decision:** Send the map view as a Nominatim `viewbox` without `bounded=1`, so nearby results rank first and other cities still appear. Show the full address and a Haversine distance badge so far-away matches stand out. The server throttles to 1 upstream request per second; the UI pauses the Search button for 1.1 s after each search.
- **Trade-off / guardrail:** The in-memory limits are per server instance, not shared. Search text goes to OpenStreetMap, and the UI says so under the search box. `tests/server/search-place.test.ts` covers validation, viewbox handling, sanitizing, throttling, per-client 429, timeouts and no logging.

### ADR-06: Privacy-first observability and security headers

- **Context:** Requests carry home and caregiver coordinates. Logs and caches are common leak paths.
- **Decision:** The live-check handler writes exactly one JSON line per request through a whitelist (`ts`, `outcome`, `anchors`, `homes`, `rateLimit`, `durationMs`); `formatLogLine` also redacts any decimal number in the outcome. Error summaries keep only the error name and HTTP status. The search route logs nothing. `src/server/security-headers.ts` sets CSP, HSTS, `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy` on every path, and both API routes send `Cache-Control: no-store`.
- **Trade-off / guardrail:** The CSP allows `'unsafe-inline'` for scripts and styles (Next.js inline runtime scripts, MapLibre inline styles); `connect-src` is limited to self, the Amplify backend origin and OpenFreeMap tiles. `src/server/log.property.test.ts` checks that log lines never contain coordinates or bodies; `src/server/security-headers.test.ts` checks every header.

## 3. Verification and guardrail matrix

Counts at the time of writing: **372 Vitest tests in 60 files** (two Vitest projects: `component` on jsdom, `server` on Node) and **3 Playwright tests in 2 spec files**.

| Guarantee | Enforced by |
|---|---|
| Engine is deterministic and does not mutate input | `src/engine/determinism.test.ts` (property) |
| Status definitions, fragile helpers, traffic-delay monotonicity, missing routes, hint minimality and kinds | `src/engine/*.test.ts`, including `classify.status.property.test.ts`, `monotonic.test.ts`, `hint.minimality.test.ts` |
| Request validation and non-echoing errors | `src/validation/board-schema.property.test.ts`, `board-schema.nonecho.property.test.ts` |
| Reducer limits (5 helpers, 3 homes) and adding searched places | `src/client/state.limits.property.test.ts`, `state.addPlace.property.test.ts` |
| Rate limiter admission, expiry and idempotent replay; salted client hashing | `tests/server/rate-limiter.*.property.test.ts`, `client-hash.property.test.ts`, `admission.test.ts` |
| Geo-Routes request direction and response field whitelist | `tests/server/routing-direction.property.test.ts`, `routing-whitelist.property.test.ts` |
| Handler order, kill switch, error codes | `tests/server/handler.test.ts` |
| Logs hold no coordinates or bodies | `src/server/log.property.test.ts` |
| CSP and security headers | `src/server/security-headers.test.ts`; live check via `scripts/verify-preview.mjs` |
| Accessibility (WCAG AA, `jest-axe`, keyboard use) and 360 px layout rules | `src/client/BoardApp.a11y.test.tsx`, `Tabs.test.tsx`, `StepStrip.test.tsx`, component tests |
| Basemap attribution always visible and not collapsed | `src/client/map/MapView.attribution.test.tsx`, `e2e/attribution.spec.ts` |
| Zero AWS and zero `/api` requests on load | `e2e/smoke.spec.ts`, `tests/guest-bundle.test.ts` |
| RLS rules in the SQL migration | `tests/migration-lint.test.ts` |
| Least-privilege IAM templates and table definition | `tests/infra-policy.test.ts` |
| Saved-board codec round trip and field whitelist; persistence error handling | `src/persistence/board-codec.property.test.ts`, `persistence.test.ts` (mocked backend) |
| Compare counts, drive-time diffs, matrix reuse | `src/client/compare.property.test.ts`, `CompareCard.test.tsx`, `SavedBoards.compare.test.tsx` |
| Deploy and verify scripts | `tests/deploy-script.test.ts`, `tests/verify-preview.test.ts` |
| No secrets, AWS keys or LLM packages in the repo | `tests/repo-hygiene.test.ts` |

All tests stub the network: no test calls AWS or Nominatim. Playwright aborts any `amazonaws.com` request and mocks `/api/live-check`.
