import type { Position, PositionExitDecision } from "../core/types.js";

export interface ExitInput {
  position: Position;
  currentPriceUsd: number;
  nowMs: number;
}

export function evaluateExitDecision(input: ExitInput): PositionExitDecision {
  const { position, currentPriceUsd, nowMs } = input;
  const stopLossPrice = position.entryPriceUsd * (1 - position.stopLossPct / 100);
  const takeProfitPrice = position.entryPriceUsd * (1 + position.takeProfitPct / 100);

  const previousHigh = position.highestPriceUsd ?? position.entryPriceUsd;
  const updatedHighest = Math.max(previousHigh, currentPriceUsd);

  if (currentPriceUsd <= stopLossPrice) {
    return {
      shouldExit: true,
      reason: "stop_loss",
      decidedAt: nowMs,
      updatedHighestPriceUsd: updatedHighest
    };
  }

  if (position.trailingEnabled && position.trailingExitPct !== undefined) {
    const trailingStop = updatedHighest * (1 - position.trailingExitPct / 100);
    if (updatedHighest > position.entryPriceUsd && currentPriceUsd <= trailingStop) {
      return {
        shouldExit: true,
        reason: "trailing_stop",
        decidedAt: nowMs,
        updatedHighestPriceUsd: updatedHighest
      };
    }
  }

  if (currentPriceUsd >= takeProfitPrice) {
    return {
      shouldExit: true,
      reason: "take_profit",
      decidedAt: nowMs,
      updatedHighestPriceUsd: updatedHighest
    };
  }

  if (nowMs >= position.timeoutAt) {
    return {
      shouldExit: true,
      reason: "timeout",
      decidedAt: nowMs,
      updatedHighestPriceUsd: updatedHighest
    };
  }

  return {
    shouldExit: false,
    reason: "none",
    decidedAt: nowMs,
    updatedHighestPriceUsd: updatedHighest
  };
}
