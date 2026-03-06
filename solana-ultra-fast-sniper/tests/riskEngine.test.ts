import { describe, expect, it } from "vitest";
import type { NormalizedLiquiditySemantics } from "../src/core/types.js";
import { evaluateRisk, estimateWorstCaseLossUsd, resolveBuySize } from "../src/strategy/riskEngine.js";

function makeLiquiditySemantics(
  overrides: Partial<NormalizedLiquiditySemantics> = {}
): NormalizedLiquiditySemantics {
  return {
    normalizedLiquiditySol: 12,
    liquiditySignalKind: "combined",
    signalAgreement: "aligned",
    confidence: "high",
    launchMechanism: "bonding_curve",
    poolMechanism: "bonding_curve_pool",
    ...overrides
  };
}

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
      liquiditySemantics: makeLiquiditySemantics(),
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
      liquiditySemantics: makeLiquiditySemantics(),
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

  it("adds explicit risk flag for divergent liquidity semantics without forced block", () => {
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
      requiredSlippageBps: 100,
      maxSlippageBps: 200,
      estimatedPriceImpactBps: 80,
      maxPriceImpactBps: 300,
      liquiditySemantics: makeLiquiditySemantics({
        signalAgreement: "divergent",
        confidence: "low",
        poolMechanism: "amm_pool"
      }),
      consecutiveExecutionFailures: 0,
      cooldownAfterFailures: 3,
      nowMs: Date.now()
    });

    expect(result.allowed).toBe(true);
    expect(result.flags).toContain("liquidity_signal_divergent");
    expect(result.flags).toContain("liquidity_confidence_low");
  });

  it("marks unavailable liquidity semantics conservatively", () => {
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
      requiredSlippageBps: 100,
      maxSlippageBps: 200,
      maxPriceImpactBps: 300,
      liquiditySemantics: makeLiquiditySemantics({
        liquiditySignalKind: "unavailable",
        signalAgreement: "unavailable",
        confidence: "unavailable",
        launchMechanism: "unknown",
        poolMechanism: "unknown",
        normalizedLiquiditySol: undefined
      }),
      consecutiveExecutionFailures: 0,
      cooldownAfterFailures: 3,
      nowMs: Date.now()
    });

    expect(result.allowed).toBe(true);
    expect(result.flags).toContain("liquidity_semantics_unavailable");
  });

  it("marks medium-confidence single-signal liquidity as non-blocking caution", () => {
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
      requiredSlippageBps: 100,
      maxSlippageBps: 200,
      maxPriceImpactBps: 300,
      liquiditySemantics: makeLiquiditySemantics({
        liquiditySignalKind: "declared",
        signalAgreement: "single_signal",
        confidence: "medium",
        poolMechanism: "unknown"
      }),
      consecutiveExecutionFailures: 0,
      cooldownAfterFailures: 3,
      nowMs: Date.now()
    });

    expect(result.allowed).toBe(true);
    expect(result.flags).toContain("liquidity_single_signal_medium_confidence");
  });
});
