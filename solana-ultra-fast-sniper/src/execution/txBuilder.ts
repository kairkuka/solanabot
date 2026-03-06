export function bpsToFraction(bps: number): number {
  return bps / 10_000;
}

export function fractionToBps(fraction: number): number {
  return Math.round(fraction * 10_000);
}

export function computeEffectiveSlippageBps(expectedOut: bigint, actualOut: bigint): number {
  if (expectedOut <= 0n) {
    return 0;
  }
  if (actualOut >= expectedOut) {
    return 0;
  }

  const delta = Number(expectedOut - actualOut);
  const expected = Number(expectedOut);
  return Math.round((delta / expected) * 10_000);
}

export interface ShrinkOrderInput {
  buySizeUsd: number;
  estimatedPriceImpactBps?: number | undefined;
  maxPriceImpactBps: number;
}

export function shrinkOrderForImpact(input: ShrinkOrderInput): number {
  if (!input.estimatedPriceImpactBps || input.estimatedPriceImpactBps <= input.maxPriceImpactBps) {
    return input.buySizeUsd;
  }

  const ratio = input.maxPriceImpactBps / input.estimatedPriceImpactBps;
  return Math.max(0, input.buySizeUsd * ratio);
}
