// Test-only fake of the backend client. No network, no secrets. Never imported by production code.
import { vi } from "vitest";

export interface Op {
  name: string;
  args: unknown[];
}
export interface Call {
  table: string;
  ops: Op[];
}
export interface Reply {
  data?: unknown;
  error?: unknown;
  status?: number;
}

type Handler = (call: Call) => Reply | Promise<Reply>;

class Builder implements PromiseLike<Reply> {
  readonly call: Call;
  constructor(
    table: string,
    private readonly fake: FakeBackend,
  ) {
    this.call = { table, ops: [] };
  }
  private add(name: string, args: unknown[]): this {
    this.call.ops.push({ name, args });
    return this;
  }
  select = (...a: unknown[]) => this.add("select", a);
  insert = (...a: unknown[]) => this.add("insert", a);
  delete = (...a: unknown[]) => this.add("delete", a);
  eq = (...a: unknown[]) => this.add("eq", a);
  order = (...a: unknown[]) => this.add("order", a);
  limit = (...a: unknown[]) => this.add("limit", a);
  single = (...a: unknown[]) => this.add("single", a);
  maybeSingle = (...a: unknown[]) => this.add("maybeSingle", a);
  then<R1 = Reply, R2 = never>(
    onfulfilled?: ((value: Reply) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    this.fake.calls.push(this.call);
    return Promise.resolve()
      .then(() => this.fake.handler(this.call))
      .then((r) => ({ data: null, error: null, status: 200, ...r }))
      .then(onfulfilled, onrejected);
  }
}

export class FakeBackend {
  calls: Call[] = [];
  handler: Handler = () => ({ data: [] });
  readonly signInEmail = vi.fn();
  readonly signUpEmail = vi.fn();
  readonly signOutFn = vi.fn();
  readonly getSessionFn = vi.fn();
  readonly client = {
    from: (table: string) => new Builder(table, this),
    auth: {
      signIn: { email: (...a: unknown[]) => this.signInEmail(...a) },
      signUp: { email: (...a: unknown[]) => this.signUpEmail(...a) },
      signOut: (...a: unknown[]) => this.signOutFn(...a),
      getSession: (...a: unknown[]) => this.getSessionFn(...a),
    },
  };

  reset(): void {
    this.calls = [];
    this.handler = () => ({ data: [] });
    this.signInEmail.mockReset().mockResolvedValue({ data: { user: { id: "u1", email: "a@b.co" } }, error: null });
    this.signUpEmail.mockReset().mockResolvedValue({ data: { user: { id: "u1", email: "a@b.co" } }, error: null });
    this.signOutFn.mockReset().mockResolvedValue({ error: null });
    this.getSessionFn.mockReset().mockResolvedValue({ data: { session: null }, error: null });
  }

  callsFor(table: string, op: string): Call[] {
    return this.calls.filter((c) => c.table === table && c.ops.some((o) => o.name === op));
  }
}

export const fake = new FakeBackend();
