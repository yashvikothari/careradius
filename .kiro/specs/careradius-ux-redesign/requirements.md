# Requirements Document

## Introduction

This feature redesigns the CareRadius client for plain-English copy, worldwide place search, a three-tab right column, visible password rules, and a client-side Save & Compare flow. The engine in `src/engine`, the persistence schema, and the server live-check logic keep their current behavior. The Next.js version in this repository has breaking changes, so implementers read `node_modules/next/dist/docs/` before writing any route handler.

### Non-Negotiable Constraints

- The work does not modify `migrations/`, `infra/`, or `poc/`.
- The work does not weaken the Content Security Policy in `next.config.ts`, the row level security policies, or the rate limiting on `/api/live-check`.
- The work keeps the guarantee of zero AWS requests and zero `/api/*` requests on initial page load.
- The work adds no new npm packages.
- The work never deploys to production. Task 18.7 of the spec `care-radius-resilience-engine` stays not run.
- The 360px mobile view has no horizontal overflow.
- The jest-axe suite reports 0 violations.
- The OpenFreeMap attribution uses `compact: false` and stays always visible.

## Glossary

- **Client**: The Next.js browser application rooted at `src/client/BoardApp.tsx`.
- **Board**: The set of Homes and Helpers plus What-If settings shown in the Client.
- **Home**: A place whose access to Helpers is evaluated. A Board holds at most 3 Homes.
- **Helper**: A caregiver, hospital, office, or park place (the engine type Anchor). A Board holds at most 5 Helpers.
- **Engine**: The code in `src/engine` that classifies each Home.
- **Status_Label**: Display text for an Engine status: "Safe (Backup ready)", "At Risk (Only 1 helper left)", or "Too Far (Over time limit)".
- **Search_Route**: The server route `GET /api/search-place` in `app/api/search-place/route.ts`.
- **Nominatim**: The OpenStreetMap geocoding service at `https://nominatim.openstreetmap.org`.
- **Place_Result**: A sanitized object `{ label, lon, lat }` returned by the Search_Route.
- **Search_Box**: The "Find any area" form in the Homes & Helpers tab.
- **Tab_Panel_Set**: The three-tab right column made of "Test What-If", "Homes & Helpers", and "Save & Compare".
- **Persistence_Module**: The code in `src/persistence/*`, loaded only through dynamic `import()`.
- **Saved_Board**: A Board stored through the Persistence_Module.
- **Compare_Card**: The side-by-side card that compares the current Board with a Saved_Board.
- **Compare_Homes_Card**: The "Compare your homes" card shown below the map.
- **Minutes_Basis**: The source of travel minutes used for a comparison: sample minutes, live minutes of the current mode, or none.
- **Preview**: The deployment at `https://preview-bcfb--careradius.amplify.app`.

## Requirements

### Requirement 1: Plain-English copy

**User Story:** As a family member, I want plain everyday wording, so that I can use the tool without technical knowledge.

#### Acceptance Criteria

1. THE Client SHALL render a three-step strip under the header with the text "1. Search any area or tap the map to add Homes and Helpers (Caregivers / Hospitals).", "2. Try \"What if?\" (turn off a helper or add traffic delay).", and "3. Click \"Check Real Drive Times\" for live road routes, then Save & Compare plans."
2. THE Client SHALL replace the label "Anchors" with "Helpers (Caregivers, Hospitals, etc.)".
3. THE Client SHALL replace the label "Failover: turn an anchor off" with "What if someone cannot come?".
4. THE Client SHALL replace the label "Delay buffer" with "Extra traffic delay".
5. THE Client SHALL replace the label "Run Live Route Check" with "Check Real Drive Times".
6. THE Client SHALL replace each label that starts with "Isoline:" with the same text starting with "Reach zone:".
7. THE Client SHALL display the Engine status Resilient as "Safe (Backup ready)", Fragile as "At Risk (Only 1 helper left)", and Outside_Limits as "Too Far (Over time limit)".
8. THE Client SHALL keep the existing status icons and WCAG AA color contrast for each Status_Label.
9. THE Client SHALL name the results table columns "Home", "Result", "Time left (minutes)", "Only 1 helper?", and "What to fix".
10. THE Client SHALL use user-facing sentences that a reader at a 4th-grade level can understand.

### Requirement 2: Worldwide place search

**User Story:** As a family member, I want to search for any area in the world, so that I can place Homes and Helpers without knowing coordinates.

#### Acceptance Criteria

1. WHEN the Search_Route receives a request whose trimmed `q` parameter has 2 to 100 characters, THE Search_Route SHALL query Nominatim at `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&q=` followed by the URL-encoded query.
2. IF the trimmed `q` parameter is missing, shorter than 2 characters, or longer than 100 characters, THEN THE Search_Route SHALL respond with HTTP status 400 and make no upstream request.
3. THE Search_Route SHALL send the User-Agent header `CareRadius/1.0 (+https://preview-bcfb--careradius.amplify.app)` on every upstream request.
4. THE Search_Route SHALL abort an upstream request that exceeds 6 seconds.
5. THE Search_Route SHALL return at most 5 Place_Result objects, each containing only `label`, `lon`, and `lat`.
6. THE Search_Route SHALL discard any upstream item whose longitude is not a finite number in [-180, 180] or whose latitude is not a finite number in [-90, 90].
7. THE Search_Route SHALL cap each `label` at a fixed maximum length of 200 characters.
8. THE Search_Route SHALL set the response header `Cache-Control: no-store`.
9. IF the upstream request times out, fails, or returns a non-success status, THEN THE Search_Route SHALL return the message "Place search is busy right now. You can also tap anywhere on the map to place a pin."
10. THE Search_Route SHALL write no search text and no coordinates to logs.
11. THE Search_Route SHALL send at most 1 upstream request per second per server instance.
12. THE Search_Route SHALL apply an in-memory per-IP request limit that is independent of the DynamoDB rate limit used by `/api/live-check`.
13. IF a request exceeds the per-IP limit or the upstream throttle, THEN THE Search_Route SHALL respond with HTTP status 429 and the busy message from criterion 9.
14. THE Client SHALL send a search request only when the user submits the Search_Box form.
15. THE Client SHALL send no request to the Search_Route during page load.
16. THE Search_Box SHALL show a one-line notice that the search text is sent to OpenStreetMap.
17. THE Client SHALL keep the `connect-src` directive of the CSP unchanged and call the Search_Route on the same origin.

### Requirement 3: Add searched places

**User Story:** As a family member, I want to add a searched place as a Home or Helper, so that I can build my Board quickly.

#### Acceptance Criteria

1. THE Search_Box SHALL display the label "Find any area" and the placeholder "Search any area, e.g. South Bopal, Ahmedabad".
2. THE Search_Box SHALL appear in the Homes & Helpers tab and above the map.
3. WHEN search results are shown, THE Client SHALL show the buttons "+ Add as Home" and "+ Add as Helper" on each result.
4. IF the Board already has 3 Homes, THEN WHEN the user selects "+ Add as Home", THE Client SHALL leave the Board unchanged and show a message that the 3-Home limit is reached with a hint to remove one first.
5. IF the Board already has 5 Helpers, THEN WHEN the user selects "+ Add as Helper", THE Client SHALL leave the Board unchanged and show a message that the 5-Helper limit is reached with a hint to remove one first.
6. WHEN the user adds a searched place within the limits, THE Client SHALL add exactly one Home or Helper with the Place_Result coordinates.
7. WHEN the user adds a searched place, THE Client SHALL fit the map to all current pins with padding and a maximum zoom of 13.
8. IF the map object lacks the required fit method, THEN THE Client SHALL skip the fit without throwing an error.

### Requirement 4: Three-tab right column

**User Story:** As a family member, I want the right column in three tabs, so that I can find each task without scrolling a long page.

#### Acceptance Criteria

1. THE Tab_Panel_Set SHALL expose `role="tablist"`, `role="tab"`, and `role="tabpanel"` with `aria-selected` and `aria-controls` set on each tab.
2. WHEN the Client loads, THE Tab_Panel_Set SHALL select the tab "Test What-If".
3. WHEN the user presses ArrowRight or ArrowLeft on a tab, THE Tab_Panel_Set SHALL move focus and selection to the next or previous tab and wrap at the ends.
4. WHEN the user presses Home or End on a tab, THE Tab_Panel_Set SHALL select the first or last tab.
5. THE "Test What-If" tab SHALL contain the What-If toggles, the "Extra traffic delay" slider, and a "What the colors mean" legend.
6. THE "Homes & Helpers" tab SHALL contain the Search_Box and compact cards for up to 3 Homes and up to 5 Helpers.
7. THE "Homes & Helpers" cards SHALL show Name, Type, and Max Minutes in the normal view.
8. THE "Homes & Helpers" cards SHALL place longitude and latitude inputs inside a collapsed `<details>` element whose `<summary>` reads "Edit GPS coordinates".
9. THE "Save & Compare" tab SHALL show the saved boards at the top of the tab.
10. THE Client SHALL load the Persistence_Module through dynamic `import()` only when the user opens the "Save & Compare" tab or selects Sign in.
11. THE Client SHALL arrange the left column (Map and Results) and the right column without large blank areas at widths of 360px, 768px, and 1280px.

### Requirement 5: Password rules

**User Story:** As a new user, I want to see the password rules and get clear errors, so that I can sign up without guessing.

#### Acceptance Criteria

1. THE Client SHALL show the text "Password must be 8 to 128 characters." under the Password field.
2. WHEN the user submits the sign-in or sign-up form, THE Client SHALL validate the email format and the password length before sending any request.
3. IF the email format is invalid, THEN THE Client SHALL show an error with `role="alert"` and send no request.
4. IF the password has fewer than 8 characters, THEN THE Client SHALL show the error "Password must be at least 8 characters." with `role="alert"` and send no request.
5. IF the password has more than 128 characters, THEN THE Client SHALL show the error "Password must be at most 128 characters." with `role="alert"` and send no request.
6. IF an authentication call fails, THEN THE Client SHALL show a fixed friendly message and omit the raw provider error text.

### Requirement 6: Save and compare

**User Story:** As a family member, I want to compare a saved plan with my current plan, so that I can choose the better one.

#### Acceptance Criteria

1. THE "Save & Compare" tab SHALL keep the Save, Load, and Delete actions working.
2. THE "Save & Compare" tab SHALL show a "Compare" button next to each Saved_Board.
3. WHEN the user selects "Compare", THE Client SHALL read the Saved_Board with `loadBoard()` and keep the active Board unchanged.
4. WHEN a Saved_Board is loaded for comparison, THE Client SHALL show a Compare_Card titled "Current Board" beside "Saved Board (\"<name>\")".
5. THE Compare_Card SHALL show the count of Safe, At Risk, and Too Far Homes, the number of Homes, the number of Helpers, the maximum time limits, and the Home list for each Board.
6. WHERE sample minutes or live minutes exist for the Board, THE Compare_Card SHALL compute the status counts with the Engine and name the Minutes_Basis in a visible label.
7. IF no minutes exist for the Saved_Board, THEN THE Compare_Card SHALL compare structure only and state that no travel times were available.
8. WHEN the user selects "Switch to this board", THE Client SHALL replace the active Board with the Saved_Board.
9. WHEN the user selects "Close compare", THE Client SHALL remove the Compare_Card and keep the active Board unchanged.
10. THE Client SHALL show the Compare_Homes_Card directly below the map with the status of each Home on the current Board.
11. THE Client SHALL store no new fields in the database schema for comparison.

### Requirement 7: Verification and redeploy

**User Story:** As a maintainer, I want automated checks and a preview redeploy, so that I can trust the redesign.

#### Acceptance Criteria

1. THE project SHALL include unit tests for the Search_Route covering sanitized fields, no logging of the query, the throttle, 400 responses, and the timeout, using a mocked `fetch` and no network access.
2. THE project SHALL include tests for tab keyboard navigation, password rules, board comparison, and the search UI including add Home, add Helper, limit messages, and the map fit call.
3. THE project SHALL update client component tests to the new copy.
4. WHEN the redesign is complete, THE project SHALL pass `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, and `npm run test:e2e`.
5. THE `e2e/smoke.spec.ts` test SHALL assert zero `/api/*` requests and zero AWS requests on initial load.
6. THE project SHALL keep the guest-bundle test passing so that no Persistence_Module code loads for guests.
7. WHEN all checks pass, THE project SHALL redeploy the Preview with `node scripts/deploy.mjs` using AWS_PROFILE `careradius` and region `ap-south-1`.
8. WHEN the Preview is redeployed, THE project SHALL verify that the Preview URL returns HTTP 200 and that `e2e/smoke.spec.ts` passes with `E2E_BASE_URL` set to the Preview URL.
9. THE project SHALL update the label wording in `.kiro/specs/care-radius-resilience-engine/requirements.md` and `design.md` to match the new copy.
