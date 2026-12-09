# Infrastructure definitions (templates only)

These files hold placeholders only. They contain no account IDs, keys, or secrets, and nothing here has been applied to AWS.

## Placeholders

| Placeholder | Meaning |
|---|---|
| `<account>` | 12-digit AWS account ID that hosts the app |
| `<region>` | Amplify Gen 3 region of the app (used in `amplifygen3` and `logs` ARNs) |
| `<env>` | Amplify environment: `preview` or `production` |

The DynamoDB table region is fixed to `ap-south-1`, as is the Amazon Location region.

Task 18.5 substitutes the placeholders into copies of the templates (for example `trust.json` and `perms.json` in a git-ignored folder), once per environment, then creates one role per environment with `aws iam create-role` and `aws iam put-role-policy`. The templates in this folder stay unchanged.

## Files

- `trust.template.json`: role trust policy. Only `amplifygen3.amazonaws.com` may assume the role, only for this account and for `app/careradius/environment/<env>`.
- `perms.template.json`: least-privilege permissions policy.
- `rate-limit-table.json`: input for `aws dynamodb create-table --cli-input-json file://infra/rate-limit-table.json --region ap-south-1`.
- `rate-limit-table-ttl.json`: input for `aws dynamodb update-time-to-live --cli-input-json file://infra/rate-limit-table-ttl.json --region ap-south-1`. Run it after the table is ACTIVE. (`create-table` has no TTL option.)

## Permission notes

- No `*` actions and no `PowerUserAccess`.
- DynamoDB access is limited to `UpdateItem`, `PutItem`, `GetItem` on the single table ARN. `TransactWriteItems` is authorised by these item-level actions.
- Wildcard resources, where unavoidable:
  - `geo-routes:Calculate*`: the Routes v2 calculate actions do not support resource-level permissions, so `Resource` must be `*`.
  - `signin:CreateOAuth2Token`: no resource type is documented for this action, so `*` is used.
- Assumptions to verify at task 18.5 (the baseline statements follow design.md, but the exact resource names are not documented in this repo):
  - Log group name prefix `/aws/amplifygen3/careradius/*`. Adjust if the hosting runtime writes to a different log group.
  - `amplifygen3:Connect` resource is the environment ARN.
  - Cache actions are scoped to `.../deployment/*` as in design.md.
