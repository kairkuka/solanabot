import type { LiquidityPoolSnapshot, LiquidityReadInput } from "../types.js";

export interface TokenAccountBalanceObservation {
  amountAtomic: bigint;
  decimals: number;
}

export interface LiquidityDecoderDependencies {
  readTokenAccountBalance(account: string): Promise<TokenAccountBalanceObservation | undefined>;
}

export interface SourceLiquidityDecoder {
  sourceFamily: string;
  supports(input: LiquidityReadInput): boolean;
  decode(
    input: LiquidityReadInput,
    deps: LiquidityDecoderDependencies
  ): Promise<LiquidityPoolSnapshot>;
}

