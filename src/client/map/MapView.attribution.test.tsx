import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Requirements 3.7, 3.8: the basemap attribution is always present, expanded, and linked.

const h = vi.hoisted(() => ({
  attributionOptions: [] as Array<Record<string, unknown>>,
  mapOptions: [] as Array<Record<string, unknown>>,
  controls: [] as Array<{ control: unknown; position: unknown }>,
}));

vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("maplibre-gl", () => {
  class AttributionControl {
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      h.attributionOptions.push(options);
    }
  }
  class MapMock {
    constructor(options: Record<string, unknown>) {
      h.mapOptions.push(options);
    }
    addControl(control: unknown, position: unknown) {
      h.controls.push({ control, position });
    }
    on(event: string, cb: () => void) {
      if (event === "load") queueMicrotask(cb);
    }
    loaded() {
      return false;
    }
    getSource() {
      return undefined;
    }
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

import { MapView } from "./MapView";

const SITES: Array<[string, RegExp]> = [
  ["OpenFreeMap", /^https:\/\/openfreemap\.org\/?$/],
  ["OpenMapTiles", /^https:\/\/(www\.)?openmaptiles\.org\/?$/],
  ["OpenStreetMap", /^https:\/\/www\.openstreetmap\.org\/copyright$/],
];

function setWidth(px: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: px });
  window.dispatchEvent(new Event("resize"));
}

describe.each([360, 1280])("MapView basemap attribution at %i px", (width) => {
  beforeEach(() => {
    h.attributionOptions.length = 0;
    h.mapOptions.length = 0;
    h.controls.length = 0;
    setWidth(width);
  });

  async function mount() {
    const view = render(<MapView anchors={[]} homes={[]} />);
    await waitFor(() => expect(h.controls.length).toBe(1));
    return view;
  }

  it("adds one AttributionControl, not compact and not collapsed", async () => {
    await mount();
    expect(h.mapOptions[0].attributionControl).toBe(false);
    expect(h.controls).toHaveLength(1);
    expect(h.controls[0].control).toBeInstanceOf(Object);
    expect(h.attributionOptions).toHaveLength(1);
    const opts = h.attributionOptions[0];
    expect(opts.compact).toBe(false);
    expect(opts.compact).not.toBe(true);
    expect(typeof opts.customAttribution).toBe("string");
  });

  it("shows OpenFreeMap, OpenMapTiles and OpenStreetMap linked to their sites", async () => {
    await mount();
    const host = document.createElement("div");
    host.innerHTML = String(h.attributionOptions[0].customAttribution);
    for (const [name, href] of SITES) {
      const a = Array.from(host.querySelectorAll("a")).find((el) => el.textContent === name);
      expect(a, name).toBeDefined();
      expect(a!.getAttribute("href")).toMatch(href);
    }
    expect(host.textContent).toContain("OpenFreeMap");
    expect(host.textContent).toContain("OpenMapTiles");
    expect(host.textContent).toContain("OpenStreetMap");
  });
});
