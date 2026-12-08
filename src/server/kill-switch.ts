/** Kill switch: live routing is on only when LIVE_ROUTING_ENABLED is exactly "true". Read per call. */
export function isLiveRoutingEnabled(): boolean {
  return process.env.LIVE_ROUTING_ENABLED === "true";
}
