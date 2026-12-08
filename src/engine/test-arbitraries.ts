import fc from "fast-check";
import type { Anchor, AnchorType, Board, Home, MinutesMatrix } from "./types";

export const arbAnchorType: fc.Arbitrary<AnchorType> = fc.constantFrom(
  "Caregiver",
  "Hospital",
  "Office",
  "Park",
);

/** 1 to 5 anchors with unique ids; types come from a small pool so repeats are common. */
export const arbBoard: fc.Arbitrary<Board> = fc
  .record({
    // Pool of 1-2 types biases toward repeated anchor types; the full set is used sometimes.
    types: fc.oneof(
      fc.uniqueArray(arbAnchorType, { minLength: 1, maxLength: 2 }),
      fc.uniqueArray(arbAnchorType, { minLength: 1, maxLength: 4 }),
    ),
    allowed: fc.array(fc.integer({ min: 1, max: 30 }), { minLength: 5, maxLength: 5 }),
    count: fc.integer({ min: 1, max: 5 }),
    picks: fc.array(fc.nat(), { minLength: 5, maxLength: 5 }),
    homeCount: fc.integer({ min: 1, max: 3 }),
  })
  .map(({ types, allowed, count, picks, homeCount }): Board => {
    const anchors: Anchor[] = [];
    for (let i = 0; i < count; i++) {
      anchors.push({
        id: `a${i}`,
        type: types[picks[i] % types.length],
        lon: 0,
        lat: 0,
        allowedMinutes: allowed[i],
      });
    }
    const homes: Home[] = [];
    for (let i = 0; i < homeCount; i++) homes.push({ id: `h${i}`, lon: 0, lat: 0 });
    return { anchors, homes };
  });

/** Integer minutes 0-60 with occasional null (no route). */
export const arbMinutesValue: fc.Arbitrary<number | null> = fc.oneof(
  { weight: 5, arbitrary: fc.integer({ min: 0, max: 60 }) },
  { weight: 5, arbitrary: fc.integer({ min: 0, max: 35 }) },
  { weight: 1, arbitrary: fc.constant(null) },
);

/** Matrix entries for every home/anchor pair on the given Board. */
export const arbMatrixFor = (board: Board): fc.Arbitrary<MinutesMatrix> =>
  fc
    .array(arbMinutesValue, {
      minLength: board.homes.length * board.anchors.length,
      maxLength: board.homes.length * board.anchors.length,
    })
    .map((vals) => {
      const m: MinutesMatrix = {};
      let k = 0;
      for (const h of board.homes) {
        m[h.id] = {};
        for (const a of board.anchors) m[h.id][a.id] = vals[k++];
      }
      return m;
    });

export const arbBuffer: fc.Arbitrary<number> = fc.integer({ min: 0, max: 10 });

export interface BoardCase {
  board: Board;
  matrix: MinutesMatrix;
  buffer: number;
}

/** Board, a full matching matrix, and a buffer. */
export const arbBoardCase: fc.Arbitrary<BoardCase> = arbBoard.chain((board) =>
  fc.record({
    board: fc.constant(board),
    matrix: arbMatrixFor(board),
    buffer: arbBuffer,
  }),
);
