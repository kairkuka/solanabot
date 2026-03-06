import type { CandidateToken, CreatorStats, ScoreBreakdown, ScoreFactor } from "../core/types.js";
import { creatorReputationScore } from "./creatorReputation.js";

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

function liquidityScore(liquiditySol: number | undefined): number {
  if (liquiditySol === undefined) {
    return 0.25;
  }
  return clamp01(liquiditySol / 100);
}

function holderDistributionScore(top10Pct: number | undefined): number {
  if (top10Pct === undefined) {
    return 0.4;
  }
  return clamp01((100 - top10Pct) / 100);
}

function firstBuyersScore(firstBuyerCount: number | undefined): number {
  if (firstBuyerCount === undefined) {
    return 0.3;
  }
  return clamp01(firstBuyerCount / 80);
}

function migrationScore(state: CandidateToken["migrationState"]): number {
  switch (state) {
    case "post":
      return 1;
    case "migrating":
      return 0.75;
    case "pre":
      return 0.45;
    default:
      return 0.35;
  }
}

function momentumScore(detectedAt: number, nowMs: number): number {
  const ageSeconds = Math.max(0, (nowMs - detectedAt) / 1000);
  return clamp01(1 - ageSeconds / 60);
}

function sellabilityScore(sellable: boolean | undefined): number {
  if (sellable === true) {
    return 1;
  }
  if (sellable === false) {
    return 0;
  }
  return 0.25;
}

function buildFactor(
  name: ScoreFactor["name"],
  weight: number,
  value: number,
  explanations: string[]
): ScoreFactor {
  const contribution = value * weight;
  explanations.push(`${name}: ${(value * 100).toFixed(1)}% x weight ${weight}`);
  return {
    name,
    weight,
    value,
    contribution
  };
}

export interface ScoreInput {
  candidate: CandidateToken;
  creatorStats?: CreatorStats | undefined;
  nowMs: number;
}

export function scoreCandidate(input: ScoreInput): ScoreBreakdown {
  const explanations: string[] = [];
  const factors: ScoreFactor[] = [];

  factors.push(buildFactor("liquidity", 22, liquidityScore(input.candidate.initialLiquiditySol), explanations));
  factors.push(
    buildFactor("holders", 18, holderDistributionScore(input.candidate.top10HolderPct), explanations)
  );
  factors.push(buildFactor("creator", 15, creatorReputationScore(input.creatorStats), explanations));
  factors.push(
    buildFactor("first_buyers", 15, firstBuyersScore(input.candidate.firstBuyerCount), explanations)
  );
  factors.push(buildFactor("migration", 10, migrationScore(input.candidate.migrationState), explanations));
  factors.push(buildFactor("momentum", 8, momentumScore(input.candidate.detectedAt, input.nowMs), explanations));
  factors.push(buildFactor("sellability", 12, sellabilityScore(input.candidate.sellable), explanations));

  const totalScore = Math.max(
    0,
    Math.min(
      100,
      factors.reduce((sum, factor) => sum + factor.contribution, 0)
    )
  );

  return {
    candidateId: input.candidate.candidateId,
    totalScore,
    factors,
    explanations,
    scoredAt: input.nowMs
  };
}
