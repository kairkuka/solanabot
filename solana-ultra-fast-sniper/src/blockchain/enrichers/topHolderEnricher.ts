import type { EnrichmentStep } from "../enrichmentTypes.js";
import type { HolderDistributionSnapshot } from "../accountReaders.js";

export interface TopHolderReader {
  getHolderDistributionSnapshot(mint: string): Promise<HolderDistributionSnapshot | undefined>;
}

export function createTopHolderEnrichmentStep(
  reader: TopHolderReader,
  timeoutMs = 280
): EnrichmentStep {
  const stepId = "top_holders";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      if (input.candidate.top10HolderPct !== undefined) {
        return {
          skippedReason: "already_present",
          metadata: {
            hasTop10HolderPct: true
          }
        };
      }

      const holderSnapshot = await reader.getHolderDistributionSnapshot(input.candidate.mint);
      const top10HolderPct = holderSnapshot?.top10HolderPct;
      if (top10HolderPct === undefined) {
        return {
          warnings: [
            {
              stepId,
              code: "top_holders_unavailable",
              message: "Could not derive top holder concentration from chain state"
            }
          ]
        };
      }

      return {
        patch: {
          top10HolderPct,
          tagsToAdd: ["enriched:top_holders"]
        },
        metadata: {
          topHolderSource: holderSnapshot?.metadata.source ?? "unavailable",
          holderSnapshotStatus: holderSnapshot?.metadata.status ?? "unavailable",
          observedLargestAccounts: holderSnapshot?.observedLargestAccounts ?? 0,
          holderSnapshotComplete: holderSnapshot?.metadata.complete ?? false
        }
      };
    }
  };
}
