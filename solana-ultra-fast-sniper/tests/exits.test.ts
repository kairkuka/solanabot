import { describe, expect, it } from "vitest";
import type { Position } from "../src/core/types.js";
import { evaluateExitDecision } from "../src/portfolio/exits.js";

function position(overrides: Partial<Position> = {}): Position {
  return {
    positionId: "pos_1",
    sourceCandidateId: "cand_1",
    mint: "Mint111111111111111111111111111111111111111",
    status: "open",
    openedAt: 1,
    quantityAtomic: 100n,
    entryNotionalUsd: 10,
    entryPriceUsd: 0.1,
    stopLossPct: 10,
    takeProfitPct: 20,
    timeoutAt: Date.now() + 60_000,
    trailingEnabled: true,
    trailingExitPct: 5,
    highestPriceUsd: 0.1,
    ...overrides
  };
}

describe("evaluateExitDecision", () => {
  it("triggers stop loss", () => {
    const decision = evaluateExitDecision({
      position: position(),
      currentPriceUsd: 0.089,
      nowMs: Date.now()
    });

    expect(decision.shouldExit).toBe(true);
    expect(decision.reason).toBe("stop_loss");
  });

  it("triggers take profit", () => {
    const decision = evaluateExitDecision({
      position: position(),
      currentPriceUsd: 0.121,
      nowMs: Date.now()
    });

    expect(decision.shouldExit).toBe(true);
    expect(decision.reason).toBe("take_profit");
  });

  it("triggers trailing stop after new high", () => {
    const pos = position({ highestPriceUsd: 0.15 });
    const decision = evaluateExitDecision({
      position: pos,
      currentPriceUsd: 0.14,
      nowMs: Date.now()
    });

    expect(decision.shouldExit).toBe(true);
    expect(decision.reason).toBe("trailing_stop");
  });

  it("triggers timeout", () => {
    const decision = evaluateExitDecision({
      position: position({ timeoutAt: Date.now() - 1_000 }),
      currentPriceUsd: 0.1,
      nowMs: Date.now()
    });

    expect(decision.shouldExit).toBe(true);
    expect(decision.reason).toBe("timeout");
  });
});
