import type { HealthSnapshot, TradeMode } from "../core/types.js";

export interface HealthInput {
  mode: TradeMode;
  openPositions: number;
  queueDepth: number;
  counters: Record<string, number>;
  degraded: boolean;
}

export function buildHealthSnapshot(input: HealthInput): HealthSnapshot {
  return {
    status: input.degraded ? "degraded" : "ok",
    mode: input.mode,
    openPositions: input.openPositions,
    queueDepth: input.queueDepth,
    counters: input.counters,
    updatedAt: Date.now()
  };
}
