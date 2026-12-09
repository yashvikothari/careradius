// @vitest-environment jsdom
import { render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { axe, toHaveNoViolations } from "jest-axe";
import { describe, expect, it } from "vitest";

import { StepStrip } from "./StepStrip";

expect.extend(toHaveNoViolations);

const EXPECTED = [
  "1. Search any area or tap the map to add Homes and Helpers (Caregivers / Hospitals).",
  '2. Try "What if?" (turn off a helper or add traffic delay).',
  '3. Click "Check Real Drive Times" for live road routes, then Save & Compare plans.',
];

/** Returns the body of the first top-level rule whose selector list matches `selector` exactly. */
function ruleBody(css: string, selector: string): string {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = css.match(new RegExp(`(?:^|\\})\\s*${esc}\\s*\\{([^}]*)\\}`, "m"));
  return m ? m[1] : "";
}

describe("StepStrip", () => {
  it("renders the three exact sentences in order inside a named list", () => {
    render(<StepStrip />);
    const list = screen.getByRole("list", { name: "How to use Care Radius" });
    const items = within(list).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual(EXPECTED);
  });

  it("has no axe violations", async () => {
    const { container } = render(<StepStrip />);
    (expect(await axe(container)) as unknown as { toHaveNoViolations: () => void }).toHaveNoViolations();
  });

  it("sets no fixed width on any rendered element", () => {
    const { container } = render(<StepStrip />);
    for (const el of container.querySelectorAll<HTMLElement>("*")) {
      const style = el.getAttribute("style") ?? "";
      expect(style).not.toMatch(/width/i);
    }
  });
});

describe("StepStrip / workspace layout CSS", () => {
  const css = readFileSync("app/globals.css", "utf8");

  it("uses fluid minmax grids for .step-strip and .workspace", () => {
    expect(ruleBody(css, ".step-strip")).toMatch(/grid-template-columns:[^;]*minmax\(/);
    expect(ruleBody(css, ".workspace")).toMatch(/grid-template-columns:\s*minmax\(/);
    expect(css).toMatch(/@media \(min-width:[^)]*\)\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*)?\.workspace\s*\{[^}]*grid-template-columns:[^;]*minmax\(/);
  });

  it("has no fixed width/min-width above 360px", () => {
    const widths = [...css.matchAll(/(?<![-\w])(?:min-)?width:\s*(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    for (const w of widths) expect(w).toBeLessThanOrEqual(360);
  });

  it("scopes sticky/max-height on .workspace__secondary to a min-width media query", () => {
    // Strip every min-width media block, then no sticky/max-height rule for the secondary column may remain.
    let outside = "";
    let i = 0;
    const re = /@media\s*\(min-width:[^)]*\)\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      outside += css.slice(i, m.index);
      let depth = 1;
      let j = re.lastIndex;
      while (j < css.length && depth > 0) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      i = j;
      re.lastIndex = j;
    }
    outside += css.slice(i);

    const secondaryRules = [...outside.matchAll(/([^{}]*\.workspace__secondary[^{}]*)\{([^}]*)\}/g)];
    for (const [, , body] of secondaryRules) {
      expect(body).not.toMatch(/position:\s*sticky|max-height/);
    }
    // And the desktop rule does exist inside a min-width query.
    expect(css).toMatch(
      /@media \(min-width:[^)]*\)\s*\{[\s\S]*?\.workspace__secondary\s*\{[^}]*position:\s*sticky[^}]*max-height/,
    );
  });
});
