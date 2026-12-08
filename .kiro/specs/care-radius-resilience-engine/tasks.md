# Implementation Plan: Care Radius Resilience Engine

## Overview

Implementation language: TypeScript (Next.js 16.2+ App Router, Node.js 22.12+), as used in the design. The plan builds a pure, shared engine first, then validation and the bundled Sample_Board, then the guest-mode frontend, then the server pieces (routing service, rate limiter, kill switch, live route), then map and overlap, accessibility, privacy, and security headers. The optional sign-in and PostgreSQL group is kept in its own top-level task and adds no import to the guest path. Deployment to `preview` follows, then verification.

Rules that apply to every task:

- `poc/` is reference only. Do not modify it. Do not copy provider data into the repository.
- Use Amplify Gen 3 only (`aws amplifygen3`, `amplify.jsonc`). Never add `ampx` or `amplify/backend.ts`.
- Automated tests never call AWS. AWS clients are mocked and DynamoDB uses an in-memory fake.
- Property tests use fast-check with `numRuns >= 100` and a tag comment: `Feature: care-radius-resilience-engine, Property N: <text>`.
- Steps that change AWS state (task 18) need the user's approval where stated. Stop and ask before running them.
- Several tasks install packages. Run installs in the task that needs the package, and keep `package-lock.json` consistent.

## Tasks

- [x] 1. Project scaffold
  - [x] 1.1 Scaffold the Next.js project with Amplify Gen 3 configuration
    - Create `package.json` (Node `>=22.12`, `"build": "next build"`), `tsconfig.json`, `next.config.ts` (empty `headers()` placeholder), `app/layout.tsx`, `app/page.tsx` (placeholder), and the `src/` directory skeleton from the design layout
    - Install Next.js 16.2+ (15.5.15+ is the floor), React, MapLibre GL JS, `zod`, `server-only`
    - Write `amplify.jsonc` with `deploy.install = "npm ci"`, `deploy.build = "npx @aws-amplifygen3/adapter-nextjs"`, `deploy.output_directory = ".amplify"`. Task 18.5 reconciles it with the real `create` output
    - Do not add `ampx`, `amplify/backend.ts`, Bedrock, LLM, or ML packages
    - Do not create or modify anything under `poc/`
    - _Requirements: 1.2, 18.1, 18.2, 18.11_

  - [x] 1.2 Configure Vitest, fast-check, Testing Library, and lint guardrails
    - Add `vitest.config.ts` (jsdom for component tests, node for server tests), `fast-check`, `@fast-check/vitest`, `@testing-library/react`, `jest-axe`, `aws-sdk-client-mock`, and a `test` script that runs `vitest --run`
    - Add an ESLint `no-restricted-imports` rule that stops the guest entry (`app/page.tsx`, `src/client/BoardApp.tsx` and its static imports) from importing `@aws-amplifygen3/*`, `@aws-sdk/*`, `@turf/*`, `src/server/*`, and `src/persistence/*`
    - _Requirements: 15.7, 20.1_

  - [x] 1.3 Update `.gitignore`
    - Add `poc/output/`, `.secrets/`, `.env*`, `/.amplify/`, `.next/`, `node_modules/`, and local credential files, keeping existing entries
    - Edit only the root `.gitignore`. Do not touch files under `poc/`
    - _Requirements: 7.6, 17.10_

  - [ ]* 1.4 Write repository hygiene tests
    - Assert `package.json` has no Bedrock, LLM, or ML packages
    - Assert `.gitignore` lists `poc/output/`, `.secrets/`, `.env*`, and `/.amplify/`
    - Assert no `NEXT_PUBLIC_*` variable name or value holds a secret, and no AWS access key pattern appears in source
    - Assert no `ampx` dependency and no `amplify/backend.ts`
    - _Requirements: 1.2, 7.6, 17.1, 17.7, 17.10, 18.11_

- [ ] 2. Pure Resilience_Engine
  - [ ] 2.1 Implement engine types and minute helpers
    - Create `src/engine/types.ts` (`AnchorType`, `Anchor`, `Home`, `Board`, `MinutesMatrix`, `Status`) and `src/engine/minutes.ts` (`estimatedMinutes`, `isDirectionFromAnchor`, `isCritical`)
    - `estimatedMinutes` returns `ceil(seconds / 60)`, and `null` for negative, `NaN`, or infinite input
    - No I/O in `src/engine/`
    - _Requirements: 1.4, 6.4, 20.1_

  - [ ]* 2.2 Write property test for estimated minutes
    - **Property 3: Estimated minutes is the ceiling of seconds over 60**
    - **Validates: Requirements 6.4, 20.7**

  - [ ] 2.3 Implement constraint evaluation
    - Create `src/engine/constraints.ts` with `evaluateConstraint` and `evaluateConstraintSet` using integer arithmetic: `careMargin = allowed - estimated`, `effectiveMargin = allowed - (estimated + buffer)`, `pass` iff `effectiveMargin >= 0`
    - A `null` estimate gives `null` margins and `pass = false`
    - _Requirements: 4.8, 9.1, 9.4, 9.6, 9.8_

  - [ ]* 2.4 Write property test for margin arithmetic
    - **Property 1: Margin arithmetic and constraint pass**
    - **Validates: Requirements 9.1, 9.4, 9.6, 9.8, 20.2**

  - [ ] 2.5 Implement type groups, scenarios, and status classification
    - Create `src/engine/classify.ts` with `evaluateTypeGroups`, `evaluateScenario`, `classifyHome`, and `classifyBoard`
    - Same-type anchors are alternatives. Baseline passes when every type group with an enabled anchor passes. A Failure_Scenario disables exactly one Caregiver or Hospital anchor, and disabling the only anchor of a type fails (Backup_Rule, `reason: "no-backup"`)
    - Return one status per home, `fragileAnchorIds`, and `scenarios`. A Board with no Caregiver or Hospital anchor has no scenarios. Leave `hint` as `null` until task 2.12
    - Scenario set comes from the Board. UI toggles only select which scenario to display
    - _Requirements: 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.10, 8.11, 8.12, 8.13_

  - [ ] 2.12 Implement the Relaxation_Hint and wire it into classification
    - Create `src/engine/hint.ts` with `MAX_ALLOWED = 30`, the `Hint` union (`relax`, `critical-fails`, `exceeds-limit`, `no-route`), and `relaxationHint` following the design algorithm (Critical anchors locked, one increase per failing Flexible group, smallest feasible increase with Board-order ties, order Office then Park, current buffer included)
    - Call it from `classifyHome` for Outside_Limits homes only. Avoid a circular import by sharing group helpers from a small module
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.6, 10.7, 10.8, 10.10, 10.11_

  - [ ]* 2.6 Write property test for status definitions
    - **Property 5: Status matches the definitions**
    - Use an independent naive oracle written in the test. `arbBoard` must often generate repeated anchor types
    - **Validates: Requirements 8.3, 8.4, 8.5, 8.6, 8.7, 8.10, 8.11, 8.12, 8.13, 20.4, 20.12**

  - [ ]* 2.7 Write property test for fragile anchors
    - **Property 6: Fragile anchors are the ones whose disabling fails**
    - **Validates: Requirements 8.8**

  - [ ]* 2.8 Write property test for baseline independence from toggles
    - **Property 7: Baseline ignores toggles and a failing Baseline is never rescued**
    - **Validates: Requirements 8.10, 20.5**

  - [ ]* 2.9 Write property test for delay buffer monotonicity
    - **Property 2: Delay buffer monotonicity**
    - **Validates: Requirements 9.7, 20.3**

  - [ ]* 2.10 Write property test for missing routes
    - **Property 4: No route fails the constraint**
    - **Validates: Requirements 4.8, 8.11**

  - [ ]* 2.11 Write property test for engine determinism
    - **Property 8: Engine determinism**
    - **Validates: Requirements 1.3, 20.1**

  - [ ]* 2.13 Write property test for hint minimality
    - **Property 9: Relaxation hint minimality**
    - Generate boards with 2 to 3 Flexible anchors of one type
    - **Validates: Requirements 10.3, 10.4, 10.8, 10.9, 20.6, 20.13**

  - [ ]* 2.14 Write property test for hint kinds
    - **Property 10: Hint kind follows the failing set**
    - **Validates: Requirements 10.1, 10.2, 10.6, 10.7, 10.10, 10.11**

  - [ ]* 2.15 Write engine unit tests
    - Backup_Rule examples, a Board with no Caregiver or Hospital (Resilient when Baseline passes), same-type alternative passing while a sibling fails, negative Care_Margin
    - Hint cap example: two Offices where the smaller increase exceeds 30 and the other is feasible returns the feasible one, and neither feasible returns `exceeds-limit`
    - _Requirements: 8.11, 8.12, 8.13, 9.2, 10.4, 10.7_

- [ ] 3. Checkpoint - Ensure engine tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Shared validation and wire format
  - [ ] 4.1 Implement validation, limits, and wire types
    - Create `src/validation/limits.ts` (`LIMITS`) and `src/validation/board-schema.ts` (`validateBoardRequest`, `ruleMessage`, `RuleCode`, `WireBoard`, `LiveResponse`)
    - Strict schema (unknown fields rejected), 1 to 5 anchors, 1 to 3 homes, integer minutes 1 to 30, finite in-range coordinates, known types, labels of at most 40 code points, body over 65536 bytes rejected
    - Messages come from a fixed table keyed by `RuleCode` and never echo values. Pure code, usable by client and server
    - _Requirements: 3.6, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_

  - [ ]* 4.2 Write property test for validation
    - **Property 14: Validation accepts a request if and only if it meets every limit**
    - **Validates: Requirements 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 20.8**

  - [ ]* 4.3 Write property test for non-echoing rejections
    - **Property 15: Rejection messages never echo input**
    - **Validates: Requirements 11.8**

- [ ] 5. Sample_Board
  - [ ] 5.1 Create the bundled synthetic Sample_Board
    - Create `src/sample/sample-board.ts` with 5 Ahmedabad anchors (2 Caregiver at 20 min, 2 Hospital at 15 min, 1 Office "Office (Ashram Road)" at 20 min), 3 homes, and the invented integer minutes from the design table (Prahlad Nagar 14, 17, 11, 8, 15; Bopal 26, 12, 13, 22, 14; Chandkheda 12, 24, 10, 17, 26, in the order C1, C2, H1, H2, O)
    - Values are synthetic, not copied from any provider response. The Office anchor gets no failover toggle (only Caregiver and Hospital anchors do)
    - _Requirements: 2.5, 7.5_

  - [ ]* 5.2 Write Sample_Board unit tests
    - At buffer 0: Prahlad Nagar is Resilient, Bopal is Fragile with fragile anchors C2 and H1, Chandkheda is Outside_Limits with a `relax` hint of exactly one increase of 6 minutes on the Office anchor (shown as "Increase Office (Ashram Road) limit by 6 min", 20 + 6 at most 30), and Caregiver and Hospital allowed minutes are unchanged
    - Care_Margin values match the design table, for example Bopal and C1 is -6 and Chandkheda and the Office is -6
    - Slider checks: Prahlad Nagar is Resilient at buffers 0 to 3, Fragile at 4 and 5, and Outside_Limits at 6 with an Office +1 hint. Bopal is Fragile at buffers 0 to 2 and Outside_Limits with `critical-fails` from 3. Chandkheda has Office +9 at buffer 3, +10 at buffer 4, `exceeds-limit` at buffer 5, and `critical-fails` at buffer 6
    - The failover toggle list contains four toggles (C1, C2, H1, H2) and none for the Office anchor
    - _Requirements: 2.5, 8.1, 9.2, 9.4, 10.4_

- [ ] 6. Frontend guest mode
  - [ ] 6.1 Implement the board state reducer
    - Create `src/client/state.ts`: Board, `mode` (`sample` or `live`), `buffer` (0 to 10), `disabledIds`, in-memory `liveData`, request status
    - Add, move, remove, and edit actions respect `LIMITS`. Actions beyond a limit leave state unchanged. Editing the Board clears `liveData` and sets "Board changed, run the live check again". Toggles and slider never clear `liveData`
    - Submittable only with at least 1 anchor and 1 home
    - _Requirements: 3.2, 3.3, 3.6, 4.5, 4.6, 11.9_

  - [ ]* 6.2 Write property test for reducer limits
    - **Property 24: UI reducer respects Board limits**
    - **Validates: Requirements 3.2, 11.9**

  - [ ] 6.3 Build the presentational components
    - `AnchorList` and `HomeList` (type, label max 40, coordinate entry, allowed minutes, Direction_Rule text, add buttons disabled at limits), `ResultsTable` (status text plus icon, Care_Margin per pair including negatives, hint wording per kind, "No route found", fragile anchor list), `FailoverToggles`, `DelaySlider` (native range 0 to 10, step 1), `SampleBanner`, and `StatusRegion`
    - No personal name or medical field anywhere
    - _Requirements: 2.4, 3.2, 3.3, 3.5, 3.6, 4.8, 8.1, 8.8, 8.9, 9.2, 9.3, 10.5, 10.6, 10.7, 10.10, 19.2_

  - [ ] 6.4 Assemble `BoardApp` and the server page shell
    - Create `src/client/BoardApp.tsx` and finish `app/page.tsx` and `app/layout.tsx`. `BoardApp` statically imports only React, MapLibre types, `src/engine`, `src/validation`, `src/sample`, and UI components
    - Render the Sample_Board on load with no login and no network request. Derive results with `classifyBoard` in `useMemo`. Toggles and slider update results with no API call
    - Use the sample matrix only while the Board is the unmodified sample
    - _Requirements: 2.1, 2.2, 2.3, 2.6, 8.2, 9.5, 15.7_

  - [ ]* 6.5 Write component and Sample Mode tests
    - Sample Mode shows the synthetic label, and toggles and slider work with `fetch` replaced by a function that throws
    - Direction_Rule text, status text plus icon, negative margins, and hint wording for each hint kind
    - _Requirements: 2.2, 2.3, 2.4, 3.5, 8.9, 9.2_

  - [ ]* 6.6 Write the guest bundle guardrail test
    - Read the Next.js build manifest and fail if the page's initial chunks contain `@turf/*`, `@aws-sdk/*`, or `@aws-amplifygen3/*`
    - _Requirements: 2.2, 15.7_

- [ ] 7. Retry handler and live client
  - [ ] 7.1 Implement the Retry_Handler
    - Create `src/client/retry.ts` with `MAX_RETRIES = 5`, `backoffSeconds`, `shouldRetry`, and a `retryingFetch` wrapper that sends the same idempotency key on every retry
    - Retry only 502, 504, and 503 that is not `LIVE_ROUTING_DISABLED`. Never retry 400 or 429
    - _Requirements: 13.5, 14.1, 14.2, 14.5, 14.6_

  - [ ]* 7.2 Write property test for retry policy
    - **Property 21: Retry policy**
    - **Validates: Requirements 13.5, 14.1, 14.2, 14.5**

  - [ ] 7.3 Implement the live client and "Run Live Route Check" control
    - Create `src/client/live-client.ts`, loaded with dynamic `import()` on click. One `crypto.randomUUID()` key per click. Validate the Board locally before sending
    - Add `LiveCheckButton` with the privacy notice (coordinates are sent to Amazon Location Service and not stored), a progress indicator, and a disabled state while running
    - Show "Waking up the backend, retry N of 5" while retrying and a "Try again" control after the last failure, keeping Board, toggles, slider, and mode
    - On 200 switch to Live_Mode. On 429 stay in or return to Sample_Mode and show which limit and when it resets. On `LIVE_ROUTING_DISABLED` show "Live routing is paused". On other errors show the message and keep prior state. On `RATE_LIMIT_UNAVAILABLE` fall back to Sample_Mode
    - _Requirements: 4.1, 4.2, 4.5, 4.7, 4.9, 12.4, 12.7, 13.2, 14.3, 14.4, 14.6, 16.7, 19.7_

  - [ ]* 7.4 Write live client tests
    - Mocked `fetch` for 200, 400, 429, 503 disabled, 503 other, 502, and 504 sequences
    - One idempotency key per click and per retry sequence, state kept across retries, and button disabled while in progress
    - _Requirements: 4.7, 4.9, 12.4, 13.2, 14.3, 14.4, 14.6, 19.7_

- [ ] 8. Routing service
  - [ ] 8.1 Implement the Routing_Service
    - Create `src/server/routing-service.ts` (marked `import "server-only"`) using `@aws-sdk/client-geo-routes`, region `ap-south-1`, default credential chain
    - One `CalculateIsolines` per anchor (`Origin` for Caregiver, `Destination` otherwise, `Thresholds.Time = [allowedMinutes * 60]`, `TravelMode: "Car"`, `IsolineGeometryFormat: "Simple"`). At most two `CalculateRouteMatrix` calls (Caregivers to homes, homes to non-Caregivers), with `RoutingBoundary: { Unbounded: true }`. No traffic parameters. Positions are `[lon, lat]`
    - Convert durations with `estimatedMinutes`. Missing, errored, or non-finite cells become `null`. Return only `{ isolines, minutes }` with `minutes[home][anchor]`. Map SDK errors to a generic upstream error without echoing the SDK message
    - Use the `careradius` profile only when `AWS_PROFILE` is set
    - _Requirements: 3.4, 4.3, 4.4, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 6.4, 6.6, 6.7, 18.3, 18.4_

  - [ ]* 8.2 Write property test for direction and request shape
    - **Property 11: Direction rule and request shape**
    - Use mocked AWS clients only
    - **Validates: Requirements 3.4, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 6.6, 6.7, 20.11**

  - [ ]* 8.3 Write property test for response field whitelist
    - **Property 13: Live response contains only the allowed fields**
    - **Validates: Requirements 4.4**

  - [ ]* 8.4 Write routing service unit tests
    - SDK error maps to a generic upstream error, missing `Duration` becomes `null`, matrix is skipped when a direction has no anchors, and region is `ap-south-1`
    - _Requirements: 4.8, 6.7, 18.3, 20.10_

- [ ] 9. Rate limiter, client identity, and kill switch
  - [ ] 9.1 Implement configuration and the Kill_Switch
    - Create `src/server/config.ts` (`RATE_LIMIT_PER_IP_HOUR` default 5, `RATE_LIMIT_GLOBAL_DAY` default 100, `RATE_LIMIT_TABLE`, `TRUSTED_PROXY_HOPS` default 1, invalid values fall back to defaults) and `src/server/kill-switch.ts` (`process.env.LIVE_ROUTING_ENABLED === "true"`, read inside the call, never at module load)
    - Limits are never read from request input
    - _Requirements: 12.8, 13.1, 13.3, 13.4_

  - [ ] 9.2 Implement the pure admission model
    - Create `src/server/rate-limiter.ts` with `RlConfig`, `RlState`, `Decision`, `decide`, `hourWindow`, `dayWindow` (UTC windows), TTL calculation (counter `expiresAt` within 48 hours of window end, idempotency `expiresAt` = created + 300 s), and `resetsAt`
    - A denied request leaves the client counter, global counter, and idempotency record unchanged. A replay within 300 s is admitted without a new count
    - _Requirements: 12.1, 12.2, 12.3, 12.6, 12.9, 14.6_

  - [ ] 9.6 Implement client identity
    - Create `src/server/client-ip.ts` (take the `x-forwarded-for` entry `TRUSTED_PROXY_HOPS` from the right, missing IP maps to the shared `unknown` bucket) and `clientHash` (HMAC-SHA-256 with `IP_HASH_SALT`, 64-char lowercase hex, `node:crypto`)
    - A missing salt makes the live endpoint fail closed. No raw IP is stored or logged
    - _Requirements: 12.5, 17.6_

  - [ ]* 9.3 Write property test for admission limits
    - **Property 16: Admission never exceeds the limits**
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.9, 12.8**

  - [ ]* 9.4 Write property test for idempotent replay
    - **Property 17: Idempotent replay does not consume counts**
    - **Validates: Requirements 4.9, 14.6**

  - [ ]* 9.5 Write property test for counter expiry
    - **Property 19: Counter expiry**
    - **Validates: Requirements 12.6**

  - [ ]* 9.7 Write property test for client hashing
    - **Property 18: Client identity is a salted hash**
    - **Validates: Requirements 12.5**

  - [ ] 9.8 Implement the DynamoDB adapter
    - In `src/server/admission.ts`, build one `TransactWriteItems` call with three items: `Put` idempotency (`attribute_not_exists(pk) OR expiresAt < :now`), `Update` client counter (`ADD n :1`, condition `attribute_not_exists(n) OR n < :limit`), `Update` global counter (same shape with the cap)
    - Map `CancellationReasons` by index: item 0 failed means replay (admit with no new count), item 1 means client limit, item 2 means global limit. Any other error returns a `RATE_LIMIT_UNAVAILABLE` denial
    - Keys: `C#<clientHash>#<yyyymmddhh>`, `G#<yyyymmdd>`, `I#<clientHash>#<idemKey>`. Use `ap-south-1`
    - _Requirements: 12.1, 12.2, 12.3, 12.5, 12.6, 12.7, 14.6, 17.3_

  - [ ]* 9.9 Write the in-memory DynamoDB fake and adapter tests
    - Fake implements all-or-nothing `TransactWriteItems`, per-item conditions, and cancellation reasons by index
    - A denied request changes none of the client counter, global counter, and idempotency record. Adapter transaction items, conditions, and reason mapping match the pure model. DynamoDB failure denies
    - _Requirements: 12.1, 12.7, 20.10, 20.14_

- [ ] 10. Checkpoint - Ensure server-side core tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Live check route
  - [ ] 11.1 Implement the handler and `POST /api/live-check`
    - Create `src/server/handler.ts` and `app/api/live-check/route.ts`. Export only `POST`. Other methods return 405 with `Allow: POST`
    - Check order: kill switch (503 `LIVE_ROUTING_DISABLED`, no AWS call), body size (413 above 65536 bytes, measured before parsing), JSON parse and `validateBoardRequest` (400 with rule message), `Idempotency-Key` must be a UUID (400), rate limit (429 `RATE_LIMITED` with `limit` and `resetsAt`, or 503 `RATE_LIMIT_UNAVAILABLE`), then `RoutingService.run` (502 `UPSTREAM_ERROR` on provider failure)
    - Every response, including errors, sets `Cache-Control: no-store`. Provider data is not logged or cached. Accept a logger through a dependency that defaults to a no-op until task 14.1
    - _Requirements: 4.3, 4.4, 7.2, 7.3, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 12.2, 12.3, 12.7, 13.1, 13.3, 17.11_

  - [ ]* 11.2 Write kill switch property test and handler example tests
    - **Property 20: Kill switch**
    - Example tests: non-POST methods return 405, every response has `Cache-Control: no-store`, DynamoDB failure denies with no Location call, limit fields in a body are rejected as unknown, validation failures make no AWS call
    - **Validates: Requirements 11.7, 12.7, 13.1, 13.3, 13.4, 17.11**

- [ ] 12. Map, isolines, and overlap
  - [ ] 12.1 Implement the Spatial_Engine
    - Create `src/spatial/overlap.ts`: union each enabled anchor's polygons, intersect all with Turf (`@turf/turf`), return `null` when empty
    - Loaded only with dynamic `import()`
    - _Requirements: 5.4, 5.5, 5.6_

  - [ ]* 12.2 Write property test for overlap
    - **Property 12: Overlap is contained in every enabled isoline and grows when anchors are removed**
    - Use generated convex polygons and an area tolerance
    - **Validates: Requirements 5.4, 5.6**

  - [ ] 12.3 Implement `MapView`
    - Create `src/client/map/` with MapLibre GL JS, the OpenFreeMap basemap (`NEXT_PUBLIC_BASEMAP_STYLE_URL`, default OpenFreeMap Liberty, host `tiles.openfreemap.org`), click to add, drag to move, and remove for anchors and homes
    - Separate layers for each anchor isoline and the overlap polygon, each with a show or hide control. Basemap loads make no AWS call
    - Add a MapLibre `AttributionControl` with `compact: false` and a custom attribution "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" with links to OpenFreeMap, OpenMapTiles, and OpenStreetMap. Never remove it, hide it with CSS, or collapse it by default at any width from 360 px
    - _Requirements: 3.1, 3.2, 3.7, 3.8, 5.7_

  - [ ] 12.4 Wire map, isolines, and overlap into `BoardApp`
    - Render `MapView` in `BoardApp`. On live data, dynamically import the Spatial_Engine and compute the overlap from isolines in memory. Toggling an anchor recomputes overlap on the client with no API call
    - Show "No overlap" for an empty intersection while still showing every home's status
    - _Requirements: 4.5, 4.6, 5.4, 5.5, 5.6, 5.7_

  - [ ]* 12.6 Write basemap attribution tests
    - Mount `MapView` at widths of 360 px and 1280 px (MapLibre mocked where needed) and assert the attribution control is present, not compact, not collapsed, and shows "OpenFreeMap", "OpenMapTiles", and "OpenStreetMap" with links to their sites
    - Playwright check at 360 px confirms the attribution text is visible without any click
    - _Requirements: 3.7, 3.8_

  - [ ]* 12.5 Write map and overlap UI tests
    - "No overlap" with statuses still shown, layers toggle independently, and no `fetch` call on anchor toggle
    - _Requirements: 5.5, 5.6, 5.7_

- [ ] 13. Accessibility
  - [ ] 13.1 Implement keyboard, ARIA, contrast, and responsive layout
    - Every control (failover toggles, slider, "Run Live Route Check") operable by keyboard, with accessible names and exposed state
    - Announce status changes from toggles and the slider in the `aria-live="polite"` `StatusRegion`
    - Status colours meet WCAG 2.2 AA contrast and are paired with text and icon. Layout works from 360 px width. The table view carries the same information as the map
    - _Requirements: 8.9, 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7_

  - [ ]* 13.2 Write accessibility tests
    - `jest-axe` checks, keyboard operation of toggles, slider, and live check button, accessible names, live-region announcements, and a 360 px layout check
    - _Requirements: 19.1, 19.3, 19.4, 19.6_

- [ ] 14. Privacy and logging
  - [ ] 14.1 Implement the logger and wire it into the handler
    - Create `src/server/log.ts`: one JSON line per request with exactly `ts`, `outcome`, `anchors`, `homes`, `rateLimit` (`admit`, `client`, `global`, `unavailable`, `n/a`), `durationMs`
    - Log errors by `name` and AWS HTTP status only. A `redact` function removes coordinate-like numbers from any logged string. Never log request bodies. Add no analytics that receives coordinates
    - _Requirements: 7.2, 16.1, 16.2, 16.3, 16.4, 16.5_

  - [ ]* 14.2 Write property test for log content
    - **Property 23: Logs contain no coordinates**
    - Capture `console` output
    - **Validates: Requirements 16.1, 16.2, 16.3**

- [ ] 15. Security headers
  - [ ] 15.1 Implement headers in `next.config.ts`
    - `async headers()` for all routes: `Content-Security-Policy` (per design outline, `connect-src` limited to `'self'`, the backend URL only when the backend is enabled, and the OpenFreeMap host `tiles.openfreemap.org`), `Strict-Transport-Security: max-age=63072000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY` with `frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`
    - Inline only non-sensitive build-time values through `NEXT_PUBLIC_*`
    - _Requirements: 17.7, 17.8, 17.9_

  - [ ]* 15.2 Write header tests
    - `headers()` output contains every required header, and `connect-src` contains only the application origin, the backend URL, and the OpenFreeMap host
    - _Requirements: 17.8, 17.9_

- [ ] 16. Checkpoint - Ensure guest path and live route tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 17. Optional sign-in and PostgreSQL persistence (separate from the guest path)
  - This group is optional for the product. Skipping it does not affect Guest Mode or deployment. Nothing in the guest chunk graph may import it. Its code is loaded only after the user clicks "Sign in"
  - [ ] 17.1 Implement the board codec
    - Create `src/persistence/board-codec.ts` with `encodeBoard` (only `version`, `name`, and user-entered anchor and home fields) and `decodeBoard` (validates with the `validateBoardRequest` rules and returns an error on failure)
    - _Requirements: 7.4, 15.9_

  - [ ]* 17.2 Write property test for the saved board round trip
    - **Property 22: Saved board round trip and field whitelist**
    - **Validates: Requirements 7.4, 15.9, 20.9**

  - [ ] 17.3 Initialize the Gen 3 backend and write the migration
    - Run `aws amplifygen3 local init --type fullstack`. The user starts `aws amplifygen3 local run` in their own terminal (long-running)
    - Create the migration with `aws amplifygen3 local migration create --description "create boards"` and write the SQL for `boards`, `board_anchors`, and `board_homes` per the design: `owner_id text not null default auth.uid()`, check constraints, indexes, RLS enabled, grants to `authenticated` only, and select, insert, update, delete policies using `(select auth.uid())`. Child inserts require a parent board owned by the caller. Cascade deletes
    - Inline only `AMPLIFY_BACKEND_URL` and `AMPLIFY_BACKEND_PUBLISHABLE_KEY` in `next.config.ts` `env`. Never expose a secret key
    - Schema changes only through `migrations/`. Apply with `local migration apply` against the local stack only
    - _Requirements: 15.3, 15.4, 15.5, 15.6, 15.10_

  - [ ]* 17.4 Write the migration lint test
    - Scan `migrations/*.sql` and fail if a table lacks `enable row level security`, grants, or policies using `(select auth.uid())`, or if `using (true)` or `disable row level security` appears
    - _Requirements: 15.4, 15.5_

  - [ ] 17.5 Implement auth and the board store
    - Create `src/persistence/auth.ts` and `src/persistence/board-store.ts` using `createClient(url, publishableKey)`. List, save, load, and delete named Boards. No session restore at page load
    - Wrap calls with `retryingFetch`. On failure show "Saving is unavailable" and keep every non-persistence feature working. Show "Could not load board" for a tampered saved board and keep the current Board
    - _Requirements: 14.1, 15.2, 15.6, 15.8, 15.9, 15.10_

  - [ ] 17.6 Wire the optional sign-in UI
    - Add an optional "Sign in" action, never shown as a prerequisite, and a saved-boards panel. Load `src/persistence` only through dynamic `import()` after the click. The initial page load makes no Auth or PostgreSQL request
    - _Requirements: 2.2, 2.6, 15.1, 15.2, 15.7, 15.8_

  - [ ]* 17.7 Write persistence tests
    - Component tests: sign-in is optional, "Saving is unavailable" appears when the backend fails, guest features keep working
    - Against the local stack: save, load, and delete a board, RLS hides another user's rows, and deleting a board removes its child rows
    - _Requirements: 2.6, 15.1, 15.2, 15.8, 15.10_

- [ ] 18. Amplify deploy to preview
  - Order is role first. Do not run any AWS-changing command in this task without the stated approval. Never deploy with `-e production` without the user's explicit confirmation
  - [ ] 18.1 Write least-privilege IAM and table definition files
    - Create `infra/trust.template.json` (principal `amplifygen3.amazonaws.com`, conditions `aws:SourceAccount` and `aws:SourceArn = arn:aws:amplifygen3:<region>:<account>:app/careradius/environment/<env>`), `infra/perms.template.json` (baseline log and cache statements, DynamoDB `UpdateItem`, `PutItem`, `GetItem` on the single `careradius-rate-limits` table ARN, `geo-routes:CalculateIsolines`, `geo-routes:CalculateRouteMatrix`, `geo-routes:CalculateRoutes`), and `infra/rate-limit-table.json` (pk `S`, on-demand, TTL attribute `expiresAt`, `ap-south-1`)
    - Placeholders only. No account IDs, keys, or secrets in the repository. Add `amplifygen3:Connect` and `signin:CreateOAuth2Token` only if task 17 is used
    - _Requirements: 17.1, 17.3, 17.4, 17.5_

  - [ ]* 18.2 Write least-privilege policy tests
    - Assert the DynamoDB actions are exactly the three item actions on one table ARN, Location actions are exactly the three listed, no `*` action, no `PowerUserAccess`, and the trust policy has the account and ARN conditions
    - _Requirements: 17.3, 17.4_

  - [ ] 18.3 Implement the deploy preflight script
    - Create `scripts/deploy.mjs`: check Node is 22.12 or later, run `aws amplifygen3 app list` to verify credentials, run `npm run build`, then run `aws amplifygen3 deploy`. With no environment given, deploy to `preview`
    - `-e production` requires an explicit confirmation (interactive prompt, plus a `--confirm-production` flag for non-interactive use) and is refused otherwise
    - _Requirements: 18.2, 18.5, 18.6, 18.7_

  - [ ]* 18.4 Write deploy script tests
    - Argument parsing with the command runner mocked: default is `preview`, production is refused without confirmation, build failure stops before deploy, and a failed credential check stops the run
    - _Requirements: 18.5, 18.6, 18.7_

  - [ ] 18.5 Provision role, table, app, and variables (needs user approval first)
    - STOP and ask the user to approve `--role-permissions-mode full`, which changes the environment's permissions model. Do not continue without a clear yes
    - After approval and `aws amplifygen3 app list`: create the preview role with `aws iam create-role` and `put-role-policy`, create the table and TTL with `aws dynamodb create-table` and `update-time-to-live`, then `aws amplifygen3 create --name careradius --role-permissions-mode full`, `env edit --role-arn <role> --env preview`, and `integration connect custom --name careradius_rate_limits --arn <table-arn> --integ-env-var RATE_LIMIT_TABLE=careradius-rate-limits -e preview`
    - Reconcile `amplify.jsonc` with the real `create` output, keeping its output
    - Set `LIVE_ROUTING_ENABLED`, `RATE_LIMIT_PER_IP_HOUR`, and `RATE_LIMIT_GLOBAL_DAY` with `var set -e preview`. Generate `IP_HASH_SALT` with a CSPRNG and set it with `var set IP_HASH_SALT --secret -e preview` from stdin. Never put it on a command line or commit it
    - Do not delete the CLI-created `PowerUserAccess` roles without separate user approval. Create production roles and variables only when the user confirms production
    - _Requirements: 12.8, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 18.1_

  - [ ] 18.6 Deploy to the Preview_Environment
    - Run `node scripts/deploy.mjs` with no environment, after task 19.3 passes. Confirm the deploy output shows `preview`
    - _Requirements: 18.1, 18.5, 18.6_

  - [ ] 18.7 Deploy to production (only on explicit user confirmation)
    - Ask the user whether to deploy to production after preview checks pass. If the user does not explicitly confirm, skip this task and report it as not done
    - If confirmed, run `node scripts/deploy.mjs -e production --confirm-production`. A destructive migration waits for the same confirmation
    - _Requirements: 18.7_

- [ ] 19. Verification
  - [ ] 19.1 Write the Playwright smoke test
    - Initial load records zero requests to `/api/*`, the backend host, DynamoDB hosts, and Amazon Location hosts, with Sample_Board rendered and no login
    - Run against the local build with the live route mocked. No live AWS call
    - _Requirements: 2.1, 2.2, 18.8_

  - [ ] 19.2 Write the preview verification script
    - Create `scripts/verify-preview.mjs` taking the preview URL. Check: security headers present, `GET` on `/api/live-check` returns 405, a bad body returns 400, with `LIVE_ROUTING_ENABLED=true` a valid Board returns 200 with `Cache-Control: no-store` and only `isolines` and `minutes`, with it not `true` the route returns 503 `LIVE_ROUTING_DISABLED`, and exceeding the hourly limit returns 429
    - The script sends a few requests and reports pass or fail per check. It never prints coordinates
    - _Requirements: 13.1, 17.8, 17.11, 18.9, 18.10_

  - [ ] 19.3 Run the full local suite and build
    - Run `npm run test`, lint, and `npm run build`. Fix failures. Confirm no live AWS call occurs in tests
    - _Requirements: 18.5, 20.10_

  - [ ] 19.4 Verify the preview deployment
    - Run `node scripts/verify-preview.mjs <preview-url>`. Run the Playwright smoke test against the preview URL. Confirm the sixth request in an hour returns 429 and the app falls back to Sample_Mode
    - Confirm the client-IP position for `TRUSTED_PROXY_HOPS` against real request headers, and that Amplify access and firewall logs do not contain bodies. Changing `LIVE_ROUTING_ENABLED` needs a new deployment to preview, which is allowed. Report results and any failures to the user
    - _Requirements: 12.4, 12.7, 16.4, 18.8, 18.9, 18.10_

- [ ] 20. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP.
- Each task references specific requirements for traceability.
- Property tests validate universal correctness properties. Unit tests validate examples and edge cases.
- Task 17 (sign-in and PostgreSQL) is separate from the guest path and can be skipped as a whole.
- Task 18 has approval gates: `full` role-permissions mode needs the user's approval, and production needs explicit confirmation.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4", "2.1"] },
    { "id": 3, "tasks": ["2.2", "2.3", "4.1", "7.1", "9.1", "9.2", "9.6"] },
    { "id": 4, "tasks": ["2.4", "2.5", "4.2", "4.3", "7.2", "8.1", "9.3", "9.4", "9.5", "9.7", "9.8", "17.1", "18.1"] },
    { "id": 5, "tasks": ["2.12", "5.1", "6.1", "8.2", "8.3", "8.4", "9.9", "17.2", "18.2", "18.3"] },
    { "id": 6, "tasks": ["2.6", "2.7", "2.8", "2.9", "2.10", "2.11", "2.13", "2.14", "2.15", "5.2", "6.2", "6.3", "11.1", "12.1", "15.1", "18.4"] },
    { "id": 7, "tasks": ["6.4", "11.2", "12.2", "12.3", "14.1", "15.2", "17.3"] },
    { "id": 8, "tasks": ["6.5", "7.3", "12.6", "14.2", "17.4", "17.5"] },
    { "id": 9, "tasks": ["7.4", "12.4"] },
    { "id": 10, "tasks": ["6.6", "12.5", "13.1"] },
    { "id": 11, "tasks": ["13.2", "17.6"] },
    { "id": 12, "tasks": ["17.7", "18.5", "19.1", "19.2"] },
    { "id": 13, "tasks": ["19.3"] },
    { "id": 14, "tasks": ["18.6"] },
    { "id": 15, "tasks": ["19.4"] },
    { "id": 16, "tasks": ["18.7"] }
  ]
}
```
