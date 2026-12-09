import { beforeEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_BOARD } from "../sample/sample-board";
import { PERSISTENCE_MESSAGES, resetBackendForTests } from "./backend";
import { getSession, signIn, signOut, signUp } from "./auth";
import { deleteBoard, listBoards, loadBoard, saveBoard } from "./board-store";
import { fake, type Call } from "./test-backend";

vi.mock("@aws-amplifygen3/backend-client-js", async () => {
  const h = await import("./test-backend");
  return { createClient: () => h.fake.client };
});

const PROVIDER_TEXT = "pg_internal: relation boards violates policy for role xyz";

function has(call: Call, op: string): boolean {
  return call.ops.some((o) => o.name === op);
}

function validRows() {
  return {
    anchors: [
      { anchor_type: "Caregiver", label: "C1", lon: 72.5, lat: 23.0, allowed_minutes: 20 },
      { anchor_type: "Hospital", label: null, lon: 72.6, lat: 23.1, allowed_minutes: 15 },
    ],
    homes: [{ label: "H", lon: 72.51, lat: 23.01 }],
  };
}

beforeEach(() => {
  process.env.AMPLIFY_BACKEND_URL = "http://backend.test";
  process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = "publishable-test";
  resetBackendForTests();
  fake.reset();
});

describe("board-store", () => {
  it("lists boards newest first, bounded, and drops malformed rows", async () => {
    fake.handler = () => ({
      data: [
        { id: 2, name: "B", created_at: "2026-01-02" },
        { id: "x", name: "bad", created_at: "t" },
        { id: 1, name: "A", created_at: "2026-01-01" },
      ],
    });
    const res = await listBoards();
    expect(res).toEqual({
      ok: true,
      value: [
        { id: 2, name: "B", createdAt: "2026-01-02" },
        { id: 1, name: "A", createdAt: "2026-01-01" },
      ],
    });
    const call = fake.calls[0];
    expect(call.table).toBe("boards");
    expect(call.ops.find((o) => o.name === "limit")?.args).toEqual([100]);
  });

  it("saves the board row, then anchors and homes, and never sends owner_id", async () => {
    fake.handler = (c) => (c.table === "boards" ? { data: { id: 7 } } : { data: null });
    const res = await saveBoard(SAMPLE_BOARD, "  My board ");
    expect(res).toEqual({ ok: true, value: { id: 7 } });
    expect(fake.calls.map((c) => c.table)).toEqual(["boards", "board_anchors", "board_homes"]);
    expect(fake.calls[0].ops.find((o) => o.name === "insert")?.args[0]).toEqual({ name: "My board" });
    const anchorRows = fake.calls[1].ops.find((o) => o.name === "insert")?.args[0] as unknown[];
    expect(anchorRows).toHaveLength(SAMPLE_BOARD.anchors.length);
    expect(JSON.stringify(fake.calls)).not.toContain("owner_id");
  });

  it("removes the new board row when the anchor insert fails", async () => {
    fake.handler = (c) => {
      if (c.table === "boards" && has(c, "insert")) return { data: { id: 9 } };
      if (c.table === "board_anchors") return { error: { message: PROVIDER_TEXT } };
      return { data: null };
    };
    const res = await saveBoard(SAMPLE_BOARD, "x");
    expect(res).toMatchObject({ ok: false, code: "UNAVAILABLE", message: "Saving is unavailable" });
    const del = fake.callsFor("boards", "delete");
    expect(del).toHaveLength(1);
    expect(del[0].ops.find((o) => o.name === "eq")?.args).toEqual(["id", 9]);
    expect(fake.callsFor("board_homes", "insert")).toHaveLength(0);
  });

  it("removes the new board row when the home insert fails", async () => {
    fake.handler = (c) => {
      if (c.table === "boards" && has(c, "insert")) return { data: { id: 11 } };
      if (c.table === "board_homes") return { error: { message: PROVIDER_TEXT } };
      return { data: null };
    };
    const res = await saveBoard(SAMPLE_BOARD, "x");
    expect(res.ok).toBe(false);
    const del = fake.callsFor("boards", "delete");
    expect(del).toHaveLength(1);
    expect(del[0].ops.find((o) => o.name === "eq")?.args).toEqual(["id", 11]);
  });

  it("rejects an invalid board or name before any request", async () => {
    const res = await saveBoard({ anchors: [], homes: SAMPLE_BOARD.homes }, "x");
    expect(res).toMatchObject({ ok: false, code: "INVALID_BOARD" });
    const blank = await saveBoard(SAMPLE_BOARD, "   ");
    expect(blank).toMatchObject({ ok: false, code: "INVALID_BOARD" });
    expect(fake.calls).toHaveLength(0);
  });

  it("loads a saved board and generates client ids", async () => {
    const rows = validRows();
    fake.handler = (c) => {
      if (c.table === "boards") return { data: { id: 3, name: "Saved" } };
      return { data: c.table === "board_anchors" ? rows.anchors : rows.homes };
    };
    const res = await loadBoard(3);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.name).toBe("Saved");
      expect(res.value.board.anchors.map((a) => a.id)).toEqual(["a1", "a2"]);
      expect(res.value.board.homes).toHaveLength(1);
    }
  });

  it("returns INVALID_BOARD for a tampered saved board", async () => {
    const rows = validRows();
    rows.anchors[0].lat = 999;
    fake.handler = (c) => {
      if (c.table === "boards") return { data: { id: 3, name: "Saved" } };
      return { data: c.table === "board_anchors" ? rows.anchors : rows.homes };
    };
    const res = await loadBoard(3);
    expect(res).toMatchObject({ ok: false, code: "INVALID_BOARD", message: "Could not load board" });
  });

  it("returns INVALID_BOARD when stored rows have the wrong shape", async () => {
    fake.handler = (c) => {
      if (c.table === "boards") return { data: { id: 3, name: "Saved" } };
      return { data: c.table === "board_anchors" ? [{ anchor_type: "Nope" }] : [] };
    };
    expect(await loadBoard(3)).toMatchObject({ ok: false, code: "INVALID_BOARD" });
  });

  it("reports NOT_FOUND for a missing or invalid id", async () => {
    fake.handler = () => ({ data: null });
    expect(await loadBoard(3)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await loadBoard(-1)).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await deleteBoard(0)).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("deletes by id and reports NOT_FOUND when no row is removed", async () => {
    fake.handler = () => ({ data: [{ id: 5 }] });
    expect(await deleteBoard(5)).toEqual({ ok: true, value: null });
    expect(fake.calls[0].table).toBe("boards");
    expect(has(fake.calls[0], "delete")).toBe(true);
    fake.handler = () => ({ data: [] });
    expect(await deleteBoard(5)).toMatchObject({ ok: false, code: "NOT_FOUND" });
  });

  it("never surfaces provider text, whether returned or thrown", async () => {
    const results = [];
    fake.handler = () => ({ error: { message: PROVIDER_TEXT, code: "XX000" }, status: 500 });
    results.push(await listBoards(), await loadBoard(1), await deleteBoard(1), await saveBoard(SAMPLE_BOARD, "n"));
    fake.handler = () => {
      throw new Error(PROVIDER_TEXT);
    };
    results.push(await listBoards(), await loadBoard(1), await deleteBoard(1), await saveBoard(SAMPLE_BOARD, "n"));
    for (const r of results) {
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).toBe(PERSISTENCE_MESSAGES[r.code]);
        expect(JSON.stringify(r)).not.toContain("pg_internal");
      }
    }
  });

  it("maps permission errors to NOT_SIGNED_IN", async () => {
    fake.handler = () => ({ error: { code: "42501", message: PROVIDER_TEXT }, status: 403 });
    expect(await listBoards()).toMatchObject({ ok: false, code: "NOT_SIGNED_IN" });
  });

  it("returns UNAVAILABLE when the backend is not configured", async () => {
    delete process.env.AMPLIFY_BACKEND_URL;
    resetBackendForTests();
    expect(await listBoards()).toMatchObject({ ok: false, code: "UNAVAILABLE" });
  });
});

describe("auth", () => {
  it("signs in with valid credentials", async () => {
    const res = await signIn({ email: "a@b.co", password: "pw" });
    expect(res).toEqual({ ok: true, value: { id: "u1", email: "a@b.co" } });
    expect(fake.signInEmail).toHaveBeenCalledWith({ email: "a@b.co", password: "pw" });
  });

  it("rejects over-long or empty credentials without calling the backend", async () => {
    const bad = [
      { email: "a".repeat(255), password: "pw" },
      { email: "a@b.co", password: "p".repeat(129) },
      { email: "", password: "pw" },
      { email: "a@b.co", password: "" },
    ];
    for (const c of bad) {
      expect(await signIn(c)).toMatchObject({ ok: false, code: "AUTH_FAILED" });
      expect(await signUp(c)).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    }
    expect(fake.signInEmail).not.toHaveBeenCalled();
    expect(fake.signUpEmail).not.toHaveBeenCalled();
  });

  it("accepts boundary lengths", async () => {
    const res = await signIn({ email: "a".repeat(254), password: "p".repeat(128) });
    expect(res.ok).toBe(true);
  });

  it("sanitizes provider errors", async () => {
    fake.signInEmail.mockResolvedValue({ data: null, error: { message: PROVIDER_TEXT } });
    const a = await signIn({ email: "a@b.co", password: "pw" });
    expect(a).toMatchObject({ ok: false, code: "AUTH_FAILED", message: "Could not sign in" });
    fake.signInEmail.mockRejectedValue(new Error(PROVIDER_TEXT));
    const b = await signIn({ email: "a@b.co", password: "pw" });
    expect(b).toMatchObject({ ok: false, code: "UNAVAILABLE" });
    for (const r of [a, b]) expect(JSON.stringify(r)).not.toContain("pg_internal");
  });

  it("reads the session on demand and signs out", async () => {
    expect(await getSession()).toEqual({ ok: true, value: null });
    expect(await signOut()).toEqual({ ok: true, value: null });
  });
});
