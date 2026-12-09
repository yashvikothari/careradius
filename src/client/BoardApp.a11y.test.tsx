import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { axe, toHaveNoViolations } from "jest-axe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Requirements 19.1, 19.3, 19.4, 19.6. No network: fetch is stubbed and MapLibre is mocked.

vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("maplibre-gl", () => {
  class AttributionControl {}
  class MapMock {
    addControl() {}
    on(event: string, cb: () => void) {
      if (event === "load") queueMicrotask(cb);
    }
    loaded() {
      return false;
    }
    getSource() {
      return undefined;
    }
    addSource() {}
    addLayer() {}
    getLayer() {
      return undefined;
    }
    removeLayer() {}
    removeSource() {}
    setLayoutProperty() {}
    getStyle() {
      return { sources: {} };
    }
    remove() {}
  }
  class Marker {
    setLngLat() {
      return this;
    }
    addTo() {
      return this;
    }
    on() {}
    remove() {}
  }
  return { Map: MapMock, AttributionControl, Marker, default: { Map: MapMock, AttributionControl, Marker } };
});

import { BoardApp } from "./BoardApp";

expect.extend(toHaveNoViolations);

describe("BoardApp accessibility", () => {
  const fetchSpy = vi.fn(() => {
    throw new Error("network is not allowed");
  });

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchSpy.mockClear();
  });

  async function renderApp() {
    const view = render(<BoardApp />);
    // Let the mocked map finish its load microtask so effects settle.
    await act(async () => {});
    return view;
  }

  it("has no axe violations in Sample Mode", async () => {
    const { container } = await renderApp();
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });

  it("has no axe violations with a toggle on and a changed slider", async () => {
    const { container } = await renderApp();
    fireEvent.click(screen.getByRole("checkbox", { name: /Caregiver 1 .* unavailable/ }));
    fireEvent.change(screen.getByLabelText(/Extra traffic delay/), { target: { value: "4" } });
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });

  it("gives every control an accessible name", async () => {
    await renderApp();
    const checkboxes = screen.getAllByRole("checkbox");
    expect(checkboxes.length).toBeGreaterThan(0);
    for (const box of checkboxes) {
      expect(box).toHaveAccessibleName(/unavailable$/);
    }
    expect(screen.getByRole("slider", { name: /Extra traffic delay/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check Real Drive Times" })).toBeInTheDocument();
    expect(screen.getByRole("group", { name: /What if someone cannot come/ })).toBeInTheDocument();
    expect(screen.getByRole("table")).toBeInTheDocument();
    for (const button of screen.getAllByRole("button")) {
      expect(button).toHaveAccessibleName();
    }
  });

  it("operates a toggle with the keyboard", async () => {
    await renderApp();
    const toggle = screen.getByRole("checkbox", { name: /Caregiver 2 \(Satellite\) unavailable/ });
    toggle.focus();
    expect(toggle).toHaveFocus();
    expect(toggle).not.toBeChecked();
    // A browser turns Space on a focused checkbox into a click.
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
  });

  it("operates the slider with keyboard focus and announces the change", async () => {
    await renderApp();
    const slider = screen.getByRole("slider", { name: /Extra traffic delay/ }) as HTMLInputElement;
    expect(slider).toHaveAttribute("aria-valuetext", "0 minutes");
    slider.focus();
    expect(slider).toHaveFocus();
    // jsdom has no native range key handling, so check focusability plus the
    // change event a browser emits for an arrow key.
    fireEvent.change(slider, { target: { value: "2" } });
    expect(slider).toHaveAttribute("aria-valuetext", "2 minutes");
    expect(screen.getByRole("status")).toHaveTextContent("Extra traffic delay set to 2 minutes.");
  });

  it("starts the live check from the keyboard", async () => {
    const fetchOk = vi.fn(async () => new Response("{}", { status: 503 }));
    vi.stubGlobal("fetch", fetchOk);
    await renderApp();
    const button = screen.getByRole("button", { name: "Check Real Drive Times" });
    button.focus();
    expect(button).toHaveFocus();
    expect(button).toBeEnabled();
    // A browser turns Enter on a focused button into a click.
    fireEvent.click(button);
    await waitFor(() => expect(fetchOk).toHaveBeenCalled());
    expect(screen.getByRole("status")).not.toHaveTextContent("");
  });

  it("announces toggle changes and resulting statuses in a polite live region", async () => {
    await renderApp();
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toHaveTextContent(/Bopal: .*At Risk \(Only 1 helper left\)/);

    fireEvent.click(screen.getByRole("checkbox", { name: /Caregiver 1 \(Maninagar\) unavailable/ }));
    expect(region).toHaveTextContent("Toggled Caregiver 1 (Maninagar).");
    expect(region).toHaveTextContent(/Prahlad Nagar: /);

    fireEvent.change(screen.getByLabelText(/Extra traffic delay/), { target: { value: "3" } });
    expect(region).toHaveTextContent("Extra traffic delay set to 3 minutes.");
    expect(region).toHaveTextContent(/Bopal: .*Too Far \(Over time limit\)/);
  });

  it("uses text and an icon with each status, not colour alone", async () => {
    await renderApp();
    const table = screen.getByRole("table");
    expect(table).toHaveTextContent("✔ Safe (Backup ready)");
    expect(table).toHaveTextContent("⚠ At Risk (Only 1 helper left)");
    expect(table).toHaveTextContent("✖ Too Far (Over time limit)");
  });

  it("supports a 360 px layout", async () => {
    vi.stubGlobal("innerWidth", 360);
    const { container } = await renderApp();
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
    expect(container.querySelector("meta")).toBeNull();

    const css = readFileSync("app/globals.css", "utf8");
    // Box sizing and fluid widths keep content inside a 360 px viewport.
    expect(css).toMatch(/box-sizing:\s*border-box/);
    expect(css).toMatch(/input\[type="range"\][^}]*width:\s*100%/);
    expect(css).toMatch(/\.table-scroll[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/@media \(max-width:\s*480px\)/);
    // No fixed width above 360 px on any rule.
    const widths = [...css.matchAll(/(?<![-\w])(?:min-)?width:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    for (const w of widths) expect(w).toBeLessThanOrEqual(360);
    // The results table sits inside a horizontal scroll wrapper.
    expect(container.querySelector(".table-scroll table")).not.toBeNull();
  });
});
