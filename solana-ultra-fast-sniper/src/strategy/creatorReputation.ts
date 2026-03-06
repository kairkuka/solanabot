import type { CreatorStats } from "../core/types.js";

export function creatorReputationScore(stats?: CreatorStats): number {
  if (!stats) {
    return 0.5;
  }
  if (stats.blacklisted) {
    return 0;
  }

  const seen = Math.max(stats.seen, 1);
  const successRate = stats.successfulTrades / seen;
  const failurePenalty = Math.min(stats.executionFailures / seen, 1);
  const rejectPenalty = Math.min((stats.hardRejects + stats.riskRejects) / (seen * 2), 1);

  const raw = successRate * 0.7 + (1 - failurePenalty) * 0.2 + (1 - rejectPenalty) * 0.1;
  return Math.max(0, Math.min(raw, 1));
}

export function isCreatorOnCooldown(stats: CreatorStats | undefined, nowMs: number): boolean {
  return Boolean(stats?.cooldownUntil && stats.cooldownUntil > nowMs);
}
