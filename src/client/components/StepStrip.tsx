import { STEP_STRIP } from "./copy";

/** Compact "how to use" strip. Step text already carries its number, so list markers are hidden in CSS. */
export function StepStrip() {
  return (
    <ol className="step-strip" aria-label="How to use Care Radius">
      {STEP_STRIP.map((step) => (
        <li key={step}>{step}</li>
      ))}
    </ol>
  );
}
