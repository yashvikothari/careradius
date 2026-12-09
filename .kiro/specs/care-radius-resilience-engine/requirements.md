# Requirements Document

## Introduction

CareRadius (Care Resilience Engine) is a web application that helps a family compare up to 3 candidate homes against up to 5 care anchors (Caregiver, Hospital, Office, Park). For each candidate home, the application reports whether the care arrangement survives the loss of a single caregiver or hospital, how many minutes of slack each constraint has, and the smallest relaxation of flexible constraints that would make a failing home pass.

The application is deterministic and contains no AI. It ships guest-first: opening the public URL requires no login and makes no paid AWS API calls. A synthetic Ahmedabad "Sample Family Board" loads immediately. Live Amazon Location Service calls (region `ap-south-1`) happen only when the user clicks "Check Real Drive Times". No traffic windows are modelled.

The existing `poc/` folder proves the Amazon Location `CalculateIsolines` (Origin and Destination, Simple geometry) and `CalculateRouteMatrix` calls, using the local AWS profile `careradius`. The `poc/` folder is reference only and is not modified by this spec. Note that the PoC matrix call uses Home as origin and Anchor as destination. Caregiver anchors need the reverse direction (Caregiver to Home), as defined below.

### Constraints from the Amplify Gen 3 environment

- The project has no `amplify.jsonc` or `package.json` at the root, so the default is Amplify Gen 3 (`aws amplifygen3` CLI, `amplify.jsonc`). Gen 2 tooling (`ampx`, `amplify/backend.ts`) is not used and the two CLIs are never mixed.
- Node.js 22.12 or later is required. Credentials are verified with `aws amplifygen3 app list`. Deployments go to `preview` by default. Deploying with `-e production` requires the user's explicit confirmation. `npm run build` runs locally before any deploy.
- Server Routes are Next.js route handlers. The Next.js adapter supports Next.js 15.5.15 or later and 16.x.
- The Gen 3 backend is managed PostgreSQL 17 (Aurora) with sign-in, Row-Level Security, and a Data API. Schema changes are made only through `migrations/` files. Every table migration includes grants, RLS, and policies written with `(select auth.uid())`. The owner column is `text` with default `auth.uid()`. Browsers receive only the publishable key (`AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY`). The `.secrets/` directory is never committed.
- Gen 3 has no first-party DynamoDB or Amazon Location integration. Access to both needs a `custom` integration, which requires the environment to use `full` role-permissions mode. The default CLI-created role carries PowerUserAccess, so a least-privilege IAM role is created first.
- Amplify Gen 3 sets no custom response headers from `amplify.jsonc`. Security headers are set in the framework.
- The request body cap is 6 MB. The managed WAF firewall is on by default. The database can pause on the free tier.

### Open questions and assumptions for the user to decide
### Confirmed decisions

1. **Framework.** Next.js 15.5.15 or later, or 16.x, with `@aws-amplifygen3/adapter-nextjs`, because it provides Server Routes.
2. **Basemap.** OpenFreeMap is the basemap. It is key-less, makes no paid AWS calls, and its standard attribution ("OpenFreeMap © OpenMapTiles Data from OpenStreetMap", with links) is always visibly rendered on the map (Requirement 3.8).
3. **Role-permissions mode.** The environment uses `--role-permissions-mode full` with a custom least-privilege role. The work pauses at task 18.5 for the user's approval before that mode is applied.
4. **Failover semantics.** Anchors of the same type are alternatives. A Type_Group (Caregiver, Hospital, Office, or Park) passes when at least one enabled Anchor of that type passes its constraint. Baseline passes when every Type_Group that has at least one enabled Anchor passes. A Failure_Scenario disables exactly one Caregiver or Hospital Anchor and passes when every remaining Type_Group still passes, so a Caregiver or Hospital Type_Group left with no enabled Anchor fails the scenario. A home that depends on a single caregiver or single hospital is therefore Fragile, and a home is Resilient only when each Caregiver and Hospital Type_Group has a passing backup for every one of its Anchors.
5. **Rounding.** Provider durations round up to whole minutes (`Math.ceil` of seconds divided by 60).
6. **Rate limits.** 5 requests per IP per hour and 100 requests per day globally, enforced atomically through DynamoDB `TransactWriteItems`. Both values remain configuration.
7. **Free-tier database.** The free-tier PostgreSQL database can pause. Guest_Mode is independent of it, and signed-in features degrade when it is unavailable.

### Remaining assumption

- **Travel mode.** `Car` for all calculations, as in the PoC.

## Glossary

- **CareRadius_App**: The complete web application, including the browser frontend and the server-side Server Routes.
- **Frontend**: The browser-side application that renders the map, toggles, and slider.
- **Server_Routes**: Next.js route handlers hosted on Amplify Gen 3 that validate input, enforce limits, and call AWS services.
- **Routing_Service**: The Server_Routes component that calls Amazon Location Service (`@aws-sdk/client-geo-routes`).
- **Resilience_Engine**: The deterministic, pure-function module that computes Care Margin, status, and Relaxation Hint. It makes no network calls.
- **Spatial_Engine**: The module that builds isoline overlap polygons with Turf.js (`@turf/turf`).
- **Rate_Limiter**: The Server_Routes component that enforces per-IP and global limits using atomic DynamoDB counters.
- **Retry_Handler**: The Frontend component that retries requests after HTTP 502, 503, or 504 responses.
- **Board**: A set of 1 to 5 Anchors and 1 to 3 Candidate_Homes, with their Allowed_Minutes.
- **Sample_Board**: The synthetic "Sample Family Board" with Ahmedabad sample data and precomputed synthetic travel times. It is bundled with the Frontend.
- **Basemap_Attribution**: The text "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" with links to OpenFreeMap, OpenMapTiles, and OpenStreetMap, shown by the MapLibre attribution control.
- **Sample_Mode**: The state in which the CareRadius_App uses only the Sample_Board and its bundled data, with no AWS API calls.
- **Live_Mode**: The state after a successful "Check Real Drive Times", in which Estimated_Minutes come from Amazon Location Service.
- **Guest_Mode**: Use of the CareRadius_App without sign-in. Guest_Mode depends on no PostgreSQL resource.
- **Anchor**: A place a Candidate_Home must reach or be reached from. Each Anchor has a type, a coordinate, and an Allowed_Minutes value.
- **Anchor_Type**: One of Caregiver, Hospital, Office, or Park.
- **Critical_Anchor**: An Anchor of type Caregiver or Hospital.
- **Flexible_Anchor**: An Anchor of type Office or Park.
- **Candidate_Home**: A coordinate being evaluated as a place to live.
- **Direction_Rule**: For a Caregiver Anchor, travel is Caregiver to Home (Origin isoline, route origin is the Caregiver). For a Hospital, Office, or Park Anchor, travel is Home to Anchor (Destination isoline, route origin is the Home).
- **Allowed_Minutes**: The integer number of minutes (1 to 30) a user allows for travel between an Anchor and a Candidate_Home.
- **Estimated_Minutes**: The provider duration in seconds divided by 60, rounded up to the next whole minute (ceiling). In Sample_Mode, the bundled integer value.
- **Delay_Buffer**: An integer from 0 to 10 minutes, set by the user with a slider, added to every Estimated_Minutes value on the client.
- **Effective_Minutes**: Estimated_Minutes plus Delay_Buffer.
- **Care_Margin**: Allowed_Minutes minus Estimated_Minutes for one Anchor and one Candidate_Home, as an integer. It may be negative. Care_Margin is computed per Anchor and Candidate_Home pair and is not aggregated across a Type_Group.
- **Effective_Margin**: Allowed_Minutes minus Effective_Minutes.
- **Constraint_Pass**: A constraint passes when its Effective_Margin is greater than or equal to 0.
- **Type_Group**: The set of Anchors on a Board that share one Anchor_Type. Anchors in the same Type_Group are alternatives to one another. A Board has at most four Type_Groups, and a Type_Group with no Anchor on the Board is not evaluated.
- **Type_Group_Pass**: A Type_Group passes for a Candidate_Home when at least one enabled Anchor of that Type_Group has Constraint_Pass for that Candidate_Home. A Type_Group that has Anchors on the Board but no enabled Anchor does not pass.
- **Baseline**: The evaluation with all Anchors enabled. Baseline passes when every Type_Group that has at least one enabled Anchor passes (Type_Group_Pass).
- **Failure_Scenario**: An evaluation with exactly one Anchor of type Caregiver or Hospital disabled and all other Anchors enabled. A Failure_Scenario passes when every Type_Group that has Anchors on the Board passes (Type_Group_Pass), where the Type_Group of the disabled Anchor fails if the disabled Anchor was its only Anchor.
- **Backup_Rule**: A Failure_Scenario that disables the only Anchor of a Caregiver or Hospital Type_Group fails, because that Type_Group then has no enabled Anchor. When another Anchor of the same type remains enabled, the Type_Group is evaluated by Type_Group_Pass on the remaining Anchors.
- **Resilient**: Status of a Candidate_Home that passes Baseline and passes every Failure_Scenario.
- **Fragile**: Status of a Candidate_Home that passes Baseline and fails at least one Failure_Scenario.
- **Outside_Limits**: Status of a Candidate_Home that fails Baseline, which means at least one Type_Group has no Anchor with Constraint_Pass.
- **Display_Labels**: Internal status names and engine concepts in this document (Resilient, Fragile, Outside_Limits, Anchor, Failover, Delay_Buffer, isoline, slack) keep their names. The Frontend shows them to users as: Resilient = "Safe (Backup ready)", Fragile = "At Risk (Only 1 helper left)", Outside_Limits = "Too Far (Over time limit)"; Anchors heading = "Helpers (Caregivers, Hospitals, etc.)"; failover toggles = "What if someone cannot come?"; Delay_Buffer slider = "Extra traffic delay"; isoline layers = "Reach zone:"; the live check control = "Check Real Drive Times". The results table columns are "Home", "Result", "Time left (minutes)", "Only 1 helper?", and "What to fix".
- **Relaxation_Hint**: For an Outside_Limits Candidate_Home, the set of the smallest integer-minute increases to Flexible_Anchor Allowed_Minutes that makes Baseline pass, with Critical_Anchors locked. Each failing Flexible Type_Group contributes exactly one increase, which is the minimum increase among that Type_Group's Anchors whose increased Allowed_Minutes stays at or below 30.
- **Provider_Data**: Polygons, routes, durations, and distances returned by Amazon Location Service.
- **Client_IP_Hash**: A salted HMAC-SHA-256 hash of the client IP address, with the salt held as an Amplify secret.
- **Execution_Role**: The IAM role assumed by Server_Routes.
- **Kill_Switch**: The `LIVE_ROUTING_ENABLED` environment variable.
- **Preview_Environment**: The default Amplify Gen 3 deployment target (`preview`).

## Requirements

### Requirement 1: Zero-AI deterministic runtime

**User Story:** As a product owner, I want all application logic to be deterministic, so that results are explainable and reproducible.

#### Acceptance Criteria

1. THE CareRadius_App SHALL compute every status, margin, overlap, and hint with deterministic code that has no machine-learning inference.
2. THE CareRadius_App SHALL exclude Amazon Bedrock, large language model clients, and machine-learning inference packages from its dependencies.
3. WHEN identical inputs are provided to the Resilience_Engine, THE Resilience_Engine SHALL return identical outputs.
4. THE Resilience_Engine SHALL perform no network calls.

### Requirement 2: Guest-first zero-API load

**User Story:** As a visitor, I want to open the live URL and explore immediately, so that I can try the product without login or cost to the owner.

#### Acceptance Criteria

1. WHEN a visitor opens the public URL, THE CareRadius_App SHALL render the Sample_Board without requiring login.
2. WHEN the initial page load completes, THE CareRadius_App SHALL have made zero requests to Amazon Location Service, DynamoDB, or the PostgreSQL backend.
3. WHILE the CareRadius_App is in Sample_Mode, THE CareRadius_App SHALL support the map, the "What if someone cannot come?" toggles, and the "Extra traffic delay" slider (the Delay_Buffer) using only bundled data.
4. THE CareRadius_App SHALL label Sample_Mode visibly as synthetic sample data.
5. THE Sample_Board SHALL contain 5 Ahmedabad sample Anchors (2 of type Caregiver, 2 of type Hospital, and 1 of type Office) and 3 Candidate_Homes with bundled integer Estimated_Minutes that yield, at Delay_Buffer 0, at least one Resilient, one Fragile, one Outside_Limits Candidate_Home with a numeric Relaxation_Hint under the Type_Group definitions of Requirements 8 and 10.
6. WHILE the PostgreSQL backend is paused or unreachable, THE CareRadius_App SHALL remain fully usable in Guest_Mode.

### Requirement 3: Map, anchor, and candidate-home model

**User Story:** As a family member, I want to place anchors and candidate homes on a map, so that I can describe my situation.

#### Acceptance Criteria

1. THE Frontend SHALL render an interactive map using MapLibre GL JS.
2. THE Frontend SHALL let the user add, move, and remove Anchors and Candidate_Homes by map click and by coordinate entry.
3. THE Frontend SHALL let the user set the Anchor_Type and Allowed_Minutes of each Anchor.
4. THE Resilience_Engine SHALL apply the Direction_Rule to every Anchor according to its Anchor_Type.
5. THE Frontend SHALL display the Direction_Rule of each Anchor in the Anchor list.
6. THE Frontend SHALL require no personal name or medical record for any Anchor or Candidate_Home, and SHALL accept optional free-text labels of at most 40 characters.
7. THE Frontend SHALL load basemap tiles from OpenFreeMap without any paid AWS API call.
8. THE Frontend SHALL render the Basemap_Attribution ("OpenFreeMap © OpenMapTiles Data from OpenStreetMap", with links) in the MapLibre attribution control on every map view, expanded by default at every viewport width from 360 px, and never hidden or collapsed by default.

### Requirement 4: Live Route Check flow

**User Story:** As a user, I want to run a real route check on my board, so that statuses reflect actual driving times.

#### Acceptance Criteria

1. THE Frontend SHALL provide a control labelled "Check Real Drive Times".
2. WHEN the user clicks "Check Real Drive Times", THE Frontend SHALL send the Board to a single Server_Routes endpoint.
3. WHEN a request is accepted, THE Routing_Service SHALL call Amazon Location Service in region `ap-south-1` using the Execution_Role credentials.
4. WHEN a request is accepted, THE Routing_Service SHALL return isoline polygons, per-pair Estimated_Minutes, and no other Provider_Data fields, in one response.
5. WHEN the response is received, THE Frontend SHALL switch to Live_Mode and recompute all statuses using the returned Estimated_Minutes.
6. WHILE Live_Mode is active, THE Frontend SHALL recompute failover statuses, Care_Margin, and Relaxation_Hint on the client with no further API calls.
7. IF the Routing_Service returns an error other than 502, 503, or 504, THEN THE Frontend SHALL show the error message and keep the previous Board state and mode.
8. IF Amazon Location Service returns no route for a Candidate_Home and Anchor pair, THEN THE Resilience_Engine SHALL treat that constraint as failing and THE Frontend SHALL show "No route found" for that pair.
9. THE Frontend SHALL count each click on "Check Real Drive Times" as one Live_Mode request for rate-limit purposes.

### Requirement 5: Direction-aware isolines and overlap

**User Story:** As a user, I want to see the area where my anchors' time limits overlap, so that I know where to look for a home.

#### Acceptance Criteria

1. WHEN a Live Route Check is accepted, THE Routing_Service SHALL request one isoline per enabled Anchor with Simple geometry format and a time threshold equal to the Anchor's Allowed_Minutes multiplied by 60 seconds.
2. WHEN the Anchor_Type is Caregiver, THE Routing_Service SHALL request the isoline with the Anchor as Origin.
3. WHEN the Anchor_Type is Hospital, Office, or Park, THE Routing_Service SHALL request the isoline with the Anchor as Destination.
4. WHEN isolines are returned, THE Spatial_Engine SHALL compute the intersection of all enabled Anchors' polygons using Turf.js and return it as the overlap polygon.
5. IF the intersection is empty, THEN THE Frontend SHALL display "No overlap" and SHALL still display each Candidate_Home's status.
6. WHEN the user toggles an Anchor off or on, THE Frontend SHALL recompute the overlap polygon on the client from the isolines already received, with no API call.
7. THE Frontend SHALL draw each Anchor's isoline and the overlap polygon as separate map layers that the user can show or hide, and SHALL label each isoline layer with text that starts with "Reach zone:".

### Requirement 6: Exact route verification per candidate home

**User Story:** As a user, I want exact point-to-point times for each candidate home, so that statuses do not rely on approximate polygons.

#### Acceptance Criteria

1. WHEN a Live Route Check is accepted, THE Routing_Service SHALL obtain Estimated_Minutes for every Candidate_Home and Anchor pair using CalculateRouteMatrix or CalculateRoutes.
2. WHEN the Anchor_Type is Caregiver, THE Routing_Service SHALL calculate the route from the Anchor to the Candidate_Home.
3. WHEN the Anchor_Type is Hospital, Office, or Park, THE Routing_Service SHALL calculate the route from the Candidate_Home to the Anchor.
4. THE Routing_Service SHALL convert each provider duration in seconds to Estimated_Minutes by dividing by 60 and rounding up to the next whole minute.
5. THE Resilience_Engine SHALL use route-verified Estimated_Minutes, not isoline membership, to determine every status.
6. THE Routing_Service SHALL use the `Car` travel mode and no traffic window.
7. FOR ALL Boards, THE Routing_Service SHALL make at most one isoline call per Anchor and at most two matrix calls (one per travel direction) per Live Route Check.

### Requirement 7: Provider data non-persistence

**User Story:** As the service owner, I want to comply with AWS Location Service Terms, so that provider polygons and routes are not stored.

#### Acceptance Criteria

1. THE CareRadius_App SHALL keep Provider_Data in memory only, for the duration of the user's browser session.
2. THE CareRadius_App SHALL write no Provider_Data to PostgreSQL, DynamoDB, server logs, the source repository, or HTTP caches.
3. THE Server_Routes SHALL send the live response with `Cache-Control: no-store`.
4. WHEN a signed-in user saves a Board, THE CareRadius_App SHALL persist only user-entered fields: Anchor_Type, label, coordinate, Allowed_Minutes, and Candidate_Home coordinate and label.
5. THE Sample_Board SHALL contain synthetic durations that are not copied from Provider_Data.
6. THE `.gitignore` SHALL exclude raw provider response files, including `poc/output/`.

### Requirement 8: Care Failover Engine

**User Story:** As a family member, I want to simulate losing a caregiver or a hospital, so that I can see which homes depend on a single point of failure.

#### Acceptance Criteria

1. THE Frontend SHALL provide a one-click toggle for each Caregiver and Hospital Anchor to simulate its disabling.
2. WHEN the user toggles a failover switch, THE Frontend SHALL update every Candidate_Home's displayed status within 200 ms and with no API call.
3. THE Resilience_Engine SHALL classify a Candidate_Home as Outside_Limits WHEN Baseline fails, that is, WHEN at least one Type_Group has no enabled Anchor with Constraint_Pass.
4. THE Resilience_Engine SHALL classify a Candidate_Home as Resilient WHEN Baseline passes and every Failure_Scenario passes.
5. THE Resilience_Engine SHALL classify a Candidate_Home as Fragile WHEN Baseline passes and at least one Failure_Scenario fails.
6. WHEN evaluating a Failure_Scenario, THE Resilience_Engine SHALL evaluate only the constraints of the enabled Anchors, SHALL pass the Failure_Scenario only if every Type_Group passes by Type_Group_Pass, and SHALL apply the Backup_Rule.
7. THE Resilience_Engine SHALL assign exactly one status to each Candidate_Home.
8. WHEN a status is Fragile, THE Frontend SHALL list each Anchor whose disabling causes failure.
9. THE Frontend SHALL show the status as text and an icon in addition to color.
10. FOR ALL Boards, THE Resilience_Engine SHALL return Outside_Limits for a Candidate_Home whose status would otherwise be Resilient or Fragile if any Type_Group fails Baseline.
11. THE Resilience_Engine SHALL treat Anchors of the same Anchor_Type as alternatives, so that a Candidate_Home passes Baseline for a Type_Group WHEN at least one enabled Anchor of that Type_Group has Constraint_Pass, regardless of whether the other Anchors of that Type_Group pass.
12. WHEN a Failure_Scenario disables the only Anchor of a Caregiver or Hospital Type_Group, THE Resilience_Engine SHALL fail that Failure_Scenario.
13. WHEN the Board contains no Caregiver Anchor and no Hospital Anchor, THE Resilience_Engine SHALL define no Failure_Scenario, so a Candidate_Home that passes Baseline is Resilient.

### Requirement 9: Care Margin and Delay Buffer

**User Story:** As a user, I want to see exact slack per constraint and test added delay for free, so that I can judge how tight each home is.

#### Acceptance Criteria

1. THE Resilience_Engine SHALL compute Care_Margin as Allowed_Minutes minus Estimated_Minutes using integer arithmetic.
2. THE Frontend SHALL display the Care_Margin of every Candidate_Home and Anchor pair, including negative values.
3. THE Frontend SHALL provide a Delay_Buffer slider with integer steps from 0 to 10 minutes and a default of 0.
4. WHEN the user changes the Delay_Buffer, THE Resilience_Engine SHALL recompute Effective_Margin as Allowed_Minutes minus (Estimated_Minutes plus Delay_Buffer) and apply Constraint_Pass for every constraint.
5. WHEN the user changes the Delay_Buffer, THE Frontend SHALL update statuses within 200 ms and with zero API calls.
6. THE Resilience_Engine SHALL treat Allowed_Minutes, Estimated_Minutes, and Delay_Buffer as integers and perform no further rounding.
7. FOR ALL Boards, increasing the Delay_Buffer SHALL never change a failing constraint to passing (monotonicity).
8. FOR ALL Boards, Delay_Buffer of 0 SHALL produce Effective_Margin equal to Care_Margin for every constraint.

### Requirement 10: Minimum Relaxation Hint

**User Story:** As a user, I want to know the smallest change to flexible limits that would make a failing home work, so that I can decide whether to compromise.

#### Acceptance Criteria

1. WHEN a Candidate_Home has status Outside_Limits, THE Resilience_Engine SHALL compute a Relaxation_Hint.
2. THE Resilience_Engine SHALL keep the Allowed_Minutes of every Critical_Anchor unchanged when computing a Relaxation_Hint.
3. THE Resilience_Engine SHALL compute, for each Anchor of a failing Flexible Type_Group, the candidate increase equal to the negative of its Effective_Margin.
4. THE Resilience_Engine SHALL return the Relaxation_Hint with exactly one integer-minute increase for each failing Flexible Type_Group, equal to the smallest candidate increase among the Anchors of that Type_Group whose Allowed_Minutes plus the candidate increase is at most 30, applied to the Anchor that has that smallest candidate increase (the first such Anchor in Board order when several are tied).
5. WHEN every failing Type_Group is a Flexible Type_Group and each failing Flexible Type_Group has an increase from requirement 10.4, THE Frontend SHALL display one line per failing Flexible Type_Group as "Increase [Anchor label] limit by N min".
6. IF the Caregiver Type_Group or the Hospital Type_Group fails Baseline, THEN THE Frontend SHALL display "Cannot fix by relaxing flexible anchors" and no numeric hint.
7. IF a failing Flexible Type_Group has no Anchor whose Allowed_Minutes plus its candidate increase is at most 30 and at least one Anchor of that Type_Group has a route, THEN THE Frontend SHALL display "Needs more than 30 min on [Anchor label]", naming the Anchor with the smallest candidate increase in that Type_Group (the first in Board order when several are tied), and no numeric hint.
8. THE Resilience_Engine SHALL include the current Delay_Buffer in the Relaxation_Hint computation.
9. FOR ALL Boards where a numeric hint is returned, applying the increases SHALL make Baseline pass, and reducing any single increase by 1 minute SHALL make Baseline fail (minimality).
10. IF every Anchor of a failing Flexible Type_Group has no route, THEN THE Frontend SHALL display "No route found" for that Type_Group and no numeric hint.
11. WHEN more than one Flexible Type_Group fails and at least one of them has no feasible increase, THE Resilience_Engine SHALL return no numeric hint and SHALL report the first such Type_Group in the order Office, Park.

### Requirement 11: Server-side input validation

**User Story:** As the service owner, I want strict validation at the server, so that cost and abuse are bounded.

#### Acceptance Criteria

1. IF a request contains more than 5 Anchors, THEN THE Server_Routes SHALL reject it with HTTP 400 before calling any AWS service.
2. IF a request contains more than 3 Candidate_Homes or zero Candidate_Homes, THEN THE Server_Routes SHALL reject it with HTTP 400 before calling any AWS service.
3. IF an Allowed_Minutes value is not an integer from 1 to 30, THEN THE Server_Routes SHALL reject the request with HTTP 400.
4. IF a coordinate has latitude outside -90 to 90 or longitude outside -180 to 180, or is not a finite number, THEN THE Server_Routes SHALL reject the request with HTTP 400.
5. IF an Anchor_Type is not Caregiver, Hospital, Office, or Park, THEN THE Server_Routes SHALL reject the request with HTTP 400.
6. IF a label exceeds 40 characters, THEN THE Server_Routes SHALL reject the request with HTTP 400.
7. THE Server_Routes SHALL reject any request with unknown fields and any body larger than 64 KB.
8. WHEN a request is rejected, THE Server_Routes SHALL return a message naming the violated rule, without echoing coordinates.
9. THE Frontend SHALL enforce the same limits before submitting and SHALL disable adding beyond them.

### Requirement 12: Rate limiting and Sample Mode fallback

**User Story:** As the service owner, I want hard cost caps, so that the free-tier app cannot be abused.

#### Acceptance Criteria

1. WHEN a Live Route Check request passes validation, THE Rate_Limiter SHALL update the per-client hourly counter, the global daily counter, and the idempotency record atomically in one DynamoDB transaction (`TransactWriteItems`), so that either all three writes take effect or none does.
2. IF the per-client hourly counter would exceed its configured limit, THEN THE Server_Routes SHALL return HTTP 429 and make no Amazon Location call.
3. IF the global daily counter would exceed its configured cap, THEN THE Server_Routes SHALL return HTTP 429 and make no Amazon Location call.
4. WHEN the Frontend receives HTTP 429 from the Live Route Check endpoint, THE Frontend SHALL remain in or return to Sample_Mode and show which limit was reached and when it resets.
5. THE Rate_Limiter SHALL key per-client counters by Client_IP_Hash and store no raw IP address.
6. THE Rate_Limiter SHALL set a DynamoDB TTL on every counter item so it expires within 48 hours of its window end.
7. IF the Rate_Limiter cannot reach DynamoDB, THEN THE Server_Routes SHALL deny the live request and the Frontend SHALL fall back to Sample_Mode.
8. THE Rate_Limiter SHALL read its per-client limit and global cap from configuration, not from request input.
9. FOR ALL concurrent request sequences, THE Rate_Limiter SHALL admit no more requests than the configured limit.

### Requirement 13: Live routing kill switch

**User Story:** As the service owner, I want to turn live routing off instantly, so that I can stop spend without a code change.

#### Acceptance Criteria

1. WHILE `LIVE_ROUTING_ENABLED` is not exactly `true`, THE Server_Routes SHALL reject Live Route Check requests with HTTP 503 and a "live routing disabled" body and make no AWS call.
2. WHILE the Kill_Switch is off, THE Frontend SHALL show "Live routing is paused" and keep Sample_Mode fully functional.
3. THE Server_Routes SHALL read the Kill_Switch on each request.
4. THE CareRadius_App SHALL treat a missing `LIVE_ROUTING_ENABLED` value as off.
5. WHEN the Kill_Switch response is HTTP 503 with the "live routing disabled" body, THE Retry_Handler SHALL not retry.

### Requirement 14: Frontend retry for backend wake-up errors

**User Story:** As a user, I want the app to wait for a sleeping backend, so that temporary errors don't lose my work.

#### Acceptance Criteria

1. WHEN a request to the Server_Routes or the PostgreSQL backend returns HTTP 502, 503, or 504, THE Retry_Handler SHALL retry it with exponential backoff starting at 1 second, doubling per attempt, capped at 8 seconds per wait.
2. THE Retry_Handler SHALL make at most 5 retries per request.
3. WHILE a retry is pending, THE Frontend SHALL show a "Waking up the backend, retry N of 5" status and keep the Board, toggles, slider value, and mode unchanged.
4. IF all retries fail, THEN THE Frontend SHALL show an error with a manual "Try again" control and SHALL retain the session state.
5. THE Retry_Handler SHALL not retry responses with other status codes, including 400 and 429.
6. THE Retry_Handler SHALL not retry live-routing requests in a way that causes more than one rate-limit counter increment per user click, by sending a per-click idempotency key that the Rate_Limiter honours for 5 minutes.

### Requirement 15: Optional authentication and board persistence

**User Story:** As a returning user, I want to sign in and save my board, so that I can come back later.

#### Acceptance Criteria

1. WHERE Amplify Auth is enabled, THE Frontend SHALL offer sign-in as an optional action that is never shown as a prerequisite.
2. WHILE the user is signed in, THE Frontend SHALL let the user save, load, and delete named Boards.
3. THE PostgreSQL schema SHALL be created only through `migrations/` files created with the Amplify Gen 3 CLI.
4. THE migration for each table SHALL enable Row-Level Security, grant only required privileges, and define policies using `(select auth.uid())` with an owner column of type `text` defaulting to `auth.uid()`.
5. THE CareRadius_App SHALL not disable RLS and SHALL not use `USING (true)` on any table that holds user data.
6. THE Frontend SHALL use only the publishable backend key, and no secret key SHALL reach the browser.
7. THE Guest_Mode code path SHALL import and call no PostgreSQL or Auth module at initial load.
8. IF the PostgreSQL backend is unavailable, THEN THE Frontend SHALL show a "Saving is unavailable" notice and keep all non-persistence features working.
9. THE CareRadius_App SHALL store no Provider_Data, no medical records, and no mandatory personal names in PostgreSQL.
10. WHEN a signed-in user deletes a saved Board, THE CareRadius_App SHALL remove its rows.

### Requirement 16: Privacy and logging

**User Story:** As a family, I want my home location to stay private, so that sensitive details are not exposed in logs.

#### Acceptance Criteria

1. THE Server_Routes SHALL exclude exact Candidate_Home and Anchor coordinates from standard application logs.
2. THE Server_Routes SHALL log, per request, only: timestamp, outcome code, counts of Anchors and Candidate_Homes, rate-limit decision, and duration.
3. IF an error object contains request coordinates, THEN THE Server_Routes SHALL redact them before logging.
4. WHERE Amplify access or firewall logs are enabled, THE CareRadius_App SHALL ensure request bodies are not logged.
5. THE CareRadius_App SHALL not send coordinates to any third-party analytics service.
6. THE CareRadius_App SHALL work with no mandatory name field and no medical record field.
7. THE CareRadius_App SHALL show a privacy notice on the Live Route Check control stating that coordinates are sent to Amazon Location Service and are not stored.

### Requirement 17: Security, execution role, and secrets

**User Story:** As the service owner, I want least-privilege access and no embedded credentials, so that a code leak cannot grant AWS access.

#### Acceptance Criteria

1. THE CareRadius_App SHALL contain no AWS access keys in source code, environment variables, or build output.
2. THE Server_Routes SHALL obtain AWS credentials from the Execution_Role.
3. THE Execution_Role SHALL allow only the DynamoDB item actions `UpdateItem`, `PutItem`, and `GetItem` (which authorise `TransactWriteItems`) on the single rate-limit table, `geo-routes:CalculateIsolines`, `geo-routes:CalculateRouteMatrix`, `geo-routes:CalculateRoutes`, and baseline logging and caching statements.
4. THE Execution_Role trust policy SHALL trust `amplifygen3.amazonaws.com` scoped to this app and environment.
5. WHERE the DynamoDB or Amazon Location custom integration is used, THE deployment SHALL use `--role-permissions-mode full` only after the user's explicit approval.
6. THE CareRadius_App SHALL store the Client_IP_Hash salt with `var set <NAME> --secret` and commit no secret value.
7. THE CareRadius_App SHALL expose no sensitive value through `NEXT_PUBLIC_*` variables.
8. THE CareRadius_App SHALL set Content-Security-Policy, Strict-Transport-Security, X-Content-Type-Options, X-Frame-Options (or `frame-ancestors`), and Referrer-Policy headers through the framework header configuration.
9. THE Content-Security-Policy `connect-src` SHALL allow only the application origin, the backend URL, and the OpenFreeMap style and tile hosts (`tiles.openfreemap.org`).
10. THE `.secrets/` directory and local credential files SHALL be listed in `.gitignore`.
11. THE Server_Routes SHALL accept only POST for the live endpoint and reject other methods with HTTP 405.

### Requirement 18: Deployment and verification

**User Story:** As the developer, I want a safe, repeatable deployment path, so that production is never changed by accident.

#### Acceptance Criteria

1. THE CareRadius_App SHALL be deployable with Amplify Gen 3 Hosting on the free Basic plan using the `aws amplifygen3` CLI and `amplify.jsonc`.
2. THE CareRadius_App SHALL require Node.js 22.12 or later.
3. THE CareRadius_App SHALL use Amazon Location region `ap-south-1` for every live call.
4. WHEN a developer runs local live checks, THE CareRadius_App SHALL use the AWS profile `careradius`.
5. WHEN the deployment workflow begins, THE workflow SHALL verify credentials with `aws amplifygen3 app list` and run `npm run build` locally before deploying.
6. WHEN a deploy is requested without an environment, THE workflow SHALL deploy to the Preview_Environment.
7. IF a production deploy is requested, THEN THE workflow SHALL proceed only after the user explicitly confirms.
8. WHEN the Preview_Environment is deployed, THE verification SHALL confirm that the initial load makes zero Amazon Location, DynamoDB, and PostgreSQL requests.
9. WHEN the Preview_Environment is deployed, THE verification SHALL confirm that a Live Route Check succeeds with `LIVE_ROUTING_ENABLED` set to `true` and returns HTTP 503 when it is not `true`.
10. WHEN the Preview_Environment is deployed, THE verification SHALL confirm the rate-limit fallback to Sample_Mode.
11. THE project SHALL not use Gen 2 tooling (`ampx`, `amplify/backend.ts`).

### Requirement 19: Accessibility and usability

**User Story:** As a user with varied abilities, I want to operate the map and controls without a mouse, so that the app is usable for my whole family.

#### Acceptance Criteria

1. THE Frontend SHALL make every control, including the "What if someone cannot come?" toggles, the "Extra traffic delay" slider, and "Check Real Drive Times", operable with the keyboard.
2. THE Frontend SHALL provide a list or table view of Anchors (headed "Helpers (Caregivers, Hospitals, etc.)"), Candidate_Homes, statuses, and Care_Margins that carries the same information as the map. The results table columns are "Home", "Result", "Time left (minutes)", "Only 1 helper?", and "What to fix".
3. THE Frontend SHALL give each toggle and slider an accessible name and expose its state to assistive technology.
4. THE Frontend SHALL announce status changes caused by a toggle or slider in an ARIA live region.
5. THE Frontend SHALL meet WCAG 2.2 AA contrast for text and for the Resilient, Fragile, and Outside_Limits indicators (displayed as "Safe (Backup ready)", "At Risk (Only 1 helper left)", and "Too Far (Over time limit)").
6. THE Frontend SHALL be usable at viewport widths from 360 px.
7. WHILE a Live Route Check is in progress, THE Frontend SHALL show a progress indicator and disable the "Check Real Drive Times" control.

### Requirement 20: Testability of the deterministic engine

**User Story:** As a developer, I want property-based tests for the engine, so that edge cases in the core logic are found automatically.

#### Acceptance Criteria

1. THE Resilience_Engine SHALL be a set of pure functions with no I/O, importable by both the Frontend and tests.
2. THE test suite SHALL include a property test that, FOR ALL integers Allowed_Minutes and Estimated_Minutes, Care_Margin equals Allowed_Minutes minus Estimated_Minutes and Constraint_Pass holds exactly when Effective_Margin is at least 0.
3. THE test suite SHALL include a property test that, FOR ALL Boards, raising the Delay_Buffer never turns a failing constraint into a passing one.
4. THE test suite SHALL include a property test that, FOR ALL Boards, the status is exactly one of Resilient, Fragile, or Outside_Limits and matches the definitions in Requirement 8.
5. THE test suite SHALL include a property test that, FOR ALL Boards, Baseline does not depend on which failover toggle is selected, and a Candidate_Home that fails Baseline is never Resilient or Fragile.
6. THE test suite SHALL include a property test for Requirement 10.9 (applying the Relaxation_Hint passes, and reducing any increase by 1 fails).
7. THE test suite SHALL include a property test that, FOR ALL durations in seconds, Estimated_Minutes equals the ceiling of seconds divided by 60.
8. THE test suite SHALL include a property test that validation accepts a Board if and only if it meets every limit in Requirement 11.
9. THE test suite SHALL include a round-trip property test that serializing and deserializing a saved Board yields an equivalent Board.
10. THE test suite SHALL test the Rate_Limiter, the Kill_Switch, and the Routing_Service with mocked AWS clients, and SHALL make no live AWS calls in automated tests.
11. THE test suite SHALL verify that the direction of each route and isoline request matches the Direction_Rule for each Anchor_Type, using mocked AWS clients.
12. THE test suite SHALL include a property test that, FOR ALL Boards, a Type_Group passes if and only if at least one enabled Anchor of that Type_Group has Constraint_Pass, and a Failure_Scenario that disables the only Anchor of a Caregiver or Hospital Type_Group fails.
13. THE test suite SHALL include a property test that, FOR ALL Boards where a numeric Relaxation_Hint is returned, each failing Flexible Type_Group has exactly one increase, and that increase is the smallest feasible increase among that Type_Group's Anchors.
14. THE test suite SHALL verify, against an in-memory DynamoDB fake with `TransactWriteItems` semantics, that a denied request changes none of the per-client counter, the global counter, and the idempotency record.
