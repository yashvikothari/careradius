# CareRadius deployment and operations runbook

This runbook matches the scripts in `scripts/`, the templates in `infra/` and the migration in `migrations/`. Commands use placeholders such as `<profile>`, `<account-id>`, `<table-arn>`, `<role-arn>` and `<url>`. Never paste real account IDs or secrets into the repository.

## 1. Prerequisites

| Tool | Version / note |
|---|---|
| Node.js | 22.12 or later (`package.json` `engines`; `scripts/deploy.mjs` checks it) |
| AWS CLI v2 | A build that includes the `aws amplifygen3` commands (2.43 or later was used; 2.42 did not include them) |
| Docker | Needed for the local Amplify backend (`aws amplifygen3 local run`) and for `aws amplifygen3 db lint` |
| AWS profile | A named profile with access to Amplify Gen 3, DynamoDB, IAM (for setup) and Amazon Location in `ap-south-1` |

Set the profile and region in every shell that runs AWS commands:

```bash
export AWS_PROFILE=<profile>
export AWS_REGION=ap-south-1
export AWS_DEFAULT_REGION=ap-south-1
```

PowerShell: `$env:AWS_PROFILE="<profile>"; $env:AWS_REGION="ap-south-1"; $env:AWS_DEFAULT_REGION="ap-south-1"`.

## 2. Local development and full quality gate

```bash
npm install
npm run dev            # Sample Mode needs no AWS setup
npx tsc --noEmit       # type-check
npm run lint           # eslint, including the guest-bundle import rule
npm test               # Vitest: 60 files, 372 tests; all network access is stubbed
npm run build
npm run test:e2e       # Playwright: starts `next dev -p 3100` unless E2E_BASE_URL is set
```

Run `npm run build` before relying on `tests/guest-bundle.test.ts`: it inspects the built output of the `/` page.

### Optional: local backend for sign-in and saved boards

```bash
aws amplifygen3 local init --type fullstack   # once; writes amplify.local.json and .secrets/ (both git-ignored)
aws amplifygen3 local run                     # long-running, keep it in its own terminal (Docker)
aws amplifygen3 local migration apply         # applies migrations/ to the local Postgres
```

### Optional: Live Mode against real AWS from your machine

Create a git-ignored `.env.local` with:

```bash
LIVE_ROUTING_ENABLED=true
IP_HASH_SALT=<random-value>
RATE_LIMIT_TABLE=careradius-rate-limits
```

Run `npm run dev` with your AWS profile set. Note: when `AWS_PROFILE` is set, `src/server/routing-service.ts` loads Geo-Routes credentials from the profile named `careradius`, so use that name or adjust the code. Every live check is a billed Geo-Routes call and counts against the shared DynamoDB quota.

## 3. AWS infrastructure and environment wiring

### 3.1 DynamoDB rate-limit table

`infra/rate-limit-table.json` defines `careradius-rate-limits` (partition key `pk` of type `S`, on-demand). TTL is enabled separately because `create-table` has no TTL option:

```bash
aws dynamodb create-table --cli-input-json file://infra/rate-limit-table.json --region ap-south-1
aws dynamodb wait table-exists --table-name careradius-rate-limits --region ap-south-1
aws dynamodb update-time-to-live --cli-input-json file://infra/rate-limit-table-ttl.json --region ap-south-1
```

TTL uses the `expiresAt` attribute. Counter items expire 24 hours after their window ends; idempotency records after 5 minutes.

### 3.2 Amplify app and the preview role

```bash
aws amplifygen3 create --name careradius --role-permissions-mode full
```

This creates the `preview` and `production` environments, each with a CLI-created role. `full` role-permissions mode lets you attach your own role. For a least-privilege role, substitute `<account>`, `<region>` and `<env>` into copies of `infra/trust.template.json` and `infra/perms.template.json` in a temporary folder outside the repository, then:

```bash
aws iam create-role --role-name careradius-preview-role --assume-role-policy-document file://<tmp>/trust.json
aws iam put-role-policy --role-name careradius-preview-role --policy-name careradius-preview-perms --policy-document file://<tmp>/perms.json
aws amplifygen3 env edit --role-arn <role-arn> --env preview
```

Delete the substituted files afterwards. See [infra/README.md](../infra/README.md) for what each statement allows; `tests/infra-policy.test.ts` checks the templates.

### 3.3 Connect the table to an environment

First environment (creates the integration):

```bash
aws amplifygen3 integration connect custom --name careradius_rate_limits --arn <table-arn> --integ-env-var RATE_LIMIT_TABLE=careradius-rate-limits -e preview
```

Further environments (the integration already exists, so `integration connect custom` fails with exit code 252):

```bash
aws amplifygen3 integ connect --name careradius_rate_limits -e production
```

Both environments then receive `RATE_LIMIT_TABLE=careradius-rate-limits`. Set it explicitly: the code default in `src/server/config.ts` is `careradius-rate-limit` (singular).

### 3.4 Environment variables and secrets

| Variable | Purpose | Code default |
|---|---|---|
| `LIVE_ROUTING_ENABLED` | Kill switch; live routing runs only when exactly `true` | off |
| `RATE_LIMIT_PER_IP_HOUR` | Live checks per client per hour | 5 |
| `RATE_LIMIT_GLOBAL_DAY` | Live checks per day in total | 100 |
| `RATE_LIMIT_TABLE` | DynamoDB table name (set by the integration) | `careradius-rate-limit` |
| `IP_HASH_SALT` | HMAC salt for client hashing; secret; live checks fail closed (503) without it | none |
| `TRUSTED_PROXY_HOPS` | Which `x-forwarded-for` entry from the right is the client | 1 |
| `AMPLIFY_BACKEND_URL`, `AMPLIFY_BACKEND_PUBLISHABLE_KEY` | Backend URL and publishable (non-secret) key, inlined into the client by `next.config.ts` | empty |
| `NEXT_PUBLIC_BASEMAP_STYLE_URL` | Optional basemap style override | OpenFreeMap Liberty |

Preview and production run with 20 per hour and 200 per day:

```bash
aws amplifygen3 var set LIVE_ROUTING_ENABLED true -e <env>
aws amplifygen3 var set RATE_LIMIT_PER_IP_HOUR 20 -e <env>
aws amplifygen3 var set RATE_LIMIT_GLOBAL_DAY 200 -e <env>
```

Generate a fresh 32-byte salt per environment and pipe it through stdin. Never put it on the command line, in shell history, in a file in the repository, or in git:

```bash
openssl rand -base64 32 | aws amplifygen3 var set IP_HASH_SALT --secret -e <env>
```

PowerShell 5.1 (`RandomNumberGenerator.Fill` does not exist there; it silently produced an all-zero value once):

```powershell
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); $b = New-Object byte[] 32; $rng.GetBytes($b)
[Convert]::ToBase64String($b) | aws amplifygen3 var set IP_HASH_SALT --secret -e <env>
Remove-Variable b, rng
```

Check with `aws amplifygen3 var list -e <env>` (secrets are masked; add `--all` to see integration variables). Variables and secrets take effect on the next deploy.

### 3.5 Postgres migrations

`migrations/20261209110621_create_boards.sql` creates `boards`, `board_anchors` and `board_homes` with RLS. `aws amplifygen3 deploy` applies pending migrations. Check the state per environment:

```bash
aws amplifygen3 migration list -e <env>
```

## 4. Safe preview to production workflow

### 4.1 Deploy

`scripts/deploy.mjs` runs, in order: Node version check, production confirmation (production only), `aws amplifygen3 app list` (credential check), `npm run build`, then `aws amplifygen3 deploy -e <env>`. Any failing step stops the run before the next one.

```bash
node scripts/deploy.mjs                                   # preview (default)
node scripts/deploy.mjs -e production --confirm-production
```

Without `--confirm-production`, `-e production` asks you to type `production` in an interactive terminal and is refused in a non-interactive one. Deploy to preview, verify it, then deploy to production.

### 4.2 Verify a deployed URL

```bash
node scripts/verify-preview.mjs <url> --expect-live
```

It prints only check names, status codes and header names (never bodies or coordinates), and exits 0 when every check passes, 1 when any fails, 2 for bad arguments. Checks:

- `/` returns the five security headers (CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- `GET /api/live-check` returns 405.
- A bad body returns 400 (with `--expect-disabled`, 503 `LIVE_ROUTING_DISABLED` instead, because the kill switch runs first).
- A valid sample board returns 200 with `Cache-Control: no-store` and only `isolines` and `minutes` (with `--expect-disabled`, 503).

Without `--check-rate-limit` it sends 4 requests, one of them a real Geo-Routes call. `--check-rate-limit [--limit N]` sends up to N+1 more valid requests until it sees a 429. That uses up the hourly quota for your IP and makes billed Geo-Routes calls, so leave it out when you want to keep quota for testing or a demo. `--limit` defaults to 5; set it to the configured `RATE_LIMIT_PER_IP_HOUR` (20) for preview and production.

Browser checks against the live URL (the live-check route is mocked inside the test, so no Geo-Routes call is made):

```bash
E2E_BASE_URL=<url> npx playwright test e2e/smoke.spec.ts e2e/attribution.spec.ts
```

Spot-check the search route (one real Nominatim request):

```bash
curl -s -D - "<url>/api/search-place?q=Ahmedabad" -o /dev/null   # expect 200 and Cache-Control: no-store
```

Read the runtime log and confirm it holds only count/timing lines, no coordinates, request bodies or `AccessDenied`:

```bash
aws logs tail /aws/amplifygen3/careradius/<env>/runtime-logs.local --since 30m --region ap-south-1
```

The build log group is `/aws/amplifygen3/careradius/build`.

## 5. Operational security and cost hygiene

### 5.1 IAM roles

- **Preview** runs on `careradius-preview-role`, built from the least-privilege templates in `infra/`: DynamoDB `GetItem`, `PutItem`, `UpdateItem` on the one table ARN; the three Geo-Routes actions; scoped log, cache and backend actions.
- **Production** currently runs on the role the Amplify CLI created with `aws amplifygen3 create`, which has the AWS managed `PowerUserAccess` policy. That is broader than needed. To tighten it, build a production role from the same templates with `<env>=production` and attach it with `aws amplifygen3 env edit --role-arn <role-arn> --env production`, then redeploy and re-run the checks in 4.2.
- The CLI-created preview role still exists but is not attached to an environment.

### 5.2 Database security lint

`aws amplifygen3 db lint --env <env>` checks the deployed database (including RLS). It needs Docker running (or a local psql 16+ set through `AWS_AMPLIFY_PSQL_BIN`), and the calling identity needs `signin:CreateOAuth2Token`. It has **not** been run on preview or production: on preview the CLI user was denied `signin:CreateOAuth2Token`, and the production deploy reported the lint as skipped because Docker was not running. RLS is currently covered by `tests/migration-lint.test.ts`, a static check of the SQL, and by the migration itself; it has not been tested against a live database. To close the gap, start Docker, grant the caller `signin:CreateOAuth2Token`, and run the command for each environment.

### 5.3 Pausing live AWS calls

Set the kill switch and redeploy that environment:

```bash
aws amplifygen3 var set LIVE_ROUTING_ENABLED false -e preview
node scripts/deploy.mjs
```

The live-check route then returns 503 before touching DynamoDB or Geo-Routes; Sample Mode keeps working. This does not touch the `careradius-rate-limits` table, which preview and production share. Note that the global daily counter (`G#<yyyymmdd>`) is shared by both environments, so preview traffic counts against production's daily total. Per-client counters stay separate because each environment has its own `IP_HASH_SALT`.

### 5.4 Files that must never be committed

`.secrets/`, `amplify.local.json`, `amplify_outputs.json`, `.env*` and `*credentials*.json` are git-ignored; `tests/repo-hygiene.test.ts` fails if the key entries disappear from `.gitignore` or if an AWS access key pattern appears in source.

## 6. Teardown

These steps delete data and cannot be undone. Review each one before running it.

1. Pause live routing in both environments (section 5.3) so nothing calls Geo-Routes while you tear down.
2. Delete the `careradius` Amplify app (both environments and the managed backend, including saved boards) from the Amplify Gen 3 console or CLI. Check your CLI version's help for the exact delete command and what it removes.
3. Delete the rate-limit table:
   ```bash
   aws dynamodb delete-table --table-name careradius-rate-limits --region ap-south-1
   ```
4. Delete the preview role:
   ```bash
   aws iam delete-role-policy --role-name careradius-preview-role --policy-name careradius-preview-perms
   aws iam delete-role --role-name careradius-preview-role
   ```
   For the CLI-created roles, list and detach managed policies first (`aws iam list-attached-role-policies --role-name <role-name>`, then `aws iam detach-role-policy`), then `aws iam delete-role`.
5. Delete leftover log groups if you no longer need them:
   ```bash
   aws logs delete-log-group --log-group-name /aws/amplifygen3/careradius/<env>/runtime-logs.local --region ap-south-1
   ```
