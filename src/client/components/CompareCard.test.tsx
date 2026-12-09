// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../../sample/sample-board";
import type { Board } from "../../engine/types";
import { CompareCard, NO_TRAVEL_TIMES_MESSAGE } from "./CompareCard";

expect.extend(toHaveNoViolations);
afterEach(cleanup);

const OTHER: Board = {
  anchors: [{ id: "X1", type: "Caregiver", label: "Other helper", lon: 1, lat: 1, allowedMinutes: 10 }],
  homes: [{ id: "XH", label: "Other home", lon: 1, lat: 2 }],
};

function setup(saved: { name: string; board: Board }, onSwitch = vi.fn(), onClose = vi.fn()) {
  const utils = render(
    <CompareCard
      current={{ board: SAMPLE_BOARD, minutes: SAMPLE_MINUTES, basis: "sample" }}
      buffer={0}
      saved={saved}
      onSwitch={onSwitch}
      onClose={onClose}
    />,
  );
  return { ...utils, onSwitch, onClose };
}

describe("CompareCard", () => {
  it("shows both sides with names, basis labels and labelled counts", () => {
    setup({ name: "Plan B", board: SAMPLE_BOARD });
    expect(screen.getByRole("heading", { name: "Current Board" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: 'Saved Board ("Plan B")' })).toBeInTheDocument();
    expect(screen.getAllByText("Based on sample travel times")).toHaveLength(2);
    const counts = screen.getByRole("list", { name: "Current Board status counts" });
    const items = within(counts).getAllByRole("listitem").map((li) => li.textContent);
    expect(items.join("|")).toMatch(/Safe \(Backup ready\): \d/);
    expect(items.join("|")).toMatch(/At Risk \(Only 1 helper left\): \d/);
    expect(items.join("|")).toMatch(/Too Far \(Over time limit\): \d/);
    const structure = screen.getByRole("list", { name: "Current Board structure" });
    expect(structure).toHaveTextContent("Homes: 3");
    expect(structure).toHaveTextContent("Helpers: 5");
    expect(structure).toHaveTextContent("Time limits (minutes): 20, 20, 15, 15, 20");
  });

  it("explains when the saved board has no travel times and omits its counts", () => {
    setup({ name: "Elsewhere", board: OTHER });
    expect(screen.getByText(NO_TRAVEL_TIMES_MESSAGE)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: /Saved Board .* status counts/ })).toBeNull();
    expect(screen.getByRole("list", { name: /Saved Board .* structure/ })).toHaveTextContent("Homes: 1");
    expect(screen.getByText("Other home")).toBeInTheDocument();
  });

  it("calls the switch and close callbacks", () => {
    const { onSwitch, onClose } = setup({ name: "Plan B", board: OTHER });
    fireEvent.click(screen.getByRole("button", { name: "Switch to this board" }));
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close compare" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("has no axe violations", async () => {
    const { container } = setup({ name: "Plan B", board: OTHER });
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});
