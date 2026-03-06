import type {
  HardFilterReason,
  HardFilterResult,
  CandidateToken,
  CreatorStats,
  NormalizedLiquiditySemantics
} from "../core/types.js";
import { isCreatorOnCooldown } from "./creatorReputation.js";
import { buildLiquiditySemanticsFlags } from "./liquiditySemanticsPolicy.js";
import { evaluateSellability } from "./sellability.js";

export interface HardFilterInput {
  candidate: CandidateToken;
  duplicateMint: boolean;
  creatorStats?: CreatorStats | undefined;
  minLiquiditySol: number;
  maxDevAllocationPct: number;
  maxTop10Pct: number;
  minFirstBuyers: number;
  liquiditySemantics?: NormalizedLiquiditySemantics | undefined;
  nowMs: number;
}

function pushReason(reasons: HardFilterReason[], code: HardFilterReason["code"], message: string): void {
  reasons.push({ code, message });
}

export function runHardFilters(input: HardFilterInput): HardFilterResult {
  const { candidate } = input;
  const reasons: HardFilterReason[] = [];
  const flags = buildLiquiditySemanticsFlags(input.liquiditySemantics);

  if (candidate.mint.startsWith("unknown:") || candidate.creator === "unknown") {
    pushReason(reasons, "invalid_candidate", "Required fields were not parsed from source event");
  }

  if (input.duplicateMint) {
    pushReason(reasons, "duplicate_mint", "Mint already seen in this storage backend");
  }

  if (input.creatorStats?.blacklisted) {
    pushReason(reasons, "creator_blacklisted", "Creator is blacklisted");
  }

  if (isCreatorOnCooldown(input.creatorStats, input.nowMs)) {
    pushReason(reasons, "creator_cooldown", "Creator is under cooldown after repeated failures");
  }

  if (
    candidate.initialLiquiditySol !== undefined &&
    candidate.initialLiquiditySol < input.minLiquiditySol
  ) {
    pushReason(
      reasons,
      "insufficient_liquidity",
      `Initial liquidity ${candidate.initialLiquiditySol.toFixed(4)} SOL below minimum ${input.minLiquiditySol.toFixed(4)} SOL`
    );
  }

  if (
    candidate.devAllocationPct !== undefined &&
    candidate.devAllocationPct > input.maxDevAllocationPct
  ) {
    pushReason(
      reasons,
      "dev_allocation_too_high",
      `Developer allocation ${candidate.devAllocationPct.toFixed(2)}% exceeds ${input.maxDevAllocationPct.toFixed(2)}%`
    );
  }

  if (candidate.top10HolderPct !== undefined && candidate.top10HolderPct > input.maxTop10Pct) {
    pushReason(
      reasons,
      "top10_too_concentrated",
      `Top10 concentration ${candidate.top10HolderPct.toFixed(2)}% exceeds ${input.maxTop10Pct.toFixed(2)}%`
    );
  }

  if (
    candidate.firstBuyerCount !== undefined &&
    candidate.firstBuyerCount < input.minFirstBuyers
  ) {
    pushReason(
      reasons,
      "insufficient_first_buyers",
      `Unique first buyers ${candidate.firstBuyerCount} below ${input.minFirstBuyers}`
    );
  }

  const sellability = evaluateSellability(candidate);
  if (!sellability.sellable) {
    pushReason(reasons, "not_sellable", sellability.reason ?? "Not sellable");
  }

  return {
    passed: reasons.length === 0,
    reasons,
    flags,
    checkedAt: input.nowMs
  };
}
