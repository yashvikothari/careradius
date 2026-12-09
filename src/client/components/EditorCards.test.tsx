// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Anchor, Home } from "../../engine/types";
import { AnchorList } from "./AnchorList";
import { HomeList } from "./HomeList";

expect.extend(toHaveNoViolations);

afterEach(cleanup);

const mkHomes = (n: number): Home[] =>
  Array.from({ length: n }, (_, i) => ({ id: `h${i + 1}`, label: `Home L${i + 1}`, lon: 72.5 + i, lat: 23 + i }));

const mkAnchors = (n: number): Anchor[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `a${i + 1}`,
    type: "Caregiver" as const,
    label: `Helper L${i + 1}`,
    lon: 72.5 + i,
    lat: 23 + i,
    allowedMinutes: 20,
  }));

function expectGpsCollapsed(root: HTMLElement, count: number) {
  const details = root.querySelectorAll("details");
  expect(details).toHaveLength(count);
  details.forEach((d) => {
    expect(d.open).toBe(false);
    expect(d.querySelector("summary")?.textContent).toBe("Edit GPS coordinates");
    expect(within(d as HTMLElement).getByLabelText("Longitude")).toBeTruthy();
    expect(within(d as HTMLElement).getByLabelText("Latitude")).toBeTruthy();
  });
  // No coordinate input lives outside a details element.
  root.querySelectorAll("input[type=number]").forEach((i) => {
    if (["Longitude", "Latitude"].some((t) => i.closest("label")?.textContent?.startsWith(t))) {
      expect(i.closest("details")).not.toBeNull();
    }
  });
}

describe("HomeList editor cards", () => {
  it("shows Name and collapses GPS coordinates by default", () => {
    const { container } = render(<HomeList homes={mkHomes(2)} dispatch={vi.fn()} />);
    expect(screen.getAllByText("Name")).toHaveLength(2);
    expectGpsCollapsed(container, 2);
  });

  it("disables Remove at the minimum and Add at the maximum with a limit message", () => {
    const { unmount } = render(<HomeList homes={mkHomes(1)} dispatch={vi.fn()} />);
    expect((screen.getByRole("button", { name: /Remove/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add home" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Limit reached/)).toBeNull();
    unmount();

    render(<HomeList homes={mkHomes(3)} dispatch={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Add home" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Limit reached: at most 3 homes/)).toBeTruthy();
    screen.getAllByRole("button", { name: /Remove/ }).forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(false));
  });

  it("dispatches edit, add and remove actions", () => {
    const dispatch = vi.fn();
    render(<HomeList homes={mkHomes(2)} dispatch={dispatch} />);
    fireEvent.change(screen.getByLabelText("Label of Home L1"), { target: { value: "Grandma" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editHome", id: "h1", patch: { label: "Grandma" } });
    fireEvent.change(screen.getAllByLabelText("Longitude")[0], { target: { value: "73.1" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editHome", id: "h1", patch: { lon: 73.1 } });
    fireEvent.change(screen.getAllByLabelText("Latitude")[1], { target: { value: "24.2" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editHome", id: "h2", patch: { lat: 24.2 } });
    fireEvent.click(screen.getByRole("button", { name: "Add home" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "addHome", home: { lon: 72.58, lat: 23.03 } });
    fireEvent.click(screen.getByRole("button", { name: "Remove Home L2" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "removeHome", id: "h2" });
  });

  it("has no axe violations", async () => {
    const { container } = render(<HomeList homes={mkHomes(3)} dispatch={vi.fn()} />);
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});

describe("AnchorList editor cards", () => {
  it("shows Name, Type and Max minutes and collapses GPS coordinates by default", () => {
    const { container } = render(<AnchorList anchors={mkAnchors(2)} dispatch={vi.fn()} />);
    expect(screen.getAllByText("Name")).toHaveLength(2);
    expect(screen.getAllByText("Type")).toHaveLength(2);
    expect(screen.getAllByLabelText("Max minutes")).toHaveLength(2);
    expectGpsCollapsed(container, 2);
  });

  it("disables Remove at the minimum and Add at the maximum with a limit message", () => {
    const { unmount } = render(<AnchorList anchors={mkAnchors(1)} dispatch={vi.fn()} />);
    expect((screen.getByRole("button", { name: /Remove/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Add helper" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/Limit reached/)).toBeNull();
    unmount();

    render(<AnchorList anchors={mkAnchors(5)} dispatch={vi.fn()} />);
    expect((screen.getByRole("button", { name: "Add helper" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Limit reached: at most 5 helpers/)).toBeTruthy();
    screen.getAllByRole("button", { name: /Remove/ }).forEach((b) => expect((b as HTMLButtonElement).disabled).toBe(false));
  });

  it("dispatches edit, add and remove actions", () => {
    const dispatch = vi.fn();
    render(<AnchorList anchors={mkAnchors(2)} dispatch={dispatch} />);
    fireEvent.change(screen.getByLabelText("Type of Helper L1"), { target: { value: "Hospital" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editAnchor", id: "a1", patch: { type: "Hospital" } });
    fireEvent.change(screen.getByLabelText("Label of Helper L1"), { target: { value: "Nurse" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editAnchor", id: "a1", patch: { label: "Nurse" } });
    fireEvent.change(screen.getAllByLabelText("Max minutes")[1], { target: { value: "15" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editAnchor", id: "a2", patch: { allowedMinutes: 15 } });
    fireEvent.change(screen.getAllByLabelText("Longitude")[0], { target: { value: "73.1" } });
    expect(dispatch).toHaveBeenCalledWith({ type: "editAnchor", id: "a1", patch: { lon: 73.1 } });
    fireEvent.click(screen.getByRole("button", { name: "Add helper" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "addAnchor",
      anchor: { type: "Office", lon: 72.58, lat: 23.03, allowedMinutes: 20 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove Helper L2" }));
    expect(dispatch).toHaveBeenCalledWith({ type: "removeAnchor", id: "a2" });
  });

  it("has no axe violations", async () => {
    const { container } = render(<AnchorList anchors={mkAnchors(5)} dispatch={vi.fn()} />);
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});
