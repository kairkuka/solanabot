import type { LiquidityPoolSnapshot, LiquidityReadInput } from "../types.js";
import { createPumpStyleLiquidityDecoder } from "./pumpStyleDecoder.js";
import type { LiquidityDecoderDependencies, SourceLiquidityDecoder } from "./types.js";

const decoders: SourceLiquidityDecoder[] = [createPumpStyleLiquidityDecoder()];

export function resolveSourceAwareLiquidityDecoder(
  input: LiquidityReadInput
): SourceLiquidityDecoder | undefined {
  return decoders.find((decoder) => decoder.supports(input));
}

export async function decodeSourceAwareLiquiditySnapshot(
  input: LiquidityReadInput,
  deps: LiquidityDecoderDependencies
): Promise<LiquidityPoolSnapshot | undefined> {
  const decoder = resolveSourceAwareLiquidityDecoder(input);
  if (!decoder) {
    return undefined;
  }
  return decoder.decode(input, deps);
}

