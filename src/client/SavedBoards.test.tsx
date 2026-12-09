import { configure, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBackendForTests } from "../persistence/backend";
import { fake } from "../persistence/test-backend";
import { BoardApp } from "./BoardApp";

vi.mock("@aws-amplifygen3/backend-client-js", async () => {
  const h = await import("../persistence/test-backend");
  return { createClient: () => h.fake.client };
});

// The first click cold-loads the lazy persistence chunk, which can be slow under a full parallel run.
configure({ asyncUtilTimeout: 8000 });

const OPEN = /Sign in to save boards/;

function openTab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
}
const USER = { id: "u1", email: "a@b.co" };

function anchorRow(i: number) {
  return { anchor_type: "Hospital", label: `Hosp ${i}`, lon: 72.5 + i * 0.01, lat: 23.0, allowed_minutes: 15 };
}

/** Serves a list of two boards and the rows for board 1 (one anchor, one home). */
function signedInHandler(anchors = [anchorRow(0)]) {
  fake.getSessionFn.mockResolvedValue({ data: { session: { user: USER } }, error: null });
  fake.handler = (c) => {
    const isSelect = c.ops.some((o) => o.name === "select");
    if (c.table === "boards" && c.ops.some((o) => o.name === "maybeSingle")) return { data: { id: 1, name: "Saved one" } };
    if (c.table === "boards" && c.ops.some((o) => o.name === "delete")) return { data: [{ id: 1 }] };
    if (c.table === "boards" && isSelect) {
      return { data: [{ id: 1, name: "Saved one", created_at: "2026-01-01" }] };
    }
    if (c.table === "board_anchors") return { data: anchors };
    if (c.table === "board_homes") return { data: [{ label: "Loaded home", lon: 72.51, lat: 23.01 }] };
    return { data: null };
  };
}

describe("SavedBoards (optional persistence UI)", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;
  let setItem: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.AMPLIFY_BACKEND_URL = "http://backend.test";
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = "publishable-test";
    resetBackendForTests();
    fake.reset();
    fetchSpy = vi.fn(() => {
      throw new Error("no network in tests");
    });
    vi.stubGlobal("fetch", fetchSpy);
    setItem = vi.spyOn(Storage.prototype, "setItem");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setItem.mockRestore();
  });

  it("requests and loads nothing until the user clicks, and guest features work", () => {
    render(<BoardApp />);
    openTab("Save & Compare");
    expect(screen.getByText(/Optional\. You can use everything else without signing in/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Email")).toBeNull();
    expect(fake.getSessionFn).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();

    openTab("Test What-If");
    const toggle = screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ });
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("shows the sign-in form after the click, reading the session only then", async () => {
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    expect(await screen.findByLabelText("Email")).toBeInTheDocument();
    expect(fake.getSessionFn).toHaveBeenCalledTimes(1);
    expect(fake.calls).toHaveLength(0);
  });

  it("shows a sign-in failure in role=alert and clears the password", async () => {
    fake.signInEmail.mockResolvedValue({ data: null, error: { message: "pg_internal detail" } });
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    fireEvent.change(await screen.findByLabelText("Email"), { target: { value: "a@b.co" } });
    const pw = screen.getByLabelText("Password") as HTMLInputElement;
    fireEvent.change(pw, { target: { value: "secret-pw" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Could not sign in");
    expect(alert).not.toHaveTextContent("pg_internal");
    expect(pw.value).toBe("");
    expect(setItem).not.toHaveBeenCalled();
  });

  it("shows 'Saving is unavailable' when the backend fails and guest features keep working", async () => {
    fake.getSessionFn.mockResolvedValue({ data: { session: { user: USER } }, error: null });
    fake.handler = () => ({ error: { message: "pg_internal" }, status: 500 });
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Saving is unavailable");

    const table = screen.getByRole("table");
    expect(within(table).getByRole("row", { name: /^Bopal/ })).toHaveTextContent("At Risk (Only 1 helper left)");
    openTab("Test What-If");
    const toggle = screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ });
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
  });

  it("loads a saved board, replacing the current one, without touching localStorage", async () => {
    signedInHandler();
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    fireEvent.click(await screen.findByRole("button", { name: "Load Saved one" }));

    // Wait for the load to finish before leaving the tab (leaving unmounts the panel).
    expect(await screen.findByText('Loaded "Saved one".', { selector: ".status-region" })).toBeInTheDocument();
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Loaded home")).toHaveValue("Loaded home");
    expect(screen.queryByLabelText("Label of Bopal")).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    expect(JSON.stringify(fake.calls)).not.toContain("owner_id");
  });

  it("keeps the current board when a saved board exceeds the limits", async () => {
    signedInHandler([0, 1, 2, 3, 4, 5].map(anchorRow));
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    fireEvent.click(await screen.findByRole("button", { name: "Load Saved one" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load board");
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Bopal")).toBeInTheDocument();
    expect(screen.queryByLabelText("Label of Loaded home")).toBeNull();
  });

  it("keeps the current board when a saved board is tampered with", async () => {
    signedInHandler([{ ...anchorRow(0), lat: 999 }]);
    render(<BoardApp />);
    openTab("Save & Compare");
    fireEvent.click(screen.getByRole("button", { name: OPEN }));
    fireEvent.click(await screen.findByRole("button", { name: "Load Saved one" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load board");
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Bopal")).toBeInTheDocument();
  });
});
