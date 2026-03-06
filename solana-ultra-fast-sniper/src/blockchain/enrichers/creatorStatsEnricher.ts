import type { CreatorStats } from "../../core/types.js";
import type { EnrichmentStep } from "../enrichmentTypes.js";

export interface CreatorStatsReader {
  get(creator: string): Promise<CreatorStats | undefined>;
}

export function createCreatorStatsEnrichmentStep(
  creatorsRepo: CreatorStatsReader,
  timeoutMs = 120
): EnrichmentStep {
  const stepId = "creator_stats";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      if (!input.candidate.creator || input.candidate.creator === "unknown") {
        return {
          warnings: [
            {
              stepId,
              code: "creator_missing",
              message: "Creator is missing; creator stats lookup skipped"
            }
          ],
          skippedReason: "missing_creator"
        };
      }

      try {
        const stats = await creatorsRepo.get(input.candidate.creator);
        if (!stats) {
          return {
            warnings: [
              {
                stepId,
                code: "creator_stats_unavailable",
                message: "No local creator history found"
              }
            ],
            metadata: {
              creatorKnown: false
            }
          };
        }

        const tagsToAdd: string[] = ["creator:known"];
        if (stats.blacklisted) {
          tagsToAdd.push("creator:blacklisted");
        }
        if (stats.successfulTrades > 0) {
          tagsToAdd.push("creator:successful_history");
        }
        if (stats.executionFailures > 0) {
          tagsToAdd.push("creator:failure_history");
        }

        return {
          patch: {
            tagsToAdd
          },
          metadata: {
            creatorKnown: true,
            creatorSeen: stats.seen,
            creatorSuccessfulTrades: stats.successfulTrades,
            creatorExecutionFailures: stats.executionFailures,
            creatorBlacklisted: stats.blacklisted
          }
        };
      } catch (error) {
        return {
          failures: [
            {
              stepId,
              code: "creator_lookup_failed",
              message: error instanceof Error ? error.message : String(error)
            }
          ]
        };
      }
    }
  };
}

