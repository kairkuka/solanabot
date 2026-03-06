import type { EnrichmentStep } from "../enrichmentTypes.js";

export interface TopHolderReader {
  getTop10HolderConcentrationPct(mint: string): Promise<number | undefined>;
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

      const top10HolderPct = await reader.getTop10HolderConcentrationPct(input.candidate.mint);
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
          topHolderSource: "chain"
        }
      };
    }
  };
}

