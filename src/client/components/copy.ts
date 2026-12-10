import type { Status } from "../../engine/types";

/** Single source for user-facing copy (plain English). Engine status values are unchanged. */
export const STATUS_LABEL: Record<Status, string> = {
  Resilient: "Safe (Backup ready)",
  Fragile: "At Risk (Only 1 helper left)",
  Outside_Limits: "Too Far (Over time limit)",
};

export const STATUS_MEANING: Record<Status, string> = {
  Resilient: "This home can still reach help in time even if one helper cannot come.",
  Fragile: "This home reaches help in time now, but only one helper is left to count on.",
  Outside_Limits: "This home cannot reach help within the time limit.",
};

export const LEGEND_HEADING = "What the colors mean";

export const RESULT_COLUMNS = ["Home", "Result", "Time left (minutes)", "Only 1 helper?", "What to fix"] as const;

export const STEP_STRIP = [
  "1. Search any area or tap the map to add Homes and Helpers (Caregivers / Hospitals).",
  '2. Try "What if?" (turn off a helper or add traffic delay).',
  '3. Click "Check Real Drive Times" for live road routes, then Save & Compare plans.',
] as const;

export const HELPERS_HEADING = "Helpers (Caregivers, Hospitals, etc.)";
export const WHAT_IF_LEGEND = "What if someone cannot come?";
export const DELAY_LABEL = "Extra traffic delay";
export const LIVE_CHECK_LABEL = "Check Real Drive Times";
export const LIVE_CHECK_HEADING = "Real drive times";
export const REACH_ZONE_PREFIX = "Reach zone:";
export const WHAT_IF_SCENARIOS_HEADING = "What if someone cannot come?";

export const APP_PURPOSE =
  "Compare up to 3 shortlisted homes to see which stays safe if a helper cancels or traffic slows down.";
export const MODE_SAMPLE_LABEL = "Sample Mode (0 AWS calls)";
export const MODE_LIVE_LABEL = "Live Mode (Amazon Location)";

/** Short badge text for the shortlist. The full labels above stay in the detailed table and legend. */
export const STATUS_SHORT: Record<Status, string> = {
  Resilient: "Safe",
  Fragile: "At Risk",
  Outside_Limits: "Too Far",
};

export const SHORTLIST_HEADING = "Your shortlisted homes";
export const SHORTLIST_DETAILS_SUMMARY = "View detailed drive times for every helper";
export const LIVE_CHECK_AFTER_SWITCH =
  'After you switch, click "Check Real Drive Times" to get road travel times for this board.';
