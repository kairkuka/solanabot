import { describe, expect, it } from "vitest";
import { evaluateRisk, estimateWorstCaseLossUsd, resolveBuySize } from "../src/strategy/riskEngine.js";

describe("risk engine", () => {
  it("rejects live mode when disabled", () => {
    const result = evaluateRisk({
      mode: "live",
      enableLiveTrading: false,
      openPositions: 0,
      maxOpenPositions: 5,
      dailyRealizedLossUsd: 0,
      maxDailyLossUsd: 10,
      buySizeUsd: 2,
      minViableTradeUsd: 0.5,
      stopLossPct: 20,
      maxPerTradeLossUsd: 5,
      requiredSlippageBps: 100,
      maxSlippageBps: 200,
      maxPriceImpactBps: 300,
      consecutiveExecutionFailures: 0,
      cooldownAfterFailures: 3,
      nowMs: Date.now()
    });

    expect(result.allowed).toBe(false);
    expect(result.reasons.join(" ")).toContain("ENABLE_LIVE_TRADING=false");
  });

  it("rejects excessive slippage", () => {
    const result = evaluateRisk({
      mode: "paper",
      enableLiveTrading: false,
      openPositions: 0,
      maxOpenPositions: 5,
      dailyRealizedLossUsd: 0,
      maxDailyLossUsd: 10,
      buySizeUsd: 2,
      minViableTradeUsd: 0.5,
      stopLossPct: 20,
      maxPerTradeLossUsd: 5,
      requiredSlippageBps: 500,
      maxSlippageBps: 200,
      estimatedPriceImpactBps: 100,
      maxPriceImpactBps: 300,
      consecutiveExecutionFailures: 0,
      cooldownAfterFailures: 3,
      nowMs: Date.now()
    });

    expect(result.allowed).toBe(false);
    expect(result.reasons.join(" ")).toContain("slippage");
  });

  it("resolves buy size using USD target", () => {
    const size = resolveBuySize({
      buySizeUsd: 2,
      solPriceUsd: 100
    });

    expect(size.buySizeSol).toBeCloseTo(0.02);
    expect(size.amountInLamports > 0n).toBe(true);
  });

  it("estimates worst case loss", () => {
    const loss = estimateWorstCaseLossUsd(2, 20, 100);
    expect(loss).toBeCloseTo(0.42);
  });
});
