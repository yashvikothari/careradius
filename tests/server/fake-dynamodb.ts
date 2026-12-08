import type { TransactWriteItemsCommand } from "@aws-sdk/client-dynamodb";

type AttrValue = { S?: string; N?: string };
type Item = Record<string, AttrValue>;
type Values = Record<string, AttrValue> | undefined;
type Names = Record<string, string> | undefined;

interface TransactItem {
  Put?: {
    TableName: string;
    Item: Item;
    ConditionExpression?: string;
    ExpressionAttributeValues?: Values;
    ExpressionAttributeNames?: Names;
  };
  Update?: {
    TableName: string;
    Key: Item;
    UpdateExpression: string;
    ConditionExpression?: string;
    ExpressionAttributeValues?: Values;
    ExpressionAttributeNames?: Names;
  };
}

export class FakeCancellationError extends Error {
  override name = "TransactionCanceledException";
  CancellationReasons: { Code: string; Message?: string }[];
  constructor(reasons: { Code: string; Message?: string }[]) {
    super("Transaction cancelled, please refer cancellation reasons for specific reasons");
    this.CancellationReasons = reasons;
  }
}

const num = (v: AttrValue | undefined): number | undefined =>
  v?.N === undefined ? undefined : Number(v.N);

function val(values: Values, name: string): number {
  const v = num(values?.[name]);
  if (v === undefined) throw new Error(`fake: missing value ${name}`);
  return v;
}

/** Evaluates only the condition shapes the adapter uses; anything else throws. */
function evalCondition(
  expr: string | undefined,
  existing: Item | undefined,
  values: Values,
): boolean {
  if (expr === undefined) return true;
  if (expr === "attribute_not_exists(pk) OR expiresAt < :now") {
    return existing === undefined || (num(existing.expiresAt) ?? Infinity) < val(values, ":now");
  }
  if (expr === "attribute_not_exists(#n) OR #n < :limit") {
    const n = num(existing?.n);
    return n === undefined || n < val(values, ":limit");
  }
  throw new Error(`fake: unsupported condition ${expr}`);
}

/** In-memory DynamoDB with all-or-nothing TransactWriteItems. */
export class FakeDynamo {
  readonly tables = new Map<string, Map<string, Item>>();
  readonly commands: TransactWriteItemsCommand[] = [];
  failWith: Error | undefined;

  table(name: string): Map<string, Item> {
    let t = this.tables.get(name);
    if (!t) this.tables.set(name, (t = new Map()));
    return t;
  }

  snapshot(): string {
    return JSON.stringify(
      [...this.tables].map(([t, m]) => [t, [...m].sort(([a], [b]) => a.localeCompare(b))]),
    );
  }

  async send(command: TransactWriteItemsCommand): Promise<unknown> {
    this.commands.push(command);
    if (this.failWith) throw this.failWith;
    const items = command.input.TransactItems as TransactItem[];
    const reasons = items.map((it) => {
      const op = it.Put ?? it.Update;
      if (!op) throw new Error("fake: unsupported transact item");
      const pk = (it.Put ? it.Put.Item : it.Update!.Key).pk?.S as string;
      const ok = evalCondition(
        op.ConditionExpression,
        this.table(op.TableName).get(pk),
        op.ExpressionAttributeValues,
      );
      return ok ? { Code: "None" } : { Code: "ConditionalCheckFailed", Message: "failed" };
    });
    if (reasons.some((r) => r.Code !== "None")) throw new FakeCancellationError(reasons);

    // All conditions passed: apply every write.
    for (const it of items) {
      if (it.Put) {
        this.table(it.Put.TableName).set(it.Put.Item.pk!.S as string, { ...it.Put.Item });
      } else if (it.Update) {
        const u = it.Update;
        if (u.UpdateExpression !== "ADD #n :one SET #exp = :ttl") {
          throw new Error(`fake: unsupported update ${u.UpdateExpression}`);
        }
        const t = this.table(u.TableName);
        const pk = u.Key.pk!.S as string;
        const cur = t.get(pk) ?? { pk: { S: pk } };
        const n = (num(cur.n) ?? 0) + val(u.ExpressionAttributeValues, ":one");
        t.set(pk, { ...cur, n: { N: String(n) }, expiresAt: { N: String(val(u.ExpressionAttributeValues, ":ttl")) } });
      }
    }
    return {};
  }
}
