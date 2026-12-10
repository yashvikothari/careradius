"use client";

// Lazy-only: loaded through import() after the user opens the panel.
// This chunk is the only client code that touches src/persistence.
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Board } from "../../engine/types";
import { LIMITS } from "../../validation/limits";
import { friendlyAuthError, PASSWORD_HELP, validateCredentials } from "./credentials";

interface AuthUserInfo {
  id: string;
  email: string | null;
}
interface BoardSummary {
  id: number;
  name: string;
  createdAt: string;
}
type PersistenceResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

const MAX_BOARD_NAME = 80;

/** Loads src/persistence on demand. Only called from handlers after the panel is open. */
async function persistence() {
  const [auth, store] = await Promise.all([import("../../persistence/auth"), import("../../persistence/board-store")]);
  return { ...auth, ...store };
}

interface Props {
  board: Board;
  /** Replaces the Board through the reducer. */
  onLoadBoard: (board: Board) => void;
  /** Sends a message to the polite live region. */
  onMessage: (message: string) => void;
  /** Shows a saved board next to the current one (rendered in the main column, not here). */
  onCompare?: (saved: { name: string; board: Board }) => void;
}

const LOAD_LIMIT_MESSAGE = "Could not load board";

export default function SavedBoardsPanel({ board, onLoadBoard, onMessage, onCompare }: Props) {
  const [user, setUser] = useState<AuthUserInfo | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [boards, setBoards] = useState<BoardSummary[]>([]);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // One visible place per message: errors in this panel's alert, successes in the app's status strip.
  function fail(message: string) {
    setError(message);
    onMessage("");
  }

  function ok(message: string) {
    setError("");
    onMessage(message);
  }

  async function refresh(): Promise<void> {
    const res = await (await persistence()).listBoards();
    if (!mounted.current) return;
    if (res.ok) setBoards(res.value);
    else fail(res.message);
  }

  // Runs once after the user opened the panel (the panel is not mounted before that).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const res = await (await persistence()).getSession();
      if (cancelled) return;
      setChecking(false);
      if (res.ok && res.value) {
        setUser(res.value);
        await refresh();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function run<T>(op: () => Promise<PersistenceResult<T>>): Promise<PersistenceResult<T>> {
    setBusy(true);
    try {
      return await op();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function submitAuth(mode: "in" | "up", e?: FormEvent) {
    e?.preventDefault();
    const credentials = { email: email.trim(), password };
    const check = validateCredentials(credentials);
    if (!check.ok) {
      setPassword("");
      return fail(check.message);
    }
    const res = await run<AuthUserInfo | null>(() => persistence().then((p) => (mode === "in" ? p.signIn(credentials) : p.signUp(credentials))));
    if (!mounted.current) return;
    setPassword("");
    if (!res.ok) return fail(friendlyAuthError(res.code));
    if (!res.value) {
      return ok(mode === "up" ? "Account created. Sign in to continue." : "Could not sign in");
    }
    setUser(res.value);
    ok("Signed in.");
    await refresh();
  }

  async function handleSignOut() {
    const res = await run(() => persistence().then((p) => p.signOut()));
    if (!mounted.current) return;
    if (!res.ok) return fail(res.message);
    setUser(null);
    setBoards([]);
    setName("");
    ok("Signed out.");
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return fail("Enter a name for the board");
    const res = await run(() => persistence().then((p) => p.saveBoard(board, trimmed)));
    if (!mounted.current) return;
    if (!res.ok) return fail(res.message);
    setName("");
    ok(`Saved "${trimmed}".`);
    await refresh();
  }

  async function handleLoad(summary: BoardSummary) {
    const res = await run<{ board: Board }>(() => persistence().then((p) => p.loadBoard(summary.id)));
    if (!mounted.current) return;
    if (!res.ok) return fail(res.message);
    const { anchors, homes } = res.value.board;
    if (
      anchors.length < LIMITS.minAnchors ||
      anchors.length > LIMITS.maxAnchors ||
      homes.length < LIMITS.minHomes ||
      homes.length > LIMITS.maxHomes
    ) {
      return fail(LOAD_LIMIT_MESSAGE);
    }
    onLoadBoard(res.value.board);
    ok(`Loaded "${summary.name}".`);
  }

  async function handleCompare(summary: BoardSummary) {
    const res = await run<{ board: Board }>(() => persistence().then((p) => p.loadBoard(summary.id)));
    if (!mounted.current) return;
    if (!res.ok) return fail(res.message);
    const { anchors, homes } = res.value.board;
    if (
      anchors.length < LIMITS.minAnchors ||
      anchors.length > LIMITS.maxAnchors ||
      homes.length < LIMITS.minHomes ||
      homes.length > LIMITS.maxHomes
    ) {
      return fail(LOAD_LIMIT_MESSAGE);
    }
    onCompare?.({ name: summary.name, board: res.value.board });
    ok(`Comparing "${summary.name}". The comparison is shown below the map.`);
  }

  async function handleDelete(summary: BoardSummary) {
    const res = await run(() => persistence().then((p) => p.deleteBoard(summary.id)));
    if (!mounted.current) return;
    if (!res.ok) return fail(res.message);
    ok(`Deleted "${summary.name}".`);
    await refresh();
  }

  return (
    <div>
      {checking && <p>Checking sign-in...</p>}
      {!checking && !user && (
        <form onSubmit={(e) => submitAuth("in", e)} aria-label="Sign in or create an account">
          <div>
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label htmlFor="auth-password">Password</label>
            <input
              id="auth-password"
              type="password"
              autoComplete="current-password"
              maxLength={128}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby="auth-password-help"
              required
            />
            <p id="auth-password-help">{PASSWORD_HELP}</p>
          </div>
          <button type="submit" disabled={busy}>
            Sign in
          </button>{" "}
          <button type="button" disabled={busy} onClick={() => submitAuth("up")}>
            Create account
          </button>
        </form>
      )}
      {user && (
        <div>
          <p>Signed in{user.email ? ` as ${user.email}` : ""}.</p>
          <button type="button" disabled={busy} onClick={handleSignOut}>
            Sign out
          </button>
          <form onSubmit={handleSave} aria-label="Save the current board">
            <label htmlFor="save-name">Board name</label>
            <input
              id="save-name"
              type="text"
              maxLength={MAX_BOARD_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />{" "}
            <button type="submit" disabled={busy}>
              Save current board
            </button>
          </form>
          <h3 id="saved-list-heading">Your saved boards</h3>
          {boards.length === 0 ? (
            <p>No saved boards.</p>
          ) : (
            <ul aria-labelledby="saved-list-heading">
              {boards.map((b) => (
                <li key={b.id}>
                  {b.name}{" "}
                  <button type="button" disabled={busy} onClick={() => handleLoad(b)} aria-label={`Load ${b.name}`}>
                    Load
                  </button>{" "}
                  <button type="button" disabled={busy} onClick={() => handleCompare(b)} aria-label={`Compare ${b.name}`}>
                    Compare
                  </button>{" "}
                  <button type="button" disabled={busy} onClick={() => handleDelete(b)} aria-label={`Delete ${b.name}`}>
                    Delete
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
