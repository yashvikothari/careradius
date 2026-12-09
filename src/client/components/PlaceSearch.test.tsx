import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SAMPLE_BOARD } from "../../sample/sample-board";
import type { Board } from "../../engine/types";
import { HELPER_LIMIT_MESSAGE, HOME_LIMIT_MESSAGE } from "../state";
import {
  PLACE_SEARCH_BAD_QUERY,
  PLACE_SEARCH_BUSY,
  PLACE_SEARCH_PLACEHOLDER,
  PLACE_SEARCH_PRIVACY,
  PlaceSearch,
} from "./PlaceSearch";

const PLACES = [
  { label: "South Bopal, Ahmedabad", lon: 72.46, lat: 23.0 },
  { label: "Satellite, Ahmedabad", lon: 72.52, lat: 23.03 },
];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const EMPTY: Board = { anchors: [], homes: [] };

function setup(board: Board = EMPTY, fetchImpl?: () => Promise<Response>) {
  const fetchMock = vi.fn<(...args: unknown[]) => Promise<Response>>(fetchImpl ?? (async () => json({ places: PLACES })));
  vi.stubGlobal("fetch", fetchMock);
  const dispatch = vi.fn();
  const onPlaceAdded = vi.fn();
  render(<PlaceSearch board={board} dispatch={dispatch} onPlaceAdded={onPlaceAdded} idPrefix="ps" />);
  return { fetchMock, dispatch, onPlaceAdded };
}

const input = () => screen.getByRole("searchbox") as HTMLInputElement;
function search(q: string) {
  fireEvent.change(input(), { target: { value: q } });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
}

afterEach(() => vi.unstubAllGlobals());

describe("PlaceSearch", () => {
  it("shows the label, placeholder and privacy notice, and does not fetch on load or typing", () => {
    const { fetchMock } = setup();
    expect(input()).toHaveAttribute("placeholder", PLACE_SEARCH_PLACEHOLDER);
    expect(screen.getByText(PLACE_SEARCH_PRIVACY)).toBeInTheDocument();
    expect(PLACE_SEARCH_PRIVACY).toBe("Your search text is sent to OpenStreetMap.");
    fireEvent.change(input(), { target: { value: "South Bopal" } });
    fireEvent.change(input(), { target: { value: "South Bopal, Ahmedabad" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetches only on submit and adds a Home from a result", async () => {
    const { fetchMock, dispatch, onPlaceAdded } = setup();
    search("South Bopal");
    fireEvent.click(await screen.findByRole("button", { name: "+ Add as Home: South Bopal, Ahmedabad" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/search-place?q=South%20Bopal");
    expect(dispatch).toHaveBeenCalledWith({
      type: "addHome",
      home: { label: "South Bopal, Ahmedabad", lon: 72.46, lat: 23.0 },
    });
    expect(onPlaceAdded).toHaveBeenCalledTimes(1);
  });

  it("adds a Helper from a result", async () => {
    const { dispatch, onPlaceAdded } = setup();
    search("Satellite");
    fireEvent.click(await screen.findByRole("button", { name: "+ Add as Helper: Satellite, Ahmedabad" }));
    expect(dispatch).toHaveBeenCalledWith({
      type: "addAnchor",
      anchor: expect.objectContaining({ label: "Satellite, Ahmedabad", lon: 72.52, lat: 23.03 }),
    });
    expect(onPlaceAdded).toHaveBeenCalledTimes(1);
  });

  it("shows the home limit message with remove-one-first and does not dispatch", async () => {
    const { dispatch, onPlaceAdded } = setup(SAMPLE_BOARD);
    search("South Bopal");
    fireEvent.click(await screen.findByRole("button", { name: /\+ Add as Home: South Bopal/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(HOME_LIMIT_MESSAGE);
    expect(HOME_LIMIT_MESSAGE).toMatch(/3 homes.*Remove one first/);
    expect(dispatch).not.toHaveBeenCalled();
    expect(onPlaceAdded).not.toHaveBeenCalled();
  });

  it("shows the helper limit message with remove-one-first and does not dispatch", async () => {
    const { dispatch } = setup(SAMPLE_BOARD);
    search("South Bopal");
    fireEvent.click(await screen.findByRole("button", { name: /\+ Add as Helper: South Bopal/ }));
    expect(screen.getByRole("alert")).toHaveTextContent(HELPER_LIMIT_MESSAGE);
    expect(HELPER_LIMIT_MESSAGE).toMatch(/5 helpers.*Remove one first/);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does not send a too-short or too-long query", () => {
    const { fetchMock } = setup();
    search("a");
    expect(screen.getByRole("alert")).toHaveTextContent(PLACE_SEARCH_BAD_QUERY);
    search("x".repeat(101));
    expect(screen.getByRole("alert")).toHaveTextContent(PLACE_SEARCH_BAD_QUERY);
    search("   b   ");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends queries of exactly 2 and 100 characters", async () => {
    const { fetchMock } = setup();
    search("ab");
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await screen.findByRole("list", { name: "Search results" });
    search("y".repeat(100));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it("shows a friendly server error text", async () => {
    setup(EMPTY, async () => json({ error: "Place search is limited right now. Try again soon." }, 429));
    search("South Bopal");
    expect(await screen.findByRole("alert")).toHaveTextContent("Place search is limited right now. Try again soon.");
  });

  it("falls back to the busy message for an over-long or non-string error", async () => {
    setup(EMPTY, async () => json({ error: "e".repeat(500) }, 500));
    search("South Bopal");
    expect(await screen.findByRole("alert")).toHaveTextContent(PLACE_SEARCH_BUSY);
    vi.unstubAllGlobals();
    vi.stubGlobal("fetch", vi.fn(async () => json({ error: { code: 7 } }, 502)));
    search("South Bopal");
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(PLACE_SEARCH_BUSY));
  });

  it("falls back to the busy message when the request fails", async () => {
    setup(EMPTY, async () => {
      throw new Error("network down");
    });
    search("South Bopal");
    expect(await screen.findByRole("alert")).toHaveTextContent(PLACE_SEARCH_BUSY);
  });

  it("keeps two forms independent when both share the visible label", async () => {
    const fetchMock = vi.fn(async () => json({ places: PLACES }));
    vi.stubGlobal("fetch", fetchMock);
    render(
      <>
        <PlaceSearch board={EMPTY} dispatch={vi.fn()} idPrefix="place-search-map" />
        <PlaceSearch board={EMPTY} dispatch={vi.fn()} idPrefix="place-search-tab" />
      </>,
    );
    expect(screen.getAllByRole("searchbox")).toHaveLength(2);
    const second = document.getElementById("place-search-tab-input")!.closest("section") as HTMLElement;
    const first = document.getElementById("place-search-map-input")!.closest("section") as HTMLElement;
    fireEvent.change(within(second).getByRole("searchbox"), { target: { value: "Bopal" } });
    fireEvent.click(within(second).getByRole("button", { name: "Search" }));
    await within(second).findByRole("list", { name: "Search results" });
    expect(within(first).queryByRole("list", { name: "Search results" })).toBeNull();
    expect((within(first).getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
