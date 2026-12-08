import type { Board, MinutesMatrix } from "../engine/types";

/**
 * Bundled synthetic Sample_Board (Ahmedabad). Coordinates are approximate
 * placeholders and minutes are invented integers, not provider output.
 * Only Caregiver and Hospital anchors get failover toggles; the single
 * Office anchor never does.
 */
export const SAMPLE_BOARD: Board = {
  anchors: [
    { id: "C1", type: "Caregiver", label: "Caregiver 1 (Maninagar)", lon: 72.6083, lat: 22.9962, allowedMinutes: 20 },
    { id: "C2", type: "Caregiver", label: "Caregiver 2 (Satellite)", lon: 72.5276, lat: 23.0225, allowedMinutes: 20 },
    { id: "H1", type: "Hospital", label: "Hospital 1 (Sola)", lon: 72.5121, lat: 23.0735, allowedMinutes: 15 },
    { id: "H2", type: "Hospital", label: "Hospital 2 (Naranpura)", lon: 72.5547, lat: 23.0536, allowedMinutes: 15 },
    { id: "O", type: "Office", label: "Office (Ashram Road)", lon: 72.5714, lat: 23.0395, allowedMinutes: 20 },
  ],
  homes: [
    { id: "home-prahlad-nagar", label: "Prahlad Nagar", lon: 72.5071, lat: 23.0120 },
    { id: "home-bopal", label: "Bopal", lon: 72.4650, lat: 23.0340 },
    { id: "home-chandkheda", label: "Chandkheda", lon: 72.5855, lat: 23.1120 },
  ],
};

/** minutes[homeId][anchorId], order C1, C2, H1, H2, O. Synthetic values. */
export const SAMPLE_MINUTES: MinutesMatrix = {
  "home-prahlad-nagar": { C1: 14, C2: 17, H1: 11, H2: 8, O: 15 },
  "home-bopal": { C1: 26, C2: 12, H1: 13, H2: 22, O: 14 },
  "home-chandkheda": { C1: 12, C2: 24, H1: 10, H2: 17, O: 26 },
};
