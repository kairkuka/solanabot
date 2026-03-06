import type { EnrichmentStep } from "../enrichmentTypes.js";

const FIRST_BUYER_LABELS = [
  "first_buyers",
  "first_buyer_count",
  "unique_first_buyers",
  "buyers_initial"
];

function normalize(line: string): string {
  return line.replace(/^Program log:\s*/i, "").trim();
}

export function extractFirstBuyerCountFromLogs(logs: string[]): number | undefined {
  for (const raw of logs) {
    const line = normalize(raw);
    for (const label of FIRST_BUYER_LABELS) {
      const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = line.match(new RegExp(`${escaped}\\s*[:=]\\s*([0-9]+)`, "i"));
      if (!match?.[1]) {
        continue;
      }

      const value = Number(match[1]);
      if (Number.isInteger(value) && value >= 0) {
        return value;
      }
    }
  }

  return undefined;
}

export function createFirstBuyerEnrichmentStep(timeoutMs = 180): EnrichmentStep {
  const stepId = "first_buyers";

  return {
    stepId,
    timeoutMs,
    async run(input) {
      if (input.candidate.firstBuyerCount !== undefined) {
        return {
          skippedReason: "already_present",
          metadata: {
            hasFirstBuyerCount: true
          }
        };
      }

      if (!input.rawEvent) {
        return {
          warnings: [
            {
              stepId,
              code: "raw_event_unavailable",
              message: "Raw event logs are unavailable for first-buyer enrichment"
            }
          ]
        };
      }

      const firstBuyerCount = extractFirstBuyerCountFromLogs(input.rawEvent.logs);
      if (firstBuyerCount === undefined) {
        return {
          warnings: [
            {
              stepId,
              code: "first_buyers_unavailable",
              message: "Could not derive first buyer count from source logs"
            }
          ]
        };
      }

      return {
        patch: {
          firstBuyerCount,
          tagsToAdd: ["enriched:first_buyers"]
        },
        metadata: {
          firstBuyerSource: "logs"
        }
      };
    }
  };
}

