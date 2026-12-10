// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it } from "vitest";
import { classifyBoard } from "../../engine/classify";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../../sample/sample-board";
import { HomeShortlist, reachText, riskNote } from "./HomeShortlist";

expect.extend(toHaveNoViolations);
afterEach(cleanup);

const results = () => classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 0);
const item = (name: string) =>
  within(screen.getByRole("list", { name: "Shortlisted homes" }))
    .getAllByRole("listitem")
    .find((li) => within(li).queryByRole("heading", { name }))!;

describe("HomeShortlist", () => {
  it("asks for results when there are none", () => {
    render(<HomeShortlist board={SAMPLE_BOARD} results={null} />);
    expect(screen.getByRole("heading", { name: "Your shortlisted homes" })).toBeInTheDocument();
    expect(screen.getByText(/No results yet/)).toBeInTheDocument();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("shows each home with a short status badge, a reach count and a plain note", () => {
    const r = results();
    render(<HomeShortlist board={SAMPLE_BOARD} results={r} />);
    expect(within(item("Prahlad Nagar")).getByText("Safe")).toBeInTheDocument();
    expect(item("Prahlad Nagar")).toHaveTextContent("Backup ready");
    expect(within(item("Bopal")).getByText("At Risk")).toBeInTheDocument();
    expect(item("Bopal")).toHaveTextContent(
      "Only 1 helper of each type: Caregiver 2 (Satellite), Hospital 1 (Sola). Add a backup in case they cannot come.",
    );
    const oneOff = { ...r["home-bopal"], fragileAnchorIds: ["C2"] };
    expect(riskNote(SAMPLE_BOARD, oneOff)).toBe(
      "Only 1 helper of this type: Caregiver 2 (Satellite). Add a backup in case they cannot come.",
    );
    expect(within(item("Chandkheda")).getByText("Too Far")).toBeInTheDocument();
    expect(item("Chandkheda")).toHaveTextContent("No helper of this kind reaches on time: Office (Ashram Road).");
    // Late helpers that have an on-time backup of the same kind are not blamed.
    expect(item("Chandkheda")).not.toHaveTextContent("Caregiver 2");
    expect(item("Chandkheda")).toHaveTextContent("To fix: Allow 6 more minutes for Office (Ashram Road).");
    for (const home of SAMPLE_BOARD.homes) {
      const res = r[home.id];
      const onTime = res.baseline.filter((c) => c.pass).length;
      expect(item(home.label!)).toHaveTextContent(`${onTime} of 5 helpers reach on time`);
    }
  });

  it("never headlines a negative number of minutes", () => {
    render(<HomeShortlist board={SAMPLE_BOARD} results={results()} />);
    const list = screen.getByRole("list", { name: "Shortlisted homes" });
    expect(list.textContent).not.toMatch(/-\d/);
  });

  it("keeps the detailed table in a collapsed details block", () => {
    const { container } = render(<HomeShortlist board={SAMPLE_BOARD} results={results()} />);
    const details = container.querySelector("details")!;
    expect(details).not.toHaveAttribute("open");
    expect(details.querySelector("summary")).toHaveTextContent("View detailed drive times for every helper");
    expect(details.querySelector("table")).not.toBeNull();
  });

  it("words the reach count and notes for single helpers and each status", () => {
    const r = results();
    const one = { ...r["home-prahlad-nagar"], baseline: r["home-prahlad-nagar"].baseline.slice(0, 1) };
    expect(reachText(one)).toMatch(/^[01] of 1 helper reaches on time$/);
    expect(riskNote(SAMPLE_BOARD, r["home-prahlad-nagar"])).toMatch(/^Backup ready/);
  });

  it("has no axe violations", async () => {
    const { container } = render(<HomeShortlist board={SAMPLE_BOARD} results={results()} />);
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});

describe("marginText", () => {
  it("puts care margins in words", async () => {
    const { marginText } = await import("./ResultsTable");
    expect(marginText(6)).toBe("6 min spare");
    expect(marginText(0)).toBe("0 min spare");
    expect(marginText(-13)).toBe("13 min over limit");
    expect(marginText(null)).toBe("No road route found");
  });
});
