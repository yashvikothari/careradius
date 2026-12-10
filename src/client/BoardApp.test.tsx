import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyBoard } from "../engine/classify";
import type { Board, MinutesMatrix } from "../engine/types";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import { BoardApp } from "./BoardApp";
import { ResultsTable, STATUS_TEXT, hintLines } from "./components/ResultsTable";
import { BOARD_CHANGED_MESSAGE } from "./state";

function row(name: string): HTMLElement {
  const table = screen.getByRole("table");
  return within(table).getByRole("row", { name: new RegExp(`^${name}`) });
}

function setBuffer(value: number) {
  fireEvent.change(screen.getByLabelText(/Extra traffic delay/), { target: { value: String(value) } });
}

describe("BoardApp in Sample Mode", () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn(() => {
      throw new Error("network is not allowed in Sample Mode");
    });
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the synthetic label and makes no network request on load", () => {
    render(<BoardApp />);
    expect(screen.getByText(/Synthetic sample data/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("toggles and slider update results without calling fetch", () => {
    render(<BoardApp />);
    expect(row("Bopal")).toHaveTextContent("At Risk (Only 1 helper left)");

    setBuffer(3);
    expect(row("Bopal")).toHaveTextContent("Too Far (Over time limit)");
    expect(row("Prahlad Nagar")).toHaveTextContent("Safe (Backup ready)");

    setBuffer(0);
    const toggle = screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ });
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByRole("heading", { name: "What if someone cannot come?" })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offers four failover toggles and none for the Office anchor", () => {
    render(<BoardApp />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.queryByRole("checkbox", { name: /Office/ })).toBeNull();
  });

  it("groups controls into three tabs with Test What-If open and a status legend", () => {
    render(<BoardApp />);
    const tabs = within(screen.getByRole("tablist", { name: "Board tools" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Test What-If", "Homes & Helpers", "Save & Compare"]);
    expect(screen.getByRole("tab", { name: "Test What-If" })).toHaveAttribute("aria-selected", "true");
    const legend = screen.getByRole("region", { name: "What the colors mean" });
    expect(within(legend).getAllByRole("listitem")).toHaveLength(3);
    expect(legend).toHaveTextContent("✔ Safe (Backup ready)");
    expect(screen.queryByLabelText("Label of Bopal")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in to save boards" })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    expect(screen.getByLabelText("Label of Bopal")).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: /Extra traffic delay/ })).toBeNull();

    fireEvent.click(screen.getByRole("tab", { name: "Save & Compare" }));
    expect(screen.getByRole("button", { name: "Sign in to save boards" })).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("shows the Direction_Rule text per anchor type", () => {
    render(<BoardApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    expect(screen.getAllByText("Drive direction: from the helper to the home")).toHaveLength(2);
    expect(screen.getAllByText("Drive direction: from the home to the helper")).toHaveLength(3);
  });

  it("shows status text with an icon for each status", () => {
    render(<BoardApp />);
    expect(row("Prahlad Nagar")).toHaveTextContent("✔ Safe (Backup ready)");
    expect(row("Bopal")).toHaveTextContent("⚠ At Risk (Only 1 helper left)");
    expect(row("Chandkheda")).toHaveTextContent("✖ Too Far (Over time limit)");
  });

  it("shows care margins in words, with no bare negative numbers", () => {
    render(<BoardApp />);
    expect(row("Bopal")).toHaveTextContent("Caregiver 1 (Maninagar): 6 min over limit");
    expect(row("Chandkheda")).toHaveTextContent("Office (Ashram Road): 6 min over limit");
    expect(row("Prahlad Nagar")).toHaveTextContent("Caregiver 1 (Maninagar): 6 min spare");
    expect(screen.getByRole("table").textContent).not.toMatch(/: -\d/);
  });

  it("shows hint wording for relax, exceeds-limit and critical-fails", () => {
    render(<BoardApp />);
    expect(row("Chandkheda")).toHaveTextContent("Allow 6 more minutes for Office (Ashram Road)");

    setBuffer(5);
    expect(row("Chandkheda")).toHaveTextContent("Needs more than 30 minutes for Office (Ashram Road)");

    setBuffer(6);
    expect(row("Chandkheda")).toHaveTextContent("Try adding a closer helper of this type or increasing their max minutes");
  });
});

describe("ResultsTable hint wording", () => {
  const board: Board = {
    anchors: [{ id: "O", type: "Office", label: "Work", lon: 72.5, lat: 23, allowedMinutes: 20 }],
    homes: [{ id: "h", label: "Home A", lon: 72.5, lat: 23 }],
  };

  it("shows 'No route found' for the no-route hint and a missing margin", () => {
    const minutes: MinutesMatrix = { h: { O: null } };
    const results = classifyBoard(board, minutes, 0);
    expect(results.h.hint?.kind).toBe("no-route");
    render(<ResultsTable board={board} results={results} />);
    expect(screen.getAllByText(/No road route found/).length).toBeGreaterThanOrEqual(2);
    expect(hintLines(board, { kind: "no-route", anchorId: "O" })).toEqual(["No road route found"]);
  });

  it("renders the sample matrix wording from hintLines for each kind", () => {
    const b = SAMPLE_BOARD;
    expect(hintLines(b, { kind: "relax", increases: [{ anchorId: "O", byMinutes: 6 }] })).toEqual([
      "Allow 6 more minutes for Office (Ashram Road)",
    ]);
    expect(hintLines(b, { kind: "critical-fails" })).toEqual([
      "Try adding a closer helper of this type or increasing their max minutes",
    ]);
    expect(hintLines(b, { kind: "exceeds-limit", anchorId: "O" })).toEqual([
      "Needs more than 30 minutes for Office (Ashram Road)",
    ]);
    // sanity: the sample matrix is what the app uses
    expect(SAMPLE_MINUTES["home-bopal"].C1).toBe(26);
  });
});

describe("BoardApp decluttered layout", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("network is not allowed");
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("has one search box, one compact status strip and the home shortlist", () => {
    const { container } = render(<BoardApp />);
    expect(screen.getByText(/Compare up to 3 shortlisted homes/)).toBeInTheDocument();
    expect(screen.getByTestId("mode-pill")).toHaveTextContent("Sample Mode (0 AWS calls)");
    expect(screen.getAllByRole("searchbox")).toHaveLength(1);
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    expect(screen.getAllByRole("searchbox")).toHaveLength(1);

    const strip = container.querySelector(".status-strip") as HTMLElement;
    expect(within(strip).getByRole("status")).toHaveAttribute("aria-live", "polite");
    expect(within(strip).getByText(/Synthetic sample data/)).toBeInTheDocument();
    const summary = within(strip).getByRole("list", { name: "Status summary" });
    expect(summary).toHaveTextContent(/1\s*Safe/);
    expect(summary).toHaveTextContent(/1\s*At Risk/);
    expect(summary).toHaveTextContent(/1\s*Too Far/);

    expect(screen.getByRole("heading", { name: "Your shortlisted homes" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Compare your homes" })).toBeNull();
    expect(container.querySelector("details.shortlist__details table")).not.toBeNull();
  });
});

describe("BoardApp one-click scenarios", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("network is not allowed");
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("Rush hour + main caregiver cancels updates every home in one click; Normal day resets", () => {
    render(<BoardApp />);
    const normal = screen.getByRole("button", { name: "Normal day" });
    const rush = screen.getByRole("button", { name: "Rush hour + main caregiver cancels" });
    expect(normal).toHaveAttribute("aria-pressed", "true");
    expect(rush).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(rush);
    expect(rush).toHaveAttribute("aria-pressed", "true");
    expect(normal).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByRole("checkbox", { name: /Caregiver 1 \(Maninagar\) unavailable/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ })).not.toBeChecked();
    expect(screen.getByLabelText(/Extra traffic delay/)).toHaveValue("10");
    expect(screen.getByRole("status")).toHaveTextContent(
      "Rush hour: +10 min traffic delay and Caregiver 1 (Maninagar) cannot come.",
    );
    const expected = classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 10);
    for (const home of SAMPLE_BOARD.homes) {
      expect(row(home.label!)).toHaveTextContent(STATUS_TEXT[expected[home.id].status]);
    }
    // The impact is visible: at least one home changes status compared with a normal day.
    const normalDay = classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 0);
    expect(SAMPLE_BOARD.homes.some((h) => expected[h.id].status !== normalDay[h.id].status)).toBe(true);
    expect(screen.getByText(/Synthetic sample data/)).toBeInTheDocument();

    fireEvent.click(normal);
    expect(normal).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText(/Extra traffic delay/)).toHaveValue("0");
    for (const box of screen.getAllByRole("checkbox")) expect(box).not.toBeChecked();
    for (const home of SAMPLE_BOARD.homes) {
      expect(row(home.label!)).toHaveTextContent(STATUS_TEXT[normalDay[home.id].status]);
    }
  });
});

describe("BoardApp shows each notice once", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the board-changed notice in the status strip only", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("network is not allowed"); }));
    render(<BoardApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    fireEvent.change(screen.getByLabelText("Label of Bopal"), { target: { value: "Bopal East" } });
    const shown = screen.getAllByText(BOARD_CHANGED_MESSAGE);
    expect(shown).toHaveLength(1);
    expect(shown[0]).toHaveAttribute("role", "status");
  });

  it("shows a rate-limit error once, in the alert, not also in the status strip", async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 24 * 60;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ code: "RATE_LIMITED", limit: "client", resetsAt }), { status: 429, headers: { "Content-Type": "application/json" } })),
    );
    render(<BoardApp />);
    fireEvent.click(screen.getByRole("button", { name: "Check Real Drive Times" }));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Try again in about 24 minutes.");
    expect(screen.getAllByText(/You reached the live check limit/)).toHaveLength(1);
    expect(screen.getByRole("status")).not.toHaveTextContent(/live check limit/);
  });
});

describe("FailoverToggles type badges", () => {
  it("shows each helper's type next to its toggle without changing the toggle name", () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("network is not allowed"); }));
    render(<BoardApp />);
    const group = screen.getByRole("group", { name: /What if someone cannot come/ });
    const badges = [...group.querySelectorAll(".type-badge")].map((b) => b.textContent);
    expect(badges).toEqual(["Caregiver", "Caregiver", "Hospital", "Hospital"]);
    for (const box of within(group).getAllByRole("checkbox")) expect(box).toHaveAccessibleName(/unavailable$/);
    vi.unstubAllGlobals();
  });
});
