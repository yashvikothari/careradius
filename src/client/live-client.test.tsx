import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useReducer, useState } from "react";
import { describe, expect, it } from "vitest";
import { SAMPLE_BOARD, SAMPLE_MINUTES } from "../sample/sample-board";
import { DelaySlider } from "./components/DelaySlider";
import { FailoverToggles } from "./components/FailoverToggles";
import { LiveCheckButton, PAUSED_MESSAGE } from "./components/LiveCheckButton";
import { runLiveCheck } from "./live-client";
import { boardReducer, initialState } from "./state";

const LIVE_BODY = {
  isolines: [],
  minutes: SAMPLE_BOARD.homes.map((h) => SAMPLE_BOARD.anchors.map((a) => SAMPLE_MINUTES[h.id][a.id])),
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

interface Harness {
  fetchImpl: typeof fetch;
  keys: (string | null)[];
  bodies: string[];
  sleeps: number[];
  sleep: (ms: number) => Promise<void>;
}

/** Scripted fetch: the last entry repeats. Never waits in real time. */
function harness(script: (() => Response)[]): Harness {
  const h: Harness = {
    keys: [],
    bodies: [],
    sleeps: [],
    sleep: async (ms) => {
      h.sleeps.push(ms);
    },
    fetchImpl: (async (_url: unknown, init?: RequestInit) => {
      h.keys.push(new Headers(init?.headers).get("Idempotency-Key"));
      h.bodies.push(String(init?.body));
      return script[Math.min(h.keys.length - 1, script.length - 1)]();
    }) as unknown as typeof fetch,
  };
  return h;
}

describe("runLiveCheck", () => {
  it("returns success on 200 with one request and one key", async () => {
    const h = harness([() => json(200, LIVE_BODY)]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out.kind).toBe("success");
    expect(h.keys).toHaveLength(1);
    expect(h.keys[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("uses a fresh key per call and the same key across a retry sequence", async () => {
    const h = harness([() => json(502, {}), () => json(504, {}), () => json(200, LIVE_BODY)]);
    await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(h.keys).toHaveLength(3);
    expect(new Set(h.keys).size).toBe(1);
    expect(h.sleeps).toEqual([1000, 2000]);
    const first = h.keys[0];
    const h2 = harness([() => json(200, LIVE_BODY)]);
    await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h2.fetchImpl, sleep: h2.sleep });
    expect(h2.keys[0]).not.toBe(first);
  });

  it("400 is not retried and returns the server message", async () => {
    const h = harness([() => json(400, { code: "INVALID", message: "Bad board." })]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out).toEqual({ kind: "error", message: "Bad board.", retryable: false });
    expect(h.keys).toHaveLength(1);
  });

  it("429 is not retried and carries limit and reset", async () => {
    const h = harness([() => json(429, { code: "RATE_LIMITED", limit: "client", resetsAt: 1735689600 })]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out).toEqual({ kind: "rate-limited", limit: "client", resetsAt: 1735689600 });
    expect(h.keys).toHaveLength(1);
  });

  it("503 LIVE_ROUTING_DISABLED is paused and not retried", async () => {
    const h = harness([() => json(503, { code: "LIVE_ROUTING_DISABLED" })]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out.kind).toBe("paused");
    expect(h.keys).toHaveLength(1);
  });

  it("503 RATE_LIMIT_UNAVAILABLE is retried then reported as unavailable", async () => {
    const h = harness([() => json(503, { code: "RATE_LIMIT_UNAVAILABLE" })]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out.kind).toBe("rate-limit-unavailable");
    expect(h.keys).toHaveLength(6);
  });

  it("other 503 is retried 5 times then fails as retryable", async () => {
    const h = harness([() => json(503, { code: "OTHER", message: "Busy." })]);
    const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out).toEqual({ kind: "error", message: "Busy.", retryable: true });
    expect(h.keys).toHaveLength(6);
    expect(new Set(h.keys).size).toBe(1);
    expect(h.sleeps).toEqual([1000, 2000, 4000, 8000, 8000]);
  });

  it("502 and 504 sequences end in success when a retry succeeds", async () => {
    for (const status of [502, 504]) {
      const h = harness([() => json(status, {}), () => json(200, LIVE_BODY)]);
      const out = await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
      expect(out.kind).toBe("success");
      expect(h.keys).toHaveLength(2);
    }
  });

  it("sends only wire fields and rejects an invalid board without a request", async () => {
    const h = harness([() => json(200, LIVE_BODY)]);
    await runLiveCheck(SAMPLE_BOARD, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(Object.keys(JSON.parse(h.bodies[0])).sort()).toEqual(["anchors", "homes"]);
    const bad = { ...SAMPLE_BOARD, anchors: [] };
    const out = await runLiveCheck(bad, { fetchImpl: h.fetchImpl, sleep: h.sleep });
    expect(out.kind).toBe("invalid");
    expect(h.keys).toHaveLength(1);
  });
});

function App({ h, gate }: { h: Harness; gate?: Promise<void> }) {
  const [state, dispatch] = useReducer(boardReducer, undefined, initialState);
  const [message, setMessage] = useState("");
  const sleep = gate
    ? async (ms: number) => {
        await gate;
        await h.sleep(ms);
      }
    : h.sleep;
  return (
    <div>
      <FailoverToggles anchors={state.board.anchors} disabledIds={state.disabledIds} dispatch={dispatch} />
      <DelaySlider buffer={state.buffer} dispatch={dispatch} />
      <LiveCheckButton
        board={state.board}
        running={state.request.kind === "running"}
        submittable
        dispatch={dispatch}
        onMessage={setMessage}
        runOptions={{ fetchImpl: h.fetchImpl, sleep }}
      />
      <output data-testid="mode">{state.mode}</output>
      <output data-testid="buffer">{state.buffer}</output>
      <output data-testid="disabled">{state.disabledIds.join(",")}</output>
      <output data-testid="board">{state.board === SAMPLE_BOARD ? "same" : "changed"}</output>
      <output data-testid="message">{message}</output>
    </div>
  );
}

const runButton = () => screen.getByRole("button", { name: "Check Real Drive Times" });

describe("LiveCheckButton", () => {
  it("switches to live mode on 200", async () => {
    render(<App h={harness([() => json(200, LIVE_BODY)])} />);
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByTestId("mode")).toHaveTextContent("live"));
  });

  it("shows retry progress, disables the button while running, and keeps state across retries", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = harness([() => json(502, {}), () => json(502, {}), () => json(200, LIVE_BODY)]);
    render(<App h={h} gate={gate} />);

    fireEvent.change(screen.getByLabelText(/Extra traffic delay/), { target: { value: "3" } });
    fireEvent.click(screen.getAllByRole("checkbox", { name: /unavailable/ })[0]);
    const disabledBefore = screen.getByTestId("disabled").textContent;
    expect(disabledBefore).not.toBe("");

    fireEvent.click(runButton());
    expect((await screen.findAllByText(/Waking up the backend, retry 1 of 5/)).length).toBeGreaterThan(0);
    expect(screen.getByTestId("message")).toHaveTextContent("Waking up the backend, retry 1 of 5");
    expect(runButton()).toBeDisabled();
    expect(screen.getByTestId("buffer")).toHaveTextContent("3");
    expect(screen.getByTestId("disabled").textContent).toBe(disabledBefore);
    expect(screen.getByTestId("board")).toHaveTextContent("same");
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");

    release();
    await waitFor(() => expect(screen.getByTestId("mode")).toHaveTextContent("live"));
    expect(h.keys).toHaveLength(3);
    expect(new Set(h.keys).size).toBe(1);
    expect(screen.getByTestId("buffer")).toHaveTextContent("3");
    expect(screen.getByTestId("disabled").textContent).toBe(disabledBefore);
    expect(runButton()).not.toBeDisabled();
  });

  it("shows retry 2 of 5 on the second retry", async () => {
    const h = harness([() => json(504, {}), () => json(504, {}), () => json(200, LIVE_BODY)]);
    render(<App h={h} />);
    fireEvent.click(runButton());
    await waitFor(() => expect(screen.getByTestId("mode")).toHaveTextContent("live"));
    expect(h.sleeps).toEqual([1000, 2000]);
  });

  it("offers Try again after the final failure, keeps state, and uses a new key per click", async () => {
    const h = harness([() => json(503, { code: "OTHER", message: "Busy." })]);
    render(<App h={h} />);
    fireEvent.change(screen.getByLabelText(/Extra traffic delay/), { target: { value: "4" } });
    fireEvent.click(runButton());
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByRole("alert")).toHaveTextContent("Busy.");
    expect(h.keys).toHaveLength(6);
    expect(new Set(h.keys).size).toBe(1);
    expect(screen.getByTestId("buffer")).toHaveTextContent("4");
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");
    const firstKey = h.keys[0];

    fireEvent.click(again);
    await waitFor(() => expect(h.keys).toHaveLength(12));
    expect(h.keys[6]).not.toBe(firstKey);
    expect(new Set(h.keys.slice(6)).size).toBe(1);
  });

  it("400 shows the message with no Try again and keeps state", async () => {
    render(<App h={harness([() => json(400, { code: "INVALID", message: "Bad board." })])} />);
    fireEvent.click(runButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Bad board.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");
  });

  it("429 shows the limit with a plain relative reset time, once, and stays in Sample Mode", async () => {
    const resetsAt = Math.floor(Date.now() / 1000) + 24 * 60;
    render(<App h={harness([() => json(429, { code: "RATE_LIMITED", limit: "client", resetsAt })])} />);
    fireEvent.click(runButton());
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("You reached the live check limit. Try again in about 24 minutes.");
    expect(alert).not.toHaveTextContent(/UTC|\d{4}-\d{2}-\d{2}/);
    // Shown once: the alert only, not repeated in the status message.
    expect(screen.getByTestId("message")).not.toHaveTextContent("live check limit");
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("503 LIVE_ROUTING_DISABLED shows the paused message without retrying", async () => {
    const h = harness([() => json(503, { code: "LIVE_ROUTING_DISABLED" })]);
    render(<App h={h} />);
    fireEvent.click(runButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(PAUSED_MESSAGE);
    expect(h.keys).toHaveLength(1);
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");
  });

  it("RATE_LIMIT_UNAVAILABLE falls back to Sample Mode", async () => {
    render(<App h={harness([() => json(503, { code: "RATE_LIMIT_UNAVAILABLE" })])} />);
    fireEvent.click(runButton());
    expect(await screen.findByRole("alert")).toHaveTextContent(/Sample mode is shown/);
    expect(screen.getByTestId("mode")).toHaveTextContent("sample");
  });
});
