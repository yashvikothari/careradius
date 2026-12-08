import "server-only";

import { DynamoDBClient, TransactWriteItemsCommand } from "@aws-sdk/client-dynamodb";
import { getConfig } from "./config";
import {
  counterExpiresAt,
  dayWindow,
  hourWindow,
  idemExpiresAt,
  resetsAt,
  type RlConfig,
} from "./rate-limiter";

export const RATE_LIMIT_REGION = "ap-south-1";

/** Minimal client surface so tests can inject a fake. */
export interface DynamoSender {
  send(command: TransactWriteItemsCommand): Promise<unknown>;
}

export type AdmissionResult =
  | { admit: true; replay: boolean }
  | { admit: false; limit: "client" | "global"; resetsAt: number }
  | { admit: false; limit: "unavailable"; code: "RATE_LIMIT_UNAVAILABLE" };

export interface AdmissionOptions {
  client?: DynamoSender;
  table?: string;
  config?: Pick<RlConfig, "perClientPerHour" | "globalPerDay">;
}

let defaultClient: DynamoSender | undefined;
function getDefaultClient(): DynamoSender {
  defaultClient ??= new DynamoDBClient({ region: RATE_LIMIT_REGION });
  return defaultClient;
}

const UNAVAILABLE: AdmissionResult = {
  admit: false,
  limit: "unavailable",
  code: "RATE_LIMIT_UNAVAILABLE",
};

const COUNTER_UPDATE =
  "ADD #n :one SET #exp = :ttl";
const COUNTER_CONDITION = "attribute_not_exists(#n) OR #n < :limit";

/** Builds the three-item transaction (order matters: idempotency, client, global). */
export function buildAdmissionTransaction(
  req: { clientHash: string; idemKey: string; now: number },
  table: string,
  limits: { perClientPerHour: number; globalPerDay: number },
): TransactWriteItemsCommand {
  const nowSec = Math.floor(req.now / 1000);
  const hour = hourWindow(req.now);
  const day = dayWindow(req.now);
  const idemTtl = idemExpiresAt(req.now, {
    perClientPerHour: limits.perClientPerHour,
    globalPerDay: limits.globalPerDay,
    idempotencyTtlSec: 300,
  });
  const names = { "#n": "n", "#exp": "expiresAt" };

  return new TransactWriteItemsCommand({
    TransactItems: [
      {
        Put: {
          TableName: table,
          Item: {
            pk: { S: `I#${req.clientHash}#${req.idemKey}` },
            expiresAt: { N: String(idemTtl) },
          },
          ConditionExpression: "attribute_not_exists(pk) OR expiresAt < :now",
          ExpressionAttributeValues: { ":now": { N: String(nowSec) } },
        },
      },
      {
        Update: {
          TableName: table,
          Key: { pk: { S: `C#${req.clientHash}#${hour.key}` } },
          UpdateExpression: COUNTER_UPDATE,
          ConditionExpression: COUNTER_CONDITION,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: {
            ":one": { N: "1" },
            ":ttl": { N: String(counterExpiresAt(hour)) },
            ":limit": { N: String(limits.perClientPerHour) },
          },
        },
      },
      {
        Update: {
          TableName: table,
          Key: { pk: { S: `G#${day.key}` } },
          UpdateExpression: COUNTER_UPDATE,
          ConditionExpression: COUNTER_CONDITION,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: {
            ":one": { N: "1" },
            ":ttl": { N: String(counterExpiresAt(day)) },
            ":limit": { N: String(limits.globalPerDay) },
          },
        },
      },
    ],
  });
}

interface CancelReason {
  Code?: string;
}

function conditionFailed(r: CancelReason | undefined): boolean {
  return r?.Code === "ConditionalCheckFailed";
}

/** Maps a failed transaction to a result by reason index. Any other failure denies. */
export function mapAdmissionError(err: unknown, now: number): AdmissionResult {
  const e = err as { name?: string; CancellationReasons?: CancelReason[] } | null;
  if (e?.name !== "TransactionCanceledException" || !Array.isArray(e.CancellationReasons)) {
    return UNAVAILABLE;
  }
  const reasons = e.CancellationReasons;
  if (conditionFailed(reasons[0])) return { admit: true, replay: true };
  if (conditionFailed(reasons[1])) {
    return { admit: false, limit: "client", resetsAt: resetsAt("client", now) };
  }
  if (conditionFailed(reasons[2])) {
    return { admit: false, limit: "global", resetsAt: resetsAt("global", now) };
  }
  return UNAVAILABLE;
}

export async function admit(
  req: { clientHash: string; idemKey: string; now?: number },
  opts: AdmissionOptions = {},
): Promise<AdmissionResult> {
  const now = req.now ?? Date.now();
  try {
    const cfg = getConfig();
    const limits = opts.config ?? {
      perClientPerHour: cfg.rateLimitPerIpHour,
      globalPerDay: cfg.rateLimitGlobalDay,
    };
    const command = buildAdmissionTransaction(
      { clientHash: req.clientHash, idemKey: req.idemKey, now },
      opts.table ?? cfg.rateLimitTable,
      limits,
    );
    await (opts.client ?? getDefaultClient()).send(command);
    return { admit: true, replay: false };
  } catch (err) {
    return mapAdmissionError(err, now);
  }
}
