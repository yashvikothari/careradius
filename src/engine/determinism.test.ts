import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { classifyBoard, classifyHome } from "./classify";
import { arbBoardCase } from "./test-arbitraries";

const clone = <T>(v: T): T => structuredClone(v);

describe("Feature: care-radius-resilience-engine, Property 8: Engine determinism", () => {
  it("classifyBoard is repeatable, clone-invariant, and does not mutate inputs", () => {
    // **Validates: Requirements 1.3, 20.1**
    fc.assert(
      fc.property(arbBoardCase, ({ board, matrix, buffer }) => {
        const snapshot = clone({ board, matrix, buffer });
        const first = classifyBoard(board, matrix, buffer);
        const second = classifyBoard(board, matrix, buffer);
        expect(second).toEqual(first);
        expect({ board, matrix, buffer }).toEqual(snapshot);

        const c = clone({ board, matrix, buffer });
        expect(classifyBoard(c.board, c.matrix, c.buffer)).toEqual(first);
      }),
      { numRuns: 200 },
    );
  });

  it("classifyHome is repeatable, clone-invariant, and does not mutate inputs", () => {
    // **Validates: Requirements 1.3, 20.1**
    fc.assert(
      fc.property(arbBoardCase, ({ board, matrix, buffer }) => {
        for (const home of board.homes) {
          const hm = matrix[home.id] ?? {};
          const snapshot = clone({ board, hm, buffer });
          const first = classifyHome(board, hm, buffer);
          const second = classifyHome(board, hm, buffer);
          expect(second).toEqual(first);
          expect({ board, hm, buffer }).toEqual(snapshot);

          const c = clone({ board, hm, buffer });
          expect(classifyHome(c.board, c.hm, c.buffer)).toEqual(first);
        }
      }),
      { numRuns: 200 },
    );
  });
});
