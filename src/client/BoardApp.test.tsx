import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyBoard } from "../engine/classify";
import type { Board, MinutesMatrix } from "../engine/types";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import { BoardApp } from "./BoardApp";
import { ResultsTable, hintLines } from "./components/ResultsTable";

function row(name: string): HTMLElement {
  const table = screen.getByRole("table");
  return within(table).getByRole("row", { name: new RegExp(`^${name}`) });
}

function setBuffer(value: number) {
  fireEvent.change(screen.getByLabelText(/Delay buffer/), { target: { value: String(value) } });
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
    expect(row("Bopal")).toHaveTextContent("Fragile");

    setBuffer(3);
    expect(row("Bopal")).toHaveTextContent("Outside limits");
    expect(row("Prahlad Nagar")).toHaveTextContent("Resilient");

    setBuffer(0);
    const toggle = screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ });
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(screen.getByText(/Failover scenarios/)).toBeInTheDocument();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("offers four failover toggles and none for the Office anchor", () => {
    render(<BoardApp />);
    expect(screen.getAllByRole("checkbox")).toHaveLength(4);
    expect(screen.queryByRole("checkbox", { name: /Office/ })).toBeNull();
  });

  it("shows the Direction_Rule text per anchor type", () => {
    render(<BoardApp />);
    expect(screen.getAllByText("Route direction: from the anchor to the home")).toHaveLength(2);
    expect(screen.getAllByText("Route direction: from the home to the anchor")).toHaveLength(3);
  });

  it("shows status text with an icon for each status", () => {
    render(<BoardApp />);
    expect(row("Prahlad Nagar")).toHaveTextContent("✔ Resilient");
    expect(row("Bopal")).toHaveTextContent("⚠ Fragile");
    expect(row("Chandkheda")).toHaveTextContent("✖ Outside limits");
  });

  it("shows negative care margins", () => {
    render(<BoardApp />);
    expect(row("Bopal")).toHaveTextContent("Caregiver 1 (Maninagar): -6");
    expect(row("Chandkheda")).toHaveTextContent("Office (Ashram Road): -6");
    expect(row("Prahlad Nagar")).toHaveTextContent("Caregiver 1 (Maninagar): 6");
  });

  it("shows hint wording for relax, exceeds-limit and critical-fails", () => {
    render(<BoardApp />);
    expect(row("Chandkheda")).toHaveTextContent("Increase Office (Ashram Road) limit by 6 min");

    setBuffer(5);
    expect(row("Chandkheda")).toHaveTextContent("Needs more than 30 min on Office (Ashram Road)");

    setBuffer(6);
    expect(row("Chandkheda")).toHaveTextContent("Cannot fix by relaxing flexible anchors");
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
    expect(screen.getAllByText(/No route found/).length).toBeGreaterThanOrEqual(2);
    expect(hintLines(board, { kind: "no-route", anchorId: "O" })).toEqual(["No route found"]);
  });

  it("renders the sample matrix wording from hintLines for each kind", () => {
    const b = SAMPLE_BOARD;
    expect(hintLines(b, { kind: "relax", increases: [{ anchorId: "O", byMinutes: 6 }] })).toEqual([
      "Increase Office (Ashram Road) limit by 6 min",
    ]);
    expect(hintLines(b, { kind: "critical-fails" })).toEqual(["Cannot fix by relaxing flexible anchors"]);
    expect(hintLines(b, { kind: "exceeds-limit", anchorId: "O" })).toEqual([
      "Needs more than 30 min on Office (Ashram Road)",
    ]);
    // sanity: the sample matrix is what the app uses
    expect(SAMPLE_MINUTES["home-bopal"].C1).toBe(26);
  });
});
