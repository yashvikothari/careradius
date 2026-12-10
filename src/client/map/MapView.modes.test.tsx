import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Map interaction modes: "browse" (default) never adds a pin; an add mode places one pin, then returns to "browse".

type Handler = (e?: unknown) => void;
const h = vi.hoisted(() => ({
  handlers: new Map<string, Array<(e?: unknown) => void>>(),
  markers: [] as HTMLElement[],
}));

vi.mock("maplibre-gl/dist/maplibre-gl.css", () => ({}));
vi.mock("maplibre-gl", () => {
  class AttributionControl {}
  class MapMock {
    addControl() {}
    on(event: string, cb: (e?: unknown) => void) {
      const list = h.handlers.get(event) ?? [];
      list.push(cb);
      h.handlers.set(event, list);
      if (event === "load") queueMicrotask(() => cb());
    }
    loaded() {
      return false;
    }
    getBounds() {
      return { getWest: () => 72.4, getSouth: () => 22.9, getEast: () => 72.7, getNorth: () => 23.2 };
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
    constructor(opts: { element: HTMLElement }) {
      h.markers.push(opts.element);
    }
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
import { MapView } from "./MapView";

const HOME = { id: "h1", label: "Bopal", lon: 72.46, lat: 23.03 };
const ANCHOR = { id: "a1", type: "Caregiver" as const, label: "Mum", lon: 72.5, lat: 23.0, allowedMinutes: 20 };

async function clickMap(lng = 72.55, lat = 23.05) {
  await act(async () => {
    for (const cb of h.handlers.get("click") ?? []) (cb as Handler)({ lngLat: { lng, lat } });
  });
}
const modeSelect = () => screen.getByRole("combobox", { name: /Map mode/ }) as HTMLSelectElement;

beforeEach(() => {
  h.handlers.clear();
  h.markers.length = 0;
});
afterEach(() => vi.unstubAllGlobals());

describe("MapView interaction modes", () => {
  function mount() {
    const p = { onAddHome: vi.fn(), onAddAnchor: vi.fn(), onRemoveHome: vi.fn(), onViewChange: vi.fn() };
    render(<MapView anchors={[ANCHOR]} homes={[HOME]} {...p} />);
    return p;
  }

  it("starts in Browse / Pan mode, and clicks there never add a pin", async () => {
    const p = mount();
    await waitFor(() => expect(h.handlers.get("click")?.length).toBe(1));
    expect(modeSelect().value).toBe("browse");
    expect(within(modeSelect()).getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Browse / Pan map",
      "Tap map to add Home",
      "Tap map to add Helper",
    ]);
    await clickMap();
    await clickMap(72.6, 23.1);
    expect(p.onAddHome).not.toHaveBeenCalled();
    expect(p.onAddAnchor).not.toHaveBeenCalled();
  });

  it("adds exactly one Home in add mode, then returns to Browse", async () => {
    const p = mount();
    await waitFor(() => expect(h.handlers.get("click")?.length).toBe(1));
    fireEvent.change(modeSelect(), { target: { value: "home" } });
    expect(screen.getByText(/Tap the map once to place the home/)).toBeInTheDocument();
    await clickMap(72.55, 23.05);
    expect(p.onAddHome).toHaveBeenCalledTimes(1);
    expect(p.onAddHome).toHaveBeenCalledWith(72.55, 23.05);
    expect(modeSelect().value).toBe("browse");
    await clickMap();
    expect(p.onAddHome).toHaveBeenCalledTimes(1);
  });

  it("adds exactly one Helper in add mode, then returns to Browse", async () => {
    const p = mount();
    await waitFor(() => expect(h.handlers.get("click")?.length).toBe(1));
    fireEvent.change(modeSelect(), { target: { value: "helper" } });
    await clickMap();
    await clickMap();
    expect(p.onAddAnchor).toHaveBeenCalledTimes(1);
    expect(modeSelect().value).toBe("browse");
  });

  it("reports the map view for search bias", async () => {
    const p = mount();
    await waitFor(() => expect(p.onViewChange).toHaveBeenCalledWith([72.4, 22.9, 72.7, 23.2]));
  });

  it("keeps Delete and Backspace removal on markers", async () => {
    const p = mount();
    await waitFor(() => expect(h.markers.some((m) => m.dataset.kind === "home")).toBe(true));
    const home = h.markers.find((m) => m.dataset.kind === "home")!;
    fireEvent.keyDown(home, { key: "Delete" });
    fireEvent.keyDown(home, { key: "Backspace" });
    expect(p.onRemoveHome).toHaveBeenCalledTimes(2);
  });
});

describe("BoardApp pins placed by tapping the map", () => {
  it("get a non-empty Custom Home / Custom Helper name", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("network is not allowed"); }));
    render(<BoardApp />);
    await waitFor(() => expect(h.handlers.get("click")?.length).toBe(1));
    fireEvent.click(screen.getByRole("tab", { name: "Homes & Helpers" }));
    // The sample board is full: make room for one home and one helper.
    fireEvent.click(screen.getByRole("button", { name: /^Remove Chandkheda$/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Remove Office \(Ashram Road\)$/ }));

    fireEvent.change(modeSelect(), { target: { value: "home" } });
    await clickMap(72.55, 23.05);
    expect(screen.getByLabelText("Label of Custom Home 1")).toHaveValue("Custom Home 1");
    expect(modeSelect().value).toBe("browse");

    fireEvent.change(modeSelect(), { target: { value: "helper" } });
    await clickMap(72.56, 23.06);
    expect(screen.getByLabelText("Label of Custom Helper 1")).toHaveValue("Custom Helper 1");
    expect(modeSelect().value).toBe("browse");
  });
});

describe("MapView pins by type and availability", () => {
  const anchors = [
    { id: "c", type: "Caregiver" as const, label: "Mum", lon: 72.5, lat: 23.0, allowedMinutes: 20 },
    { id: "x", type: "Hospital" as const, label: "Sola", lon: 72.51, lat: 23.07, allowedMinutes: 15 },
    { id: "o", type: "Office" as const, label: "Work", lon: 72.56, lat: 23.03, allowedMinutes: 30 },
  ];
  const pin = (kind: string, label: RegExp) => h.markers.find((m) => m.dataset.kind === kind && label.test(m.title))!;

  it("draws Home, Caregiver, Hospital and Office pins differently", async () => {
    render(<MapView anchors={anchors} homes={[HOME]} />);
    await waitFor(() => expect(h.markers).toHaveLength(4));
    expect(pin("home", /Bopal/).textContent).toBe("\u2302");
    expect(pin("anchor", /Mum/).textContent).toBe("C");
    expect(pin("anchor", /Mum/)).toHaveClass("map-marker--caregiver");
    expect(pin("anchor", /Sola/).textContent).toBe("+");
    expect(pin("anchor", /Sola/)).toHaveClass("map-marker--hospital");
    expect(pin("anchor", /Work/).textContent).toBe("O");
    expect(pin("anchor", /Work/)).toHaveClass("map-marker--office");
    expect(pin("anchor", /Sola/).title).toContain("(Hospital)");
    const legend = screen.getByRole("list", { name: "Map legend" });
    expect(legend.textContent).toBe("\u2302HomeCCaregiver+HospitalOOffice");
  });

  it("mutes an unavailable helper's pin and restores it", async () => {
    const { rerender } = render(<MapView anchors={anchors} homes={[HOME]} unavailableIds={["c"]} />);
    await waitFor(() => expect(h.markers).toHaveLength(4));
    await waitFor(() => expect(pin("anchor", /Mum/)).toHaveClass("map-marker--unavailable"));
    expect(pin("anchor", /Mum/).title).toMatch(/\(unavailable\)$/);
    expect(pin("anchor", /Mum/).getAttribute("aria-label")).toContain("(unavailable). Press Delete to remove.");
    expect(pin("anchor", /Sola/)).not.toHaveClass("map-marker--unavailable");
    rerender(<MapView anchors={anchors} homes={[HOME]} unavailableIds={[]} />);
    await waitFor(() => expect(pin("anchor", /Mum/)).not.toHaveClass("map-marker--unavailable"));
    expect(pin("anchor", /Mum/).title).not.toMatch(/unavailable/);
    expect(h.markers).toHaveLength(4);
  });
});
