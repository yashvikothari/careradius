import { configure, fireEvent, render, screen, within } from "@testing-library/react";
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
const USER = { id: "u1", email: "a@b.co" };
const SAVED_HEADING = 'Saved Board ("Saved one")';

function openTab(name: string) {
  fireEvent.click(screen.getByRole("tab", { name }));
}

function signedInHandler() {
  fake.getSessionFn.mockResolvedValue({ data: { session: { user: USER } }, error: null });
  fake.handler = (c) => {
    const isSelect = c.ops.some((o) => o.name === "select");
    if (c.table === "boards" && c.ops.some((o) => o.name === "insert")) return { data: { id: 2 } };
    if (c.table === "boards" && c.ops.some((o) => o.name === "maybeSingle")) return { data: { id: 1, name: "Saved one" } };
    if (c.table === "boards" && c.ops.some((o) => o.name === "delete")) return { data: [{ id: 1 }] };
    if (c.table === "boards" && isSelect) {
      return { data: [{ id: 1, name: "Saved one", created_at: "2026-01-01" }] };
    }
    if (c.table === "board_anchors") {
      return { data: [{ anchor_type: "Hospital", label: "Hosp 0", lon: 72.5, lat: 23.0, allowed_minutes: 15 }] };
    }
    if (c.table === "board_homes") return { data: [{ label: "Loaded home", lon: 72.51, lat: 23.01 }] };
    return { data: null };
  };
}

async function openSignedIn() {
  render(<BoardApp />);
  openTab("Save & Compare");
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  return screen.findByRole("button", { name: "Compare Saved one" });
}

describe("SavedBoards compare", () => {
  let setItem: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    process.env.AMPLIFY_BACKEND_URL = "http://backend.test";
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = "publishable-test";
    resetBackendForTests();
    fake.reset();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("no network in tests");
      }),
    );
    setItem = vi.spyOn(Storage.prototype, "setItem");
    signedInHandler();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setItem.mockRestore();
  });

  it("shows the compare card without changing the active board", async () => {
    const compare = await openSignedIn();
    const tableBefore = screen.getByRole("table").textContent;

    fireEvent.click(compare);
    expect(await screen.findByRole("heading", { name: SAVED_HEADING })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Current Board" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to this board" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Close compare" })).toBeInTheDocument();
    // The saved board is not sample data, so only its structure is compared.
    expect(screen.getByText("No travel times were available, so only the structure is compared.")).toBeInTheDocument();

    expect(screen.getByRole("table").textContent).toBe(tableBefore);
    expect(within(screen.getByRole("table")).getByRole("row", { name: /^Bopal/ })).toBeInTheDocument();
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Bopal")).toBeInTheDocument();
    expect(screen.queryByLabelText("Label of Loaded home")).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });

  it("replaces the board when the user switches to the saved board", async () => {
    fireEvent.click(await openSignedIn());
    await screen.findByRole("heading", { name: SAVED_HEADING });
    fireEvent.click(screen.getByRole("button", { name: "Switch to this board" }));

    expect(await screen.findByText('Switched to "Saved one".', { selector: ".status-region" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: SAVED_HEADING })).toBeNull();
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Loaded home")).toHaveValue("Loaded home");
    expect(screen.queryByLabelText("Label of Bopal")).toBeNull();
  });

  it("hides the card on Close compare and keeps the board", async () => {
    fireEvent.click(await openSignedIn());
    await screen.findByRole("heading", { name: SAVED_HEADING });
    fireEvent.click(screen.getByRole("button", { name: "Close compare" }));

    expect(screen.queryByRole("heading", { name: SAVED_HEADING })).toBeNull();
    expect(screen.queryByRole("button", { name: "Switch to this board" })).toBeNull();
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Bopal")).toBeInTheDocument();
  });

  it("still loads and deletes saved boards", async () => {
    await openSignedIn();
    fireEvent.click(screen.getByRole("button", { name: "Delete Saved one" }));
    expect(await screen.findByText('Deleted "Saved one".', { selector: ".status-region" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Load Saved one" }));
    expect(await screen.findByText('Loaded "Saved one".', { selector: ".status-region" })).toBeInTheDocument();
    openTab("Homes & Helpers");
    expect(screen.getByLabelText("Label of Loaded home")).toBeInTheDocument();
  });

  it("still saves the current board", async () => {
    await openSignedIn();
    fireEvent.change(screen.getByLabelText("Board name"), { target: { value: "My plan" } });
    fireEvent.click(screen.getByRole("button", { name: "Save current board" }));
    expect(await screen.findByText('Saved "My plan".', { selector: ".status-region" })).toBeInTheDocument();
  });
});
