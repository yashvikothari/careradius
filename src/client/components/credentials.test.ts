import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { friendlyAuthError, PASSWORD_HELP, validateCredentials } from "./credentials";

const EMAIL_MSG = "Enter a valid email address.";
const SHORT_MSG = "Password must be at least 8 characters.";
const LONG_MSG = "Password must be at most 128 characters.";
const GOOD_EMAIL = "a@b.co";

describe("validateCredentials", () => {
  it("accepts password lengths 8 and 128", () => {
    expect(validateCredentials({ email: GOOD_EMAIL, password: "x".repeat(8) })).toEqual({ ok: true });
    expect(validateCredentials({ email: GOOD_EMAIL, password: "x".repeat(128) })).toEqual({ ok: true });
  });

  it("rejects password length 7 and 0 with the short message", () => {
    for (const n of [0, 7]) {
      expect(validateCredentials({ email: GOOD_EMAIL, password: "x".repeat(n) })).toEqual({
        ok: false,
        field: "password",
        message: SHORT_MSG,
      });
    }
  });

  it("rejects password length 129 with the long message", () => {
    expect(validateCredentials({ email: GOOD_EMAIL, password: "x".repeat(129) })).toEqual({
      ok: false,
      field: "password",
      message: LONG_MSG,
    });
  });

  it("rejects invalid emails", () => {
    for (const email of ["", "plain", "a@b", "@b.co", "a@.co ", "a b@c.de", "a@@b.co"]) {
      expect(validateCredentials({ email, password: "x".repeat(10) })).toEqual({ ok: false, field: "email", message: EMAIL_MSG });
    }
  });

  it("reports the email first when both fields are invalid", () => {
    expect(validateCredentials({ email: "bad", password: "x" })).toMatchObject({ field: "email" });
  });

  it("exposes help text and fixed friendly auth errors", () => {
    expect(PASSWORD_HELP).toBe("Password must be 8 to 128 characters.");
    expect(friendlyAuthError("UNAVAILABLE")).toMatch(/unavailable/i);
    expect(friendlyAuthError("AUTH_FAILED")).toMatch(/^Could not sign in/);
    expect(friendlyAuthError("whatever raw text")).toMatch(/^Could not sign in/);
  });
});

describe("Feature: careradius-ux-redesign, Property 10: Credential validation", () => {
  // **Validates: Requirements 5.2, 5.3, 5.4, 5.5, 5.6**
  const validEmail = fc
    .tuple(
      fc.stringMatching(/^[a-z0-9]{1,20}$/),
      fc.stringMatching(/^[a-z0-9]{1,20}$/),
      fc.stringMatching(/^[a-z]{2,6}$/),
    )
    .map(([l, d, t]) => `${l}@${d}.${t}`);
  const pw = (min: number, max: number) => fc.integer({ min, max }).map((n) => "p".repeat(n));

  it("accepts valid email with password 8..128", () => {
    fc.assert(
      fc.property(validEmail, pw(8, 128), (email, password) => {
        expect(validateCredentials({ email, password })).toEqual({ ok: true });
      }),
      { numRuns: 100 },
    );
  });

  it("rejects short passwords with the short message", () => {
    fc.assert(
      fc.property(validEmail, pw(0, 7), (email, password) => {
        expect(validateCredentials({ email, password })).toEqual({ ok: false, field: "password", message: SHORT_MSG });
      }),
      { numRuns: 100 },
    );
  });

  it("rejects long passwords with the long message", () => {
    fc.assert(
      fc.property(validEmail, pw(129, 300), (email, password) => {
        expect(validateCredentials({ email, password })).toEqual({ ok: false, field: "password", message: LONG_MSG });
      }),
      { numRuns: 100 },
    );
  });

  it("rejects emails without a single @ or containing whitespace", () => {
    const noAt = fc.string({ maxLength: 40 }).filter((s) => !s.includes("@"));
    const withSpace = fc
      .tuple(fc.stringMatching(/^[a-z]{1,5}$/), fc.stringMatching(/^[a-z]{1,5}$/))
      .map(([a, b]) => `${a} @${b}.com`);
    fc.assert(
      fc.property(fc.oneof(noAt, withSpace), pw(8, 128), (email, password) => {
        expect(validateCredentials({ email, password })).toEqual({ ok: false, field: "email", message: EMAIL_MSG });
      }),
      { numRuns: 100 },
    );
  });
});
