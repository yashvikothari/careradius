// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../../sample/sample-board";
import type { Board } from "../../engine/types";
import { CHECK_CURRENT_LABEL, CHECK_SAVED_LABEL, CompareCard, NO_TRAVEL_TIMES_MESSAGE } from "./CompareCard";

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
    expect(screen.getAllByText("Sample times")).toHaveLength(2);
    expect(screen.getByRole("heading", { name: "Comparing: Current Board vs Plan B" })).toBeInTheDocument();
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

  it("lists what differs and says a live check is needed after switching", () => {
    setup({ name: "Elsewhere", board: OTHER });
    const diff = screen.getByRole("list", { name: "Differences between the boards" });
    expect(diff).toHaveTextContent("Homes only in current: Prahlad Nagar, Bopal, Chandkheda");
    expect(diff).toHaveTextContent("Homes only in saved: Other home");
    expect(diff).toHaveTextContent("Helpers only in saved: Other helper");
    expect(screen.getByText(/After you switch, click "Check Real Drive Times"/)).toBeInTheDocument();
  });

  it("lists per-helper max-minute differences", () => {
    const changed: Board = {
      ...SAMPLE_BOARD,
      anchors: SAMPLE_BOARD.anchors.map((a) => (a.id === "H1" ? { ...a, allowedMinutes: 25 } : a)),
    };
    setup({ name: "Longer Sola", board: changed });
    const diff = screen.getByRole("list", { name: "Differences between the boards" });
    expect(within(diff).getByText("Hospital 1 (Sola): 15 min vs 25 min")).toBeInTheDocument();
    expect(diff).toHaveTextContent("Helpers only in saved: none");
  });

  it("says the boards match when nothing differs, with no live-check note for sample places", () => {
    setup({ name: "Plan B", board: SAMPLE_BOARD });
    expect(screen.getByText("Both boards have the same homes, helpers and time limits.")).toBeInTheDocument();
    expect(screen.getByText(/^Current: 1 Safe, 1 At Risk, 1 Too Far vs Saved: 1 Safe, 1 At Risk, 1 Too Far$/)).toBeInTheDocument();
    // Sample times only: a live check is still offered, but no "after you switch" note is needed.
    expect(screen.getByRole("button", { name: "Check live times for this saved board" })).toBeInTheDocument();
    expect(screen.queryByText(/After you switch/)).toBeNull();
    expect(screen.getByRole("list", { name: "Differences between the boards" })).toHaveTextContent(
      "Homes only in saved: none",
    );
    expect(screen.queryByText(/After you switch/)).toBeNull();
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

describe("CompareCard on-demand live check for a saved board", () => {
  const liveJson = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  afterEach(() => vi.unstubAllGlobals());

  it("loads live times into memory only and shows the saved counts and a comparison line", async () => {
    const fetchMock = vi.fn(async () => liveJson({ isolines: [{ anchorIndex: 0, polygons: [] }], minutes: [[5]] }));
    vi.stubGlobal("fetch", fetchMock);
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    setup({ name: "Elsewhere", board: OTHER });
    expect(screen.queryByRole("list", { name: /Saved Board .* status counts/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check live times for this saved board" }));
    expect(await screen.findByRole("list", { name: /Saved Board .* status counts/ })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("/api/live-check");
    expect(screen.getByText("Live road drive times")).toBeInTheDocument();
    expect(
      screen.getByText(/^Current: 1 Safe, 1 At Risk, 1 Too Far vs Saved: \d Safe, \d At Risk, \d Too Far$/),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Check live times for this saved board" })).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });

  it("shows a plain rate-limit message when the limit is reached", async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 10 * 60;
    vi.stubGlobal("fetch", vi.fn(async () => liveJson({ code: "RATE_LIMITED", limit: "client", resetsAt }, 429)));
    setup({ name: "Elsewhere", board: OTHER });
    fireEvent.click(screen.getByRole("button", { name: "Check live times for this saved board" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("You reached the live check limit. Try again in about 10 minutes.");
    expect(screen.getByText(NO_TRAVEL_TIMES_MESSAGE)).toBeInTheDocument();
  });
});

describe("CompareCard time-limit differences", () => {
  it("does not claim limits are the same when no helpers match", () => {
    setup({ name: "Elsewhere", board: OTHER });
    const diff = screen.getByRole("list", { name: "Differences between the boards" });
    expect(diff).not.toHaveTextContent("the same for every helper");
    expect(diff).toHaveTextContent("Time limits: Current 15-20 min vs Saved 10 min");
  });

  it("shows changed limits and both ranges when a shared helper changes", () => {
    const changed: Board = {
      ...SAMPLE_BOARD,
      anchors: SAMPLE_BOARD.anchors.map((a) => (a.id === "H1" ? { ...a, allowedMinutes: 25 } : a)),
    };
    setup({ name: "Longer Sola", board: changed });
    const diff = screen.getByRole("list", { name: "Differences between the boards" });
    expect(diff).toHaveTextContent("Hospital 1 (Sola): 15 min vs 25 min");
    expect(diff).toHaveTextContent("Time limits: Current 15-20 min vs Saved 15-25 min");
    expect(diff).not.toHaveTextContent("the same for every helper");
  });

  it("says the same only when every shared helper has the same limit", () => {
    setup({ name: "Plan B", board: SAMPLE_BOARD });
    const diff = screen.getByRole("list", { name: "Differences between the boards" });
    expect(diff).toHaveTextContent("Max minutes: the same for every helper on both boards");
    expect(diff).not.toHaveTextContent("Time limits: Current");
  });

  it("keeps each status icon on the same line as its label", async () => {
    setup({ name: "Plan B", board: SAMPLE_BOARD });
    const counts = screen.getByRole("list", { name: "Current Board status counts" });
    for (const li of within(counts).getAllByRole("listitem")) {
      const badge = li.querySelector(".compare-card__badge")!;
      expect(badge.firstElementChild).toHaveAttribute("aria-hidden", "true");
      expect(badge.children).toHaveLength(2);
    }
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("app/globals.css", "utf8");
    expect(css).toMatch(/\.compare-card__badge\s*\{[^}]*display:\s*inline-flex[^}]*align-items:\s*center[^}]*gap:\s*0\.35rem[^}]*white-space:\s*nowrap/);
  });
});

describe("CompareCard drive times, reuse, and live checks for both boards", () => {
  afterEach(() => vi.unstubAllGlobals());
  const relabel = (b: Board): Board => ({
    anchors: b.anchors.map((a, i) => ({ ...a, id: `sa${i}` })),
    homes: b.homes.map((h, i) => ({ ...h, id: `sh${i}` })),
  });

  it("shows the drive time comparison when both boards have times", () => {
    const slower: Board = {
      ...relabel(SAMPLE_BOARD),
      anchors: relabel(SAMPLE_BOARD).anchors.map((a) => (a.id === "sa4" ? { ...a, allowedMinutes: 30 } : a)),
    };
    setup({ name: "Plan B", board: slower });
    const drive = screen.getByRole("region", { name: "Drive time comparison" });
    expect(drive).toHaveTextContent(/^Drive time comparison(Same average drive time: \d+ min|Average drive time: Current \d+ min vs Saved \d+ min \((Current|Saved) is \d+ min faster\))/);
    const perHome = within(drive).getByRole("list", { name: "Drive time per home" });
    expect(within(perHome).getAllByRole("listitem")).toHaveLength(3);
    expect(perHome).toHaveTextContent(/Chandkheda: Current Too Far \(fastest \d+ min\) vs Saved (Safe|At Risk) \(fastest \d+ min\)/);
  });

  it("reuses the current board's live times for a saved copy of the same places, with no API call", () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    render(
      <CompareCard
        current={{ board: SAMPLE_BOARD, minutes: SAMPLE_MINUTES, basis: "live" }}
        buffer={0}
        saved={{ name: "Copy", board: relabel(SAMPLE_BOARD) }}
        onSwitch={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("Live road drive times (same places as the current board)")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: CHECK_SAVED_LABEL })).toBeNull();
    expect(screen.getByText(/^Same average drive time: \d+ min$/)).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Drive time per home" })).toHaveTextContent(
      /Bopal: Current At Risk \(fastest \d+ min\) vs Saved At Risk \(fastest \d+ min\)/,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still offers a live check for a saved board that only has sample times", () => {
    setup({ name: "Plan B", board: relabel(SAMPLE_BOARD) });
    const saved = screen.getByRole("region", { name: 'Saved Board ("Plan B")' });
    expect(within(saved).getByText("Sample times")).toBeInTheDocument();
    expect(within(saved).getByRole("button", { name: CHECK_SAVED_LABEL })).toBeInTheDocument();
  });

  it("offers a live check for the current board when it has no times, inside its column", () => {
    const onCheckCurrent = vi.fn();
    render(
      <CompareCard
        current={{ board: OTHER, minutes: null, basis: "sample" }}
        buffer={0}
        saved={{ name: "Plan B", board: SAMPLE_BOARD }}
        onSwitch={vi.fn()}
        onClose={vi.fn()}
        onCheckCurrent={onCheckCurrent}
      />,
    );
    const currentCol = screen.getByRole("region", { name: "Current Board" });
    fireEvent.click(within(currentCol).getByRole("button", { name: CHECK_CURRENT_LABEL }));
    expect(onCheckCurrent).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Drive time comparison needs travel times for both boards/)).toBeInTheDocument();
  });

  it("lays the two boards out side by side from 48rem", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync("app/globals.css", "utf8");
    const last = css.lastIndexOf("@media (min-width: 48rem) { .compare-card__grid");
    expect(last).toBeGreaterThan(css.lastIndexOf(".compare-card__grid { grid-template-columns: minmax(0, 1fr); }"));
    expect(css.slice(last)).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/);
  });
});
