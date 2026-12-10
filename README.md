# CareRadius: Care-Network Resilience Engine

**Live production:** [https://careradius.amplify.app](https://careradius.amplify.app) (AWS Amplify Gen 3, `ap-south-1`)
https://youtu.be/VPXxogLYGcE

Standard maps show travel time on a calm day, with everyone available. CareRadius lets a family compare up to 3 shortlisted homes against real drive-time reach zones for their helpers (caregivers, hospitals, offices) and test what stays safe when a key caregiver cancels or rush-hour traffic hits.

## Key capabilities

- **Sample Mode with zero AWS calls on load.** The page opens on a bundled, synthetic Ahmedabad board (`src/sample/sample-board.ts`) scored entirely in the browser by the deterministic engine in `src/engine/`. No `/api/*`, backend, DynamoDB or Amazon Location request is made until the user asks for one.
- **Live Mode on demand.** "Check Real Drive Times" calls `POST /api/live-check`, which uses Amazon Location Service Geo-Routes (`CalculateIsolines` for reach zones, `CalculateRouteMatrix` for home-to-helper drive times).
- **One-click stress tests.** "Normal day" and "Rush hour + main caregiver cancels" presets, per-helper "What if someone cannot come?" toggles, and an extra traffic delay slider (0 to 10 min). A turned-off helper's reach zone is hidden and its pin is muted on the map immediately.
- **Area search.** OpenStreetMap search biased to the current map view (no hard bounding, so other cities still work), with a distance badge such as `~4 km from board`, helper type inferred from the place name (Hospital, Office or Caregiver), and a 1.1 s pause between searches. The map opens in "Browse / Pan map" mode, so panning never drops a pin.
- **Saved boards and side-by-side compare (optional sign-in).** Signed-in users save boards to Postgres protected by row-level security. Compare shows the current and a saved board side by side with status counts, per-home and average drive-time differences, and per-helper limit changes. Live times for a saved copy of the same places are reused with no extra API call.

## Architecture overview

```mermaid
%%{init: {'flowchart': {'htmlLabels': false}}}%%
flowchart LR
  subgraph Browser["Browser (Next.js client)"]
    UI["React UI +<br/>MapLibre GL"]
    ENG["Deterministic<br/>resilience engine<br/>(src/engine)"]
  end
  subgraph Server["API routes (Amplify Gen 3)"]
    LC["POST<br/>/api/live-check"]
    SP["GET<br/>/api/search-place"]
  end
  UI --> ENG
  UI -- "on click only" --> LC
  UI -- "on submit only" --> SP
  UI -- "sign-in & saved boards<br/>(lazy-loaded)" --> BE[("Amplify Gen 3:<br/>Auth + Postgres<br/>with RLS")]
  LC --> DDB[("DynamoDB<br/>careradius-<br/>rate-limits")]
  LC --> GEO["Amazon Location<br/>Geo-Routes"]
  SP --> OSM["OpenStreetMap<br/>Nominatim"]
  UI --> TILES["OpenFreeMap<br/>basemap tiles"]
```

The server returns only drive-time minutes and reach-zone polygons. Status classification ("Safe", "At Risk", "Too Far") always runs in the browser with the same engine used in Sample Mode. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Engineering and security highlights

| Area | What is in place | Where |
|---|---|---|
| Zero AWS on load | Guest page makes no `/api/*` or AWS request on load; persistence and Turf code are only loaded through dynamic `import()` | `e2e/smoke.spec.ts`, `tests/guest-bundle.test.ts`, `eslint.config.mjs` |
| Rate limiting | One DynamoDB `TransactWriteItems` per live check: idempotency record, per-client hourly counter, global daily counter, each with a conditional `ADD`. Preview and production are configured for 20 per hour per client and 200 per day in total (code defaults: 5 and 100) | `src/server/admission.ts`, `src/server/rate-limiter.ts` |
| Client identity | Client IP from `x-forwarded-for` is HMAC-SHA-256 hashed with `IP_HASH_SALT`; raw IPs are never stored. A missing salt fails closed (503) | `src/server/client-ip.ts` |
| Kill switch | Live routing runs only when `LIVE_ROUTING_ENABLED` is exactly `true`, checked before any other work | `src/server/kill-switch.ts` |
| Row-level security | `boards`, `board_anchors`, `board_homes`: RLS on, grants to `authenticated` only, every policy keyed on `(select auth.uid())` | `migrations/20261209110621_create_boards.sql`, `tests/migration-lint.test.ts` |
| Logging | One JSON line per live check with `ts`, `outcome`, `anchors`, `homes`, `rateLimit`, `durationMs` only. No bodies, coordinates or IPs. The search route logs nothing | `src/server/log.ts`, `src/server/log.property.test.ts` |
| Headers | CSP, HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`; API responses use `Cache-Control: no-store` | `src/server/security-headers.ts`, `next.config.ts` |
| Tests | 372 Vitest tests in 60 files (including 17 property-based test files using fast-check) and 3 Playwright tests in 2 spec files | `src/**`, `tests/`, `e2e/` |

## Engineering Lens: Cloud Ops, DevOps & Cloud Security

### FinOps and abuse controls

- Browsing, editing and stress-testing the sample board costs nothing: it never leaves the browser.
- Paid Geo-Routes calls happen only after an explicit click, behind the kill switch, strict input bounds (1 to 5 helpers, 1 to 3 homes, 1 to 30 max minutes, 40-character labels, 64 KiB body) and the DynamoDB quota.
- Every admitted live check costs exactly one DynamoDB transaction. Counter items carry a TTL (`expiresAt`), so the table does not grow without bound.
- Place search is throttled to 1 upstream request per second per server instance and 10 requests per minute per client, both in memory, to respect the Nominatim usage policy.

### Defense in depth and privacy

- Saved-board isolation is enforced by Postgres RLS, not only by application code.
- The browser never holds AWS credentials. Only the Amplify backend URL and its publishable key are inlined into the client (`next.config.ts`).
- Live drive times and reach zones live in React state only. They are never written to Postgres or `localStorage`; saved boards store places and limits only.
- Responses from both API routes are `Cache-Control: no-store`. Operational logs hold counts, outcomes and timings, never coordinates, request bodies or IPs.

### Reliable delivery and quality gates

- Built spec-first with Kiro: `.kiro/specs/care-radius-resilience-engine/` (99 of 99 tasks complete) and `.kiro/specs/careradius-ux-redesign/` (34 of 34).
- Property-based tests cover the engine, validation, rate limiter, client hashing, routing request shape and log content. `jest-axe` checks accessibility; static guardrail tests check the guest bundle, the least-privilege IAM templates, the SQL migration and repository hygiene.
- `scripts/deploy.mjs` defaults to `preview` and refuses `production` without `--confirm-production` (or a typed confirmation). `scripts/verify-preview.mjs` checks a deployed URL without printing bodies or coordinates.

## Repository map

```text
app/          Next.js App Router: page, layout, global CSS, API routes (live-check, search-place)
src/
  engine/     Deterministic resilience engine (constraints, type groups, status, hints)
  client/     React UI, map (MapLibre), live client with retries, compare logic
  server/     Live-check handler, DynamoDB admission, Geo-Routes client, logging, headers, search proxy
  persistence/  Optional auth and saved-board store (loaded lazily)
  validation/ Request schema and limits shared by client and server
  spatial/    Reach-zone overlap (Turf, loaded on demand)
  sample/     Synthetic Ahmedabad sample board and minutes
migrations/   Postgres migration with RLS policies
infra/        Least-privilege IAM and DynamoDB table templates (placeholders only)
scripts/      deploy.mjs (preflight + deploy), verify-preview.mjs (post-deploy checks)
e2e/          Playwright specs (smoke, attribution)
tests/        Guardrail and server tests
docs/         Architecture and deployment documentation
poc/          Early Geo-Routes proof of concept
.kiro/        Kiro specs (requirements, design, tasks)
```

## Quick local start

Requires Node.js 22.12 or later (`package.json` `engines`).

```bash
npm install
npm run dev          # http://localhost:3000, Sample Mode works with no AWS setup
npm test             # Vitest: 60 files, 372 tests
npm run build
npm run test:e2e     # Playwright; starts next dev on port 3100 unless E2E_BASE_URL is set
```

Also available: `npm run lint` and `npx tsc --noEmit`. Live Mode, search against Nominatim and saved boards need the setup in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): data flows, architecture decision records, verification matrix.
- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): prerequisites, quality gate, AWS wiring, preview to production workflow, teardown.
- [infra/README.md](infra/README.md): IAM and DynamoDB template details.

## Author

Built by **Yashvi Kothari**: Cloud Operations, DevOps & Cloud Security Engineer | AWS Community Builder, Cloud Operations | AWS SAA-C03, Microsoft SC-200, OCI Certified.

- GitHub: [github.com/yashvikothari](https://github.com/yashvikothari)
- AWS Builder Center: [builder.aws.com/community/@yashvikothari](https://builder.aws.com/community/@yashvikothari?tab=articles)
- LinkedIn newsletter, CloudQuest in Action: [linkedin.com/newsletters/cloudquest-in-action](https://www.linkedin.com/newsletters/cloudquest-in-action-7302387454626394113)
- [Medium](https://medium.com/@yashvikothari) | [Hashnode](https://hashnode.com/@yashvikothari) | [dev.to](https://dev.to/yashvikothari) | [X](https://x.com/mycrxn)

Licensed under the MIT License (see [LICENSE](LICENSE)).

Open to Cloud Ops Remote and technical writing projects.
