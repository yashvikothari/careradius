# Implementation Plan: CareRadius UX Redesign

## Overview

Each sub-task fits one sub-agent. Language: TypeScript. Do not modify `migrations/`, `infra/`, or `poc/`. Do not weaken the CSP, RLS, or the `/api/live-check` rate limit. Add no npm packages. Keep `src/engine` and the live-check server logic unchanged in behavior. Never deploy to production. Before writing any route handler, read the relevant guide in `node_modules/next/dist/docs/` (per `AGENTS.md`). Property tests use fast-check with at least 100 runs and the tag `Feature: careradius-ux-redesign, Property N: <text>`.

## Tasks

- [x] 1. Plain-English copy and status labels
  - [x] 1.1 Create `src/client/components/copy.ts` and apply the new labels
    - Add `STATUS_LABEL` and `RESULT_COLUMNS` and use them in `ResultsTable`, `StatusRegion`, and anywhere statuses show.
    - Rename "Anchors", "Failover: turn an anchor off", "Delay buffer", "Run Live Route Check", and "Isoline: ..." per Requirement 1 in `AnchorList`, `FailoverToggles`, `DelaySlider`, `LiveCheckButton`, `labels.ts`, `BoardApp.tsx`, and `MapView.tsx` text.
    - Keep status icons and WCAG AA colors. Do not change engine status values.
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 1.10_

  - [x] 1.2 Update client tests to the new copy and add the status label property test
    - Update `BoardApp.test.tsx`, `BoardApp.a11y.test.tsx`, `BoardApp.map.test.tsx`, `SavedBoards.test.tsx`, `live-client.test.tsx`, and any other client test asserting old text.
    - **Property 1: Status label mapping is total and distinct**
    - **Validates: Requirements 1.7**
    - _Requirements: 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.9, 7.3_

- [x] 2. Three-step strip and balanced layout
  - [x] 2.1 Add `StepStrip.tsx` under the header and rebalance the layout
    - Render the three required sentences as an ordered list in `BoardApp.tsx`.
    - Adjust `app/globals.css` so the left column (Map and Results) and right column are balanced with no 360px horizontal overflow.
    - _Requirements: 1.1, 4.11_

  - [x] 2.2 Write tests for the strip and layout
    - Assert the three sentences render and the page has no horizontal overflow class or style at 360px.
    - _Requirements: 1.1, 4.11_

- [x] 3. Accessible tabs
  - [x] 3.1 Create `src/client/components/Tabs.tsx` with `nextTab`
    - Implement `role="tablist"`, `tab`, `tabpanel`, `aria-selected`, `aria-controls`, roving `tabIndex`, and ArrowLeft/ArrowRight/Home/End handling with wrap-around.
    - _Requirements: 4.1, 4.3, 4.4_

  - [x] 3.2 Write tests for tabs
    - Component test for ARIA wiring and keyboard use with `@testing-library/user-event`.
    - **Property 9: Tab navigation wraps**
    - **Validates: Requirements 4.3, 4.4**
    - _Requirements: 4.1, 4.3, 4.4_

  - [x] 3.3 Wire the three tabs into `BoardApp.tsx`
    - Tab 1 "Test What-If" (default): `FailoverToggles`, `DelaySlider`, and a "What the colors mean" legend.
    - Tab 2 "Homes & Helpers": existing `HomeList` and `AnchorList` for now.
    - Tab 3 "Save & Compare": `SavedBoardsPanel` at the top. Load the persistence modules only through dynamic `import()` when this tab opens or Sign in is selected.
    - Keep the guest-bundle test and the zero-AWS and zero-`/api/*` load tests green.
    - _Requirements: 4.2, 4.5, 4.9, 4.10, 7.6_

- [x] 4. Homes & Helpers cards
  - [x] 4.1 Replace the lists with compact cards and a GPS details block
    - Show Name, Type, and Max Minutes in the normal view for up to 3 Homes and 5 Helpers.
    - Put longitude and latitude inputs inside `<details><summary>Edit GPS coordinates</summary>` (collapsed by default).
    - _Requirements: 4.6, 4.7, 4.8_

  - [x] 4.2 Write tests for the cards
    - Assert normal fields, collapsed details, limit-based Add button state, and `jest-axe` 0 violations.
    - _Requirements: 4.6, 4.7, 4.8_

- [x] 5. Search route
  - [x] 5.1 Create `app/api/search-place/route.ts`
    - Read the Next.js route handler docs in `node_modules/next/dist/docs/` first.
    - Implement `parseQuery`, `sanitizePlaces`, `createThrottle` (1 upstream request per second per instance), `createIpLimiter` (in-memory), and `GET` per the design.
    - Use the fixed User-Agent, a 6-second timeout, `Cache-Control: no-store`, the friendly busy message, and no logging of the query or coordinates.
    - Do not touch the DynamoDB limiter, `infra/`, or the CSP.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13, 2.17_

  - [x] 5.2 Write tests for the route with a mocked `fetch` and no network
    - Cover 400 cases, sanitized fields, timeout and upstream error message, no-store header, user-agent and URL, throttle, and per-IP 429.
    - **Property 2: Query validation boundary**
    - **Property 3: Sanitization output is bounded and clean**
    - **Property 4: Upstream throttle spacing**
    - **Property 5: Per-IP limiter bound**
    - **Property 6: No query or coordinate logging**
    - **Validates: Requirements 2.1, 2.2, 2.5, 2.6, 2.7, 2.10, 2.11, 2.12, 2.13**
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.8, 2.9, 7.1_

- [x] 6. Search UI and map refit
  - [x] 6.1 Add `PlaceSearch.tsx`, `addPlace`, `boundsOf`, and `fitToPins`
    - Put the "Find any area" form with the required placeholder and the one-line OpenStreetMap privacy notice in the Homes & Helpers tab and above the map.
    - Fetch `/api/search-place?q=` only on submit. Show "+ Add as Home" and "+ Add as Helper" per result and the limit messages with a remove-one-first hint.
    - After adding, call `fitToPins` with padding 48 and `maxZoom: 13`, guarded when `fitBounds` is missing. Keep attribution `compact: false`.
    - _Requirements: 2.14, 2.15, 2.16, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 6.2 Write tests for the search UI
    - Mock `fetch`. Cover add Home, add Helper, both limit messages, the map fit call (and a map mock without `fitBounds`), the privacy notice, and no request on page load.
    - **Property 7: Adding a place respects limits**
    - **Property 8: Bounds contain all pins**
    - **Validates: Requirements 3.4, 3.5, 3.6, 3.7**
    - _Requirements: 2.14, 2.15, 2.16, 3.1, 3.3, 3.8, 7.2_

- [x] 7. Visible password rules
  - [x] 7.1 Add `validateCredentials` and update `SavedBoardsPanel.tsx`
    - Confirm bounds 8 to 128 (Better Auth defaults in `@aws-amplifygen3/auth-js`, matching the cap in `src/persistence/auth.ts`).
    - Show "Password must be 8 to 128 characters." under Password. Validate before any request and show `role="alert"` messages. Map provider failures to fixed friendly text.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6_

  - [x] 7.2 Write tests for password and email rules
    - Assert the help text, each error message, no request on invalid input, and no raw provider text.
    - **Property 10: Credential validation**
    - **Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 7.2_

- [x] 8. Save & Compare
  - [x] 8.1 Implement comparison logic and cards
    - Add `compare.ts` (`summarizeBoard`), `CompareCard.tsx`, and `CompareHomesCard.tsx` (below the map).
    - Add a "Compare" button per saved board that calls `loadBoard()` into separate state without replacing the active Board. Add "Switch to this board" and "Close compare".
    - Label the Minutes_Basis. When no minutes exist for the saved board, compare structure only and say so. Use the existing engine only. Make no database schema change. Keep Save, Load, and Delete working.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.9, 6.10, 6.11_

  - [x] 8.2 Write tests for comparison
    - Cover the card text, Safe / At Risk / Too Far counts, the no-minutes message, switch, close, and unchanged active Board on Compare.
    - **Property 11: Comparison counts are consistent**
    - **Property 12: Compare does not change the active Board**
    - **Validates: Requirements 6.3, 6.5, 6.6, 6.7, 6.9**
    - _Requirements: 6.1, 6.2, 6.4, 6.8, 6.10, 7.2_

- [x] 9. Align the old spec wording
  - [x] 9.1 Update labels in `.kiro/specs/care-radius-resilience-engine/requirements.md` and `design.md`
    - Replace old UI label wording with the new copy from Requirement 1. Change only label and status wording. Do not edit that spec's `tasks.md` and do not run its task 18.7.
    - Run `validate_spec_format` on both files.
    - _Requirements: 7.9_

- [x] 10. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Full verification
  - [x] 11.1 Update `e2e/smoke.spec.ts` for the new copy
    - Keep the assertions of zero `/api/*` requests and zero AWS requests on initial load. Add a check that the 3 tabs render.
    - _Requirements: 7.5_

  - [x] 11.2 Run all checks and fix failures
    - Run `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and `npm run test:e2e`. Fix every failure without weakening a test or a constraint. Confirm `tests/infra-policy.test.ts`, the guest-bundle test, and jest-axe still pass.
    - _Requirements: 7.4, 7.6_

- [x] 12. Preview redeploy (never production)
  - [x] 12.1 Redeploy the preview
    - Run `node scripts/deploy.mjs` with no env argument, `AWS_PROFILE=careradius`, and region `ap-south-1`. Do not deploy to production.
    - _Requirements: 7.7_

  - [x] 12.2 Verify the preview and stop
    - Confirm `https://preview-bcfb--careradius.amplify.app` returns HTTP 200. Run `e2e/smoke.spec.ts` with `E2E_BASE_URL` set to that URL and confirm it passes. Report results and stop.
    - _Requirements: 7.8_

## Notes

- No task is optional. Every test task is required.
- Each task references specific requirements for traceability.
- This workflow only creates planning artifacts. Open this file and select "Start task" to execute.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "3.1", "5.1", "9.1"] },
    { "id": 1, "tasks": ["1.2", "2.1", "3.2", "5.2"] },
    { "id": 2, "tasks": ["2.2", "3.3"] },
    { "id": 3, "tasks": ["4.1", "7.1"] },
    { "id": 4, "tasks": ["4.2", "6.1", "7.2"] },
    { "id": 5, "tasks": ["6.2", "8.1"] },
    { "id": 6, "tasks": ["8.2"] },
    { "id": 7, "tasks": ["11.1"] },
    { "id": 8, "tasks": ["11.2"] },
    { "id": 9, "tasks": ["12.1"] },
    { "id": 10, "tasks": ["12.2"] }
  ]
}
```
