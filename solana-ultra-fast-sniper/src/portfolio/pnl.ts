import type { Position } from "../core/types.js";

export function estimateUnrealizedPnlUsd(position: Position, currentPriceUsd: number): number {
  const qty = Number(position.quantityAtomic);
  if (qty <= 0) {
    return 0;
  }

  const currentValue = qty * currentPriceUsd;
  return currentValue - position.entryNotionalUsd;
}

export function computeRealizedPnlUsd(position: Position, exitPriceUsd: number): number {
  const qty = Number(position.quantityAtomic);
  if (qty <= 0) {
    return 0;
  }

  const proceeds = qty * exitPriceUsd;
  return proceeds - position.entryNotionalUsd;
}
