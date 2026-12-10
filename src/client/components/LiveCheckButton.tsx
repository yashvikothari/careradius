"use client";

import { useEffect, useRef, useState, type Dispatch } from "react";
import type { Board } from "../../engine/types";
import { MAX_RETRIES } from "../retry";
import type { BoardAction } from "../state";
import type { LiveOutcome, RunOptions } from "../live-client";
import { LIVE_CHECK_HEADING, LIVE_CHECK_LABEL } from "./copy";

interface Props {
  board: Board;
  running: boolean;
  submittable: boolean;
  dispatch: Dispatch<BoardAction>;
  /** Sends a message to the polite live region. */
  onMessage: (message: string) => void;
  /** Each increment starts a check, as if the button was clicked (used by the compare card). */
  runRequest?: number;
  /** Test seam: injected fetch and sleep. Production leaves this unset. */
  runOptions?: Pick<RunOptions, "fetchImpl" | "sleep" | "idempotencyKey">;
}

export const PRIVACY_NOTICE =
  "Running the live check sends the coordinates on this board to Amazon Location Service. They are not stored.";
export const PAUSED_MESSAGE = "Live routing is paused";

export function retryMessage(n: number): string {
  return `Waking up the backend, retry ${n} of ${MAX_RETRIES}`;
}

/** "in about 24 minutes", "in about 2 hours", "in less than a minute", or "shortly" when unknown. */
export function timeUntil(resetsAt: number | null, now: number = Date.now()): string {
  if (resetsAt === null || !Number.isFinite(resetsAt)) return "shortly";
  const ms = (resetsAt < 1e11 ? resetsAt * 1000 : resetsAt) - now;
  if (!Number.isFinite(ms) || ms <= 0) return "shortly";
  if (ms <= 60_000) return "in less than a minute";
  const minutes = Math.ceil(ms / 60_000);
  if (minutes < 90) return `in about ${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return `in about ${hours} hours`;
}

export function rateLimitMessage(
  limit: "client" | "global" | null,
  resetsAt: number | null,
  now: number = Date.now(),
): string {
  const which =
    limit === "global"
      ? "Today's live check limit for all visitors was reached"
      : "You reached the live check limit";
  return `${which}. Try again ${timeUntil(resetsAt, now)}. Sample times are shown until then.`;
}

/** Maps an outcome to a user message and reducer actions. Exported for tests. */
export function applyOutcome(
  outcome: LiveOutcome,
  dispatch: Dispatch<BoardAction>,
): { message: string; canRetry: boolean } {
  switch (outcome.kind) {
    case "success":
      dispatch({ type: "requestSucceeded", liveData: outcome.data });
      return { message: "Live results loaded.", canRetry: false };
    case "rate-limited":
      dispatch({ type: "returnToSample" });
      return { message: rateLimitMessage(outcome.limit, outcome.resetsAt), canRetry: false };
    case "paused":
      dispatch({ type: "requestFailed", code: "LIVE_ROUTING_DISABLED" });
      return { message: PAUSED_MESSAGE, canRetry: false };
    case "rate-limit-unavailable":
      dispatch({ type: "returnToSample" });
      return { message: "Live checks are unavailable right now. Sample mode is shown.", canRetry: false };
    case "invalid":
      dispatch({ type: "requestFailed", code: "INVALID" });
      return { message: outcome.message, canRetry: false };
    case "error":
      dispatch({ type: "requestFailed", code: "ERROR" });
      return { message: outcome.message, canRetry: outcome.retryable };
  }
}

export function LiveCheckButton({ board, running, submittable, dispatch, onMessage, runOptions, runRequest = 0 }: Props) {
  const [retry, setRetry] = useState<number | null>(null);
  const [failure, setFailure] = useState<{ message: string; canRetry: boolean } | null>(null);
  const boardRef = useRef(board);
  useEffect(() => {
    boardRef.current = board;
  }, [board]);

  const lastRunRequest = useRef(runRequest);
  useEffect(() => {
    if (runRequest === lastRunRequest.current) return;
    lastRunRequest.current = runRequest;
    if (!running && submittable) void run();
    // run reads the latest board from props; only a new request should start it.
  }, [runRequest]);

  async function run() {
    const sent = board;
    setFailure(null);
    setRetry(null);
    dispatch({ type: "requestStarted" });
    onMessage("Checking real drive times.");
    try {
      const { runLiveCheck } = await import("../live-client");
      const outcome = await runLiveCheck(sent, {
        ...runOptions,
        onRetry: (n) => {
          setRetry(n);
          onMessage(retryMessage(n));
        },
      });
      setRetry(null);
      if (outcome.kind === "success" && boardRef.current !== sent) {
        // Board was edited while the check ran. The result no longer matches it.
        dispatch({ type: "returnToSample" });
        onMessage("Board changed, run the live check again");
        return;
      }
      const result = applyOutcome(outcome, dispatch);
      // One visible place per message: success goes to the status strip; failures show only in
      // the alert below the button (role="alert" already announces them).
      if (outcome.kind === "success") onMessage(result.message);
      else {
        onMessage("");
        setFailure(result);
      }
    } catch {
      setRetry(null);
      dispatch({ type: "requestFailed", code: "ERROR" });
      const result = { message: "The real drive times check could not be completed.", canRetry: true };
      setFailure(result);
      onMessage("");
    }
  }

  return (
    <section aria-labelledby="live-heading" className="card live-bar">
      <div className="live-bar__text">
        <h2 id="live-heading">{LIVE_CHECK_HEADING}</h2>
        <p>{PRIVACY_NOTICE}</p>
      </div>
      <button
        type="button"
        className="btn--primary live-bar__cta"
        onClick={run}
        disabled={running || !submittable}
        aria-busy={running}
      >
        {LIVE_CHECK_LABEL}
      </button>
      {running && (
        <p className="live-bar__progress">
          {/* The progress text itself is shown once, in the status strip. */}
          <progress aria-label={retry !== null ? retryMessage(retry) : "Checking real drive times"} />
        </p>
      )}
      {!running && failure && (
        <div role="alert">
          <p>{failure.message}</p>
          {failure.canRetry && (
            <button type="button" onClick={run}>
              Try again
            </button>
          )}
        </div>
      )}
    </section>
  );
}
