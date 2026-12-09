"use client";

import { useRef, useState, type Dispatch, type FormEvent } from "react";
import type { Board } from "../../engine/types";
import { addPlace, type BoardAction, type SearchedPlace } from "../state";

export const PLACE_SEARCH_LABEL = "Find any area";
export const PLACE_SEARCH_PLACEHOLDER = "Search any area, e.g. South Bopal, Ahmedabad";
export const PLACE_SEARCH_PRIVACY = "Your search text is sent to OpenStreetMap.";
export const PLACE_SEARCH_BAD_QUERY = "Type at least 2 letters (up to 100).";
export const PLACE_SEARCH_BUSY =
  "Place search is busy right now. You can also tap anywhere on the map to place a pin.";
export const PLACE_SEARCH_EMPTY = "No places found. Try a different name.";
export const MIN_QUERY = 2;
export const MAX_QUERY = 100;

interface Props {
  board: Board;
  dispatch: Dispatch<BoardAction>;
  /** Called after a place is added, so the map can refit. */
  onPlaceAdded?: () => void;
  /** Makes element ids unique when the form is on screen twice. */
  idPrefix?: string;
}

function isPlace(p: unknown): p is SearchedPlace {
  if (typeof p !== "object" || p === null) return false;
  const r = p as Record<string, unknown>;
  return typeof r.label === "string" && typeof r.lon === "number" && typeof r.lat === "number";
}

export function PlaceSearch({ board, dispatch, onPlaceAdded, idPrefix = "place-search" }: Props) {
  const [query, setQuery] = useState("");
  const [places, setPlaces] = useState<SearchedPlace[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limitMessage, setLimitMessage] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const requestRef = useRef(0);

  const inputId = `${idPrefix}-input`;
  const hintId = `${idPrefix}-privacy`;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = query.trim();
    setLimitMessage(null);
    if (q.length < MIN_QUERY || q.length > MAX_QUERY) {
      setError(PLACE_SEARCH_BAD_QUERY);
      setPlaces(null);
      return;
    }
    const id = ++requestRef.current;
    setError(null);
    setSearching(true);
    try {
      const res = await fetch(`/api/search-place?q=${encodeURIComponent(q)}`);
      const body: unknown = await res.json().catch(() => null);
      if (id !== requestRef.current) return;
      const rec = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
      if (res.ok && Array.isArray(rec.places)) {
        setPlaces(rec.places.filter(isPlace));
      } else {
        setPlaces(null);
        setError(typeof rec.error === "string" && rec.error.length <= 200 ? rec.error : PLACE_SEARCH_BUSY);
      }
    } catch {
      if (id !== requestRef.current) return;
      setPlaces(null);
      setError(PLACE_SEARCH_BUSY);
    } finally {
      if (id === requestRef.current) setSearching(false);
    }
  }

  function add(place: SearchedPlace, kind: "home" | "helper") {
    const result = addPlace(board, place, kind);
    if (result.action) {
      setLimitMessage(null);
      dispatch(result.action);
      onPlaceAdded?.();
    } else {
      setLimitMessage(result.message);
    }
  }

  return (
    <section aria-labelledby={`${idPrefix}-heading`} className="card place-search">
      <form onSubmit={onSubmit} noValidate>
        <label htmlFor={inputId} id={`${idPrefix}-heading`}>
          {PLACE_SEARCH_LABEL}
        </label>{" "}
        <input
          id={inputId}
          type="search"
          value={query}
          placeholder={PLACE_SEARCH_PLACEHOLDER}
          aria-describedby={hintId}
          onChange={(e) => setQuery(e.target.value)}
        />{" "}
        <button type="submit" disabled={searching}>
          Search
        </button>
        <p id={hintId} className="place-search__privacy">
          {PLACE_SEARCH_PRIVACY}
        </p>
      </form>
      {searching && <p role="status">Searching…</p>}
      {error && <p role="alert">{error}</p>}
      {places && places.length === 0 && <p role="status">{PLACE_SEARCH_EMPTY}</p>}
      {places && places.length > 0 && (
        <ul className="place-search__results" aria-label="Search results">
          {places.map((p, i) => (
            <li key={`${p.lon},${p.lat},${i}`}>
              <span>{p.label}</span>{" "}
              <button type="button" aria-label={`+ Add as Home: ${p.label}`} onClick={() => add(p, "home")}>
                + Add as Home
              </button>{" "}
              <button type="button" aria-label={`+ Add as Helper: ${p.label}`} onClick={() => add(p, "helper")}>
                + Add as Helper
              </button>
            </li>
          ))}
        </ul>
      )}
      {limitMessage && <p role="alert">{limitMessage}</p>}
    </section>
  );
}
