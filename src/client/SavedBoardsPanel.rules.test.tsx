import { configure, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetBackendForTests } from "../persistence/backend";
import { fake } from "../persistence/test-backend";
import { BoardApp } from "./BoardApp";

vi.mock("@aws-amplifygen3/backend-client-js", async () => {
  const h = await import("../persistence/test-backend");
  return { createClient: () => h.fake.client };
});

configure({ asyncUtilTimeout: 8000 });

const OPEN = /Sign in to save boards/;

async function openForm() {
  fireEvent.click(screen.getByRole("tab", { name: "Save & Compare" }));
  fireEvent.click(screen.getByRole("button", { name: OPEN }));
  await screen.findByLabelText("Email");
}

function fill(email: string, password: string) {
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: email } });
  const pw = screen.getByLabelText("Password") as HTMLInputElement;
  fireEvent.change(pw, { target: { value: password } });
  return pw;
}

describe("SavedBoardsPanel credential rules", () => {
  beforeEach(() => {
    process.env.AMPLIFY_BACKEND_URL = "http://backend.test";
    process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY = "publishable-test";
    resetBackendForTests();
    fake.reset();
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("no network in tests");
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows the password help text linked by aria-describedby", async () => {
    render(<BoardApp />);
    await openForm();
    const help = screen.getByText("Password must be 8 to 128 characters.");
    expect(help).toBeVisible();
    expect(help).toHaveAttribute("id", "auth-password-help");
    expect(screen.getByLabelText("Password")).toHaveAttribute("aria-describedby", "auth-password-help");
  });

  it.each([
    ["Sign in", "signInEmail"],
    ["Create account", "signUpEmail"],
  ] as const)("%s: a 7-character password shows the exact message and makes no backend call", async (button, fn) => {
    render(<BoardApp />);
    await openForm();
    const pw = fill("a@b.co", "1234567");
    fireEvent.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Password must be at least 8 characters.");
    expect(fake[fn]).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
    expect(pw.value).toBe("");
  });

  it.each([
    ["Sign in", "signInEmail"],
    ["Create account", "signUpEmail"],
  ] as const)("%s: an invalid email shows the exact message and makes no backend call", async (button, fn) => {
    render(<BoardApp />);
    await openForm();
    const pw = fill("not-an-email", "longenough1");
    // The input is type=email; submit through the form so native validation does not block jsdom.
    if (button === "Sign in") fireEvent.submit(screen.getByRole("form", { name: /Sign in or create/ }));
    else fireEvent.click(screen.getByRole("button", { name: button }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Enter a valid email address.");
    expect(fake[fn]).not.toHaveBeenCalled();
    expect(fake.calls).toHaveLength(0);
    expect(pw.value).toBe("");
  });

  it("a 129-character password shows the long message and makes no backend call", async () => {
    render(<BoardApp />);
    await openForm();
    fill("a@b.co", "x".repeat(129));
    fireEvent.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Password must be at most 128 characters.");
    expect(fake.signUpEmail).not.toHaveBeenCalled();
    expect(fake.signInEmail).not.toHaveBeenCalled();
  });

  it("shows friendly text only when the provider returns raw error text", async () => {
    fake.signInEmail.mockResolvedValue({ data: null, error: { message: "pg_internal secret detail" } });
    render(<BoardApp />);
    await openForm();
    const pw = fill("a@b.co", "longenough1");
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    const alert = await screen.findByRole("alert");
    expect(fake.signInEmail).toHaveBeenCalledTimes(1);
    expect(alert).toHaveTextContent("Could not sign in");
    expect(alert).not.toHaveTextContent("pg_internal");
    expect(alert).not.toHaveTextContent("secret detail");
    expect(pw.value).toBe("");
  });
});
