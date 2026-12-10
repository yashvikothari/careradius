import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

const h = vi.hoisted(() => ({
  sources: new Map<string, unknown>(),
  layers: new Set<string>(),
  fit: undefined as unknown as Mock<(bounds: number[][], opts: Record<string, unknown>) => unknown>,
}));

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
    getSource(id: string) {
      return h.sources.has(id) ? { setData: (d: unknown) => h.sources.set(id, d) } : undefined;
    }
    addSource(id: string, spec: { data: unknown }) {
      h.sources.set(id, spec.data);
    }
    addLayer(spec: { id: string }) {
      h.layers.add(spec.id);
    }
    getLayer(id: string) {
      return h.layers.has(id) ? { id } : undefined;
    }
    removeLayer(id: string) {
      h.layers.delete(id);
    }
    removeSource(id: string) {
      h.sources.delete(id);
    }
    setLayoutProperty() {}
    getStyle() {
      return { sources: Object.fromEntries(h.sources) };
    }
    fitBounds(...args: unknown[]) {
      return h.fit(args[0] as number[][], args[1] as Record<string, unknown>);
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

import { BoardApp } from "../BoardApp";
import { boundsOf, fitToPins } from "./MapView";

const json = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const NEW_PLACE = { label: "Far East Place", lon: 73.9, lat: 23.9 };

describe("fitToPins", () => {
  it("calls fitBounds with padding 48 and maxZoom 13 around all pins", () => {
    const fitBounds = vi.fn();
    const pins = [
      { lon: 72.5, lat: 23.0 },
      { lon: 73.0, lat: 22.5 },
    ];
    expect(fitToPins({ fitBounds }, pins)).toBe(true);
    expect(fitBounds).toHaveBeenCalledWith(boundsOf(pins), expect.objectContaining({ padding: 48, maxZoom: 13 }));
  });

  it("returns false without throwing when fitBounds is missing, throws, or there are no pins", () => {
    expect(fitToPins({}, [{ lon: 1, lat: 1 }])).toBe(false);
    expect(fitToPins(null, [{ lon: 1, lat: 1 }])).toBe(false);
    expect(
      fitToPins(
        {
          fitBounds: () => {
            throw new Error("zero size");
          },
        },
        [{ lon: 1, lat: 1 }],
      ),
    ).toBe(false);
    const fitBounds = vi.fn();
    expect(fitToPins({ fitBounds }, [])).toBe(false);
    expect(fitBounds).not.toHaveBeenCalled();
  });
});

describe("BoardApp add from search refits the map", () => {
  beforeEach(() => {
    h.sources.clear();
    h.layers.clear();
    h.fit = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  async function openAndSearch() {
    const fetchMock = vi.fn(async () => json({ places: [NEW_PLACE] }));
    vi.stubGlobal("fetch", fetchMock);
    render(<BoardApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    // Make room: anchors are listed first (5), homes last (3).
    const removes = () => screen.getAllByRole("button", { name: /^Remove (?!selected)/ });
    fireEvent.click(removes()[removes().length - 1]);
    fireEvent.click(removes()[0]);
    await waitFor(() => expect(h.fit).toHaveBeenCalled());
    const input = document.getElementById("place-search-map-input") as HTMLInputElement;
    // Only one place search box on the page, above the map.
    expect(screen.getAllByRole("searchbox")).toHaveLength(1);
    fireEvent.change(input, { target: { value: "Far East" } });
    fireEvent.click(input.closest("form")!.querySelector("button[type=submit]")!);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    return screen.findAllByRole("button", { name: /Far East Place/ });
  }

  it("fits after adding a Home", async () => {
    const buttons = await openAndSearch();
    const before = h.fit.mock.calls.length;
    fireEvent.click(buttons.find((b) => /Add as Home/.test(b.getAttribute("aria-label")!))!);
    await waitFor(() => expect(h.fit.mock.calls.length).toBeGreaterThan(before));
    const [bounds, opts] = h.fit.mock.calls[h.fit.mock.calls.length - 1];
    expect(opts).toMatchObject({ padding: 48, maxZoom: 13 });
    expect(bounds[1][0]).toBeGreaterThanOrEqual(NEW_PLACE.lon);
    expect(bounds[1][1]).toBeGreaterThanOrEqual(NEW_PLACE.lat);
    expect(screen.getAllByDisplayValue("Far East Place").length).toBeGreaterThan(0);
  });

  it("fits after adding a Helper", async () => {
    const buttons = await openAndSearch();
    const before = h.fit.mock.calls.length;
    fireEvent.click(buttons.find((b) => /Add as Helper/.test(b.getAttribute("aria-label")!))!);
    await waitFor(() => expect(h.fit.mock.calls.length).toBeGreaterThan(before));
    const [bounds, opts] = h.fit.mock.calls[h.fit.mock.calls.length - 1];
    expect(opts).toMatchObject({ padding: 48, maxZoom: 13 });
    expect(bounds[1][0]).toBeGreaterThanOrEqual(NEW_PLACE.lon);
    expect(bounds[1][1]).toBeGreaterThanOrEqual(NEW_PLACE.lat);
  });
});
