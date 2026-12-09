// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it } from "vitest";
import { classifyBoard } from "../../engine/classify";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../../sample/sample-board";
import { CompareHomesCard } from "./CompareHomesCard";

expect.extend(toHaveNoViolations);
afterEach(cleanup);

describe("CompareHomesCard", () => {
  it("asks for results when there are none", () => {
    render(<CompareHomesCard board={SAMPLE_BOARD} results={null} />);
    expect(screen.getByRole("heading", { name: "Compare your homes" })).toBeInTheDocument();
    expect(screen.getByText(/No results yet/)).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
  });

  it("shows status and closest time left for each home", () => {
    const results = classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 0);
    render(<CompareHomesCard board={SAMPLE_BOARD} results={results} />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(3);
    const bopal = items.find((li) => within(li).queryByRole("heading", { name: "Bopal" }))!;
    expect(bopal).toHaveTextContent("At Risk (Only 1 helper left)");
    // Smallest margin over all helpers: Hospital 2 allows 15 minutes, the drive takes 22.
    expect(bopal).toHaveTextContent("Closest time left: -7 minutes");
    expect(bopal).toHaveTextContent("Most at-risk helper: Caregiver 2 (Satellite)");
    for (const home of SAMPLE_BOARD.homes) {
      expect(screen.getByRole("heading", { name: home.label! })).toBeInTheDocument();
    }
  });

  it("has no axe violations", async () => {
    const results = classifyBoard(SAMPLE_BOARD, SAMPLE_MINUTES, 0);
    const { container } = render(<CompareHomesCard board={SAMPLE_BOARD} results={results} />);
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});
