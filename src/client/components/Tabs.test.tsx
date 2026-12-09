import { fireEvent, render, screen } from "@testing-library/react";
import fc from "fast-check";
import { axe, toHaveNoViolations } from "jest-axe";
import { describe, expect, it, vi } from "vitest";

import { Tabs, nextTab } from "./Tabs";

expect.extend(toHaveNoViolations);

const TABS = [
  { id: "whatif", label: "What-if", content: <p>whatif content</p> },
  { id: "homes", label: "Homes", content: <p>homes content</p> },
  { id: "save", label: "Save", content: <p>save content</p> },
] as const;

function setup(props: Partial<React.ComponentProps<typeof Tabs>> = {}) {
  return render(<Tabs tabs={[...TABS]} label="Sections" {...props} />);
}

const tabEls = () => screen.getAllByRole("tab");

describe("Tabs ARIA wiring", () => {
  it("labels the tablist and wires tabs to panels", () => {
    setup();
    expect(screen.getByRole("tablist", { name: "Sections" })).toBeInTheDocument();
    const tabs = tabEls();
    expect(tabs).toHaveLength(3);
    const panels = document.querySelectorAll('[role="tabpanel"]');
    expect(panels).toHaveLength(3);
    tabs.forEach((tab, i) => {
      expect(tab.id).toBeTruthy();
      expect(tab.getAttribute("aria-controls")).toBe(panels[i].id);
      expect(panels[i].getAttribute("aria-labelledby")).toBe(tab.id);
      expect(tab.getAttribute("aria-selected")).toBe(i === 0 ? "true" : "false");
      expect(tab.tabIndex).toBe(i === 0 ? 0 : -1);
    });
  });

  it("selects the default tab and renders only its content", () => {
    setup({ defaultTab: "homes" });
    const tabs = tabEls();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");
    expect(tabs.map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
    expect(screen.getByText("homes content")).toBeInTheDocument();
    expect(screen.queryByText("whatif content")).toBeNull();
    expect(screen.queryByText("save content")).toBeNull();
    const panels = document.querySelectorAll('[role="tabpanel"]');
    expect(panels[0]).toHaveAttribute("hidden");
    expect(panels[0]).toBeEmptyDOMElement();
    expect(panels[1]).not.toHaveAttribute("hidden");
  });

  it("has no axe violations", async () => {
    const { container } = setup();
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });
});

describe("Tabs keyboard and selection", () => {
  it("ArrowRight/ArrowLeft/Home/End move focus and selection with wrap", () => {
    const onChange = vi.fn();
    setup({ onChange });
    const press = (key: string) => fireEvent.keyDown(document.activeElement as Element, { key });
    tabEls()[0].focus();

    press("ArrowLeft");
    expect(tabEls()[2]).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(tabEls()[2]);
    press("ArrowRight");
    expect(document.activeElement).toBe(tabEls()[0]);
    press("ArrowRight");
    expect(document.activeElement).toBe(tabEls()[1]);
    expect(screen.getByText("homes content")).toBeInTheDocument();
    press("End");
    expect(document.activeElement).toBe(tabEls()[2]);
    press("Home");
    expect(document.activeElement).toBe(tabEls()[0]);
    expect(tabEls()[0]).toHaveAttribute("aria-selected", "true");
    expect(onChange.mock.calls.map((c) => c[0])).toEqual([
      "save",
      "whatif",
      "homes",
      "save",
      "whatif",
    ]);
  });

  it("fires onChange only when the selection changes", () => {
    const onChange = vi.fn();
    setup({ onChange });
    fireEvent.click(tabEls()[0]);
    tabEls()[0].focus();
    fireEvent.keyDown(tabEls()[0], { key: "Home" });
    fireEvent.keyDown(tabEls()[0], { key: "a" });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(tabEls()[2]);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("save");
    expect(screen.getByText("save content")).toBeInTheDocument();
  });
});

describe("nextTab", () => {
  it("returns current for unknown keys or empty sets", () => {
    expect(nextTab(1, "a", 3)).toBe(1);
    expect(nextTab(0, "ArrowRight", 0)).toBe(0);
  });

  // Feature: careradius-ux-redesign, Property 9: Tab navigation wraps
  it("Property 9: Tab navigation wraps", () => {
    // Validates: Requirements 4.3, 4.4
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 12 }).chain((count) =>
          fc.tuple(fc.constant(count), fc.integer({ min: 0, max: count - 1 })),
        ),
        ([count, current]) => {
          expect(nextTab(current, "ArrowRight", count)).toBe((current + 1) % count);
          expect(nextTab(current, "ArrowLeft", count)).toBe((current - 1 + count) % count);
          expect(nextTab(current, "Home", count)).toBe(0);
          expect(nextTab(current, "End", count)).toBe(count - 1);
          if (current === count - 1) expect(nextTab(current, "ArrowRight", count)).toBe(0);
          if (current === 0) expect(nextTab(current, "ArrowLeft", count)).toBe(count - 1);
        },
      ),
      { numRuns: 100 },
    );
  });
});
