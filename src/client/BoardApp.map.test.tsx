import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Requirements 5.5, 5.6, 5.7: "No overlap" keeps home statuses, map layers toggle
// independently, and toggling an anchor makes no network call.

const h = vi.hoisted(() => ({
  sources: new Map<string, unknown>(),
  layers: new Set<string>(),
  visibility: new Map<string, string>(),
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
      h.visibility.delete(id);
    }
    removeSource(id: string) {
      h.sources.delete(id);
    }
    setLayoutProperty(id: string, prop: string, value: string) {
      if (prop === "visibility") h.visibility.set(id, value);
    }
    getStyle() {
      return { sources: Object.fromEntries(h.sources) };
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
import { OVERLAP_LABEL } from "./map/MapView";

const square = (lon: number, lat: number, size = 0.1): number[][][][] => [
  [
    [
      [lon, lat],
      [lon + size, lat],
      [lon + size, lat + size],
      [lon, lat + size],
      [lon, lat],
    ],
  ],
];

// Anchor order: C1, C2, H1, H2, O. Anchors 1..4 share a common area. C1 is far away.
function liveBody(c1Far: boolean) {
  const common = square(72.5, 23.0, 0.2);
  return {
    isolines: [
      { anchorIndex: 0, polygons: c1Far ? square(73.5, 23.0) : common },
      { anchorIndex: 1, polygons: common },
      { anchorIndex: 2, polygons: common },
      { anchorIndex: 3, polygons: common },
      { anchorIndex: 4, polygons: common },
    ],
    minutes: [
      [14, 17, 11, 8, 15],
      [26, 12, 13, 22, 14],
      [12, 24, 10, 17, 26],
    ],
  };
}

function throwingFetch() {
  return vi.fn(() => {
    throw new Error("fetch must not be called");
  });
}

async function goLive(c1Far: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(liveBody(c1Far)), { status: 200, headers: { "Content-Type": "application/json" } })),
  );
  render(<BoardApp />);
  fireEvent.click(screen.getByRole("button", { name: "Check Real Drive Times" }));
  await screen.findByRole("group", { name: /Map layers/ }).catch(() => undefined);
  await waitFor(() => expect(screen.getByRole("checkbox", { name: /Reach zone: Caregiver 1/ })).toBeInTheDocument());
  const fetchSpy = throwingFetch();
  vi.stubGlobal("fetch", fetchSpy);
  return fetchSpy;
}

const layerBox = (name: RegExp) => screen.getByRole("checkbox", { name });
const vis = (id: string) => h.visibility.get(id);

describe("BoardApp map and overlap", () => {
  beforeEach(() => {
    h.sources.clear();
    h.layers.clear();
    h.visibility.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows No overlap for an empty intersection and still shows every home's status", async () => {
    await goLive(true);
    expect(await screen.findByTestId("no-overlap")).toHaveTextContent("No overlap");
    const table = screen.getByRole("table");
    for (const name of ["Prahlad Nagar", "Bopal", "Chandkheda"]) {
      const row = within(table).getByRole("row", { name: new RegExp(`^${name}`) });
      expect(row).toHaveTextContent(/Safe \(Backup ready\)|At Risk \(Only 1 helper left\)|Too Far \(Over time limit\)/);
    }
    expect(screen.queryByRole("checkbox", { name: OVERLAP_LABEL })).toBeNull();
  });

  it("toggles each anchor isoline and the overlap layer independently", async () => {
    await goLive(false);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: OVERLAP_LABEL })).toBeInTheDocument());
    expect(screen.queryByTestId("no-overlap")).toBeNull();
    await waitFor(() => expect(vis("overlap-fill")).toBe("visible"));

    const c1 = layerBox(/Reach zone: Caregiver 1/);
    const c2 = layerBox(/Reach zone: Caregiver 2/);
    const overlap = layerBox(/^Safest overlap \(all helpers reach\)$/);

    fireEvent.click(c1);
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("none"));
    expect(vis("isoline-C1-line")).toBe("none");
    expect(vis("isoline-C2-fill")).toBe("visible");
    expect(vis("overlap-fill")).toBe("visible");

    fireEvent.click(overlap);
    await waitFor(() => expect(vis("overlap-fill")).toBe("none"));
    expect(vis("overlap-line")).toBe("none");
    expect(vis("isoline-C2-fill")).toBe("visible");
    expect(vis("isoline-C1-fill")).toBe("none");

    fireEvent.click(c1);
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("visible"));
    expect(vis("overlap-fill")).toBe("none");
    expect(c2).toBeChecked();
    expect(overlap).not.toBeChecked();
  });

  it("recomputes the overlap when an anchor is toggled, with no fetch call", async () => {
    const fetchSpy = await goLive(true);
    await screen.findByTestId("no-overlap");

    const toggle = screen.getByRole("checkbox", { name: /Caregiver 1 \(Maninagar\) unavailable/ });
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.queryByTestId("no-overlap")).toBeNull());
    expect(screen.getByRole("checkbox", { name: OVERLAP_LABEL })).toBeInTheDocument();

    fireEvent.click(toggle);
    await screen.findByTestId("no-overlap");
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("BoardApp map zone controls", () => {
  beforeEach(() => {
    h.sources.clear();
    h.layers.clear();
    h.visibility.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a colour swatch per reach zone and hides or shows all zones at once", async () => {
    await goLive(false);
    await waitFor(() => expect(screen.getByRole("checkbox", { name: OVERLAP_LABEL })).toBeInTheDocument());
    const layers = screen.getByRole("group", { name: "Map layers" });
    const boxes = within(layers).getAllByRole("checkbox");
    const swatches = [...layers.querySelectorAll<HTMLElement>(".map-view__zone-swatch")];
    expect(swatches).toHaveLength(boxes.length);
    // Each swatch is filled and outlined with its own zone colour (no shared or missing colour).
    expect(new Set(swatches.map((s) => s.style.backgroundColor)).size).toBe(boxes.length);
    for (const s of swatches) {
      expect(s.style.backgroundColor).not.toBe("");
      expect(s.style.borderColor).toBe(s.style.backgroundColor);
    }
    // Labels end with the helper name, not a stray position number.
    expect(screen.getByRole("checkbox", { name: "Reach zone: Caregiver 1 (Maninagar)" })).toBeInTheDocument();
    for (const box of boxes) expect(box.parentElement!.textContent!.trim()).not.toMatch(/\d$/);

    fireEvent.click(within(layers).getByRole("button", { name: "Hide all zones" }));
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("none"));
    expect(vis("overlap-fill")).toBe("none");
    for (const box of within(layers).getAllByRole("checkbox")) expect(box).not.toBeChecked();

    fireEvent.click(within(layers).getByRole("button", { name: "Show all zones" }));
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("visible"));
    expect(vis("overlap-fill")).toBe("visible");
    for (const box of within(layers).getAllByRole("checkbox")) expect(box).toBeChecked();
  });
});

it("keeps zone swatch colours in forced-colours (contrast theme) mode", async () => {
  const { readFileSync } = await import("node:fs");
  const css = readFileSync("app/globals.css", "utf8");
  expect(css).toMatch(/\.map-view__zone-swatch\s*\{[^}]*forced-color-adjust:\s*none/);
});

describe("BoardApp map reacts to unavailable helpers", () => {
  beforeEach(() => {
    h.sources.clear();
    h.layers.clear();
    h.visibility.clear();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hides a turned-off helper's reach zone, labels it unavailable, and restores it", async () => {
    await goLive(false);
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("visible"));
    fireEvent.click(screen.getByRole("checkbox", { name: /Caregiver 1 \(Maninagar\) unavailable/ }));
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("none"));
    expect(vis("isoline-C1-line")).toBe("none");
    expect(vis("isoline-C2-fill")).toBe("visible");
    const zone = screen.getByRole("checkbox", { name: "Reach zone: Caregiver 1 (Maninagar) (unavailable)" });
    expect(zone).toBeDisabled();
    expect(zone).not.toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: "Normal day" }));
    await waitFor(() => expect(vis("isoline-C1-fill")).toBe("visible"));
    expect(screen.getByRole("checkbox", { name: "Reach zone: Caregiver 1 (Maninagar)" })).toBeChecked();
  });

  it("labels the overlap layer in plain words", async () => {
    await goLive(false);
    expect(await screen.findByRole("checkbox", { name: "Safest overlap (all helpers reach)" })).toBeInTheDocument();
  });
});
