import fc from "fast-check";
import { describe, it } from "vitest";
import { clientHash } from "../../src/server/client-ip";

// Feature: care-radius-resilience-engine, Property 18: Client identity is a salted hash
// **Validates: Requirements 12.5**

const ipArb = fc.oneof(
  fc.ipV4(),
  fc.ipV6(),
  fc.string({ minLength: 7, maxLength: 40 }),
);
const saltArb = fc.string({ minLength: 1, maxLength: 40 });

describe("Property 18: Client identity is a salted hash", () => {
  it("is 64-char lowercase hex, deterministic, salt-dependent, and hides the IP", () => {
    fc.assert(
      fc.property(ipArb, saltArb, saltArb, (ip, salt, other) => {
        const h = clientHash(ip, salt);
        if (!/^[0-9a-f]{64}$/.test(h)) return false;
        if (h !== clientHash(ip, salt)) return false;
        if (h.includes(ip)) return false;
        if (other !== salt && clientHash(ip, other) === h) return false;
        return true;
      }),
      { numRuns: 200 },
    );
  });
});
