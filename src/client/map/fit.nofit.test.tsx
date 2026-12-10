import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// A map mock WITHOUT fitBounds: adding a place must not throw.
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

import { BoardApp } from "../BoardApp";

afterEach(() => vi.unstubAllGlobals());

describe("BoardApp with a map lacking fitBounds", () => {
  it("adds a Home from search without throwing", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify({ places: [{ label: "Far East Place", lon: 73.9, lat: 23.9 }] }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
      ),
    );
    render(<BoardApp />);
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    const removes = () => screen.getAllByRole("button", { name: /^Remove (?!selected)/ });
    fireEvent.click(removes()[removes().length - 1]);
    const input = document.getElementById("place-search-map-input") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Far East" } });
    fireEvent.click(input.closest("form")!.querySelector("button[type=submit]")!);
    const add = (await screen.findAllByRole("button", { name: "+ Add as Home: Far East Place" }))[0];
    fireEvent.click(add);
    await waitFor(() => expect(screen.getAllByDisplayValue("Far East Place").length).toBeGreaterThan(0));
  });
});
