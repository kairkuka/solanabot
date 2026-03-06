import type { CandidateToken } from "../core/types.js";

export interface SellabilityResult {
  sellable: boolean;
  reason?: string;
}

export function evaluateSellability(candidate: CandidateToken): SellabilityResult {
  if (candidate.sellable === false) {
    return {
      sellable: false,
      reason: "Candidate explicitly marked as non-sellable"
    };
  }

  if (candidate.sellable === true) {
    return { sellable: true };
  }

  return {
    sellable: false,
    reason: "Sellability unknown"
  };
}
